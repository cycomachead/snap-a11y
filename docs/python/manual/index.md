---
title: Python in Snap!
short_title: Overview
---

A Snap<em>!</em> project can be seen, edited and run as **Python**. A code
pane next to the blocks shows the scripts of each sprite as Python text.
The two are one program in two notations: change a block and the text
follows, type Python and the blocks follow.

:::{figure} images/overview.png
:alt: Snap! with the scripting area on the left, the stage in the middle and the Python code pane on the right. The pane shows the same script as the blocks: a function decorated with when_flag_clicked that draws a square in a loop.
:label: fig-overview

Blocks and code, side by side. The script on the left and the function on
the right are the same thing.
:::

Python is real Python — CPython, running in the browser itself; nothing is
sent to a server. Programs use the standard library, print real error
messages, and drive the sprites through the same primitives the blocks
use.

## Opening the pane

There are three ways in, and none of them changes Snap<em>!</em> for
anyone who does not ask for it:

* open **`python.html`** instead of `snap.html` — Snap<em>!</em> with the
  pane already open. `python.html?view=code` starts in the Python-only
  view, `python.html?example=weather` with one of the
  [examples](examples.md);
* in Snap<em>!</em>, choose *Libraries…* from the file menu and import
  **Python (side by side)**;
* open a project that was saved with the pane: it brings the pane along.

Once it is loaded, *Python code pane* in the settings menu (the gear)
shows and hides it, and so does the button in the *Python* palette.

:::{note} For whoever runs the site
Python itself, the editor and the Python packages are installed on the
server that serves Snap<em>!</em> — one command, `npm ci` in
`libraries/python` — and are loaded from there. A page never fetches
them from anywhere else. If they are missing, the pane says so and names
the command.
:::

## A first program

Type this into the pane, in the tab of a sprite:

```python
@when_flag_clicked
def square():
    pen_down()
    for _ in range(4):
        move(100)
        turn_right(90)
```

A moment after you stop typing, the scripting area shows a *when flag
clicked* hat with a *pen down* block and a *repeat 4* loop under it. Click
the green flag, or press **Run** in the pane.

Now drag the *100* out of the *move* block and type *50*: the text says
`move(50)`.

## The parts of the pane

Toolbar
: **Run** and **Stop**; the **File** menu; the two views — *Blocks and
  code* and *Code only*; *Dock below* to put the pane under
  Snap<em>!</em> instead of beside it; *Keys* lists the keyboard
  shortcuts; *Close*.

Documents
: One tab per sprite, one for the stage, and *Global* for what belongs to
  the whole project: global variables and blocks "for all sprites". Files
  of the project have tabs, too ([](files.md)).

Editor
: The text of the document. See [](blocks-and-code.md).

Status line
: Says whether the blocks are up to date with what you typed, and shows
  errors.

Console
: What the program prints, and a prompt to try things out
  ([](running.md)).

## In this chapter

* [](blocks-and-code.md) — how blocks and Python correspond
* [](running.md) — running, the console, errors
* [](turtle.md) — `import turtle`
* [](files.md) — `.py` files, modules, saving
* [](examples.md) — three projects to start from: the *url* block, a
  table from the web, pandas and Matplotlib
* [](accessibility.md) — keyboard and screen readers
* [](reference.md) — every block as Python
* [](limits.md) — what does not work (yet)
