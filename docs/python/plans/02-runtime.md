# Step 2 — Runtime (Pyodide workers, `snap` and `turtle` modules)

**Status:** planned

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
