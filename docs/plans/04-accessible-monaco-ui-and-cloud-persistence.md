# Plan 04: Accessible Monaco Text IDE, Multi-File `*.py` Workspace, Views, and Snap!Cloud Persistence

## Status
- **Step**: 4 of 6
- **Goal**: Build the accessible side-by-side and Python-only text IDE (Monaco Editor + accessible fallback), multi-file `*.py` workspace manager, live bidirectional block/code sync, interactive REPL UI, `python.html` entry page, and backwards-compatible Snap!Cloud `<scene>` XML serialization.

---

## 1. Architectural Decisions & Rationale

### ADR-07: Accessible Monaco Editor Integration (`src/python/monaco-loader.js`)
- **Decision**: Integrate **Monaco Editor (`v0.58.0`)** with local-first loading (`./vendor/monaco/vs` -> `./tests/node_modules/monaco-editor/min/vs` -> jsDelivr CDN -> accessible `<textarea>` fallback), configured specifically for WCAG 2.1 AA and screen-reader usability.
- **Accessibility Safeguards**:
  1. `accessibilitySupport: 'on'` and dynamic `ariaLabel` (`"Python Code Editor — <filename>"`).
  2. **Keyboard Trap Prevention (WCAG 2.1.2)**: Expose an explicit **"Tab Moves Focus"** toggle button (`aria-pressed`) in the editor toolbar (alongside Monaco's `Ctrl+M` shortcut) so keyboard-only users can toggle `Tab` between indenting Python code and moving focus to the next control at any time.
  3. **High-Contrast & Theme Parity**: Support Dark (`vs-dark`), Light (`vs`), and High-Contrast (`hc-black`) themes with WCAG AA (>= 4.5:1) contrast across all custom chrome, file tabs, diagnostics, and REPL controls.
  4. **Snap! & Turtle IntelliSense + Inline Markers**: Register completion and hover providers for `snap.*` and `turtle.*` APIs, and render real Python `SyntaxError` / runtime traceback locations via `monaco.editor.setModelMarkers`.

### ADR-08: Multi-File `*.py` Project Model (`src/python/workspace.js`)
- **Decision**: Maintain a per-scene virtual Python workspace supporting both **sprite-bound `.py` modules** (e.g. `sprite.py` <-> `"Sprite"`, `stage.py` <-> `"Stage"`) and **standalone `.py` modules** (e.g. `utils.py`, `models.py`).
- **Rationale**:
  - Opening single or multiple `*.py` files (via the toolbar's multi-file picker or drag-and-drop onto Snap!/Python) populates tabs in an ARIA `role="tablist"` bar and syncs every file into Pyodide's `/workspace_py` directory so cross-file `import` statements work natively in the browser.
  - Sprite-bound files synchronize bidirectionally with their Snap! sprite's scripts, while standalone helper modules remain pure Python files without cluttering sprite canvases unless bound.

### ADR-09: Non-Intrusive Entry Points (`snap.html` settings/hash + `python.html`) & Live Stage Mirror in Python-Only View
- **Decision**:
  - Keep `snap.html` 100% unaltered at startup (`mode = 'snap'`), adding **"Python Side-by-Side"** and **"Python-only View"** toggles in **Settings -> Project settings...**, URL hash activation (`#python`, `#python-only`), and auto-open when a `.py` file is dropped or a Python-enabled project XML is loaded.
  - Provide **`python.html`** as a dedicated second entry page that opens directly in Side-by-Side mode (`?view=split`, default) or Python-Only mode (`?view=python-only`).
  - In **Python-Only View**, include a toggleable **Stage / Turtle Graphics Preview** canvas that mirrors Snap!'s off-screen 480×360 `StageMorph` live so `import turtle` drawings and sprite speech bubbles are immediately visible without leaving Python-Only View.

### ADR-10: Snap!Cloud Project Serialization (`<python-workspace>` in `<scene>`)
- **Decision**: Persist the workspace inside Snap!'s standard `<scene>` XML via `SnapExtensions.events` (`sceneSerialize` / `sceneDeserialize`):
  ```xml
  <scene name="..." pythonmode="split" ...>
    ...standard Snap! scene elements (notes, blocks, stage, sprites, scripts)...
    <python-workspace version="1" active="sprite.py" autosync="true">
      <file name="sprite.py" sprite="Sprite">...</file>
      <file name="utils.py">...</file>
    </python-workspace>
  </scene>
  ```
- **Rationale**:
  - `Cloud.prototype.saveProject` and `ide.getProjectXML()` / `ide.loadProjectXML()` transport standard project XML strings to and from Snap!Cloud (`snap.berkeley.edu`).
  - Vanilla Snap! (`SnapSerializer.prototype.loadScene`) queries child elements by name (`childNamed('notes')`, `childNamed('stage')`, etc.) and ignores unknown child elements, guaranteeing 100% backwards compatibility: opening a Snap!+Python project in vanilla Snap! still loads and runs all synced blocks, custom blocks, sprites, and variables!

---

## 2. Deliverables for Step 4

1. `docs/plans/04-accessible-monaco-ui-and-cloud-persistence.md` (this plan, committed first).
2. `src/python/monaco-loader.js`: Monaco Editor AMD loader, Tab Focus Mode manager, Snap!/Turtle completions & hovers, markers, and accessible `<textarea>` fallback.
3. `src/python/snap-python.css`: WCAG AA accessible layout & theme stylesheet (dark, light, and high-contrast).
4. `src/python/workspace.js`: Multi-file `*.py` state, bidirectional Snap! <-> Python sync controller, cursor-to-block flash bridge, and `<python-workspace>` Snap!Cloud XML serializer/deserializer.
5. `src/python/ide-pane.js`: Accessible DOM workspace UI (View switcher, action toolbar, ARIA `tablist` file bar, Monaco host, collapsible Stage/Turtle preview for Python-Only view, live output/traceback log with clickable line jumps, and interactive `>>>` REPL).
6. Wire into `snap.html`, create `python.html`, update `sw.js`, and add `monaco-editor@0.58.0` to `tests/package.json`.
