# Getting started

Open `python.html` from the same place you open `snap.html`. (Running
from a checkout: `python3 .nocache_server.py`, then
<http://localhost:8765/python.html>.)

The first visit downloads Python (about 12 MB, cached afterwards). The
status line at the top right says *Python 3.14 is ready* when it is done.

:::{figure} images/empty.png
:alt: The page after loading. A toolbar with Run, Stop, the view choice and file buttons; the Snap! editor on the left; an editor with one line, "from snap import *", and an empty console on the right.

A new project. Each sprite has a Python file named after it;
`Sprite.py` is linked to the blocks of *Sprite*.
:::

## 1. Type Python, get blocks

Click into the editor (or press {kbd}`F6` until you are there) and type:

```python
from snap import *

@when_flag_clicked
def start():
    clear()
    pendown()
    for _ in range(4):
        forward(100)
        right(90)
```

When you pause, the blocks appear on the left: a *when green flag
clicked* hat with *clear*, *pen down* and a *repeat 4* around *move 100
steps* and *turn 90 degrees*. The line under the file tabs says **In
sync with the blocks of Sprite**.

Press **Run** ({kbd}`Ctrl`+{kbd}`Enter`). Python runs the program and the
sprite draws a square on the Snap<em>!</em> stage. Pressing Snap<em>!</em>'s
green flag runs the *blocks* instead — same result, different engine.

## 2. Build blocks, get Python

Drag *say Hello! for 2 secs* from the Looks palette under the *repeat*
block. The Python text gains a line:

```python
    say_for("Hello!", 2)
```

Change the `2` to `0.5` in either place and watch the other side.

If what you type is not valid Python yet, the blocks stay as they were and
the status line tells you why, for example **Line 6: SyntaxError: expected
':' — blocks not updated**. The line is underlined in the editor;
{kbd}`F8` jumps to it.

## 3. Plain Python

Not everything has to be blocks. Choose **New file**, call it `guess.py`,
and write a program that never mentions a sprite:

```python
import random

secret = random.randint(1, 20)
while True:
    guess = int(input("Your guess? "))
    if guess < secret:
        print("Too low")
    elif guess > secret:
        print("Too high")
    else:
        print("Got it!")
        break
```

**Run** runs the file that is open. `input()` asks in the console at the
bottom; type your answer there and press {kbd}`Enter`.

:::{figure} images/python-only.png
:alt: The Python-only view: editor and console on the left, the Snap! stage on the right showing a five-pointed star drawn by a turtle program.

The *Python only* view keeps the stage, here with a `turtle` program.
:::

Use the **View** buttons to hide the half you do not need.

## Keyboard

| Keys | Action |
|---|---|
| {kbd}`Ctrl`+{kbd}`Enter` | Run the open file |
| {kbd}`Ctrl`+{kbd}`.` | Stop |
| {kbd}`F6` / {kbd}`Shift`+{kbd}`F6` | Next / previous pane |

The full list is in [](accessibility.md) and behind the **Help** button.
