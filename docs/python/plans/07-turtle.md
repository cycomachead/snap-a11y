# Plan 07 — Turtle graphics on the Snap! stage

*Status: done.* Requirements touched: R5 (turtle graphics, possibly on
the Snap! stage), R4 (as much of the standard library as possible).

## Goal

`import turtle` works, and the turtle is a Snap<em>!</em> sprite: the
programs of every Python course's first week — squares, stars, spirals,
filled shapes, several turtles, keys that steer — draw on the stage with
Snap<em>!</em>'s own pen, next to whatever the blocks draw.

Pyodide has no `turtle` (CPython's is built on Tk). Ours is written for
the stage: same names, same defaults, same coordinate system.

## Deliverables

1. **`libraries/python/py/turtle.py`** — the module:
   * `Turtle` (also `RawTurtle`, `Pen`): motion (`forward`, `backward`,
     `left`, `right`, `goto`, `setx`, `sety`, `setheading`, `home`,
     `circle`, `teleport`), state (`position`, `heading`, `xcor`, `ycor`,
     `towards`, `distance`), pen (`pendown`, `penup`, `pensize`, `color`,
     `pencolor`, `fillcolor`, `begin_fill`, `end_fill`, `dot`, `stamp`,
     `write`, `clear`, `reset`), appearance (`showturtle`, `hideturtle`,
     `shapesize`, `speed`), events (`onclick`);
   * `Screen()`: `bgcolor`, `setup` / `screensize`, `tracer` / `update`,
     `onkey` / `onkeypress`, `onclick`, `ontimer`, `listen`, `mainloop` /
     `done`, `textinput` / `numinput`, `colormode`, `mode`;
   * the module-level functions (`turtle.forward(100)`), acting on the
     default turtle;
   * colour names, `#rrggbb` and tuples in either colour mode; `Vec2D`.
2. **The turtle is the sprite the code belongs to.** The first turtle of a
   run is that sprite (sent home, pen down, pointing east); further
   `Turtle()`s are temporary sprites ("a new clone of Turtle sprite"),
   gone when the program stops. Turtle headings (0° east,
   counter-clockwise) are converted to Snap<em>!</em>'s (0° up,
   clockwise); `mode("logo")` is Snap<em>!</em>'s own.
3. **Animation**: a turtle moves `speed × 5` pixels per frame, so one can
   watch it draw; `speed(0)` and `tracer(0)` draw at once, `update()`
   shows the frame.
4. **What Snap<em>!</em>'s pen cannot do** — fill a polygon, draw a dot or
   upright text — is drawn directly onto the stage's pen trails by a
   small JavaScript half (`libraries/python/turtle.js`), in the same
   layer, so `clear`, *pen trails* and saving a picture of the stage
   treat it like any other drawing.
5. **Tests** — `tests/specs/97-python-turtle.spec.js`: positions and
   headings after the classic programs, pixels on the pen trails (line,
   fill, dot, background), several turtles, events, `tracer`, the module
   functions, colours, errors; the turtle demo in a screenshot.

## Exit criteria

* A square, a star with `begin_fill`, and a spiral in a loop draw what
  CPython's turtle draws (same end position and heading; the expected
  pixels are coloured).
* `turtle.Screen().onkey(f, "Up")` steers the turtle from the keyboard.
* Stop removes the extra turtles.

## Out of scope

Custom shapes (`register_shape`) and the built-in shape pictures other
than Snap<em>!</em>'s arrow, `undo`, the Tk canvas (`getcanvas`),
per-turtle `clear`.

## Outcome

Done as planned: `libraries/python/py/turtle.py` (the module, about 700
lines) and `libraries/python/turtle.js` (what Snap<em>!</em>'s pen cannot
draw).

* **A turtle is a sprite; a line is Snap<em>!</em>'s line.** Every
  operation is a call of the sprite's own primitive through the bridge
  (`forward`, `setHeading`, `setColor`, `doStamp` …), so pen trails,
  *clear*, *pen trails* as a costume and saving the stage picture work on
  turtle drawings as on any other.
* **The turtle sets its own pace.** The functions of the `snap` module ask
  for "one loop iteration per frame"; a turtle instead travels `speed × 5`
  pixels per frame and suspends when the frame's share is used up, however
  many short segments (a circle) that takes. `speed(0)`, `tracer(0)` and
  `with warp():` draw at once.
* **Per-run state.** The module is imported once per page, but a program
  starts with a fresh screen: `_snaprt.on_new_run` tells the module, which
  forgets its turtles; the first drawing of a run clears the stage.
* **Extra turtles are "Turtle sprite" clones** (`stage.newTurtleSprite()`):
  not part of the project, removed when the program is run again or
  stopped — the pane's Stop now removes clones, as Snap<em>!</em>'s stop
  sign does.
* **Events** are entries in the same handler table the decorators of the
  `snap` module use, so a program with `onkey` goes on "waiting for
  events" after `mainloop()` returns.
* **`Vec2D` prints a rounding error around zero as `0.00`**, not `-0.00`
  (CPython prints the latter; a position after a full circle should not
  puzzle anyone).

### Checks

`tests/specs/97-python-turtle.spec.js`, 16 tests: the square (position,
heading, the sprite's own state, the pixels of its sides, Snap<em>!</em>'s
*clear* wipes them), a new run starts empty, turtle and logo angles,
`towards` / `distance`, pen up / down / size, colours by name, hex and
numbers in both colour modes, the sprite takes the pen colour, fill with
outline on top, circle / dot / write / background, the module's functions
and `from turtle import *`, `TurtleGraphicsError` with a marker in the
text, several turtles and `clone()` as temporary sprites, the stage's
document, speed in frames (default, 10, 0, `tracer(0)`), Stop during a
drawing, `onkey` (and taking a key back), `onclick` / `onscreenclick` /
`ontimer`, `textinput` / `numinput` in the console, the turtle at the
prompt. Specs 90, 94, 96 and 97 together: 104 tests, all passing.

### Known limits

* The turtle's picture is Snap<em>!</em>'s arrow whatever `shape()` says;
  no `register_shape`.
* `clear()` wipes the whole stage (the turtles share one layer); no
  `undo`, no stamps to take back.
* Turtle code in a document is Python that has no blocks: it lives in
  "python" blocks and is meant to be run with **Run**. Run by the green
  flag (blocks) it draws too, but a second green flag does not start with
  a new screen.
* The stage is 480 × 360 unless the program calls `setup()` /
  `screensize()`, which resizes the Snap<em>!</em> stage.
