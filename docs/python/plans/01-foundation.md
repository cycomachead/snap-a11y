# Plan 01 — Foundation: extension skeleton, dock, accessible pane shell, CI

*Status: done.* Requirements touched: R3, R9, R10, R11, R12, R17.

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
   `?view=python|split` selects the initial view. (As built, the values
   are `split`, `code` and `none`.)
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

## Outcome

Delivered as planned, in `libraries/codepane/` (`dock.js`, `pane.js`,
`pane.css`, `editor.js`, `languages.js`, `project.js`) and
`libraries/python/` (`init.js`, `python.js`), with `libraries/python.xml`,
`python.html`, the workflow and two spec files (46 tests).

What turned out differently from the plan, and why:

* **The splitter lives inside the pane**, as its first child, instead of
  being a separate element between canvas and pane. Everything the dock adds
  to the page is then inside the pane's landmark, which is what axe's
  `region` rule wants, and the Tab order is still canvas → splitter → pane.
* **Snap!'s accessibility layer had to be told about foreign DOM.** Its
  document-level `keydown` handler assumes every key belongs to the Morphic
  world: with a morph holding the accessibility focus, Tab, Enter, Space and
  the arrow keys typed into the pane were claimed by that morph (Space in
  the editor pressed a Snap! button). `dock.js` wraps
  `WorldMorph.prototype.handleA11yKeydown` to ignore events whose target is
  outside the world's own DOM, and releases the world's focus when focus
  enters the pane. *Recommendation:* move that guard into
  `src/accessibility.js`; any page that embeds Snap! next to other controls
  needs it.
* **The canvas was a silent Tab stop.** `accessibility.js` sets
  `aria-hidden="true"` on the canvas but leaves `tabindex="0"`. axe does
  not report this on `snap.html` only because the full-window overlay makes
  it believe a modal is open; with the pane docked it is reported
  (`aria-hidden-focus`). The dock sets `tabindex="-1"` on the canvas while
  a panel is docked and restores it on close. *Recommendation:* same as
  above, fix at the source.
* **The stage needed managing.** Snap! shrinks the stage when its world
  gets narrow, but only until 200 px are left for the scripts, and it does
  not grow it back. In the split view the pane caps the stage at 30 % of the
  world's width and restores the previous scale when it closes.
* **A project-settings menu entry** ("Python code pane", below the other
  project settings) exists once the extension is loaded, so the pane can be
  re-opened after closing it. `snap.html` itself is untouched.
* **Language registry and project controller are separate files.**
  `project.js` already contains the generic blocks ⇄ text plumbing
  (debounced regeneration on Snap!'s user-edit hook, debounced parsing of
  typed text, "keep the user's formatting until the blocks really change")
  so that steps 3 and 5 only have to provide `generate` and `parse`.
* The plain `<textarea>` editor from the plan's fallback is the only editor
  in this step; Monaco arrives in step 2 behind the same interface.

Not done here: `actionlint` is not available in the development
environment; the workflow file was checked for valid YAML only and will
show its first real result on GitHub.
