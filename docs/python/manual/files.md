---
title: Files and projects
---

## The File menu

:::{figure} images/files.png
:alt: The code pane with its File menu open, one of Snap!'s menus, offering Open into this document, Add files, New file and Save as Sprite.py. Behind it the tabs show two files of the project, helpers.py and words.txt, next to Global, Stage and Sprite.
:label: fig-files

The File menu, and two files of the project among the tabs.
:::

Open into this document…
: Reads a file from your computer and makes it the text of the tab that is
  showing. For a sprite that is its program: it runs there and becomes
  blocks where it can. (The editor's undo brings the old text back.)

Add files…
: Adds one or more files to the project, each with a tab of its own.

New file…
: An empty file of the project. Snap<em>!</em> asks for its name.

Save as …
: Downloads the tab that is showing: `Sprite.py`, or a file under its own
  name.

Remove this file
: Takes a file out of the project. (The menu has this item while a file
  is showing.)

Files can also be **dropped** onto the pane: one file onto an empty
document is opened into it, anything else is added to the project. A
`.py` file dropped onto Snap<em>!</em> itself goes to the pane as well.

## A project of several files

The tabs *Global*, *Stage* and one per sprite are the documents that go
with blocks. A project can have **files** next to them:

* **modules** — `helpers.py` — for the program to import;
* **data** — `words.txt`, `scores.csv` — for the program to read.

For a running program the files are simply there, in the folder it runs
in:

```python
import helpers                      # helpers.py, a file of the project
from snap import *                  # inside helpers.py, to use the blocks

with open("words.txt") as file:     # a data file of the project
    words = file.read().split()

with open("report.txt", "w") as file:   # appears as a new tab
    file.write(f"{len(words)} words\n")
```

A file that the program **writes** shows up as a tab when the program has
finished, and a file it changed has its new text. An error inside a file
is marked in that file's tab.

Files are not turned into blocks; they are Python (or text) and stay that.

## Saving

Nothing special is needed: **save the Snap<em>!</em> project** — to your
computer or to the cloud — the way you always do. The project file is an
ordinary Snap<em>!</em> project. Along with the blocks it carries

* the text of each document as you typed it,
* the files,
* the view the pane was in.

When the project is opened again — in `python.html`, or in
Snap<em>!</em>, which fetches the Python pane because the project asks for
it — the text is there as you left it. If somebody changed the blocks in
the meantime without the pane, the blocks win: the text is written anew
from them.

A Snap<em>!</em> that cannot load the pane still opens the project. The
scripts are ordinary blocks; Python-only code sits in the blocks of the
*Python* palette; and saving again keeps everything the pane stored.
