# Plan 08 — Python files, and projects of several

*Status: planned.* Requirements touched: R7 (open `*.py` files; maybe
multi-file projects), R4 (the standard library: `open()`, `import`), R3.

## Goal

A `.py` file from the disk can be brought into the project — as the code of
a sprite, where it runs and becomes blocks, or as a file of its own that
the others `import`. What is in the pane can be saved as `.py` again. A
project can carry any number of such files, and data files next to them.

## Model

* The documents that belong to **blocks** stay what they are: Global,
  Stage, one per sprite. Opening a file *into* one of them replaces its
  text — which then becomes blocks like anything typed there.
* Next to them a project has **files**: `helpers.py`, `words.txt`. They are
  tabs of the pane like the others, are not turned into blocks, and exist
  for the program in the folder it runs in: `import helpers`,
  `open("words.txt")`. A file the program writes shows up as a tab.
* Files are saved with the project (the hidden `__python__` variable, D11).

## Deliverables

1. **The pane** (language-neutral): a *File* menu button in the toolbar —
   a real menu (`aria-haspopup="menu"`, arrow keys, Escape) — with
   *Open into this document…*, *Add files…*, *New file…*, *Save as…*,
   *Remove this file*. Files dropped onto the pane are added (a single
   file dropped onto an empty document is opened into it).
2. **`project.js`**: the list of files (add, remove, unique names),
   opening into a document, saving a document under a sensible name
   (`Sprite.py`), keeping the files in the project's hidden variable and
   reading them back when a project is opened.
3. **Python**: before a run (and before the console or a "python" block
   uses Python) the files are written to the folder `/project` of
   Pyodide's file system, which is the working directory and first on
   `sys.path`; modules of an earlier run are forgotten so that an edited
   file is imported anew. Errors inside a file are marked in its tab.
   After a run, files the program wrote or changed are read back.
4. **Snap!**: a `.py` file dropped onto Snap! itself (which would
   otherwise be imported as a text value) goes to the pane.
5. **Tests** — `tests/specs/98-python-files.spec.js`: the menu with the
   keyboard, opening into a sprite (blocks appear), adding modules and
   importing them, editing a module between runs, data files read and
   written, an error in a module, saving (the downloaded file), removing,
   dropping, files survive saving and loading the project, axe.

## Exit criteria

* A program of three files (a sprite's code importing two modules, one of
  them reading a data file) runs.
* Open → edit → Save gives back the edited file under its own name.
* The File menu can be used with the keyboard alone and passes axe.

## Out of scope

Folders and packages, binary files, zip archives, renaming a file in
place.
