# Plan 3 — Stage bridge, the `snap` module and turtle graphics

## Deliverables

* `python/bridge.js` — executes stage operations coming from Python on
  the live Snap! sprites and forwards stage events to Python.
* `python/py/snap.py` — the Python API for sprites and the stage.
* `python/py/turtle.py` — a `turtle` module that draws on the Snap!
  stage (CPython's needs Tk, which does not exist in the browser).

## Three kinds of operations

1. **Direct** — whitelisted synchronous sprite methods (`forward`,
   `gotoXY`, `setColor`, …). Posted fire-and-forget and applied in order
   on arrival: thousands per frame.
2. **Block** — anything else. The bridge builds the block
   (`blockForSelector`), fills in the arguments and runs it in a real
   Snap! `Process`; Python waits for it to finish and receives the
   result. Timed blocks (`glide`, `say … for`, `ask`, sounds) and every
   reporter therefore behave exactly as in Snap!.
3. **Special** — things with no block (polygon fill for
   `turtle.end_fill`, stage size, clearing).

## Snap!-like timing

Snap! redraws once per loop iteration. The runner instruments loops in
*project* files with a call that waits for the next animation frame, but
only if the stage was changed since the last wait — pure computation
runs at full CPython speed. `with warp():` suspends this, like the warp
block. Because waiting is a stack switch (D3), event handlers
(`@when_flag_clicked`, `@when_key_pressed`, `@when_i_receive`,
`@when_clicked`) run interleaved like Snap! scripts.

## turtle

Module-level functions and `Turtle` / `Screen` objects: motion, pen,
colour (names, hex, RGB tuples, `colormode`), `speed`, `circle`, `dot`,
`stamp`, `write`, `begin_fill` / `end_fill`, state queries, `tracer` /
`update`, `done` / `mainloop` / `exitonclick`. The first turtle is the
current sprite; further `Turtle()` objects are temporary clones.
State is tracked in Python, so queries never wait for the stage.

## Status

Implemented: `python/bridge.js`, `python/py/snap.py`, `python/py/turtle.py`.

Notes from implementation:

* A block is run for Python by replacing its inputs with variable getters
  bound to a private frame (any Snap! value can be passed) and starting a
  real `Process`; errors are caught by overriding `handleError` on that
  process.
* Key and click events are routed to Python *instead of* the hat blocks
  while a Python program that subscribed to them runs, because the two
  programs are translations of each other.
* Broadcasts stay inside Python; clones made by blocks do not reach
  Python (see limitations).
* Task-local state (current sprite, warp depth) is saved and restored
  around every stack switch.
