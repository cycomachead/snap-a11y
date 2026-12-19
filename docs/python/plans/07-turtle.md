# Plan 07 — Turtle graphics on the Snap! stage

*Status: planned.* Requirements touched: R5 (turtle graphics, possibly on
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
