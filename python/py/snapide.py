"""snapide - the program runner behind Snap! + Python.

This module runs inside CPython (Pyodide) in a web worker. It owns

* running project files and reporting errors the way CPython does,
* the interactive console,
* blocking calls to the page (input(), stage reporters, frame waits),
* tasks: several pieces of Python running interleaved, like Snap! scripts,
* turning source text into a JSON syntax tree for the blocks translator.

The page talks to it through python/worker.js; nothing here is meant to be
imported by user programs (they use ``snap`` and ``turtle``).
"""

import ast
import builtins
import codeop
import importlib
import importlib.machinery
import io
import json
import linecache
import os
import sys
import time
import tokenize
import traceback

try:
    from pyodide.ffi import can_run_sync, run_sync, create_proxy
except ImportError:  # running under plain CPython (unit tests of parse())
    def can_run_sync():
        return False

    def run_sync(awaitable):
        raise RuntimeError("not running in the browser")

    def create_proxy(obj):
        return obj

PROJECT_DIR = "/project"
FRAME_SECONDS = 1 / 60

host = None  # the JavaScript side (python/worker.js), set by attach()


class _State:
    generation = 0      # bumped by stop(): tasks of older generations die
    run_id = None       # id of the run in progress, None when idle
    namespace = None    # globals of the last / current run, used by the REPL
    active = 0          # number of tasks that have not finished
    failed = None       # first error of the current run (dict) or None
    handlers = []       # event handlers registered by the current run
    sprite = None       # the sprite the running task acts on (task-local)
    default_sprite = None
    warp = 0            # depth of ``with warp():`` (task-local)
    dirty = False       # the stage changed since the last frame wait
    ops = []            # stage operations not yet posted
    last_sync = 0.0     # time of the last frame wait
    out_chars = 0       # characters written since the last frame wait
    listening = False


state = _State()


class SnapError(RuntimeError):
    """An error reported by Snap! while running a block for Python."""


# ---------------------------------------------------------------------------
# talking to the page
# ---------------------------------------------------------------------------

def attach(js_host):
    global host
    host = js_host
    sys.stdout = _Stream("stdout")
    sys.stderr = _Stream("stderr")
    sys.stdin = _Stdin()
    builtins.input = _input
    builtins.__snap_frame__ = frame
    time.sleep = sleep
    os.makedirs(PROJECT_DIR, exist_ok=True)
    os.chdir(PROJECT_DIR)
    if PROJECT_DIR not in sys.path:
        sys.path.insert(0, PROJECT_DIR)
    sys.path_hooks.insert(0, importlib.machinery.FileFinder.path_hook(
        (_ProjectLoader, importlib.machinery.SOURCE_SUFFIXES)
    ))
    sys.path_importer_cache.clear()
    sys.displayhook = _displayhook


def post(kind, **fields):
    fields["type"] = kind
    host.post(json.dumps(fields, default=str))


def flush():
    """Send buffered stage operations and partial output to the page."""
    if state.ops:
        ops, state.ops = state.ops, []
        host.post(json.dumps({"type": "ops", "ops": ops}, default=_plain))
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, _Stream):
            stream.flush()


def _plain(value):
    # last-resort JSON conversion for values sent to the stage
    if isinstance(value, (set, frozenset, tuple, range)):
        return list(value)
    return str(value)


def blocking(promise):
    """Wait for a JavaScript promise. Other tasks run meanwhile, so the
    task-local state is saved and restored around the wait."""
    generation = state.generation
    sprite, warp = state.sprite, state.warp
    try:
        result = run_sync(promise)
    finally:
        state.sprite, state.warp = sprite, warp
    if generation != state.generation:
        raise KeyboardInterrupt("stopped")
    return result


def request(kind, **payload):
    """Ask the page for something and wait for the answer."""
    flush()
    if not can_run_sync():
        raise RuntimeError(
            "this needs a browser that supports WebAssembly stack switching "
            "(JSPI), for example a current Chrome, Edge or Firefox"
        )
    reply = json.loads(blocking(host.request(kind, json.dumps(
        payload, default=_plain
    ))))
    if "error" in reply:
        raise SnapError(reply["error"])
    return reply.get("value")


def op(*operation):
    """Queue a stage operation that needs no answer."""
    state.ops.append(operation)
    state.dirty = True
    if len(state.ops) >= 256:
        throttle()


def throttle():
    """Flush, and do not get more than a frame ahead of the page."""
    flush()
    now = time.monotonic()
    if now - state.last_sync >= FRAME_SECONDS:
        _wait_frame()


def _wait_frame():
    flush()
    state.dirty = False
    state.out_chars = 0
    if can_run_sync():
        blocking(host.frame())
    else:
        _real_sleep(FRAME_SECONDS)
    state.last_sync = time.monotonic()


def frame():
    """Called at the start of every loop iteration in project files: if the
    stage changed, let it be drawn before going on - one iteration per
    frame, like Snap!. Does nothing inside ``with warp():``."""
    if state.dirty and not state.warp:
        _wait_frame()
    elif state.warp and state.dirty and \
            time.monotonic() - state.last_sync > 0.25:
        _wait_frame()  # even warped scripts show progress now and then


_real_sleep = time.sleep


def sleep(seconds):
    """time.sleep() that keeps the page and the other tasks alive."""
    flush()
    state.dirty = False
    if can_run_sync():
        blocking(host.sleep(float(seconds) * 1000))
        state.last_sync = time.monotonic()
    else:
        _real_sleep(seconds)


# ---------------------------------------------------------------------------
# standard streams
# ---------------------------------------------------------------------------

class _Stream(io.TextIOBase):
    def __init__(self, kind):
        self.kind = kind
        self.parts = []

    def writable(self):
        return True

    def isatty(self):
        return True

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str, not " +
                            type(text).__name__)
        if not text:
            return 0
        self.parts.append(text)
        state.out_chars += len(text)
        if "\n" in text:
            self.flush()
            if state.out_chars > 20000:
                # a flood of output: let the page catch up
                state.dirty = True
                throttle()
        return len(text)

    def flush(self):
        if self.parts:
            text, self.parts = "".join(self.parts), []
            host.post(json.dumps({"type": self.kind, "text": text}))


class _Stdin(io.TextIOBase):
    def readable(self):
        return True

    def readline(self, size=-1):
        return _input() + "\n"

    def read(self, size=-1):
        return self.readline()


def _input(prompt=""):
    return request("input", prompt=str(prompt))


def _displayhook(value):
    if value is None:
        return
    builtins._ = value
    flush()
    host.post(json.dumps({"type": "result", "text": repr(value) + "\n"}))


# ---------------------------------------------------------------------------
# loop instrumentation (Snap!-like timing, see plan 3)
# ---------------------------------------------------------------------------

class _FrameLoops(ast.NodeTransformer):
    def _instrument(self, node):
        self.generic_visit(node)
        call = ast.Expr(ast.Call(
            ast.Name("__snap_frame__", ast.Load()), [], []
        ))
        ast.copy_location(call, node)
        ast.fix_missing_locations(call)
        node.body.insert(0, call)
        return node

    visit_While = _instrument
    visit_For = _instrument


def compile_project(source, filename):
    tree = ast.parse(source, filename)
    tree = _FrameLoops().visit(tree)
    return compile(tree, filename, "exec")


class _ProjectLoader(importlib.machinery.SourceFileLoader):
    """Imports of project files get the same loop instrumentation."""

    def source_to_code(self, data, path, *, _optimize=-1):
        if str(path).startswith(PROJECT_DIR + "/"):
            return compile_project(data, path)
        return super().source_to_code(data, path, _optimize=_optimize)


# ---------------------------------------------------------------------------
# errors
# ---------------------------------------------------------------------------

def _is_user_file(filename):
    return (
        filename.startswith(PROJECT_DIR + "/")
        or filename == "<console>"
        or filename.startswith("<python block")
        or (not os.path.isabs(filename) and not filename.startswith("<"))
    )


def describe_error(exc):
    """Format an exception the way CPython would, minus the runner's own
    frames, and locate it in the user's files."""
    tb = exc.__traceback__
    while tb is not None and not _is_user_file(tb.tb_frame.f_code.co_filename):
        tb = tb.tb_next
    text = "".join(traceback.format_exception(type(exc), exc, tb))
    text = text.replace(PROJECT_DIR + "/", "")
    info = {
        "name": type(exc).__name__,
        "message": str(exc),
        "traceback": text,
        "file": None,
        "line": None,
    }
    if isinstance(exc, SyntaxError) and exc.filename:
        info["file"] = exc.filename.replace(PROJECT_DIR + "/", "")
        info["line"] = exc.lineno
        info["column"] = exc.offset
        info["endLine"] = exc.end_lineno
        info["endColumn"] = exc.end_offset
        info["message"] = exc.msg
    else:
        last = None
        while tb is not None:
            if _is_user_file(tb.tb_frame.f_code.co_filename):
                last = tb
            tb = tb.tb_next
        if last is not None:
            info["file"] = last.tb_frame.f_code.co_filename.replace(
                PROJECT_DIR + "/", "")
            info["line"] = last.tb_lineno
    return info


def report_error(exc):
    info = describe_error(exc)
    flush()
    sys.stderr.write(info["traceback"])
    sys.stderr.flush()
    if state.failed is None:
        state.failed = info
    post("error", error=info, run=state.run_id)


# ---------------------------------------------------------------------------
# tasks
# ---------------------------------------------------------------------------

def spawn(function, *args, sprite=None):
    """Start ``function`` as a task: it runs interleaved with the caller,
    switching whenever one of them waits (frame, sleep, timed block...)."""
    saved = state.sprite, state.warp
    state.active += 1
    try:
        host.spawn(create_proxy(
            lambda: _task(function, args, sprite or saved[0])
        ))
    finally:
        state.sprite, state.warp = saved


def _task(function, args, sprite):
    generation = state.generation
    state.sprite = sprite
    state.warp = 0
    try:
        function(*args)
    except KeyboardInterrupt as exc:
        if generation == state.generation:
            report_error(exc)
    except SystemExit:
        pass
    except BaseException as exc:  # noqa: BLE001 - report everything
        if generation == state.generation:
            report_error(exc)
    finally:
        if generation == state.generation:
            flush()
            state.active -= 1
            _check_finished()


def _check_finished():
    if state.run_id is None or state.active > 0:
        return
    # only events that come from outside can still start something
    waiting = [h for h in state.handlers
               if h["event"] in ("key", "interaction")]
    if waiting and state.failed is None:
        if not state.listening:
            state.listening = True
            post("listening", run=state.run_id,
                 events=sorted({h["event"] for h in waiting}))
        return
    run_id, state.run_id = state.run_id, None
    state.listening = False
    post("done", run=run_id, error=state.failed)


def stop():
    """Abandon every task. Tasks that are waiting get a KeyboardInterrupt
    when the page answers their pending request."""
    state.generation += 1
    state.ops = []
    state.active = 0
    state.handlers = []
    state.listening = False
    state.warp = 0
    state.run_id = None


# ---------------------------------------------------------------------------
# running programs
# ---------------------------------------------------------------------------

def write_files(files_json):
    """Mirror the project's files into the worker's file system."""
    files = json.loads(files_json)
    for name in os.listdir(PROJECT_DIR):
        path = os.path.join(PROJECT_DIR, name)
        if os.path.isfile(path) and name.endswith(".py") and name not in files:
            os.remove(path)
    for name, text in files.items():
        path = os.path.join(PROJECT_DIR, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(text)
    importlib.invalidate_caches()
    linecache.clearcache()


def _forget_project_modules():
    for name, module in list(sys.modules.items()):
        origin = getattr(module, "__file__", None) or ""
        if origin.startswith(PROJECT_DIR + "/"):
            del sys.modules[name]


def run(run_id, options_json):
    """Run a program. ``options``:

    main      file to run as __main__
    sprite    name of the sprite that sprite commands act on
    also      [[file, sprite], ...] files of other sprites, loaded first so
              that their event handlers take part (like the green flag)
    """
    options = json.loads(options_json)
    stop()
    state.run_id = run_id
    state.failed = None
    state.dirty = False
    state.out_chars = 0
    state.last_sync = time.monotonic()
    state.default_sprite = options.get("sprite")
    _forget_project_modules()
    _shared.clear()
    namespace = {"__name__": "__main__", "__builtins__": builtins}
    state.namespace = namespace
    parts = [tuple(pair) for pair in options.get("also", [])]
    parts.append((options["main"], options.get("sprite")))
    state.active += 1
    _task(_run_main, (parts, namespace), options.get("sprite"))


def _run_main(parts, namespace):
    for filename, sprite in parts:
        state.sprite = sprite
        namespace["__file__"] = filename
        with open(os.path.join(PROJECT_DIR, filename), encoding="utf-8") as f:
            source = f.read()
        code = compile_project(source, filename)
        exec(code, namespace)
    fire("flag")


def fire(event, argument=None, sprite=None):
    """Start the handlers registered for an event."""
    for handler in list(state.handlers):
        if handler["event"] != event:
            continue
        wanted = handler["argument"]
        if wanted is not None and argument is not None and \
                wanted not in ("any key", "any message", "any") and \
                str(wanted) != str(argument):
            continue
        if sprite is not None and handler["sprite"] not in (None, sprite):
            continue
        args = ()
        if handler["wants_argument"]:
            args = (argument,)
        spawn(handler["function"], *args, sprite=handler["sprite"])


def dispatch(event, payload_json):
    """An event arrived from the stage."""
    if state.run_id is None:
        return
    payload = json.loads(payload_json)
    fire(event, payload.get("argument"), payload.get("sprite"))
    flush()


def register(event, argument, function, wants_argument=False):
    state.handlers.append({
        "event": event,
        "argument": argument,
        "function": function,
        "sprite": state.sprite,
        "wants_argument": wants_argument,
    })
    if event in ("key", "interaction"):
        post("subscribe", event=event, argument=argument)


# ---------------------------------------------------------------------------
# the interactive console
# ---------------------------------------------------------------------------

_compile_command = codeop.CommandCompiler()
_repl_lines = []


def repl(request_id, line):
    """Feed one line to the interactive console."""
    _repl_lines.append(line)
    source = "\n".join(_repl_lines)
    more = False
    try:
        code = _compile_command(source, "<console>", "single")
    except (OverflowError, SyntaxError, ValueError) as exc:
        _repl_lines.clear()
        info = describe_error(exc)
        sys.stderr.write(info["traceback"])
        code = None
    else:
        if code is None:
            more = True
        else:
            _repl_lines.clear()
            linecache.cache["<console>"] = (
                len(source), None, source.splitlines(True), "<console>"
            )
            if state.namespace is None:
                state.namespace = {"__name__": "__main__",
                                   "__builtins__": builtins}
            _repl_exec(code)
    flush()
    post("repl-done", id=request_id, more=more)


_shared = {}  # Snap! variable name -> the value both sides last agreed on


def _new_namespace():
    return {"__name__": "__main__", "__builtins__": builtins}


def _block_namespace():
    """Python code blocks see what a translated file's header imports."""
    if state.namespace is None:
        state.namespace = _new_namespace()
    if "__snap_block_ready__" not in state.namespace:
        exec(
            "from snap import *\nimport math, random, time\n"
            "from functools import reduce\n__snap_block_ready__ = True\n",
            state.namespace,
        )
    return state.namespace


def _repl_exec(code):
    generation = state.generation
    saved = state.sprite, state.warp
    state.sprite = state.default_sprite
    state.warp = 0
    try:
        exec(code, state.namespace)
    except SystemExit:
        pass
    except KeyboardInterrupt:
        if generation == state.generation:
            sys.stderr.write("KeyboardInterrupt\n")
    except BaseException as exc:  # noqa: BLE001
        if generation == state.generation:
            sys.stderr.write(describe_error(exc)["traceback"])
    finally:
        state.sprite, state.warp = saved


def evaluate(request_id, code, mode, sprite, variables_json=None):
    """Run Python on behalf of a Snap! "Python code" block. The Snap!
    variables visible to the block are copied in before and read back
    afterwards, so the two worlds share them."""
    generation = state.generation
    saved = state.sprite, state.warp
    state.sprite = sprite or state.default_sprite
    state.warp = 0
    namespace = _block_namespace()
    variables = json.loads(variables_json) if variables_json else {}
    for name, value in variables.items():
        # copy a Snap! variable in only when Snap! changed it: a script
        # variable that Python uses for an object (which cannot be stored
        # in Snap!) must not be overwritten by its stale Snap! value
        if name not in _shared or _shared[name] != value:
            namespace[name] = value
            _shared[name] = value
    reply = {}
    try:
        filename = "<python block>"
        linecache.cache[filename] = (
            len(code), None, code.splitlines(True), filename
        )
        if mode == "eval":
            reply["value"] = eval(
                compile(code, filename, "eval"), state.namespace
            )
        else:
            exec(compile_project(code, filename), state.namespace)
    except BaseException as exc:  # noqa: BLE001
        if generation != state.generation:
            return
        info = describe_error(exc)
        sys.stderr.write(info["traceback"])
        reply["error"] = info["name"] + ": " + info["message"]
    finally:
        state.sprite, state.warp = saved
    changed = {}
    for name, before in variables.items():
        after = namespace.get(name)
        if _is_plain(after) and (type(after) is not type(before)
                                 or after != before):
            changed[name] = after
            _shared[name] = after
    reply["variables"] = changed
    flush()
    post("evaluated", id=request_id, **_jsonable(reply))


def _is_plain(value, depth=0):
    if isinstance(value, (str, int, float, bool)) or value is None:
        return True
    if isinstance(value, (list, tuple)) and depth < 20:
        return all(_is_plain(item, depth + 1) for item in value)
    return False


def _jsonable(reply):
    try:
        json.dumps(reply, default=_plain)
        return json.loads(json.dumps(reply, default=_plain))
    except (TypeError, ValueError):
        return {"value": str(reply.get("value")), "variables": {}}


# ---------------------------------------------------------------------------
# parsing for the blocks translator
# ---------------------------------------------------------------------------

def parse(source, filename="<editor>"):
    """Return the syntax tree of ``source`` as JSON, or the syntax error.

    Every node is ``{"_type": "ClassName", ...fields}``; positions are
    1-based lines and 0-based *character* columns (CPython's are UTF-8
    byte offsets). Comments, which the ast module drops, are returned
    separately with their line numbers.
    """
    try:
        tree = ast.parse(source, filename)
    except SyntaxError as exc:
        return json.dumps({"error": {
            "name": type(exc).__name__,
            "message": exc.msg,
            "line": exc.lineno,
            "column": exc.offset,
            "endLine": exc.end_lineno,
            "endColumn": exc.end_offset,
        }})
    except (ValueError, RecursionError, MemoryError) as exc:
        return json.dumps({"error": {
            "name": type(exc).__name__, "message": str(exc), "line": 1,
        }})
    lines = source.split("\n")
    encoded = [line.encode("utf-8") for line in lines]

    def column(line, offset):
        if line is None or offset is None or line > len(encoded):
            return offset
        return len(encoded[line - 1][:offset].decode("utf-8", "replace"))

    def dump(node):
        if isinstance(node, ast.AST):
            result = {"_type": type(node).__name__}
            for field, value in ast.iter_fields(node):
                result[field] = dump(value)
            if hasattr(node, "lineno"):
                result["lineno"] = node.lineno
                result["col_offset"] = column(node.lineno, node.col_offset)
                end = getattr(node, "end_lineno", None)
                result["end_lineno"] = end
                result["end_col_offset"] = column(
                    end, getattr(node, "end_col_offset", None))
            return result
        if isinstance(node, list):
            return [dump(item) for item in node]
        if isinstance(node, bytes):
            return {"_type": "bytes", "repr": repr(node)}
        if isinstance(node, complex):
            return {"_type": "complex", "repr": repr(node)}
        if node is Ellipsis:
            return {"_type": "ellipsis"}
        if isinstance(node, float) and (node != node or node in (
                float("inf"), float("-inf"))):
            return {"_type": "float", "repr": repr(node)}
        if isinstance(node, int) and not isinstance(node, bool) and \
                abs(node) > 2 ** 53:
            return {"_type": "bigint", "repr": repr(node)}
        return node

    comments = []
    try:
        for token in tokenize.generate_tokens(io.StringIO(source).readline):
            if token.type == tokenize.COMMENT:
                row = token.start[0]
                comments.append({
                    "line": row,
                    "text": token.string[1:].strip(),
                    "own_line": lines[row - 1][:token.start[1]].strip() == "",
                })
    except (tokenize.TokenError, IndentationError):
        pass
    return json.dumps({"ast": dump(tree), "comments": comments})
