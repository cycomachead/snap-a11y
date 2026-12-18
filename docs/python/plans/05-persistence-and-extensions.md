# Plan 5 — Projects, Snap!Cloud, Python blocks and extension APIs

## Persistence

All Python files of a project are kept, as JSON, in a hidden global
variable (`__python_files__`). The variable is refreshed whenever files
change and read back whenever a project is opened, so *every* existing
way of storing a project carries the Python with it: Snap!Cloud, local
storage, exported XML, `#open:` / `#present:` URLs. No Cloud change is
needed; stock Snap! keeps the variable intact when it re-saves.

Also: open `.py` files (picker and drag & drop), download the active
file, `python.html#open:<url>.py`.

## Python blocks (Snap! extension primitives)

`SnapExtensions.primitives`:

* `py_run(code)` — command; executes Python in the shared interpreter.
* `py_eval(code)` — reporter; evaluates an expression and reports it.

These are what the "Python code" blocks from plan 4 call, so a project
with verbatim Python still runs from the green flag.

## Extension interface: what is used, what is missing

Used as-is: `IDE_Morph` configuration dictionary, `getSpriteScriptsXML`,
`broadcast`, `addMessageListener`, `SnapExtensions.primitives`,
`SnapSerializer.loadBlocks`.

Gaps to be written up as proposals in `docs/python/extension-api.md`:

1. a change notification hook (today: wrap `recordUnsavedChanges`);
2. replacing a sprite's scripts **and** definitions atomically;
3. running one block by selector with a completion callback;
4. embedding with a host-managed canvas size;
5. a project-level key/value store for extensions (today: hidden
   variable).

## Status

Implemented: `python/project.js`, `python/python-blocks.js`,
`docs/python/extension-api.md`.

Changes to the plan:

* The variable is only created once there is something to store (a plain
  file, or text that differs from what the blocks generate), so merely
  opening a project in `python.html` does not modify it.
* `?py=<url>` opens a Python file (not `#open:`, which keeps its Snap!
  meaning).
* The list of API gaps grew to nine after implementation; the IDE is
  created without a configuration dictionary because any option forces a
  new project and clears the URL hash.
