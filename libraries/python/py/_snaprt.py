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
import linecache
import signal
import sys
import time
import traceback

from pyodide.ffi import JsException, can_run_sync, run_sync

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


def _in_user_code(frame):
    while frame is not None:
        if frame.f_code is _SENTINEL:
            return True
        frame = frame.f_back
    return False


def run_thread(thread_id, function, *args):
    """Entry point of a green thread. Called from scheduler.js."""
    global _current
    thread = _Thread(thread_id)
    _threads[thread_id] = thread
    _current = thread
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
    suspend("frame")


def _on_signal(signum, frame):
    # scheduler.js reports SIGINT through Pyodide's interrupt buffer when
    # the running thread's time slice is over, and when a stop is wanted
    thread = _current
    if thread is None or thread.busy or not _in_user_code(frame):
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
    """input(): asks in the pane's console and waits for the answer."""
    prompt = "" if prompt is None else str(prompt)
    if _current is None or not can_run_sync():
        answer = host.promptBlocking(prompt)
        if answer is None:
            raise EOFError("input cancelled")
        return str(answer)
    sys.stdout.write(prompt)
    answer = suspend("promise", host.readLine(prompt))
    if answer is None:
        raise EOFError("input cancelled")
    return str(answer)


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
    global namespace
    import snap
    _handlers.clear()
    _mirror.clear()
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


# Global variables exist twice - in the project's namespace and in Snap! -
# and bridge.js keeps them equal once per frame. A variable has changed on
# the Python side if it now is another object than the one seen last time
# (or, for a list, has another length: appending does not rebind it).

# code run from a block #####################################################

class _BlockGlobals(dict):
    """The globals of Python code that a Snap! block runs (the "python"
    blocks of libraries/python.xml): the variables Snap! shows that block -
    script variables, parameters, global variables - come first, then the
    program's own namespace. Assigning to one of the former sets the Snap!
    variable; any other name lands in the namespace, where later blocks
    find it."""

    def __init__(self, scope, ids):
        super().__init__()
        self._scope = scope
        self._ids = ids
        self._lists = {}     # name -> (the list handed out, a copy of it)
        dict.__setitem__(self, "__builtins__", builtins)
        dict.__setitem__(self, "__name__", "__main__")

    def __getitem__(self, name):
        if name in self._ids:
            if name in self._lists:
                return self._lists[name][0]
            value = self._scope.get(name)
            if isinstance(value, list):
                # a Snap! list comes over as a copy: remember it, so that
                # what the code does to it (append, sort ...) can be done
                # to the Snap! list afterwards, see sync()
                self._lists[name] = (value, list(value))
            return value
        try:
            return namespace[name]
        except KeyError:
            return dict.__getitem__(self, name)

    def __setitem__(self, name, value):
        if name in self._ids:
            self._lists.pop(name, None)
            self._scope.set(name, value)
        else:
            namespace[name] = value

    def sync(self):
        """Lists that the code changed in place: change the Snap! lists."""
        for name, (value, before) in self._lists.items():
            if value != before:
                self._scope.update(name, value)
        self._lists.clear()

    def __delitem__(self, name):
        if name not in self._ids:      # a Snap! variable stays
            del namespace[name]

    def __contains__(self, name):
        return name in self._ids or name in namespace

    def get(self, name, default=None):
        try:
            return self[name]
        except KeyError:
            return default


def ensure_namespace():
    """Code may be run from a block before any program was run."""
    if namespace is None:
        new_namespace()
    return namespace


def run_block(kind, code, scope, state):
    """Run the code of a "python" block for Snap!'s evaluator. `scope` is
    the JavaScript view of the variables around the block (names(), get(),
    set()); the outcome goes into the JavaScript object `state` (value /
    error) that the block's primitive is waiting on."""
    ensure_namespace()
    filename = "<block>"
    register_source(filename, code)
    try:
        ids = frozenset(scope.names().to_py())
        env = _BlockGlobals(scope, ids)
        try:
            if kind == "eval":
                state.value = eval(
                    compile(code.strip(), filename, "eval"), env
                )
            else:
                exec(compile(code, filename, "exec"), env)
        finally:
            env.sync()
    except StopScript:
        raise
    except Exception as error:
        # what Python says, short enough for the bubble Snap! shows at the
        # block: the error itself and, if it is not obvious, where
        where = format_error(error)
        summary = traceback.format_exception_only(error)[-1].strip()
        if where[1] == filename:
            if "\n" in code.strip():
                summary += f" (line {where[2]})"
        elif where[1]:
            summary += f" ({where[1]}, line {where[2]})"
        state.error = summary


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


def console_run(source, mode):
    """A thread: run what was entered at the prompt, in the namespace of
    the program. The value of an expression is shown (see _displayhook)."""
    ensure_namespace()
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


def has_global(name):
    return namespace is not None and name in namespace


_mirror = {}


def _note(name, value):
    _mirror[name] = (value, len(value) if isinstance(value, list) else -1)


def global_changed(name):
    if namespace is None or name not in namespace:
        return False
    value = namespace[name]
    seen = _mirror.get(name)
    if seen is None:
        return True
    return value is not seen[0] or (
        isinstance(value, list) and len(value) != seen[1]
    )


def take_global(name):
    value = namespace[name]
    _note(name, value)
    return value


def set_global(name, value):
    if namespace is not None:
        namespace[name] = value
        _note(name, value)


def install(js_host):
    """Called once by runtime.js after the files are in place."""
    global host
    host = js_host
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
