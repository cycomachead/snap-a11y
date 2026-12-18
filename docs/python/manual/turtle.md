# Turtle graphics on the Snap! stage

Python's `turtle` module works in the Python mode and draws on the **Snap!
stage**. The first turtle is the sprite whose module is running; every
further `turtle.Turtle()` is an extra, temporary sprite.

```python
import turtle

t = turtle.Turtle()
t.speed(0)
turtle.bgcolor('midnightblue')
colors = ['red', 'orange', 'gold', 'lime', 'deepskyblue', 'violet']
for i in range(120):
    t.pencolor(colors[i % 6])
    t.width(2)
    t.forward(i * 1.5)
    t.left(59)
```

```{figure} images/python-only-turtle.png
:alt: The Python only view: the editor with a turtle program on the left and the Snap! stage on the right showing a colourful hexagonal spiral on a dark blue background, labelled turtle on the Snap! stage.

The *Python only* view with a turtle drawing.
```

What works: moving and turning (`forward`, `back`, `left`, `right`,
`goto`, `setheading`, `home`, `circle`, `teleport`), the pen (`penup`,
`pendown`, `pensize`, `pencolor`, `fillcolor`, `color`, `begin_fill` /
`end_fill`, `dot`, `stamp`, `write`, `clear`, `reset`), state (`position`,
`heading`, `towards`, `distance`, `xcor`, `ycor`, `isdown`), `speed`,
`mode('logo')`, `degrees`/`radians`, `colormode(255)`, the screen
(`bgcolor`, `title`, `tracer`, `update`, `screensize`) and events (`onkey`,
`onclick`, `onscreenclick`, `ontimer`, `listen`, `mainloop`/`done`).

Differences from desktop Python:

* Angles: `turtle` uses its own convention (0° = east, counter-clockwise),
  Snap! uses compass directions (0° = north, clockwise). The turtle module
  converts; `mode('logo')` gives you Snap!'s convention.
* The stage is 480 × 360; `setup()` and window sizes are ignored.
* Shapes other than the arrow are accepted but drawn as the sprite's
  costume; `clear()` on one turtle clears all pen trails.

Calls on the default turtle — `turtle.forward(100)`, or `forward(100)`
after `from turtle import *` — become Snap! blocks. Calls on a turtle
object (`t.forward(100)`) stay Python.
