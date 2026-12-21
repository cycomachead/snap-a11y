# The Python half of the Snap! + Python runtime.
#
# Part of Snap! (https://snap.berkeley.edu), AGPL-3.0-or-later.
# Loaded into Pyodide by libraries/python/runtime.js; the JavaScript half is
# scheduler.js and bridge.js. See docs/python/DECISIONS.md, D5.
#
# What lives here
# ---------------
# * green threads: every running script is a call of run_thread(), entered
#   from JavaScript with stack switching, so it can be suspended anywhere
# * suspend(): the one place where a thread gives up control
# * the SIGINT handler that turns "your time slice is over" and "stop" into
#   a suspension or a KeyboardInterrupt, and the back-edge hook that makes a
#   loop which talked to the stage run one iteration per frame
# * stdout / stderr, input()
# * running the project's documents and reporting errors the way CPython
#   prints them, without the runtime's own frames

import builtins
import codeop
import keyword
import linecache
import os
import signal
import sys
import time
import traceback
import warnings

from collections.abc import ItemsView, Iterator, KeysView, ValuesView

from pyodide.ffi import JsException, can_run_sync, run_sync, to_js

host = None          # the JavaScript side (SnapPython.scheduler), see install()
namespace = None     # the globals the project's documents run in
_current = None      # the thread that is running right now, or None
_threads = {}        # id -> _Thread
_epoch = 0           # incremented by stop_all(): older threads must end
_handlers = []       # registered event handlers, see snap.py
_documents = {}      # file name -> source, for tracebacks
_original_input = builtins.input
RUNTIME_DIR = "/snaplib/"   # where these files live inside Pyodide

PENDING = "\x00snap:pending"   # bridge.call() answers this for "wait for it"

_monitoring = sys.monitoring
_TOOL = 4            # a free sys.monitoring tool id
_BLOCKING_LIMIT = 6.0   # seconds a script may run when it cannot be suspended
_CLEANUP_TIME = 0.25    # seconds a stopped script has for its "finally"


class StopScript(BaseException):
    """Raised by stop("this script"): ends the current thread quietly."""


class SnapError(Exception):
    """An error reported by a Snap! primitive."""


class _Thread:
    __slots__ = ("id", "epoch", "dirty", "warp", "busy", "interrupted",
                 "started")

    def __init__(self, thread_id):
        self.id = thread_id
        self.epoch = _epoch
        self.dirty = False        # talked to the stage since the last yield
        self.warp = 0             # depth of "with warp():"
        self.busy = 0             # inside the runtime: do not interrupt
        self.interrupted = False  # when it was told to stop, if it was
        self.started = time.perf_counter()


# threads ##################################################################

def _run_user(function, args):
    # The frame of this function marks "the user's code starts here": the
    # signal handler only acts on stacks that contain it.
    return function(*args)


_SENTINEL = _run_user.__code__


def _is_user_file(filename):
    # a document, the code of a block, what was entered at the prompt, or
    # one of the project's own files
    return filename in _documents or filename.startswith(PROJECT_DIR + "/")


def _interruptible(frame):
    """May the thread whose innermost frame this is be suspended or stopped
    right here? Only in the user's code (what _run_user called) - and not
    while that code imports a library. A thread that is suspended in the
    middle of an import leaves modules that are half there: for the other
    threads (to Python's import lock they are all one thread), and for
    good if it is stopped there - a package with compiled parts (pandas)
    cannot be imported a second time. So an import runs in one go, and a
    stop waits for it. The project's own files are the user's code like
    any other: a loop at the top of one can be stopped."""
    decided = importing = False
    while frame is not None:
        code = frame.f_code
        if code is _SENTINEL:
            return not importing
        if not decided:
            name = code.co_filename
            if name.startswith("<frozen importlib"):
                decided = importing = True
            elif _is_user_file(name):
                decided = True
        frame = frame.f_back
    return False


def run_thread(thread_id, function, *args):
    """Entry point of a green thread. Called from scheduler.js."""
    global _current
    thread = _Thread(thread_id)
    _threads[thread_id] = thread
    _current = thread
    host.running(thread_id)       # my time slice starts now
    try:
        return _run_user(function, args)
    except StopScript:
        return None
    except KeyboardInterrupt:
        if thread.epoch != _epoch:
            return None           # stopped by the user: not an error
        _report(thread_id, sys.exception())
    except SystemExit:
        host.endProgram()         # exit() ends the whole program
    except BaseException:
        _report(thread_id, sys.exception())
    finally:
        _clear_dirty(thread)
        _threads.pop(thread_id, None)
        if _current is thread:
            _current = None
    return None


def call_sync(function, *args):
    """Call into the user's code from JavaScript without a thread of its
    own (a Python function used as a Snap! ring, a "when" condition).
    It runs to completion; it cannot wait."""
    global _current
    outer = _current
    _current = None
    try:
        return function(*args)
    finally:
        _current = outer


def stop_all():
    """Called by scheduler.js: every thread started so far has to end."""
    global _epoch
    _epoch += 1


def current_thread_id():
    return _current.id if _current is not None else None


# suspending ###############################################################

def suspend(kind, argument=None):
    """Give up control until the scheduler resumes this thread.

    kind: "slice"   my time slice is over
          "frame"   continue in the next frame
          "sleep"   continue after `argument` seconds
          "pending" continue when the promise the bridge is holding settles
          "promise" continue when the awaitable `argument` settles
    Answers the value of the promise for the last two.
    """
    global _current
    thread = _current
    if thread is None or not can_run_sync():
        return _wait_blocking(kind, argument)
    _clear_dirty(thread)
    thread.busy += 1
    try:
        promise = host.suspend(thread.id, kind, argument)
        _current = None
        try:
            value = run_sync(promise)
        except JsException as error:
            raise SnapError(_message_of(error)) from None
        finally:
            _current = thread
            # back - a while after the scheduler asked for it: the time
            # slice starts now (scheduler.running)
            host.running(thread.id)
    finally:
        thread.busy -= 1
    if thread.epoch != _epoch:
        _stopped(thread)
    return value


def _stopped(thread):
    # The first time a stopped thread gets here it is interrupted. For a
    # moment after that it is left alone, so that what "finally" and "with"
    # have to do gets done. If it is still running then (it swallowed the
    # interrupt: a bare "except:" in a loop), it is parked for good - the
    # alternative would be a frozen page.
    if thread.interrupted:
        if time.perf_counter() - thread.interrupted < _CLEANUP_TIME:
            return
        if can_run_sync():
            thread.busy += 1
            run_sync(host.never())
    thread.interrupted = time.perf_counter()
    raise KeyboardInterrupt


def _wait_blocking(kind, argument):
    # no stack switching here (an old browser, or code called from Snap!):
    # the only thing that can be done about time is to let it pass
    if kind == "sleep":
        end = time.perf_counter() + max(0.0, float(argument or 0))
        while time.perf_counter() < end:
            pass
    elif kind in ("pending", "promise"):
        raise SnapError(
            "this needs to wait, which is not possible here "
            "(the browser cannot suspend Python, or the code was called "
            "from a Snap! block)"
        )
    return None


def _message_of(error):
    message = getattr(error, "message", None)
    return str(message) if message else str(error)


def _clear_dirty(thread):
    if thread.dirty:
        thread.dirty = False
        _monitoring.set_events(_TOOL, 0)


def touch():
    """Called by every API function that reads or changes the stage: the
    loop this happens in runs one iteration per frame, like in Snap!."""
    thread = _current
    if thread is not None and not thread.dirty and not thread.warp:
        thread.dirty = True
        _monitoring.set_events(_TOOL, _monitoring.events.JUMP)


def _on_jump(code, source, destination):
    # sys.monitoring calls this for jumps while a thread is "dirty"; a
    # backward jump is the end of a loop iteration
    if destination >= source:
        return
    thread = _current
    if thread is None or not thread.dirty or thread.busy:
        return
    if (not _is_user_file(code.co_filename)
            and not _interruptible(sys._getframe(1))):
        # in a library that is being imported: no pause in the middle of
        # that (see _interruptible) - the loop it is in does without one
        _clear_dirty(thread)
        return
    suspend("frame")


def _on_signal(signum, frame):
    # scheduler.js reports SIGINT through Pyodide's interrupt buffer when
    # the running thread's time slice is over, and when a stop is wanted
    thread = _current
    if thread is None or thread.busy or not _interruptible(frame):
        host.rearm()              # not in the user's code: look again soon
        return
    if thread.epoch != _epoch:
        _stopped(thread)
    if can_run_sync():
        suspend("slice")
    elif time.perf_counter() - thread.started > _BLOCKING_LIMIT:
        thread.started = time.perf_counter()
        if host.watchdog():       # "still running - stop it?"
            thread.interrupted = time.perf_counter()
            raise KeyboardInterrupt
    else:
        host.rearm()


class _Warp:
    """with warp(): ...   - no frame sync inside, like Snap!'s warp block."""

    def __enter__(self):
        thread = _current
        if thread is not None:
            _clear_dirty(thread)
            thread.warp += 1
            host.setWarp(thread.id, True)
        return self

    def __exit__(self, *exc):
        thread = _current
        if thread is not None:
            thread.warp = max(0, thread.warp - 1)
            if not thread.warp:
                host.setWarp(thread.id, False)
        return False


def warp():
    return _Warp()


# input and output #########################################################

class _Stream:
    """sys.stdout / sys.stderr: text goes to the pane's console."""

    encoding = "utf-8"
    errors = "replace"

    def __init__(self, name):
        self.name = name

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError(
                "write() argument must be str, not " + type(text).__name__
            )
        if text:
            host.write(text, self.name)
        return len(text)

    def writelines(self, lines):
        for line in lines:
            self.write(line)

    def flush(self):
        pass

    def isatty(self):
        return False

    def writable(self):
        return True

    def readable(self):
        return False


def _input(prompt=""):
    """input() is Snap!'s "ask": the question is asked on the stage - the
    sprite says it, the answer is typed into the field there - and what
    was entered is what input() returns, a str as always. (In the text of
    a project the "ask" block is written input(...): they are one thing.
    The prompt of the console is something else: Python's interactive
    mode.)

    As with the block, a list for a question offers its items to choose
    from, and the one that was picked is the answer."""
    choices = isinstance(prompt, (list, tuple))
    if not choices:
        prompt = "" if prompt is None else str(prompt)
    if _current is None or not can_run_sync():
        answer = host.promptBlocking(
            " / ".join(str(each) for each in prompt) if choices else prompt)
        if answer is None:
            raise EOFError("input cancelled")
        return str(answer)
    touch()
    try:
        answer = host.ask(list(prompt) if choices else prompt)
    except JsException as error:
        raise SnapError(_message_of(error)) from None
    if type(answer) is str and answer == PENDING:
        answer = suspend("pending")
    if answer is None:
        raise EOFError("input cancelled")
    return answer if choices else str(answer)


# errors ###################################################################

def _is_runtime_frame(filename):
    return (
        filename.startswith(RUNTIME_DIR)
        or "/pyodide/" in filename
        or "/_pyodide/" in filename
        or filename == "<exec>"
    )


def format_error(error):
    """Answer (text, file name, line, column, end line, end column) for an
    exception: the traceback as CPython prints it, minus the frames of this
    runtime, and the place in the user's documents it points at."""
    summary = traceback.TracebackException.from_exception(
        error, capture_locals=False
    )
    seen = set()
    node = summary
    where = None
    while node is not None and id(node) not in seen:
        seen.add(id(node))
        kept = [frame for frame in node.stack
                if not _is_runtime_frame(frame.filename)]
        node.stack = traceback.StackSummary.from_list(kept)
        if node is summary:
            for frame in kept:
                if frame.filename in _documents:
                    where = frame
        node = node.__cause__ or (
            None if node.__suppress_context__ else node.__context__
        )
    text = "".join(summary.format())
    if isinstance(error, SyntaxError) and error.filename in _documents:
        return (text, error.filename, error.lineno or 1, error.offset or 1,
                error.end_lineno or error.lineno or 1,
                error.end_offset or 0)
    if where is None:
        return (text, None, 0, 0, 0, 0)
    return (text, where.filename, where.lineno or 1,
            (where.colno or 0) + 1,
            where.end_lineno or where.lineno or 1,
            (where.end_colno or 0) + 1)


def _report(thread_id, error):
    text, filename, line, column, end_line, end_column = format_error(error)
    summary = traceback.format_exception_only(error)[-1].strip()
    host.failed(thread_id, text, summary, filename, line, column, end_line,
                end_column)


# the project's documents ##################################################

def register_source(filename, source):
    """Make the source known to tracebacks."""
    _documents[filename] = source
    linecache.cache[filename] = (
        len(source), None, source.splitlines(True), filename
    )


def compile_documents(documents):
    """documents: [(file name, source)]. Answers [] or, for the first
    document that does not compile, the error as format_error() gives it."""
    for known in list(_documents):
        # (the files of the project stay known: sync_files registers them)
        if not known.startswith(PROJECT_DIR + "/"):
            del _documents[known]
    for filename, source in documents:
        register_source(filename, source)
    for filename, source in documents:
        try:
            compile(source, filename, "exec")
        except SyntaxError as error:
            return [format_error(error)]
    return []


_run_hooks = []


def on_new_run(hook):
    """Modules that keep state per program (turtle: the screen and its
    turtles) are told when a new one starts."""
    if hook not in _run_hooks:
        _run_hooks.append(hook)


def new_namespace():
    """A fresh global namespace for a run, with the Snap! API in it."""
    global namespace, _prelude, _early, _preparing
    import snap
    _prelude = None
    _early = None
    _preparing = None
    _handlers.clear()
    _stores.clear()
    _watched.clear()
    for hook in _run_hooks:
        hook()
    namespace = {"__name__": "__main__", "__builtins__": builtins}
    for name in snap.__all__:
        namespace[name] = getattr(snap, name)
    return namespace


def run_documents(documents):
    """The main thread of a run: execute the documents in order, each as
    its own "file", all in the same namespace. `documents` is a list of
    (file name, source, receiver) - the sprite the code belongs to."""
    for filename, source, receiver in documents:
        host.setReceiver(receiver)
        code = compile(source, filename, "exec")
        exec(code, namespace)


def forget_handlers():
    """A program that was stopped does not listen any more."""
    _handlers.clear()


def handlers():
    return _handlers


# helpers for bridge.js ####################################################

def make_list(items):
    """A Python list from a JavaScript array of already converted values."""
    return list(items)


def wrap_ring(context):
    """A Snap! ring as a Python function."""
    def ring(*args):
        return host.callRing(context, args)
    ring.__name__ = "ring"
    return ring


# two environments ###########################################################
#
# Python's variables and Snap!'s are two sets (docs/python/DECISIONS.md,
# D15): the namespace of the program, the locals of its functions and what
# Python keeps per sprite (my.x) on this side - global, sprite and script
# variables on Snap!'s. Nothing keeps the two equal.

_stores = {}      # sprite key (bridge.keyOf) -> {name: value}: my.<name>


def store(key=None):
    """What Python keeps for a sprite (the current one): its my.<name>."""
    if key is None:
        key = host.receiverKey()
    found = _stores.get(key)
    if found is None:
        found = _stores[key] = {}
    return found


def copy_store(origin, clone):
    """A clone starts with a copy of what its parent has."""
    if origin in _stores:
        _stores[clone] = dict(_stores[origin])


# Watchers (show_variable): a Python variable shown on the stage. bridge.js
# asks once per frame what has changed.

_watched = {}     # label -> [sprite key or None, name, value seen, copy]
_UNSET = object()
_PLAIN = (int, float, str, bool, type(None))


def watch(label, key, name):
    _watched[label] = [key, name, _UNSET, None]


def watch_changes():
    """[label, value, label, value ...] for the watched variables that are
    not what they were at the last call. (A list that was changed in place
    counts, up to a size that is cheap to compare every frame.)"""
    changed = []
    for label, entry in _watched.items():
        key, name, seen, copy = entry
        if key is None:
            value = namespace.get(name, "") if namespace is not None else ""
        else:
            value = _stores.get(key, {}).get(name, "")
        if type(value) in _PLAIN:
            same = type(seen) is type(value) and seen == value
            copy = None
        elif isinstance(value, list) and len(value) <= 2000:
            same = value is seen and value == copy
            copy = None if same else list(value)
        else:
            same = value is seen
            copy = None
        if not same:
            entry[2] = value
            if copy is not None:
                entry[3] = copy
            changed.append(label)
            changed.append(value)
    return changed


# code run from a block #####################################################

class _BlockEnv(dict):
    """The globals of Python code that is handed values by name - by a
    "python" block of libraries/python.xml ("with name = value") or by
    snap.python(code, name=value). The names it was handed come first, for
    this piece of code only (and for the functions it defines); then the
    namespace of the program. Whatever the code assigns is assigned in the
    namespace, where the next piece of code finds it.

    The code does not see Snap!'s variables: what it is to know of them
    is handed over."""

    def __init__(self, given):
        super().__init__()
        self._given = given
        dict.__setitem__(self, "__builtins__", builtins)
        dict.__setitem__(self, "__name__", "__main__")

    def __getitem__(self, name):
        if name in self._given:
            return self._given[name]
        try:
            return namespace[name]
        except KeyError:
            return dict.__getitem__(self, name)

    def __setitem__(self, name, value):
        # (a name that the code assigns at its own level was never among
        # the given ones, see run_code(); this is for exec() inside it)
        self._given.pop(name, None)
        namespace[name] = value

    def __delitem__(self, name):
        if self._given.pop(name, _UNSET) is _UNSET:
            del namespace[name]

    def __contains__(self, name):
        return name in self._given or name in namespace

    def get(self, name, default=None):
        try:
            return self[name]
        except KeyError:
            return default


def run_code(kind, code, inputs, filename="<python>"):
    """Run code (kind "exec") or answer the value of an expression (kind
    "eval") in the namespace of the program, with `inputs` - {name: value}
    - handed to it:

    * a name the code only reads is the code's own for as long as it runs:
      it sees the value in place of Python's variable of that name;
    * a name the code assigns is Python's variable of that name: it is set
      to the value first, the code then sets it anew - or does not get to
      it, and the value stays. Either way reading the variable afterwards
      tells what the code made of it;
    * "my.x" is the current sprite's my.x, in the same way."""
    ensure_namespace()
    register_source(filename, code)
    given = {}
    mine = {}
    for name, value in inputs.items():
        name = str(name).strip()
        if name.startswith("my.") and name[3:].isidentifier():
            mine[name[3:]] = value
        elif name.isidentifier() and not keyword.iskeyword(name):
            given[name] = value
        elif name:
            raise SnapError(f"{name!r} is not a name that Python can use")
    shared = {}
    if given and kind == "exec":
        from _snapparse import assigned_names
        for name in assigned_names(code):
            if name in given:
                shared[name] = given.pop(name)
        namespace.update(shared)
    own = store() if mine else None
    if mine:
        own.update(mine)
    env = _BlockEnv(given) if given else namespace
    try:
        if kind == "eval":
            return eval(compile(code.strip(), filename, "eval"), env)
        exec(compile(code, filename, "exec"), env)
        return None
    finally:
        # a name that the code deleted (del, "except ... as") is what it
        # was handed again: what is read back is never missing
        for name, value in shared.items():
            namespace.setdefault(name, value)
        for name, value in mine.items():
            own.setdefault(name, value)


_prelude = None    # the Python of the Global document that the namespace has
_early = None      # the imports of the other documents that it has (JSON)
_preparing = None  # the thread that is at work on one of the two


def _being_prepared():
    # by a thread other than this one, that will get on with it: one that
    # was stopped, or dropped by the scheduler, is not waited for
    thread = _preparing
    return (thread is not None and thread is not _current
            and thread.epoch == _epoch and bool(host.isAlive(thread.id)))


def ensure_namespace(prelude=None, early=None):
    """Code may be run from a block before any program was run: then the
    namespace is made here. `prelude` is the Python code of the Global
    document that has no blocks (import, class ...): the namespace that
    blocks run their code in has run it - once, and again when it
    changes. `early` is the code of the "python" blocks that green flag
    scripts begin with, as a JSON list (see _import_early).

    One thread at a time: the blocks of several scripts get here in the
    same frame, and the thread that runs the Global document can be
    suspended in the middle of it. The others wait for it, rather than
    run the document a second time."""
    global _prelude, _early, _preparing
    if namespace is None:
        new_namespace()
    thread = _current
    while thread is not None and can_run_sync() and _being_prepared():
        suspend("frame")
    if ((prelude is not None and prelude != _prelude) or
            (early is not None and early != _early)):
        _preparing = thread
        try:
            if prelude is not None and prelude != _prelude:
                if prelude.strip():
                    register_source("Global", prelude)
                    exec(compile(prelude, "Global", "exec"), namespace)
                _prelude = prelude
            if early is not None and early != _early:
                _import_early(early)
                _early = early
        finally:
            if _preparing is thread:
                _preparing = None
    return namespace


def _import_early(early):
    """In Python the imports at the top of a document have happened when
    one of its functions runs. The blocks they became are run when their
    script gets to them - and the scripts of a green flag start together,
    so the script that needs a module may be first. Of the pieces of code
    that green flag scripts begin with, the ones that only import are
    therefore run before any block's code. (An import that fails here is
    left to its block: it runs again in its place, and says so there.)"""
    import ast
    import json
    try:
        pieces = json.loads(early)
    except ValueError:
        return
    for code in pieces:
        try:
            tree = ast.parse(code)
        except SyntaxError:
            continue
        if not tree.body or not all(
                isinstance(node, (ast.Import, ast.ImportFrom))
                for node in tree.body):
            continue
        try:
            exec(compile(tree, "<block>", "exec"), namespace)
        except Exception:
            pass


def has_run(prelude):
    """A program was started: its Global document is run as a whole."""
    global _prelude
    _prelude = prelude


def read_name(name, prelude, state):
    """The value of a Python variable (or my.<name>), at once, for a block
    that reads back what Python code left: set n to (python value <n>).
    The outcome goes into the JavaScript object `state` (value / error).
    Answers False if the namespace is not ready to be read just like that
    (the Global document's Python has yet to run in it)."""
    if namespace is None or prelude != _prelude:
        return False
    try:
        if name.startswith("my."):
            value = getattr(namespace["my"], name[3:])
        elif name in namespace:
            value = namespace[name]
        elif hasattr(builtins, name):
            value = getattr(builtins, name)
        else:
            raise NameError(f"name {name!r} is not defined", name=name)
        if isinstance(value, Iterator):
            return False          # a thread's work: see _crossing()
        state.value = _crossing(value)
    except Exception as error:
        state.error = _summary(error, name, "<block>")
    return True


_LISTED = (Iterator, KeysView, ValuesView, ItemsView)


def _crossing(value):
    """What a block answers crosses into Snap! as a value, and Snap! has
    lists: an iterator - what zip(), enumerate(), map() or a generator
    answer - crosses as the list of what it yields, and so do the keys,
    values and items of a dictionary. (An iterator is used up, as a loop
    over it would leave it. This runs in the block's thread: a generator
    may wait, and one that never ends can be stopped.)"""
    if isinstance(value, _LISTED):
        return list(value)
    return value


def list_of(value):
    """The same for a value that crosses as the input of a block
    (bridge.toSnap): the list, or None if it is nothing of the kind."""
    return list(value) if isinstance(value, _LISTED) else None


def _snapshot(value):
    if any(isinstance(item, list) for item in value):
        import copy
        return copy.deepcopy(value)
    return list(value)


def _summary(error, code, filename):
    """What Python says, short enough for the bubble Snap! shows at the
    block: the error itself and, if it is not obvious, where."""
    where = format_error(error)
    summary = traceback.format_exception_only(error)[-1].strip()
    if where[1] == filename:
        if "\n" in code.strip():
            summary += f" (line {where[2]})"
    elif where[1]:
        summary += f" ({where[1]}, line {where[2]})"
    name = getattr(error, "name", None)
    if (isinstance(error, NameError) and isinstance(name, str)
            and host.isSnapVariable(name)):
        # the one error that separate variables bring with them
        summary += (f" - Snap! has a variable {name}, Python does not: each"
                    f" keeps its own. Hand it over (with {name} = ...), or"
                    " pass it to the function")
    return summary


def run_block(kind, code, pairs, state, prelude=None, early=None):
    """Run the code of a "python" block for Snap!'s evaluator. `pairs` is
    what the block was handed: a JavaScript array name, value, name, value
    ... (values already converted). The outcome goes into the JavaScript
    object `state` that the block's primitive waits on: value / error, and
    `changed` - the positions of the lists the code changed in place, for
    Snap! to change its own."""
    filename = "<block>"
    try:
        ensure_namespace(prelude, early)
        items = list(pairs)
        names, values = items[0::2], items[1::2]
        before = [_snapshot(value) if isinstance(value, list) else None
                  for value in values]
        try:
            value = run_code(kind, code, dict(zip(names, values)), filename)
            if kind == "eval":
                state.value = _crossing(value)
        finally:
            changed = [index for index, value in enumerate(values)
                       if before[index] is not None
                       and value != before[index]]
            if changed:
                state.changed = to_js(changed)
    except StopScript:
        raise
    except Exception as error:
        state.error = _summary(error, code, filename)


# the files of the project ##################################################

PROJECT_DIR = "/project"


def sync_files(files):
    """files: [(name, text)] - the files of the project. They are written
    to the folder the program runs in, which is first on sys.path: a
    program can import them and open() them. Modules imported from there
    by an earlier run are forgotten, so that an edited file is read anew."""
    import importlib
    import os
    os.makedirs(PROJECT_DIR, exist_ok=True)
    wanted = {name for name, _text in files}
    for name in os.listdir(PROJECT_DIR):
        path = os.path.join(PROJECT_DIR, name)
        if name not in wanted and os.path.isfile(path):
            os.remove(path)
    for name, text in files:
        path = os.path.join(PROJECT_DIR, name)
        with open(path, "w", encoding="utf-8", newline="") as file:
            file.write(text)
        if name.endswith(".py"):
            register_source(path, text)
    if PROJECT_DIR not in sys.path:
        sys.path.insert(0, PROJECT_DIR)
    os.chdir(PROJECT_DIR)
    for name, module in list(sys.modules.items()):
        origin = getattr(module, "__file__", None) or ""
        if origin.startswith(PROJECT_DIR + "/"):
            del sys.modules[name]
    importlib.invalidate_caches()
    linecache.checkcache()


def read_files(limit=500_000):
    """What is in the program's folder now: [(name, text)] of the files
    that are text (and not huge) - a program may have written some."""
    import os
    found = []
    if not os.path.isdir(PROJECT_DIR):
        return found
    for name in sorted(os.listdir(PROJECT_DIR)):
        path = os.path.join(PROJECT_DIR, name)
        if not os.path.isfile(path) or os.path.getsize(path) > limit:
            continue
        try:
            with open(path, encoding="utf-8", newline="") as file:
                found.append((name, file.read()))
        except (UnicodeDecodeError, OSError):
            pass
    return found


# the interactive console ###################################################

_console = codeop.CommandCompiler()
CONSOLE = "<console>"


def console_check(source):
    """What was entered at the prompt: ("run", mode) for something that can
    be run, ("incomplete",) for a statement that needs more lines, or
    ("error", traceback, summary) - by the rules of Python's own REPL."""
    register_source(CONSOLE, source)
    try:
        code = _console(source, CONSOLE, "single")
    except SyntaxError as error:
        if "multiple statements" in str(error.msg):
            # several statements at once (pasted): run them as a script
            try:
                compile(source, CONSOLE, "exec")
                return ("run", "exec")
            except SyntaxError as second:
                error = second
        # (as the REPL shows it: the place and the message, no traceback)
        lines = traceback.format_exception_only(error)
        return ("error", "".join(lines), lines[-1].strip())
    except (OverflowError, ValueError) as error:
        summary = f"{type(error).__name__}: {error}"
        return ("error", summary + "\n", summary)
    return ("incomplete",) if code is None else ("run", "single")


def console_run(source, mode, prelude=None):
    """A thread: run what was entered at the prompt, in the namespace of
    the program (if no program made one, in one that has run the Python
    of the Global document: its imports and classes are there). The value
    of an expression is shown (see _displayhook)."""
    ensure_namespace(prelude)
    register_source(CONSOLE, source)
    if mode == "single":
        code = _console(source, CONSOLE, "single")
    else:
        code = compile(source, CONSOLE, "exec")
    exec(code, namespace)


def _displayhook(value):
    """What the REPL does with the value of an expression: show its repr,
    keep it in _."""
    if value is None:
        return
    if namespace is not None:
        namespace["_"] = value
    sys.stdout.write(repr(value) + "\n")


def imports_of(source):
    """The modules the code imports, by their top-level names (nothing if
    it does not compile) - runtime.js loads the installed packages among
    them before the code runs."""
    from pyodide.code import find_imports
    try:
        return find_imports(source)
    except Exception:
        return []


def install(js_host):
    """Called once by runtime.js after the files are in place."""
    global host
    host = js_host
    # plt.show() paints onto the stage (py/snap_backend.py)
    os.environ.setdefault("MPLBACKEND", "module://snap_backend")
    # The Matplotlib that comes with this Pyodide warns that "the width
    # parameter as float was deprecated" wherever its own code hands an
    # int to its font module (FT2Image(3, 4) does it): nothing a program
    # could do anything about, and four lines of it for a plot with a
    # logarithmic axis.
    warnings.filterwarnings(
        "ignore", category=DeprecationWarning,
        message=r"The \w+ parameter as float was deprecated in Matplotlib")
    sys.stdout = _Stream("out")
    sys.stderr = _Stream("err")
    sys.displayhook = _displayhook
    builtins.input = _input
    signal.signal(signal.SIGINT, _on_signal)
    try:
        _monitoring.use_tool_id(_TOOL, "snap")
    except ValueError:
        pass                      # already ours
    _monitoring.register_callback(_TOOL, _monitoring.events.JUMP, _on_jump)
    _monitoring.set_events(_TOOL, 0)
