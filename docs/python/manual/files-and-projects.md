# Files and projects

The **Files** list on the left shows the project's modules:

* one **sprite module** per sprite (`Sprite.py`), synced with its blocks;
* any number of **plain modules** (`helpers.py`) — ordinary Python files
  that any sprite module can `import`.

Selecting a sprite in Snap! opens its module, and selecting a sprite module
selects its sprite.

## Opening and saving `.py` files

* **Open .py…** ({kbd}`Ctrl`+{kbd}`Shift`+{kbd}`O`) opens one or more files;
  you can also drop `.py` files onto the page. A file named like a sprite's
  module (`Sprite.py`) replaces that sprite's program (and blocks); other
  files become plain modules.
* **Open folder…** opens every `.py` file of a folder — a multi-file
  Python project.
* **Save .py** downloads the file in the editor.
* **New module…** adds an empty plain module.

## Saving projects

Save the project the usual Snap! way — **Save** ({kbd}`Ctrl`+{kbd}`S`),
the Snap!Cloud, **Export project…**. The Python files are saved *inside*
the project, so a Python-mode project is an ordinary Snap! project:

* it opens in plain Snap! (which ignores the Python files and shows the
  blocks);
* it can be shared, remixed and stored in the Snap!Cloud without any
  server changes.

If a project was changed in plain Snap! after the Python mode saved it,
the Python mode notices that the blocks no longer match the saved text
and rewrites the sprite's module from its blocks.

:::{dropdown} What the project file looks like
Each scene gets a `<python>` element listing its files:

```xml
<scene name="…">
  …
  <python version="1">
    <file name="helpers.py">def area(w, h): …</file>
    <file name="Sprite.py" sprite="Sprite" hash="…">from snap import * …</file>
  </python>
</scene>
```
:::

## Using Python from blocks

The Python mode adds extension primitives that block programs and
libraries can use (search for "py_" or find them in the *extension* block):

| Primitive | Does |
|---|---|
| `py_exec(code)` | runs Python code |
| `py_eval(expression)` | reports the value of a Python expression |
| `py_ready()` | is Python running? |
| `py_files()` | the names of the project's Python files |
| `py_file(name)` | the text of a Python file |

They use the same Python as the **Run** button, so `py_eval` can see the
variables of the last program.
