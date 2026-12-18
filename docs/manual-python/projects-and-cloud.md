# Opening `*.py` Files, Multi-File Projects, and Snap*!*Cloud

## Opening and Downloading `*.py` Files

The Python workspace supports both single-file scripts and multi-file Python packages:

- **Open `.py` Files (`Open .py`)**: Select one or multiple `*.py` files from your computer at once. Each imported file opens in its own tab in the **Python project files** bar.
- **Download `.py` (`Save .py`)**: Downloads the active tab as a standard UTF-8 `.py` file ready to run in desktop Python, VS Code, or Jupyter.
- **Create, Rename, and Delete Tabs (`+ File`, `Rename`, `Delete`)**: Add helper modules (such as `shapes.py` or `utils.py`) using an inline, keyboard-accessible filename bar without disruptive browser pop-ups.

## Multi-File Python Projects & Cross-File Imports

Every `.py` tab in your workspace is automatically synchronized into Pyodide's virtual filesystem (`/workspace_py`, added to `sys.path`) before any script or REPL command runs, with stale entries cleared from `sys.modules` so edits take effect immediately:

```python
# shapes.py
import turtle

def draw_regular_polygon(sides, length):
    for _ in range(sides):
        turtle.forward(length)
        turtle.right(360 / sides)
```

```python
# main.py
from shapes import draw_regular_polygon

draw_regular_polygon(6, 75)
```

- **Sprite-Linked Tabs (`Sprite Linked`)**: Tabs linked to a Snap*!* sprite (or Stage) bidirectionally synchronize with that sprite's blocks. Selecting another sprite in the Snap*!* corral switches to its linked `.py` file automatically.
- **Pure-Python Helper Modules**: Tabs created via `+ File` or `Open .py` default to unlinked pure-Python modules so utility libraries, data models, and unit tests do not overwrite sprite block scripts unless you explicitly toggle **Sprite Linked**.

## Python-Only View

When working on larger text-based or multi-file programs, switch to **Python Only** (`python.html?view=python-only` or the **Python Only** toolbar button):

```{figure} images/python-only-multifile.png
:name: fig-python-only-multifile
:alt: Full-window Python-Only view showing three file tabs (sprite.py, shapes.py, main.py), main.py importing draw_spiral_burst from shapes and computing statistics, a colorful 18-polygon spiral burst in the 480x360 Stage / Turtle Graphics preview panel on the right, and interactive REPL output below.
:width: 100%

**Python-Only View with Multi-File Imports and Live Stage Preview**: Full-window text IDE showing `main.py` importing `shapes.py`, rendering onto the toggleable 480×360 **Stage / Turtle Graphics** canvas, and running `statistics` queries in the interactive REPL.
```

## Saving and Loading with Snap*!*Cloud

Snap*!*Cloud stores projects as Snap*!* XML documents (`<project>` / `<scene>`). To ensure seamless compatibility with existing Snap*!*Cloud storage, sharing URLs, and local `.xml` exports **without requiring backend database changes**, the Python workspace serializes into an additive `<python-workspace>` element inside `<scene>`:

```xml
<scene name="My Snap + Python Project" ...>
  <!-- Standard Snap! notes, variables, stage, blocks, and sprites remain 100% intact -->
  <python-workspace version="1" active="main.py" mode="split" auto-sync="true">
    <file name="sprite.py" sprite="Sprite">import snap
import turtle
...</file>
    <file name="shapes.py">import turtle
...</file>
    <file name="main.py">from shapes import draw_spiral_burst
...</file>
  </python-workspace>
</scene>
```

- **100% Backwards Compatible**: Vanilla Snap*!* ignores unknown child elements on `<scene>`, so any project saved from Side-by-Side mode still opens and runs its synced blocks in standard Snap*!*.
- **Full Fidelity Round-Trip**: Re-opening the project from Snap*!*Cloud (or via **File → Open...**) restores every `.py` file, sprite binding, active tab, and auto-sync preference automatically.
