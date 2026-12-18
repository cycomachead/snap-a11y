# Snap*!* and Python Side-by-Side

Snap*!* includes an integrated, fully client-side **Python 3** development environment powered by **Monaco Editor** and **Pyodide** (CPython compiled to WebAssembly). Learners and educators can move fluidly between visual Snap*!* blocks and real Python 3 syntax without altering the classic Snap*!* interface when Python mode is turned off.

```{figure} images/side-by-side-turtle.png
:name: fig-side-by-side-turtle
:alt: Snap! and Python Side-by-Side view showing synced Snap! hat, custom, list comprehension, and pen blocks on the left, a vibrant six-petal filled turtle star rosette on the Snap! Stage in the center, and Monaco Editor plus an interactive Python REPL on the right.
:width: 100%

**Side-by-Side Mode (`python.html` or `snap.html#python`)**: Snap*!* blocks on the left stay bidirectionally synchronized with Python 3 code in Monaco Editor on the right, while `turtle` commands draw directly onto the Snap*!* Stage and the interactive `>>>` REPL shares live program state below.
```

## Three Ways to Work

Because classic Snap*!* projects should load without visual clutter, the Python environment leaves `snap.html` completely unchanged by default and offers three flexible views:

| View Mode | How to Open | Best For |
| :--- | :--- | :--- |
| **Snap*!* Only (Default)** | Open `snap.html` normally, or click **Snap! Only** in the Python toolbar | Pure block-based programming with zero extra UI panels |
| **Side-by-Side View** | Open `python.html`, visit `snap.html#python` (or `?python=1`), or enable **Python Side-by-Side** in the Snap*!* **Settings (⚙)** menu | Learning how blocks and Python correspond, live cursor-to-block highlighting, and dual execution |
| **Python-Only View** | Visit `python.html?view=python-only`, or click **Python Only** in the Python toolbar (or **Python-only View** in Snap*!* Settings) | Full-window multi-file Python projects with an optional live 480×360 **Stage / Turtle Graphics** preview panel |

```{note}
Everything runs **100% in your browser** via WebAssembly (Pyodide). No code is ever sent to an external execution server, and most of the Python Standard Library (`math`, `random`, `statistics`, `itertools`, `functools`, `collections`, `json`, `re`, `datetime`, `fractions`, `decimal`, `dataclasses`, `unittest`, and more) works out of the box.
```

## Quick Tour

1. **Edit Either Side**:
   - Drag, snap, or edit blocks in the Snap*!* Scripts area and watch the active `.py` file update automatically.
   - Type Python 3 in Monaco Editor (with **Auto-Sync** active, or click **⇄ Sync Blocks**) to materialize native Snap*!* blocks—including event hat blocks, custom blocks, `lambda` rings, and list comprehensions (`map` / `keep`).
2. **Click Any Line to Highlight Its Block**:
   - Moving the text cursor onto a statement in Monaco flashes an outline around the corresponding `BlockMorph` in the Snap*!* Scripts pane so students can trace code line by line.
3. **Run Python (`▶ Run` or `Ctrl+Enter` / `Cmd+Enter`)**:
   - Executes your active `.py` script (and any imported `.py` modules in your project) in CPython/Pyodide, drawing `turtle` graphics onto the Snap*!* Stage and streaming `print()` output and real Python tracebacks to the console.
4. **Experiment in the Interactive Console (`>>>`)**:
   - Type expressions or multi-line statements (`for`, `def`, `class`) into the bottom **Interactive Python Console** to inspect variables, call functions you just defined, or nudge the turtle live.
