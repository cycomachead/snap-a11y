# Snap! + Python (`python.html`): notes for agents

User and developer docs are in `docs/python/` (start with
`architecture.md`; decisions are in `plans/00-overview-and-decisions.md`).
This file is only the non-obvious part.

## Ground rules

- `python.html` loads the **unmodified** `src/*.js`. Do not patch `src/`
  for this feature; wrap or poll from `python/` and record the gap in
  `docs/python/extension-api.md`.
- Its `?version=` strings for `src/` files must match `snap.html`'s when
  those change (see `caching.md`).
- Change `python/translate/mapping.js` -> run
  `node tests/scripts/python-reference.js` (spec 97 checks it).
- Screenshots: `cd tests && node scripts/python-screenshots.js`.

## Traps (each cost a debugging session)

- **Pyodide only runs in module workers** (`new Worker(url, {type:
  'module'})`, dynamic `import()` of `pyodide.mjs`).
- **Any `IDE_Morph` config option forces `newProject()`**, which clears
  `location.hash` and so disables `#open:`. Create the IDE with no config.
- **The a11y layer's keydown listener is on `document`.** It is re-scoped
  in `app.scopeSnapKeys`; without that, Enter / Space / Tab typed in the
  editor operate the focused morph.
- **`serializer.scene` decides where custom blocks are looked up.** Set
  `serializer.scene = new Scene(stage)` before `synchScriptsFrom`, or
  every custom block loads as `errorObsolete`.
- **A ring's body must be a block.** `<autolambda><l>42</l></autolambda>`
  crashes the loader; wrap constants (`ringBody`).
- **Values typed into slots are strings** (`"3"`); convert numeric text
  when handing Snap! variables to Python.
- **A stop can arrive between `run` and the program starting** (imports
  are fetched asynchronously); the worker counts stops.
- **`blur()` does not reset where Tab starts**; focus something at the top
  first.
- axe needs `.include('body')` on any page that contains Snap!.
- Tests: wait for the linked file's tab before `setText` after adding a
  sprite - the sync polls every 150 ms.

## Test helpers

`tests/helpers/python.js`: `loadPython`, `py(page, app => ...)`,
`setText` (types + waits for translation), `run`, `generated`,
`setScripts`, `selectors`.
