# Step 4 — Files, projects, cloud and extension hooks

**Status:** implemented (see "Outcome" below)

* **Open .py**: file picker (multiple files) and drag & drop; a folder
  picker (`webkitdirectory`) for multi-file projects. A file whose name
  matches a sprite (`Sprite.py`) becomes that sprite's module; others
  become plain modules importable from any sprite module (they are written
  into the runtime's file system before each run).
* **Save .py**: current file; **Save all** as a `.zip`-free bundle (one
  download per file) — or, preferred, the project.
* **Projects**: ADR-9 — a `<python>` element inside each scene of the
  normal project XML. Saving/loading through Snap!'s own File and Cloud
  menus therefore just works. `python.html#open:<url>` and
  `#cloud:Username=…&ProjectName=…` are forwarded to Snap!.
* **snap.html integration**: `src/python-mode.js` (additive extension)
  adds "Open in Python mode…" to the File menu; it stores the current
  project in `sessionStorage` and opens `python.html`, which picks it up.
* **Extension primitives** (`SnapExtensions.primitives`):
  `py_run(code)`, `py_eval(expr)` (reporter, async), `py_print(text)`,
  `py_status()` — so block programs can call Python, and libraries can be
  built on top. Menus: `py_files`.

## Outcome

* Implemented in `src/python-mode.js` (project XML, menu, primitives) and
  `python/js/app.js` (files UI); tests in
  `tests/specs/93-python-projects.spec.js` and `92-…` (`py_eval`).
* The hand-over uses `localStorage`, not `sessionStorage` (ADR-11).
* "Save all" was dropped: saving the project saves all files.
* Stale-text detection works through the `hash` attribute (the sprite's
  fingerprint when the text was saved).
