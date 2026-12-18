# Step 2 — Runtime (Pyodide workers, `snap` and `turtle` modules)

**Status:** implemented (see "Outcome" below)

## Workers

* `python/worker/runtime-worker.js` loads Pyodide (pinned version) and
  copies `python/py/runtime/*.py` into the virtual file system
  (`/home/pyodide/lib`), then answers messages:
  `run {files, main}`, `repl {line}`, `event {kind, …}`, `stop`.
* stdout/stderr are streamed line-buffered back to the page; uncaught
  exceptions are formatted by CPython's `traceback` with internal frames
  stripped, so users see exactly what `python3 file.py` would print.
* Stop: if `crossOriginIsolated`, `pyodide.setInterruptBuffer` → a real
  `KeyboardInterrupt`; otherwise the page terminates and restarts the
  worker (and says so).
* `input()` / `ask()`: a synchronous request to the page over a
  `SharedArrayBuffer` + `Atomics.wait` channel; the page shows an
  accessible input field in the console. Without cross-origin isolation
  `input()` raises a clear `RuntimeError` explaining why.
* `python/worker/language-worker.js` loads Pyodide + `snap_python` and
  answers `toBlocks` / `toText` requests (independent of a running program).

## Runtime modules (`python/py/runtime/`)

* `snap.py` — one function per mapped Snap! primitive (the vocabulary the
  transpiler emits) plus the event decorators. State (x, y, direction,
  pen, size, visibility, variables) is mirrored in Python so reporters are
  synchronous; commands post render messages. After the module finishes,
  `when_flag_clicked` handlers run (pressing *Run* = clicking the green
  flag); key / click / message handlers keep running while the program is
  "listening" until Stop.
* `turtle.py` — the standard turtle API on top of the same sprite model,
  converting from turtle's standard mode (0° = east, counter-clockwise)
  to Snap!'s (0° = north, clockwise); `mode("logo")` supported.
* `_bridge.py` — the message channel to the page (`post`, `request`).

## Page side

* `python/js/runtime-client.js` — worker lifecycle, message routing.
* `python/js/stage-renderer.js` — applies render commands to Snap! sprites
  (animated when `speed()` > 0), creates temporary sprites for extra
  turtles, forwards stage keys/clicks and Snap! broadcasts back as events.
* REPL: `pyodide.console.PyodideConsole` semantics (`>>>`/`...`, incomplete
  input, `_`, real tracebacks), sharing the same globals as the last run.

## Outcome

* Implemented as planned in `python/worker/` and `python/py/runtime/`;
  CPython-side tests in `python/tests/test_runtime.py`, browser tests in
  `tests/specs/92-python-runtime.spec.js`.
* **Module workers.** Pyodide 314 refuses classic workers, so both
  workers are ES modules (`new Worker(url, {type: 'module'})`) and import
  `pyodide.mjs`.
* **One loader, two workers.** `pyodide-loader.js` copies the Python
  sources into the virtual file system; the runtime worker loads the
  transpiler too, so `py_eval` & co. need no third worker.
* The REPL is `code.InteractiveConsole` (not `pyodide.console`): exactly
  CPython's prompt logic and messages, synchronous, and it shares the
  last program's namespace.
* Tracebacks: the runner's and `code.py`'s frames are stripped, so a
  traceback starts at the user's file like `python3 file.py`.
* `time.sleep` is replaced by an interruptible sleep (Atomics.wait in 50
  ms slices) so animations don't burn CPU and Stop is noticed.
* Program files shadow other modules (the project directory is first on
  `sys.path`, as for `python3 main.py`).
* Simple module globals are mirrored into the sprite's Snap! variables
  after a run, so variable watchers show Python's values.
* Not done: clones from Python, `turtle.undo`, per-turtle `clear()`.
