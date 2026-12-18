# Snap! and Python side by side

:::{warning} Prototype
The Python mode is a prototype. It is safe to try — your project stays an
ordinary Snap! project — but details will change.
:::

The **Python mode** shows a Snap! project as blocks *and* as Python at the
same time. Edit either side and the other one follows. Run the Python with
real Python — the same CPython you would install on your computer, running
inside your browser — and watch it draw on the Snap! stage.

```{figure} images/side-by-side.png
:alt: The Python mode. On the left, a list of files with Sprite.py selected and a Python editor showing a program with a spiral function and two event handlers. On the right, the Snap! editor shows the same program as blocks, and the stage shows the spiral it drew. A console is at the bottom.
:width: 100%

The same program as Python (left) and as blocks (right).
```

## Starting the Python mode

* From Snap!: open the **File** menu (the page icon) and choose
  **Python mode…**. Your current project comes along.
* Directly: open `python.html`, which sits next to `snap.html` on any
  Snap! installation that includes the Python mode.

To go back, use **Back to Snap!** in the toolbar (or **Back to Snap!…**
in the File menu); the project, including its Python files, comes with you.

## Your first program

A new project starts with this program, already shown as blocks:

```python
from snap import *

@when_flag_clicked
def on_green_flag():
    pen_down()
    for _ in range(4):
        move(100)
        turn_right(90)
```

Press **Run** (or {kbd}`F5`) to run it as Python, or click the green flag to
run the blocks in Snap!. Both draw a square on the stage.

Now change `100` to `50` in the editor: a moment after you stop typing, the
`move` block says `50`. Change the `4` in the `repeat` block in Snap! to
`6` and the Python says `range(6)`.

## What's in this chapter

* {doc}`side-by-side` — how blocks and Python correspond, and what happens
  to Python that has no blocks.
* {doc}`running-python` — running programs, the console, `input()`, the
  interactive shell, errors, Stop.
* {doc}`turtle` — Python's `turtle` module on the Snap! stage.
* {doc}`files-and-projects` — `.py` files, modules, saving and the cloud.
* {doc}`accessibility` — keyboard use and screen readers.
* {doc}`reference` — every block and its Python.
