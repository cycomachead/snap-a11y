# Plan 2 — Python runtime, console and files

## Deliverables

* `python/worker.js` — module worker hosting Pyodide.
* `python/runtime.js` — main-thread client (`run`, `stop`, `repl`,
  `parse`, `writeFiles`, events).
* `python/py/snapide.py` — runner inside CPython: executes files, formats
  tracebacks, REPL, AST → JSON.

## Behaviour

* **Run** writes every project file to the worker's file system
  (`/home/pyodide/project`), then executes the active file as
  `__main__`. Other files are importable modules, so multi-file projects
  work the way they do on disk.
* **Output** (`print`, `sys.stderr`) streams to the console as it is
  produced; stderr is styled and prefixed for non-visual users.
* **Errors** are CPython's own traceback, with the runner's frames
  removed. The line of the innermost user frame is marked in the editor
  and announced.
* **Stop** interrupts through a `SharedArrayBuffer` when the page is
  cross-origin isolated, otherwise terminates the worker and boots a new
  one in the background.
* **`input()`** opens an inline prompt in the console and blocks Python
  until answered (D3).
* **REPL**: the console's `>>>` line evaluates in the namespace of the
  last run (like IDLE's shell), supports multi-line statements via
  `codeop`, history with ↑/↓, and echoes results with `repr`.
* **Packages**: imports of packages that Pyodide distributes (numpy, …)
  are fetched on demand with `loadPackagesFromImports`.
* **Files**: open one or many `.py` files (button, drag & drop), new /
  rename / delete, download a file. Storage in the project is plan 5.

## Messages (worker protocol)

`{type, id?, ...}` both ways. Main → worker: `init`, `run`, `repl`,
`parse`, `event`, `reply`. Worker → main: `ready`, `stdout`, `stderr`,
`done`, `error`, `request` (blocking call, answered by `reply`), `op`
(stage command, plan 3).

## Status

Implemented: `python/worker.js`, `python/runtime.js`,
`python/py/snapide.py`.

Notes from implementation:

* Pyodide 314 only supports **module** workers; the worker imports
  `pyodide.mjs` dynamically from the configured URL.
* Stop is two-stage: a polite `stop` message (a waiting program unwinds
  at once), then after 500 ms `terminate()` and a fresh worker.
* Output is rendered once per animation frame and capped at 2000 lines;
  a program that floods stdout is throttled to the page's frame rate.
