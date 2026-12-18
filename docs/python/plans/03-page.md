# Step 3 — `python.html`: the side-by-side page

**Status:** implemented (see "Outcome" below)

## Layout & semantics

* `<header>` with `h1`, a `role=toolbar` (Run, Stop, view switcher,
  sync controls, Open, Save, Help).
* `<main>` with three labelled regions: *Files* (a `tablist` of modules),
  *Python editor* (Monaco), *Snap! blocks* (the embedded Snap! world —
  its own parallel DOM provides landmarks inside).
* *Console* region: output is a `role=log` (polite), the REPL input is a
  labelled single/multi-line field with history (Up/Down).
* A visually-hidden `role=status` region announces sync results
  ("Blocks updated from Python", "Python updated from blocks",
  "Syntax error on line 3: …").
* Views: *Side by side*, *Python only* (editor + console + Snap! stage in
  presentation mode), *Blocks only* (the Snap! IDE + console).
* Keyboard: F5 / Ctrl+Enter run, Shift+F5 / Ctrl+. stop, F6 / Shift+F6
  cycle regions, Alt+1/2/3 views, Ctrl+S save project, Ctrl+O open.

## Live sync

* Python → blocks: on edit, debounced (700 ms). If the text parses, the
  sprite's scripts / local custom blocks / variables are replaced by the
  translation (keeping script positions by index); diagnostics are shown
  as Monaco markers + announced. If it doesn't parse, blocks are left
  alone and the real `SyntaxError` is shown.
* Blocks → Python: on Snap! edits (`IDE_Morph.recordUnsavedChanges`),
  debounced; skipped while the editor has unsynced edits; a fingerprint of
  the last applied XML prevents ping-pong.
* Manual buttons for both directions, and an "Auto sync" toggle.
* Selecting a sprite in Snap! switches the editor to that sprite's module.

## Embedding Snap!

The full `IDE_Morph` is opened in a `WorldMorph` whose `fillPage` is
overridden to fill its container (`ResizeObserver`), so the IDE resizes
with the panes. Snap!'s `log` primitive is wrapped to also print into the
Python console.

## Outcome

* Implemented in `python.html`, `python/js/*`, `python/css/`; browser
  tests in `tests/specs/90-python-page.spec.js` (structure, keyboard,
  axe for every view) and `91-python-sync.spec.js`.
* Monaco 0.52.2 from jsDelivr; falls back to a `<textarea>` (and
  `?editor=textarea`).
* **Accessibility fixes found on the way:** the accessibility layer's
  document-level keydown handler took Tab/Enter from the editor →
  `WorldMorph.a11yOwnsKeyEvent` in `src/accessibility.js`; Snap!'s
  keyboard textarea and parallel DOM are moved into the blocks landmark
  (axe `region`, sensible Tab order); the canvas is not a Tab stop
  (`aria-hidden-focus`). Result: no axe violations in any view.
* Sync details that changed during implementation: an explicit sync
  cancels the pending debounced one; no-op syncs are skipped; a 2 s
  fingerprint poll catches edits that don't call
  `recordUnsavedChanges`; unsynced typing is never overwritten (ADR-12).
* `config.preserveTitle` keeps Snap! from renaming the page.
