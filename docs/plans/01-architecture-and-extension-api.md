# Plan 01: Architecture, General Extension APIs, and Multi-Language Foundation

## Status
- **Step**: 1 of 6
- **Goal**: Establish a non-intrusive, accessibility-aware extension API and multi-language workspace dock for Snap! without altering the default Snap! UI.

---

## 1. Problem Statement & Requirements Addressed

The Snap! + Python side-by-side prototype has several architectural requirements that reach beyond a one-off Python widget:

1. **Use Snap!'s extension interface & build new general APIs where needed**:
   - Existing `SnapExtensions` (`src/extensions.js`) exposes `primitives`, `menus`, `buttons.palette`, `scripts`, and `urls`, while `src/api.js` exposes external IDE control (`getProjectXML`, `loadProjectXML`, `getSpriteScriptsXML`, `loadSpriteScriptsXML`, `flashSpriteScripts`, `broadcast`, `getVar`/`setVar`).
   - However, as documented in `docs/A11Y-API-PROPOSAL.md` (§1 item 15b, Tier 2), extensions like `src/execution-log.js` had to manually wrap 8+ `IDE_Morph`, `Scene`, and `SnapSerializer` methods because Snap! lacked official extension lifecycle events, custom XML persistence hooks, file-drop handlers, and DOM docking seams.
2. **Future client-side language extensibility (JavaScript, Ruby, Lua, Pyret)**:
   - The side-by-side workspace, file manager, bidirectional sync controller, and editor shell should not hard-wire Python into core Snap! hooks. Instead, Python should register through a general **`SnapExtensions.languages`** adapter contract so future client-side / WASM runtimes (`ruby.wasm`, `wasmoon` for Lua, sandboxed JS workers, Pyret) can reuse the exact same side-by-side infrastructure.
3. **Preserve the main Snap! UI & support multiple views**:
   - Opening `snap.html` normally must look and behave identically to standard Snap! (zero visual regressions, zero accessibility regressions).
   - Users must be able to enter **Side-by-Side View** or **Python-Only View** either as a toggleable mode inside `snap.html` (Project Settings menu, URL hash `#python` / `#python-only`, or dropping a `.py` file) OR via a dedicated entry page **`python.html`**.
4. **First-class Accessibility Cooperation**:
   - `src/accessibility.js` manages a parallel DOM (`world.a11yRoot`) and a document-level capture `keydown` listener (`handleA11yKeydown`) that intercepts `Tab`, `Enter`, and `Space`.
   - Any docked HTML/DOM extension pane (such as Monaco Editor, file tabs, toolbar controls, and an interactive REPL) must register as an external DOM root so `handleA11yKeydown` lets native browser keyboard navigation and screen readers operate naturally inside the DOM pane, while allowing seamless `Tab` / `Shift+Tab` traversal between Snap! and the text IDE.

---

## 2. Architectural Decisions & Rationale

### ADR-01: Additive Extension API Layer (`src/extension-api.js`)
- **Decision**: Introduce `src/extension-api.js` (loaded right after `src/api.js` and `src/execution-log.js`) to enrich the global `SnapExtensions` object with four general-purpose extension subsystems:
  1. **`SnapExtensions.events`**: Structured event bus (`on(event, fn)`, `off(event, fn)`, `emit(event, payload)`) emitting:
     - `ideReady` (`{ ide, world }`)
     - `projectLoaded` (`{ ide, project }`)
     - `newProject` (`{ ide }`)
     - `refreshIDE` (`{ ide }`)
     - `spriteSelected` (`{ ide, sprite }`)
     - `userEdit` (`{ ide, spriteName, details }`) — hooked via `IDE_Morph.prototype.recordUnsavedChanges`, which Snap! already invokes on every block/script/sprite mutation.
     - `layoutChanged` (`{ ide, situation }`)
     - `fileDropped` (`{ ide, content, name, ext, fileType, handled }`) — lets language extensions handle `.py` (or future `.rb`, `.lua`, `.js`) drops cleanly.
     - `projectSettingsMenu` (`{ ide, menu }`) — lets extensions add settings menu toggles cleanly without fragile monkey-patch chains.
     - `sceneSerialize` / `sceneDeserialize` (`{ scene, xmlNode / xmlFragments, serializer }`) — clean extension seam for embedding backwards-compatible extension data inside Snap! `<scene>` XML (for Snap!Cloud and local `.xml` files).
  2. **`SnapExtensions.languages`**: Client-side language registry (`registerLanguage(spec)`, `getLanguage(id)`, `listLanguages()`, `findLanguageForFile(filename)`):
     - Adapter contract:
       - `id` (e.g., `'python'`), `name` (`'Python'`), `fileExtensions` (`['.py']`), `monacoLanguage` (`'python'`)
       - `blocksToCode(sprite, ide, options)` -> `{ code, sourceMap, warnings }`
       - `codeToBlocks(code, sprite, ide, options)` -> `{ ok, blocksCount, diagnostics }`
       - `runtime` -> `{ init, isReady, run, evalInteractive, reset, syncFiles }`
  3. **`SnapExtensions.domRoots` & Focus Handoff**:
     - `registerDomRoot(element)` / `unregisterDomRoot(element)` / `isExternalDomTarget(node)`.
     - Wraps `WorldMorph.prototype.handleA11yKeydown` and `WorldMorph.prototype.handleA11yBlur` so that:
       - When native DOM focus is inside a registered external DOM pane (and no Snap! popup `MenuMorph` is active), Morphic's capture listener does not hijack `Tab`, `Enter`, `Space`, or arrow keys.
       - When focus leaves Snap!'s parallel DOM forward via `Tab` into the docked DOM pane, the last Snap! tab stop retains `tabIndex = 0` as the return anchor so `Shift+Tab` from the first control in the docked pane moves focus cleanly back into Snap!.
       - In `'code'` (Python-Only) mode, when the Snap! canvas is visually collapsed (`0px` width), `world.a11yRoot` is marked `aria-hidden="true"` and Morphic global Tab interception is paused so assistive technologies and `axe-core` interact solely with the visible Python-Only IDE.
  4. **`SnapExtensions.dock`**: Non-intrusive viewport manager (`setMode(ide, mode, options)`, `getMode(ide)`, `setSplitRatio(ide, ratio)`):
     - Modes:
       - `'snap'` (default in `snap.html`): Dock hidden; `WorldMorph.prototype.fillPage` uses 100% of `window.innerWidth`. Zero UI alteration.
       - `'split'` (Side-by-Side): Snap! `<canvas id="world">` occupies the left `(1 - ratio)` width (default `52%`), an accessible `role="separator"` vertical splitter sits between them (draggable by pointer AND resizable via `ArrowLeft` / `ArrowRight` / `Home` / `End` keys per WAI-ARIA Window Splitter pattern), and the docked DOM IDE occupies the right `ratio` width (`48%`). `world.fillPage()` and `world.updateAccessibilityRoot()` automatically size Snap! and its parallel DOM overlay to the exact left pane rectangle.
       - `'code'` (Python-Only / Text-Only): The docked DOM IDE occupies 100% of the viewport, while Snap!'s `WorldMorph` stays alive off-screen (`stage` at full 480×360 resolution) so Python `turtle` graphics, sprite state, broadcasts, and live stage canvas mirroring continue to work seamlessly.

### ADR-02: Zero-Disruption Entry Points (`snap.html` vs `python.html`)
- **Decision**:
  - Keep `snap.html` 100% unchanged in default startup appearance (`mode = 'snap'`), activating the dock only when toggled in **Settings -> Project settings...**, via URL hash (`snap.html#python` or `snap.html#python-only`), when opening a project XML with `pythonmode="split|code"`, or when importing/dropping a `.py` file.
  - Provide `python.html` as a first-class companion page that boots the exact same Snap! + Python codebase directly into `'split'` (or `?view=python-only`) mode.

---

## 3. Concrete Deliverables for Step 1

1. `docs/plans/01-architecture-and-extension-api.md` (this plan, committed first).
2. `src/extension-api.js`:
   - `SnapExtensions.events`
   - `SnapExtensions.languages`
   - `SnapExtensions.domRoots` + `accessibility.js` focus handoff integration
   - `SnapExtensions.dock` (`'snap'`, `'split'`, `'code'` viewport manager + accessible WAI-ARIA `role="separator"` splitter)
   - `IDE_Morph`, `WorldMorph`, `Scene`, and `SnapSerializer` additive hooks
   - New extension primitives: `ext_languages()`, `ext_dock_mode([mode])`
3. Wire `src/extension-api.js` into `snap.html` and `sw.js` (staying completely inert visually until a docked extension mode is activated).

---

## 4. Verification Criteria for Step 1
- Existing Playwright smoke, landmarks, focus, keyboard, axe-core, and execution-log tests pass with zero regressions.
- Calling `SnapExtensions.dock.setMode(ide, 'split')`, `'code'`, and `'snap'` cleanly resizes `world`, `ide`, and `world.a11yRoot` without canvas distortion or focus traps.
