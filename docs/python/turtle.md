# Turtle graphics

`import turtle` works, and draws on the Snap<em>!</em> stage.

```python
import turtle

t = turtle.Turtle()
t.speed(0)
turtle.bgcolor("lightblue")
t.color("navy", "gold")
t.pensize(2)

t.begin_fill()
for _ in range(5):
    t.forward(120)
    t.right(144)
t.end_fill()

turtle.done()
```

:::{figure} images/turtle.png
:alt: The Snap! stage with a light blue background and a gold five-pointed star with a navy outline, drawn by the turtle program above.

The program above. The turtle is the Snap<em>!</em> sprite.
:::

CPython's own `turtle` module needs Tk, which does not exist in a
browser, so this is a re-implementation of the commonly used part of it
on top of Snap<em>!</em>:

* The **first turtle** — `turtle.Turtle()` or the module-level functions
  (`forward(100)`) — is the sprite the program belongs to. Further
  `Turtle()` objects are temporary clones; they disappear when the program
  is run again or stopped.
* The **screen** is the stage: the origin is its centre, x grows to the
  right and y upwards, and it is 480 × 360 steps unless the project
  changed the stage size. `window_width()` and `window_height()` report
  it.
* Starting a turtle program clears the pen trails and puts the turtle at
  the centre, heading east with the pen down — like opening a fresh turtle
  window.
* `speed()` animates as in the original: `1` is slow, `10` fast, `0` draws
  without animation. `tracer(0)` / `update()` are available for drawing
  everything at once.

## What is available

| Group | Functions |
|---|---|
| Moving | `forward` `fd`, `backward` `back` `bk`, `right` `rt`, `left` `lt`, `goto` `setpos` `setposition`, `teleport`, `setx`, `sety`, `setheading` `seth`, `home`, `circle`, `speed` |
| Drawing | `pendown` `pd` `down`, `penup` `pu` `up`, `pensize` `width`, `isdown`, `dot`, `stamp`, `write`, `begin_fill`, `end_fill`, `filling`, `clear`, `reset` |
| Colour | `color`, `pencolor`, `fillcolor`, `bgcolor`, `colormode` — names (`"red"`, `"sky blue"`), hex strings, RGB tuples |
| State | `position` `pos`, `xcor`, `ycor`, `heading`, `towards`, `distance`, `degrees`, `radians`, `isvisible` |
| Turtle | `Turtle`, `Pen`, `clone`, `showturtle` `st`, `hideturtle` `ht`, `shape`, `shapesize` |
| Screen | `Screen`, `bgcolor`, `title`, `setup`, `screensize`, `window_width`, `window_height`, `tracer`, `update`, `turtles`, `clearscreen`, `resetscreen` |
| Events | `onkey` `onkeypress`, `listen`, `ontimer`, `mainloop` `done`, `exitonclick` |
| Input | `textinput`, `numinput` (they ask in the console) |

Key handlers use the stage: click the stage first so that it has the
keyboard. A program that registered a key handler keeps running after
`mainloop()` until you press **Stop**.

```python
import turtle

t = turtle.Turtle()
screen = turtle.Screen()

screen.onkey(lambda: t.forward(20), "Up")
screen.onkey(lambda: t.left(30), "Left")
screen.onkey(lambda: t.right(30), "Right")
screen.listen()
screen.mainloop()
```

## Differences from the desktop module

* The turtle keeps the sprite's costume; `shape("turtle")` is accepted and
  ignored.
* All turtles draw on one layer (the stage's pen trails), so `clear()`
  erases everybody's drawing.
* `write()` draws text on the pen trails; `move=True` is ignored.
* There is no `undo()`, `onscreenclick()`, `getcanvas()` or `RawTurtle`.
* A turtle program is plain Python. If you put it into a sprite's linked
  file, the blocks side shows it as a single *Python* block
  ([](blocks-and-python.md)). A separate file (**New file**) is the
  natural place for it.

## Turtle or `snap`?

`from snap import *` is the other way to draw. Its commands are the
Snap<em>!</em> blocks themselves (`forward`, `right`, `pendown`,
`pencolor`, …), they translate to blocks, and headings follow
Snap<em>!</em> (0 is up, 90 is right). Use `turtle` for programs that
should also run in desktop Python, and `snap` for programs you want to see
as blocks.
