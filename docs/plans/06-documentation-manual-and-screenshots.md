# Plan 06: JupyterBook 2 Manual Chapters, Architecture Reference, and Verified Screenshots

## Status
- **Step**: 6 of 6
- **Goal**: Produce JupyterBook 2 (MyST Markdown) user manual chapters with high-DPI screenshots ready for integration into the Snap! Manual, comprehensive developer architecture documentation (`docs/PYTHON-ARCHITECTURE.md`) covering the extension APIs, Snap!Cloud XML format, and future client-side/WASM language adapters, and update `docs/README.md` and `DEVLOG.md`.

---

## 1. Documentation Structure & Rationale

1. **JupyterBook 2 / MyST Markdown Manual (`docs/manual-python/`)**:
   - The Snap! Manual uses JupyterBook 2 (`mystmd`). Structuring the user-facing documentation as a self-contained MyST book (`myst.yml` + modular `.md` chapters with `{note}`, `{tip}`, `{important}` admonitions and `{figure}` directives with descriptive `:alt:` text) allows chapters to be built standalone with `myst start` / `jupyter-book start` or dropped directly into the upstream Snap! Manual table of contents.
   - **Chapters**:
     - `myst.yml`: JupyterBook 2 / MyST project and TOC configuration.
     - `index.md`: Overview of Snap! + Python Side-by-Side, launching from `snap.html` (Project Settings or `#python`) vs `python.html` vs Python-Only view (`?view=python-only`), and first turtle + blocks tour.
     - `bidirectional-editing.md`: Complete bidirectional mapping reference covering event hat decorators (`@snap.when_flag_clicked`, `@snap.when_key_pressed`, etc.), motion/pen/looks/control/operators, 0-based Python <-> 1-based Snap! list indexing, `lambda` <-> Snap! rings, list comprehensions <-> `map`/`keep`, custom `def` blocks, and special handling for full Python OOP `class` and custom `@decorator` definitions.
     - `turtle-and-repl.md`: Client-side Python Standard Library execution via Pyodide (WASM), procedural & OOP `turtle` graphics on the Snap! Stage, the `snap` runtime bridge, the interactive `>>>` REPL, and authentic Python tracebacks with one-click editor & block navigation.
     - `projects-and-cloud.md`: Opening and downloading `*.py` files, multi-file Python projects with cross-file `import`s, sprite-linked vs pure-Python modules, and backwards-compatible Snap!Cloud `<python-workspace>` XML persistence.
     - `accessibility.md`: Screen-reader & keyboard navigation guide (Tab Focus Mode `Ctrl+M`, ARIA landmarks, resizable splitter keyboard controls, tablist navigation, Dark/Light/High-Contrast WCAG AA themes).

2. **Verified High-DPI Screenshots (`docs/manual-python/images/`)**:
   - Captured via headless Chromium at `1440x900` (`deviceScaleFactor: 2`) and visually inspected:
     - `side-by-side-turtle.png`: Side-by-Side Snap! blocks + Monaco Editor + interactive REPL + colorful filled turtle rosette on the Snap! Stage.
     - `python-only-multifile.png`: Full-window Python-Only view with multi-file tabs (`sprite.py`, `shapes.py`, `main.py`), cross-file import + `statistics` stdlib output, and the live 480×360 Stage/Turtle preview panel.
     - `python-error-diagnostics.png`: Authentic Python `ZeroDivisionError` traceback, `"Go to sprite.py, line 13"` jump button, inline Monaco error squiggle, and red error halo on the corresponding Snap! block.
     - `python-oop-decorators.png`: Python OOP `class PolygonArtist` and custom `@log_action` decorator round-tripped to Snap! `python class` / `python decorated` blocks and executed in Pyodide.

3. **Developer & Extension Architecture Guide (`docs/PYTHON-ARCHITECTURE.md`)**:
   - Documents the general extension API (`SnapExtensions.events`, `SnapExtensions.languages`, `SnapExtensions.domRoots`, `SnapExtensions.dock`), comparisons with Pyret (`pyret/inline.html`) and Stride/Strype frame-based editors, step-by-step recipe for adding JavaScript, Ruby (`ruby.wasm`), Lua (`wasmoon`), or Pyret language adapters, bidirectional AST/XML invariants, and `<python-workspace>` Snap!Cloud XML schema.
   - Linked from `docs/README.md` and summarized in `DEVLOG.md`.

---

## 2. Deliverables for Step 6

1. `docs/plans/06-documentation-manual-and-screenshots.md` (committed first).
2. `docs/manual-python/images/{side-by-side-turtle,python-only-multifile,python-error-diagnostics,python-oop-decorators}.png`
3. `docs/manual-python/{myst.yml,index.md,bidirectional-editing.md,turtle-and-repl.md,projects-and-cloud.md,accessibility.md}`
4. `docs/PYTHON-ARCHITECTURE.md`, plus updates to `docs/README.md` and `DEVLOG.md`.
