# Files and projects

## Files

The tabs above the editor are the project's Python files.

* A file with the **blocks** badge belongs to a sprite (or the stage) and
  is kept in step with its scripts. It is named after the sprite
  (`Sprite.py`); renaming, adding or deleting a sprite in Snap<em>!</em>
  renames, adds or removes the file. Selecting the file selects the
  sprite, and the other way round.
* Any other file is plain Python. Use **New file** to create one.

| | Mouse | Keyboard, on the tabs |
|---|---|---|
| Switch file | click the tab | {kbd}`←` {kbd}`→` {kbd}`Home` {kbd}`End` |
| Rename | | {kbd}`F2` |
| Remove | | {kbd}`Delete` |

Files can import each other: with `helpers.py` in the project,
`import helpers` works in every other file.

## Opening and saving `.py` files

* **Open…** reads one or several `.py` files from your computer into the
  project. Dragging files onto the page does the same.
* **Download** saves the file that is open.
* A link can open a file directly: `python.html?py=https://…/program.py`
  (the server must allow cross-origin requests).

Opening a file that has the name of a sprite's file replaces that sprite's
program — its blocks are rebuilt from the file.

## The Snap<em>!</em> project carries the Python

Python files are **part of the Snap<em>!</em> project**. Whatever you do
to save the project saves them:

* *Save* to the Snap<em>!</em>Cloud or the browser,
* *Export project…* to an XML file,
* sharing a project link.

and opening a project in `python.html` — from the cloud, from a file, by
dropping an XML file on the page, or with the same `#open:` and
`#present:` links that work for `snap.html` — brings them back.

:::{note}
How it works: the files are stored in a hidden global variable of the
project, `__python_files__`. Nothing on the server had to change, and a
project that passes through ordinary Snap<em>!</em> keeps its Python
files: Snap<em>!</em> saves the variable like any other.
:::

For a sprite's file, what is stored is the text *as you wrote it*. When
the project is opened again:

* if the sprite's blocks are unchanged, you get your text back, comments
  and layout included;
* if the blocks were edited meanwhile — in ordinary Snap<em>!</em>, say —
  the blocks win and the file is regenerated from them.

## Opening Snap<em>!</em> projects that never saw Python

Any Snap<em>!</em> project can be opened. Every sprite gets a file with
the translation of its scripts; blocks that have no Python name appear as
`block("selector", …)` calls ([](blocks-and-python.md)). Nothing is added
to the project until you change a file.

Projects that used Python code blocks contain two extra custom blocks,
*Python* and *Python value*. In ordinary Snap<em>!</em> they are visible
and harmless; running them there reports a missing extension.
