# Plan 01 — Foundation: extension skeleton, dock, accessible pane shell, CI

*Status: planned.* Requirements touched: R3, R9, R10, R11, R12, R17.

## Why first

Everything else lives inside the pane. Getting the shell — loading, layout,
keyboard, semantics, tests in CI — right before any language work means the
later steps only add content to regions that are already accessible and
already tested.

## Deliverables

1. **`libraries/codepane/dock.js`** — a tiny, language-neutral API to put a
   DOM panel next to the Snap<em>!</em> canvas.
   * `CodePane.dock.open(element, {side, size})`, `.close()`, `.resize(px)`,
     `.setSide('right' | 'bottom')`, `.maximize(bool)`.
   * Wraps `WorldMorph.prototype.fillPage` (once, guarded) so the world
     occupies the remaining rectangle; re-syncs the parallel a11y DOM root.
   * A splitter between canvas and panel: `role="separator"`,
     `aria-orientation`, `aria-valuenow/min/max`, focusable; arrow keys
     resize in 16 px steps (`Shift` = 64 px), `Home` / `End` jump to the
     limits; pointer drag resizes too.
2. **`libraries/codepane/pane.js` + `pane.css`** — the pane shell.
   * `<section aria-label="Code">` landmark containing, in DOM order:
     a toolbar (`role="toolbar"`, roving tabindex, real `<button>`s),
     a tab list for documents (`role="tablist"` / `tab` / `tabpanel`,
     arrow-key navigation, `Home` / `End`), the editor host, a status line
     (`role="status"`), a console region (`role="log"` output + labelled
     input). Regions that later steps fill in are present but inert.
   * Light and dark styling that follows Snap<em>!</em>'s theme; all text and
     focus indicators meet WCAG AA contrast (axe `color-contrast`).
   * `F6` / `Shift+F6` cycle focus: Snap<em>!</em> → editor → console →
     Snap<em>!</em>. A visible, always available "keyboard help" button
     lists the shortcuts.
3. **`libraries/codepane/languages.js`** — the registry
   (`CodePane.languages.register({id, name, …})`, D13).
4. **`libraries/python/init.js`** — the bootstrap: namespace, configuration
   (`SnapPythonConfig` overrides: base URLs, initial view), sequential lazy
   loader for the other files, registration with `SnapExtensions.scripts`,
   idempotent when loaded twice, re-attaches when a project is opened.
5. **`libraries/python.xml`** + entry in `libraries/LIBRARIES.json` — the
   library that carries `__module__python__`.
6. **`python.html`** — launcher: `snap.html` + the bootstrap script;
   `?view=python|split` selects the initial view.
7. **Tests** — `tests/specs/90-python-pane.spec.js` (loads through all three
   entry points, layout, resize, close restores the full-window canvas) and
   `tests/specs/91-python-a11y.spec.js` (axe on the pane in light / dark,
   roles and names, toolbar / tabs / splitter keyboard behaviour, `F6`
   cycling). `tests/helpers/python.js` with shared helpers.
8. **CI** — `.github/workflows/tests.yml`: Node 22, `npm ci`, Playwright's
   Chromium with system deps, `npm test`, HTML report uploaded as an
   artifact on failure.
9. `sw.js`: add the new files to the precache list, bump `snapVersion`.

## Design notes

* The dock sizes the canvas by overriding the numbers `fillPage` computes
  (`window.innerWidth` minus the dock) rather than by CSS alone, because
  Morphic derives the world extent and the canvas bitmap size from those
  numbers.
* The pane is appended to `<body>` *after* the canvas and the a11y overlay,
  so the browser's natural Tab order is Snap<em>!</em> first, pane second.
* No framework: plain DOM in the same ES2020 style as the rest of the fork,
  one global namespace (`CodePane`), IIFE per file.
* All user-visible strings go through `localize()` so translations can be
  added to the existing locale files later.

## Exit criteria

* Existing suite unchanged and green; `snap.html` byte-identical.
* axe: zero violations inside the pane (light and dark).
* Every control in the pane is reachable and operable with the keyboard
  only; the splitter announces its value.
* The workflow file passes `actionlint`-style sanity (valid YAML, pinned
  action versions).

## Out of scope here

The editor itself (step 2), any Python (steps 3+), persistence (step 9).
