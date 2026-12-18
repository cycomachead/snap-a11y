# Python Standard Library, Turtle Graphics, REPL, and Real Errors

## In-Browser Python Standard Library (Pyodide)

Snap*!* runs genuine **CPython 3** compiled to WebAssembly via **Pyodide** (`src/python/runtime.js`). Nothing is sent to a backend server for execution:

- **Zero Server Round-Trips**: Works on static hosting and local filesystems without backend infrastructure.
- **Rich Standard Library**: Learners can `import` real CPython modules including `math`, `cmath`, `random`, `statistics`, `fractions`, `decimal`, `itertools`, `functools`, `collections`, `dataclasses`, `typing`, `enum`, `json`, `csv`, `re`, `string`, `textwrap`, `datetime`, `time`, `hashlib`, `pathlib`, `io`, and `unittest`.
- **Local-First Loading**: The runtime checks `./vendor/pyodide/` first (for offline classroom deployments), then `./tests/node_modules/pyodide/` (for local development and CI), and finally falls back to the official Pyodide jsDelivr CDN.

## Turtle Graphics on the Snap*!* Stage

Standard Python `turtle` scripts draw directly onto the active Snap*!* sprite and `StageMorph` pen canvas (`stage.penTrails()`), supporting both **procedural** (`turtle.forward(100)`) and **object-oriented** (`t = turtle.Turtle()`, `screen = turtle.Screen()`) styles:

- **Motion**: `forward` / `fd`, `backward` / `bk` / `back`, `right` / `rt`, `left` / `lt`, `goto` / `setpos` / `setposition`, `setx`, `sety`, `setheading` / `seth` (converting between standard Python turtle angles—`0° = East` counter-clockwise—and Snap*!* headings—`0° = North` clockwise—or switched via `turtle.mode("logo")`), `home`, `circle(radius, extent, steps)`, `dot(size, color)`.
- **Pen & Polygon Fills**: `pendown` / `pd`, `penup` / `pu`, `pensize` / `width`, `pencolor`, `fillcolor`, `color(pen, fill)`, `colormode(1.0 | 255)`, `begin_fill()`, `end_fill()` (rendered directly onto Snap*!*'s stage trails), `clear()`, `reset()`, `stamp()`, `write(text)`.
- **Queries**: `position()` / `pos()`, `xcor()`, `ycor()`, `heading()`, `distance(x, y)`, `towards(x, y)`, `isdown()`, `isvisible()`.

## Interactive Python Mode (REPL)

Below the editor sits the **Interactive Python Console**:

- Powered by Python's built-in `code.InteractiveConsole`, it supports **single-line expressions** (`>>> [x**2 for x in range(6)]`) as well as **multi-line blocks** (`...` continuation prompt for `def`, `for`, `if`, `class`).
- Shares the **exact live global namespace** with scripts executed via `▶ Run`—you can run a `.py` file that defines functions, classes, and data structures, then call and inspect them interactively at the `>>>` prompt.
- Supports `ArrowUp` / `ArrowDown` command history and a **Reset Runtime** button whenever you want a clean interpreter state.

## Real Python Error Messages and Block Highlighting

Python in Snap*!* behaves like real Python—including authentic CPython `SyntaxError`, `NameError`, `TypeError`, `IndexError`, and `ZeroDivisionError` tracebacks filtered cleanly of internal WebAssembly wrapper frames.

```{figure} images/python-error-diagnostics.png
:name: fig-python-error-diagnostics
:alt: Side-by-Side view showing a Python ZeroDivisionError traceback in the console with a clickable Go to sprite.py line 13 button, an inline error marker in Monaco Editor, and a red error outline around the corresponding Snap! block on the left.
:width: 100%

**Real Python Errors Linked to Both Text and Blocks**: When an exception occurs, the console displays the authentic Python traceback and a clickable **Go to `sprite.py`, line N** button, marks the offending line in Monaco Editor, and highlights the corresponding Snap*!* block with a red outline.
```

```{tip}
Clicking **Go to `file.py`, line N** (or pressing `Enter` / `Space` while focused on the diagnostic button) switches directly to that file tab, moves the Monaco cursor to the exact line, and flashes the matching Snap*!* block in the Scripts pane.
```
