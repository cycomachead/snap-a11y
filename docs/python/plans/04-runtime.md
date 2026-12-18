# Plan 04 — The Python runtime

*Status: planned.* Requirements touched: R4 (stdlib in the browser), R8
(real Python, real errors), R5 (prerequisite: the stage API), R1 (parsing
with CPython needs this), R10.

## Goal

*Run* in the pane executes the project's Python with CPython in the
browser. The generated code of step 3 drives the sprites exactly like the
blocks would: loops animate, scripts run side by side, the stop sign
stops, `print` goes to the console and an uncaught exception shows a real
Python traceback, marks the line and is announced.

## Deliverables

1. **`libraries/python/runtime.js`** — loading and running.
   * Lazy load of Pyodide (pinned; from `SnapPythonConfig.pyodideURL`) the
     first time something needs Python; progress in the status line.
   * `SnapPython.runtime.run()`: compile every document first (a
     `SyntaxError` anywhere aborts the run and is reported), execute the
     documents in order — Global, Stage, sprites — in one namespace, then
     start the green-flag handlers. `stop()`, `isRunning()`.
   * The language registers `run` / `stop`, so the pane shows its Run and
     Stop buttons (and `Ctrl+Enter` / `Ctrl+.`).
2. **`libraries/python/scheduler.js`** — the cooperative scheduler of
   decision D5: green threads on JSPI stacks, a per-frame budget shared
   round-robin, time slicing through the interrupt buffer, frame sync at
   loop back-edges after a stage call, sleeping, waiting on a JavaScript
   promise, stop. Fallback without JSPI: scripts run to completion one
   after the other, with a watchdog.
3. **`libraries/python/bridge.js`** — Python ⇄ Snap!.
   * values: numbers / text / booleans as they are, `list` ⇄ Snap! `List`
     (copied), callables ⇄ rings, sprites as `Sprite` objects, anything
     else passed through opaquely;
   * primitives: a direct call for what is a plain method of the sprite or
     a synchronous `Process` primitive; everything else (timed blocks,
     blocks that evaluate rings, sound, `ask`) runs as a real Snap! process
     that the Python thread waits for — so *every* block is callable;
   * events: green flag, keys, clicks and other interactions, broadcasts,
     clones, `when <condition>`; while a Python program is live,
     Snap!'s own hat blocks are muted so nothing is handled twice;
     the stop sign stops Python as well.
4. **`libraries/python/py/`** — the Python side:
   * `_snaprt.py` — thread entry, the signal handler and back-edge hook,
     suspending, `sys.stdout` / `sys.stderr`, traceback clean-up (only the
     user's frames are shown), running documents;
   * `snap.py` — the API: the hand-written part (decorators, `my`,
     `warp()`, `wait`, `wait_until`, `rgb`, `join`, math helpers) and one
     thin wrapper per primitive, **generated from the block map** when the
     runtime starts.
5. **Errors.** Uncaught exception → traceback text exactly as CPython
   prints it (frames of the runtime removed), on the console's error
   stream; the line is marked in the editor and the document is shown; the
   message is announced through the alert region. `SyntaxError` likewise,
   before anything runs.
6. **Tests** — `tests/specs/94-python-runtime.spec.js`: loads the pinned
   local Pyodide once per test; output; the standard library (a sample of
   modules import and work, nothing is fetched from an execution server);
   tracebacks verbatim; markers; stop for a tight `while True`; sprites
   move; one loop iteration per frame vs. full speed for pure computation
   vs. `warp()`; two scripts interleave; `wait`; events (flag, key, click,
   broadcast with data, clone); Snap! hats muted while live and back
   afterwards; every primitive wrapper exists; the generated code of the
   case table *runs*; the no-JSPI fallback.

## Design notes

* Everything about suspension is funnelled through one Python function
  (`_snaprt.suspend`) and one JavaScript function
  (`scheduler.suspend`), so "who may run now" has a single owner.
* New threads are never started from inside another thread's call: they
  are queued and started by the scheduler. This keeps Python frames of
  different threads off each other's JavaScript stacks.
* The per-frame pump uses its own `requestAnimationFrame`, registered
  after Snap!'s, so Python runs right after Snap! has stepped and drawn.
* A stopped thread that swallows `KeyboardInterrupt` is parked forever at
  its next attempt to continue, instead of freezing the page.

## Exit criteria

* The whole step-3 case table runs under Pyodide without `NameError`
  (every generated name exists in the API).
* `while True: pass` can be stopped; the page stays responsive meanwhile
  (a timer keeps firing).
* A sprite moved by a Python loop is in the same place as when the
  equivalent blocks run.

## Out of scope

The interactive console and `input()` UI (step 6), `turtle` (step 7),
files and imports of project modules (step 8), making the green flag run
Python (step 9).
