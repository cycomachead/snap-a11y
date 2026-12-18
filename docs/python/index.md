# Snap! + Python

`python.html` shows a Snap<em>!</em> project as blocks **and** as Python,
side by side. Edit either one and the other follows. Python runs in the
browser — real CPython with its standard library — and draws on the
Snap<em>!</em> stage.

:::{figure} images/side-by-side.png
:alt: The Snap! editor on the left with a script that draws a square; the same program as Python text on the right, above a console.
:name: fig-side-by-side

The same program as blocks and as Python. The square on the stage was
drawn by pressing **Run** on the Python side.
:::

## What it is for

* **Moving from blocks to text.** A learner sees the Python for the blocks
  they already understand, and the blocks for the Python they are trying
  to read.
* **An accessible way into Snap<em>!</em>.** The Python side is ordinary
  text in a screen-reader-friendly editor, with a console that announces
  output. Everything can be done from the keyboard
  ([](accessibility.md)).
* **Python with a stage.** Turtle graphics and sprite programs without
  installing anything ([](turtle.md)).

## What you get

| | |
|---|---|
| Two-way editing | Blocks ⇄ Python for events, loops, variables, lists, custom blocks, lambdas and list comprehensions ([](blocks-and-python.md)) |
| Real Python | CPython 3.14 (Pyodide), the standard library, real error messages, `input()`, an interactive prompt ([](console.md)) |
| The Snap<em>!</em> stage | `from snap import *` for sprites, `import turtle` for turtle graphics ([](snap-functions.md), [](turtle.md)) |
| Files | Several `.py` files per project, opened from disk or made in place, saved inside the Snap<em>!</em> project ([](files-and-projects.md)) |
| Three views | Side by side, Python only (with the stage), blocks only |
| Nothing lost | Python that has no blocks — classes, `try`, dictionaries — stays Python inside a block and keeps running |

Snap<em>!</em> itself is not modified: the page loads the same
`src/*.js` as `snap.html` and adds panes around it.

## Where to go next

* [](getting-started.md) — five minutes, three small programs
* [](limitations.md) — what the prototype does not do
* [](architecture.md) and [](extension-api.md) — how it is built and how
  another language would plug in
