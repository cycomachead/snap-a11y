# Plan 04 — The Python runtime

*Status: done.* Requirements touched: R4 (stdlib in the browser), R8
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

## Outcome

`libraries/python/runtime.js`, `scheduler.js`, `bridge.js`, `py/_snaprt.py`,
`py/snap.py`; `tests/specs/94-python-runtime.spec.js` (49 tests, ≈ 40 s -
the tests of a group share one page because starting Python takes ≈ 2 s).

What works, as measured in the tests:

* Pyodide 314.0.8 (CPython 3.14.2) loads lazily from the configured URL in
  ≈ 2 s; 70 standard-library modules import; classes, decorators,
  generators, context managers, `match`, dataclasses run; nothing leaves
  the browser.
* Tracebacks are CPython's, character for character (carets, "Did you
  mean"), with the runtime's own frames removed; the innermost line in the
  user's code is marked, its document is shown, the message is announced.
* 40 iterations of a loop that moves the sprite take 40-odd frames; 400 000
  iterations of a computing loop take a few frames; `with warp():` turns
  the frame sync off; flag scripts interleave (`a0 b0 a1 b1 ...`); `wait`
  pauses one script only; `while True: pass` leaves the page responsive
  and stops on Stop or on Snap!'s stop sign; `finally` blocks run; a script
  that swallows the interruption is parked.
* The generated text of a script moves the sprite to exactly the same
  place, with the same pen trails, as the blocks evaluated by Snap!.
* Events: green flag (after all documents ran), keys (also from a real key
  press), clicks, messages with data, `broadcast_and_wait`, messages sent
  by blocks, clones, `when(condition)`. While a program is live Snap!'s
  hat blocks are muted, and they come back when it stops.

Decisions made while implementing:

* **Three ways to call a primitive** (bridge.js): a method of the sprite, a
  synchronous `Process` primitive on a stand-in process, or a real Snap!
  process built around a block whose inputs are variables. The third is
  slower but always right, and it is the default for anything not known to
  be synchronous. A primitive that tries to yield on the stand-in process
  is caught and re-routed to a real process from then on.
* **Options are options.** Snap! primitives tell the menu option
  `"x position"` from a text of the same content. The bridge turns a string
  argument into an option when the slot's own menu offers it; the lists
  come from Snap!'s menu functions themselves, called on stand-in slots
  (`blockmap.optionsOf`), so they cannot go stale.
* **One function per block is built from the block map** at start-up
  (`snap._install_primitives`); blocks that share a name dispatch on the
  number of arguments, and a wrong number is a `TypeError` in Python's own
  words. Names of Python builtins are never defined.
* **Frame sync only for the stage.** Wrappers of blocks from the
  *operators* and *lists* categories do not mark the thread, so a loop
  that only uses `pick_random` or `split` still runs at full speed.
* **`stop("all")` stops the scripts, not the program** (as in Snap!, hat
  blocks keep listening); the pane's Stop ends the program. `exit()` ends
  it as well.
* **Global variables are mirrored once per frame** between the project's
  namespace and Snap!'s global variable frame (identity comparison, plus
  length for lists). Sprite-local variables need no mirroring: `my.x`
  reads and writes Snap!'s variable directly.
* **JavaScript `null` is not `None`** in this Pyodide (`jsnull`); the
  functions Python calls answer `undefined` where they mean "nothing".

Known limits (to be listed in the manual):

* Lists are copied when they cross between Python and Snap!; a list
  mutated in place on the Snap! side by a block is not seen by Python (and
  vice versa beyond the length check above).
* A Python function that Snap! calls as a ring runs to completion - it
  cannot `wait`.
* Without JSPI there is no concurrency and no animation, and timed Snap!
  blocks cannot be awaited; the program still runs and errors are reported
  the same way.
* The green flag still runs the blocks; making it run Python is step 9.
