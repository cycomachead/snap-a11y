---
title: Files and projects
---

## The File menu

:::{figure} images/files.png
:alt: The code pane with its File menu open, one of Snap!'s menus, offering Open into this document, Add files, New file and Save as Sprite.py, and below a line the three examples: Weather, Penguins and Planets. Behind the menu is the row of tabs: Global and Stage to its left and, to its right, the tab of words.txt, a file of the project. The editor shows a program that imports helpers, another file of the project, and reads words.txt.
:label: fig-files

The File menu. The project has two files of its own, `helpers.py` and
`words.txt`; each has a tab.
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

Example: …
: Opens one of the projects that come with the pane, in place of the one
  you have — see [](examples.md).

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

(run-python)=
## Opening a project: "Run Python?"

:::{figure} images/run-python.png
:alt: A dialog of Snap! with the title Run Python? It says: This project comes with Python code. Python is not confined the way blocks are: it can do everything this page can. Let it run only if you trust where the project comes from. Below are the buttons Yes and No.
:label: fig-run-python

A project that was opened asks before its Python runs.
:::

Blocks are confined to the stage. Python is not: a Python program can do
everything the page it runs in can — read what the site has stored in
your browser, use your Snap<em>!</em> account while you are logged in,
send things anywhere. For your own programs that is the point of having
real Python. For a project that somebody sent you, it is something to
decide.

So a project that you **open** — from your computer, from the cloud, by
a link — asks the first time any Python in it is about to run, whichever
way: a block, the green flag, **Run**, the prompt of the console.

* **Yes** — the project runs, and is not asked about again while it is
  open.
* **No** — none of its Python runs. Scripts that need it stop with a
  message; the blocks that are not Python work as always. The green
  flag, **Run** or the prompt asks again.

You can look first: opening a project runs nothing, and the pane shows
all of its Python.

Nothing asks for what you make yourself — a new project, or the one the
page starts with — nor for the [examples](examples.md), which come with
the pane. Importing blocks, sprites or scripts from a file makes a
project ask again. A Python *file* you open in the pane does not: it is
there to read, and runs when you run it.

Where you have switched on Snap<em>!</em>'s *JavaScript extensions*,
projects may do everything already, and Python does not ask.
