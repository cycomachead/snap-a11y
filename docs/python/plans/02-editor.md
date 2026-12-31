# Plan 02 — The editor: Monaco, with the text area as fallback

*Status: done.* Requirements touched: R3 (a fully accessible text IDE).

## Why now

The shell from step 1 hosts a plain text area. Before any Python is
generated into it, the real editor should be in place, so that everything
later (diagnostics, block ⇄ text highlighting, the console) is built and
tested against the component users will actually have.

## Deliverables

1. **`libraries/codepane/monaco.js`** — the Monaco implementation of the
   editor interface from `editor.js`, registered ahead of the text area.
   * Loads Monaco's AMD build lazily from `CodePane.config.monacoURL`
     (pinned CDN URL by default, `tests/node_modules` in tests). A load
     failure or a 20 s timeout falls back to the text area and says so in
     the status line.
   * After loading, `define.amd` is removed: Monaco's loader installs a
     global AMD `define`, and UMD libraries that other Snap! extensions load
     later would otherwise register as anonymous AMD modules instead of
     creating their globals.
   * Options chosen for learners and for assistive technology: no minimap,
     4 spaces, no "detect indentation", word-based suggestions only,
     `accessibilitySupport: 'auto'`, high-contrast auto-detection left on,
     our accessible name (`<language> code for <document>`) and the
     "Escape, then Tab" hint as its description.
2. **Keyboard contract (both editors).** Tab indents. `Escape` then `Tab` /
   `Shift+Tab` moves focus to the next / previous control of the pane.
   Monaco's own `Ctrl+M` ("Tab moves focus") keeps working and is listed in
   the keyboard help. `F6` leaves the editor in one keystroke.
3. **Editor interface additions**, implemented by both editors:
   * `setValue(text, {reset})` — `reset` starts a fresh undo history (used
     when another document is shown); without it the change is one undoable
     step (used when blocks regenerate the text, so `Ctrl+Z` brings typed
     text back).
   * `setMarkers` → squiggles + Monaco's problem navigation (`F8`);
     `highlight(range)` → a decoration and reveal.
4. **Theme.** `vs` / `vs-dark` following Snap!'s bright / dark setting,
   Monaco's high-contrast themes when the OS asks for them.
5. **Tests** — `tests/specs/92-python-editor.spec.js`: loads the pinned
   local copy; name / description / role; typing reaches the document and
   programmatic changes reach the editor; undo semantics; the keyboard
   contract; markers; theme switch; fallback on a broken URL; no AMD
   leftovers; axe on the pane with Monaco in both themes.

## Decisions to record

* AMD build rather than ESM: the ESM build imports CSS files and consists
  of several hundred modules, so it needs a bundler; this repository has no
  build step and should not get one for an editor (D3 amended).
* One Monaco model, not one per document: simpler interface shared with the
  text area; the cost is that undo history does not survive a tab switch.

## Exit criteria

* axe: zero violations in the pane with Monaco, both themes.
* The whole step-1 keyboard suite passes with Monaco as the editor.
* With the Monaco URL unreachable the pane is fully usable (text area).

## Out of scope

Language intelligence beyond syntax colouring (completion of the `snap`
API, hovers) — possible later through Monaco's provider API, not needed for
the prototype.

## Outcome

`libraries/codepane/monaco.js` implements the interface; `editor.js` gained
`setValue(text, {reset})` and `leave(host, backwards)`;
`tests/specs/92-python-editor.spec.js` has 16 tests. Verified by hand that
the default configuration loads Monaco from the pinned jsDelivr URL
(≈ 1.4 s, workers included) as well as from `tests/node_modules`.

Things worth knowing:

* **Line endings.** Monaco defaults to CRLF when the user agent says
  Windows (which is what Playwright's "Desktop Chrome" profile says, so the
  suite caught it). Every character offset in the pane — the cursor, the
  block ⇄ text ranges of step 3 — counts a line break as one character, so
  the model is forced to LF and `getValue()` always answers LF text.
* **Morphic replaces the global `Node`.** `Node.DOCUMENT_POSITION_FOLLOWING`
  is `undefined` in a Snap! page; DOM constants have to be read from an
  element instance. (Cost one debugging session; noted in `.agents`.)
* **Monaco's text box is a 1 px element** (it uses the browser's
  EditContext): it carries our name and description and is what assistive
  technology focuses, but pointer tests have to click the editor surface.
* **axe:** no violations in the pane with Monaco, dark and bright, with and
  without focus, with markers.
* **Suggestions are off by default** (`quickSuggestions: false`): pop-ups
  on every keystroke are noisy for screen-reader users and of little use
  without language intelligence. `Ctrl+Space` still offers the words of the
  document.
