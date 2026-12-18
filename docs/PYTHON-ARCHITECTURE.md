# Snap*!* Side-by-Side Language Extension Architecture & Python Prototype

This document describes the architecture, extension APIs, bidirectional AST/XML translation rules, accessibility integration, and Snap*!*Cloud XML persistence created for the **Snap*!* + Python Side-by-Side** prototype—as well as how additional client-side/WebAssembly languages (**JavaScript**, **Ruby**, **Lua**, **Pyret**) plug into the exact same extension surface.

---

## 1. Design Goals & Prior Art Considered

### Core Constraints
1. **Do Not Alter Default Snap*!* UI**: Opening `snap.html` starts in `'snap'` mode with zero visual changes, zero extra network requests for Monaco or Pyodide, and 100% pass rate on all existing Snap*!* accessibility tests. Side-by-Side (`'split'`) and Python-Only (`'code'`) views activate via **Project Settings (⚙)**, URL hash/query (`snap.html#python`, `?python=1`, `?view=python-only`), or the dedicated `python.html` entry page.
2. **Additive Extension Layer (Zero Destructive Core Edits)**: Built atop `SnapExtensions` (`src/extensions.js`) via `src/extension-api.js`, following the exact additive wrapper pattern established by `src/execution-log.js` and proposed in `docs/A11Y-API-PROPOSAL.md`.
3. **Prior Art Informed by Pyret, Stride/Strype, and `code2blocks`**:
   - **Pyret Demo (`pyret/inline.html`, `pyret/transpile.xml`)**: Demonstrated embedding Snap*!* beside a text pane using `SnapAPI` (`src/api.js`), but used a fixed 50/50 iframe/div split without bidirectional AST sync, without Morphic parallel-DOM accessibility cooperation, and without multi-file or Snap*!*Cloud persistence.
   - **Stride / Strype Frame-Based Editors**: Highlighted the pedagogical value of structural correspondence between visual frames/blocks and real Python text (live cursor-to-block outline flashing, immediate structural feedback on syntax errors, and avoiding brittle regex translation). We achieve structural fidelity while preserving **100% authentic Python 3 text editing** in Monaco Editor so learners write real `.py` files and see genuine CPython error messages.

---

## 2. General Extension APIs (`src/extension-api.js`)

To avoid hard-coding Python into Snap*!* core, `src/extension-api.js` extends `window.SnapExtensions` with four language-agnostic capabilities:

### 2.1 `SnapExtensions.events`
Lifecycle pub/sub bus (`on(event, fn)`, `off(event, fn)`, `emit(event, payload)`) emitting:
- `ideReady` — fired when `IDE_Morph.prototype.openIn` finishes constructing the IDE.
- `scriptChanged` — fired on `SpriteMorph.prototype.recordUserEdit` whenever blocks, scripts, or custom block definitions change.
- `spriteSelected` — fired when `IDE_Morph.prototype.selectSprite` switches the active sprite/stage.
- `projectLoaded` — fired after `IDE_Morph.prototype.openProjectString` / `openSceneString` / `newProject`.
- `projectSerialize` / `sceneLoad` — hooks into `Scene.prototype.toXML` and `SnapSerializer.prototype.loadScene` so extensions can persist and restore custom XML payloads cleanly inside Snap*!*Cloud project files.
- `processError` — fired when Snap*!* throws a block runtime error (`Process.prototype.throwError`).
- `dockModeChanged` — fired when switching among `'snap'`, `'split'`, and `'code'` modes.

### 2.2 `SnapExtensions.domRoots` (Morphic Parallel-DOM Cooperation)
Snap*!*'s accessibility layer (`src/accessibility.js`) attaches a document-level capture `keydown` listener (`WorldMorph.prototype.handleA11yKeydown`) that intercepts `Tab`, `Enter`, and `Space` whenever `world.focusedMorph` is `null`. Without cooperation, pressing `Space`, `Enter`, or `Tab` inside a docked text editor or REPL input would be hijacked by Morphic!

`SnapExtensions.domRoots.register(element)` solves this cleanly:
- When DOM focus resides inside any registered extension root (e.g., `#snap-ext-dock`), `handleA11yKeydown` delegates to native browser keyboard handling.
- When focus blurs out of Morphic into a registered DOM root, `handleA11yBlur` clears Morphic's visual focus ring while retaining `tabIndex = 0` on the last focused Snap*!* morph so `Shift+Tab` returns seamlessly back into Snap*!*.
- In `'split'` and `'code'` modes, `<canvas id="world" aria-hidden="true">` has its `tabindex` toggled to `-1` (and restored to `0` in `'snap'` mode) so assistive technologies never encounter a focusable `aria-hidden` element (`axe-core` `aria-hidden-focus`).

### 2.3 `SnapExtensions.dock`
Manages the side-by-side and code-only viewport geometry:
- `'snap'` (default): Morphic `#world` occupies `100%` width; `#snap-ext-dock` and `#snap-ext-splitter` are `hidden`.
- `'split'`: Resizes `world.worldCanvas` to the left `ratio` (`20%–80%`, calling `world.changed()` and `ide.fixLayout()`), renders a keyboard- and pointer-accessible WAI-ARIA `role="separator"` splitter (`ArrowLeft` / `ArrowRight`, `Shift+Arrow`, `Home` / `End`), and mounts `#snap-ext-dock` on the right.
- `'code'`: Hides the Snap*!* block panes while keeping `IDE_Morph` and `StageMorph` alive in memory so `turtle` graphics and `snap.*` primitives continue rendering onto `ide.stage` (mirrored live onto the 480×360 Stage Preview canvas).

### 2.4 `SnapExtensions.languages` (Multi-Language Registry)
Registers client-side text language adapters via `SnapExtensions.languages.register(id, adapter)`:

```js
SnapExtensions.languages.register('python', {
    id: 'python',
    label: 'Python 3',
    fileExtension: '.py',
    monacoLanguage: 'python',
    blocksToCode(sprite, ide, options) { ... },
    codeToBlocks(code, sprite, ide, options) { ... },
    runCode(code, context) { ... },
    evalRepl(line, context) { ... },
    resetRuntime() { ... }
});
```

#### Adding Future Client-Side / WASM Languages
Because the dock, Monaco loader, ARIA tablist, Stage preview, and `<scene>` XML hooks are decoupled from Python's grammar and runtime, future languages slot into `SnapExtensions.languages.register(...)`:
- **JavaScript**: Browser-native Web Worker / `AsyncFunction` sandbox + `acorn` AST ↔ Snap*!* XML mapper (`monacoLanguage: 'javascript'`, `.js`).
- **Ruby**: `@ruby/wasm-wasi` (`ruby.wasm`) in-browser CRuby VM + Prism AST mapper (`monacoLanguage: 'ruby'`, `.rb`).
- **Lua**: `wasmoon` (Lua 5.4 compiled to WebAssembly via Emscripten) + `luaparse` AST mapper (`monacoLanguage: 'lua'`, `.lua`).
- **Pyret**: Client-side Pyret runtime (`pyret/inline.html` successor) using `SnapExtensions.dock` instead of bespoke iframes (`monacoLanguage: 'python'` or custom Monarch tokenizer, `.arr`).

---

## 3. Bidirectional Python 3 ↔ Snap*!* Transpiler (`src/python/transpiler.js`)

### Architecture
`src/python/transpiler.js` is a zero-dependency dual Browser/CommonJS module containing:
1. **Python 3 Lexer (`tokenizePython`)**: Handles `INDENT` / `DEDENT`, implicit parenthesized line joining, f-strings, triple-quoted strings, decorators, and exact line/column spans.
2. **Recursive-Descent + Pratt Expression Parser (`parsePython`)**: Produces a Python 3 AST covering module imports, `@decorators`, `def`, `class`, `if`/`elif`/`else`, `while`, `for ... in range(...)` / `for x in seq`, `try`/`except`, assignments, augmented assignments, slices/subscripts, `lambda`, `ListComp`, boolean/comparison chains, and calls.
3. **Python AST → Snap*!* XML (`pythonToSnapXML` & `applyPythonToSprite`)**:
   - Emits `<scripts>` XML + `<blocks>` XML (`CustomBlockDefinition`s for user `def` functions).
   - Maps `@snap.when_*` decorators to Snap*!* event hat blocks (`receiveGo`, `receiveKey`, `receiveInteraction`, `receiveMessage`, `receiveOnClone`, `receiveCondition`).
   - Maps `lambda` to `<block s="reifyReporter"><autolambda>...</autolambda><list>...</list></block>` and calls of lambda variables to `<block s="evaluate">`.
   - Maps `[expr for x in seq if cond]` to Snap*!*'s higher-order `reportMap` and `reportKeep` blocks.
   - Translates 0-based Python list subscripts (`seq[0]`, `seq[i]`, `seq[-1]`) to 1-based Snap*!* `reportListItem` / `doReplaceInList` (`1`, `i + 1`, `last`).
   - Maps full OOP `class` definitions, custom `@decorators`, arbitrary `import`s, and complex Python statements to structured helper blocks defined in `libraries/python_module.xml` (`python class %s ( %s ) %code`, `python decorated %s %code`, `python import %s`, `python exec %code`, `python eval %code`).
   - Binds `ide.serializer.scene = new Scene(ide.stage)` before `sprite.synchScriptsFrom(...)` so newly installed global `CustomBlockDefinition`s resolve immediately without turning into `errorObsolete`.
4. **Snap*!* XML → Python 3 (`xmlToPython` & `spriteToPython`)**:
   - Walks live sprite scripts and user `CustomBlockDefinition`s, reconstructing clean PEP-8 Python 3 with an accurate `sourceMap` (`{ startLine, endLine, selector, blockMorph }`) used for live Monaco cursor → `BlockMorph.flashOutline` highlighting and runtime error block halos.

---

## 4. Client-Side Pyodide Runtime, Stage Turtle Bridge, & REPL (`src/python/runtime.js`)

- **Local-First WASM Loader**: Probes `./vendor/pyodide/pyodide.js`, `./tests/node_modules/pyodide/pyodide.js`, and finally `https://cdn.jsdelivr.net/pyodide/v0.29.5/full/pyodide.js` so offline bundles, CI tests, and static web deployments all work seamlessly.
- **Multi-File Virtual Filesystem (`/workspace_py`)**: Before running any script or REPL line, writes all `.py` tabs into `/workspace_py` on Pyodide's MEMFS, prepends `/workspace_py` to `sys.path`, and evicts modified workspace module names from `sys.modules` so cross-file `import`s always reflect live editor edits.
- **`turtle` & `snap` Python Modules**: Installed into `sys.modules['turtle']` and `sys.modules['snap']`, delegating through a JS bridge directly onto `ide.currentSprite` and `ide.stage`:
  - Supports procedural (`turtle.forward`, `turtle.begin_fill`, `turtle.end_fill`, `turtle.circle`) and OOP (`turtle.Turtle()`, `turtle.Screen()`) APIs.
  - Polygon fills (`begin_fill` / `end_fill`) render directly onto `ide.stage.penTrails()` context so turtle fills composite cleanly with Snap*!* pen trails.
- **Non-Blocking `SnapExtensions.primitives`**: Registers `py_exec`, `py_eval`, `py_import`, `py_define_class`, `py_define_decorated`, `py_call`, and `py_reset` using Snap*!*'s polling `Process.prototype.doYield()` pattern so Snap*!* block threads can invoke Pyodide without freezing Morphic's 60 FPS animation loop.
- **Authentic Tracebacks & Interactive REPL**: Uses Python's `traceback` and `code.InteractiveConsole` modules, stripping internal `_snap_py_runner` frames so learners see real `File "sprite.py", line N` messages with clickable editor + block jump buttons.

---

## 5. Snap*!*Cloud XML Persistence (`src/python/workspace.js`)

Snap*!*Cloud stores and loads projects as `<project>` / `<scene>` XML strings via `IDE_Morph.prototype.getProjectXML()` and `IDE_Morph.prototype.openProjectString()`.

`src/extension-api.js` and `src/python/workspace.js` hook `Scene.prototype.toXML` and `SnapSerializer.prototype.loadScene` to embed:

```xml
<python-workspace version="1" active="main.py" mode="split" auto-sync="true">
  <file name="sprite.py" sprite="Sprite">...</file>
  <file name="helpers.py">...</file>
</python-workspace>
```

- **Backwards Compatibility**: Standard Snap*!* ignores unknown child elements under `<scene>`, while synced Snap*!* blocks and `python_module.xml` custom block definitions are saved natively in `<blocks>` and `<sprites>`.
- **Zero Backend Changes**: Works immediately with existing `@snap-cloud/snapCloud` save, load, remix, and `.xml` file export/import workflows.

---

## 6. File Map

| Path | Responsibility |
| :--- | :--- |
| `src/extension-api.js` | General `SnapExtensions.{events,domRoots,dock,languages}` API |
| `libraries/python_module.xml` | Snap*!* custom block definitions for Python OOP, decorators, imports, and eval/exec |
| `src/python/transpiler.js` | Zero-dependency Python 3 lexer, AST parser, and bidirectional Snap*!* XML transpiler |
| `src/python/runtime.js` | Pyodide WASM loader, `/workspace_py` multi-file sync, `turtle` + `snap` bridges, REPL, `py_*` primitives |
| `src/python/monaco-loader.js` | Local-first Monaco loader, WCAG AA themes (`snap-py-dark`, `snap-py-light`, `hc-black`), Tab Focus Mode, `<textarea>` fallback |
| `src/python/workspace.js` | Multi-file `.py` model, sprite bindings, cursor-to-block highlighter, `<python-workspace>` Cloud XML |
| `src/python/ide-pane.js` | Accessible toolbar, ARIA tablist, inline file prompts, 480×360 Stage preview, interactive REPL & traceback UI |
| `src/python/snap-python.css` | Stylesheet for Dark, Light, and High-Contrast themes and responsive dock layout |
| `python.html` | Dedicated Side-by-Side / Python-Only entry page (`snap.html` remains unaltered by default) |
| `tests/specs/90-python-a11y.spec.js` | `@axe-core/playwright` WCAG 2.0/2.1 A/AA & keyboard accessibility test suite |
| `tests/specs/95-python-prototype.spec.js` | End-to-end bidirectional sync, OOP/decorator, Pyodide stdlib/turtle/REPL, multi-file, and Cloud XML tests |
| `.github/workflows/tests.yml` | GitHub Actions workflow running Playwright + `axe-core` on every push and PR |
| `docs/manual-python/` | JupyterBook 2 (MyST Markdown) chapters & high-DPI screenshots for the Snap*!* Manual |
