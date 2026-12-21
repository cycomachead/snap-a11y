# Plan 08 — Python files, and projects of several

*Status: done.* Requirements touched: R7 (open `*.py` files; maybe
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

## Outcome

Done as planned.

* **The File menu is a real menu** (`pane.addMenu`: WAI-ARIA menu button —
  Enter / Space / Down open it, arrows move and wrap, Home / End, Escape
  returns to the button, Tab moves on, a click elsewhere closes it;
  disabled items stay focusable and say so). It is the first reusable
  menu of the pane; the toolbar's Left / Right still walk the buttons.
* **Two ways in, on purpose.** *Open into this document…* makes the file
  the text of what is showing — for a sprite that is its code, which
  becomes blocks. *Add files…* makes files of the project. A drop follows
  the same idea: one file onto an empty document is opened into it,
  anything else is added. A `.py` file dropped onto Snap! itself goes to
  the pane instead of becoming a text value.
* **Files live in the project's hidden variable** (`project.store`, now
  language-neutral in `libraries/codepane/project.js`; `SnapPython.store`
  is the same object), so they are saved, loaded, exported and shared
  with the project. The pane notices that another project is open by the
  identity of its global variable frame — a new project named the same as
  the last one used to keep the old files.
* **Python sees them in `/project`**, the working directory and first on
  `sys.path`. They are written there only when they changed; modules
  imported from there are dropped from `sys.modules` before a run, so an
  edited module is imported anew. An error inside one is marked in its
  tab (`compile_documents` used to forget the sources of files).
* **What the program writes comes back**: after a run the text files in
  `/project` that are new or changed become files of the project.
* File tabs are named and coloured as what they are: the editor's label is
  "File words.txt", its language follows the extension.

### Checks

`tests/specs/98-python-files.spec.js`, 8 tests: the menu with the keyboard
(ARIA snapshot, focus, wrap, disabled item, Escape, outside click, axe),
*New file…* / *Remove this file* (names made unique, cancel, the stored
JSON), *Save as* (the downloaded file's name and bytes), *Open into this
document* (CRLF normalized, blocks appear, no file added), *Add files*
(modules importing each other, a data file read, a file written and one
appended to coming back, an edited module at the next run, the console),
an error and a syntax error inside a module, drops onto the pane and onto
Snap!, files surviving save → new project → load.

Specs 90 – 98 together: 212 tests, all passing. (Two older tests were
adjusted: the toolbar's Tab stop is now the File button; a check of
`type(timer())` was flaky by construction — a whole number of seconds is
an `int` — and now asks for a number.)

### Known limits

* No folders, packages or binary files; no zip of the whole project
  (the Snap! project file carries everything).
* A file is renamed by removing it and adding it again.
* *Open into this document* replaces the text without asking; the editor's
  undo brings it back.
* A cancelled file dialog is not reported by browsers; nothing happens.
