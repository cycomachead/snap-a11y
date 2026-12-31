---
title: Turtle graphics
---

`import turtle` works. The turtle is a sprite, and it draws on the stage
with Snap<em>!</em>'s own pen.

```python
import turtle

t = turtle.Turtle()
t.color("crimson", "gold")
t.begin_fill()
for _ in range(5):
    t.forward(120)
    t.right(144)
t.end_fill()
```

:::{figure} images/turtle.png
:alt: The Python-only view. On the left the stage shows a flower drawn by a turtle program, with filled petals in six colours on a dark blue background; on the right is the program that drew it.
:label: fig-turtle

A turtle program in the *Code only* view.
:::

It is Python's `turtle` module rewritten for the stage (the original is
built on a window system that a browser does not have). The names,
defaults and coordinates are the same:

* a new turtle is in the middle of the stage, points east, its pen is
  down; angles count counter-clockwise (`turtle.mode("logo")` switches to
  Snap<em>!</em>'s way: 0 is up, clockwise);
* `forward`, `backward`, `left`, `right`, `goto`, `setheading`, `home`,
  `circle`, `dot`, `stamp`, `write`, `penup`, `pendown`, `pensize`,
  `color`, `pencolor`, `fillcolor`, `begin_fill`, `end_fill`,
  `hideturtle`, `showturtle`, `speed`, `position`, `heading`, `towards`,
  `distance` …
* colours by name (`"tomato"`), as `"#ff6347"`, or as numbers in either
  colour mode;
* the functions of the module itself (`turtle.forward(100)`) and
  `from turtle import *`;
* `turtle.Screen()`: `bgcolor`, `tracer` and `update`, `onkey`,
  `onclick`, `ontimer`, `textinput`, `numinput`, `setup`.

## Which sprite is the turtle?

The first turtle of a program is **the sprite the code belongs to**. It is
sent to the middle, its pen is put down, and the stage is wiped — a new
run starts with a clean sheet. Every further `turtle.Turtle()` is a
turtle of its own, a temporary sprite that disappears when the program is
stopped or run again.

Because a turtle is a sprite and its lines are pen trails, everything
Snap<em>!</em> can do with them still works: *clear*, *pen trails* as a
costume, a picture of the stage.

## Speed

A turtle travels `speed × 5` pixels per frame, so you can watch it draw.
`speed(0)` draws at once; so does `turtle.tracer(0)` — then
`turtle.update()` shows the result.

## Keys and clicks

```python
import turtle

screen = turtle.Screen()
t = turtle.Turtle()

def up():
    t.setheading(90)
    t.forward(20)

screen.onkey(up, "Up")
screen.listen()
turtle.mainloop()
```

`mainloop()` returns at once; the program goes on listening for keys and
clicks until you press **Stop**.

## What is different

* The turtle looks like Snap<em>!</em>'s arrow, whatever `shape()` says.
* `clear()` wipes the whole stage — all turtles draw on the same sheet.
* There is no `undo()`.
* The stage is 480 × 360 unless the program calls `setup(width, height)`,
  which resizes the stage.
* Turtle code has no blocks: in the scripting area it sits in *python*
  blocks. Run it with **Run**.
