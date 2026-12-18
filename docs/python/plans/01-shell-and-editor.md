# Plan 1 — Page shell and accessible editor

## Deliverables

* `python.html` at the repo root (so Snap!'s relative resource URLs work).
* `python/app.css`, `python/app.js` (shell), `python/editor.js` (Monaco
  wrapper), `python/config.js`, `python/languages.js`.

## Layout

A CSS grid: header toolbar, then two panes separated by a splitter; the
right pane stacks file tabs, the editor and the console (second
splitter). Snap! lives in the left pane in a canvas that is resized with
a `ResizeObserver` (`world.setExtent`, mirroring `WorldMorph.fillPage`).

Views (radio group in the toolbar, `?view=` in the URL, persisted):

| View | Left | Right |
|---|---|---|
| `split` (default) | full Snap! IDE | editor + console |
| `python` | stage only (Snap! presentation mode) | editor + console |
| `blocks` | full Snap! IDE | hidden |

## Accessibility contract (becomes `tests/specs/9x-python-*.spec.js`)

* `lang`, title, one `<h1>`, skip links to editor / console / blocks.
* Landmarks: `banner` (toolbar), `main`, labelled regions "Blocks",
  "Python editor", "Console".
* Every control is a native `<button>` / `<input>` with a visible label
  or `aria-label`; toggle state via `aria-pressed` / radio semantics.
* Splitters are `role="separator"` with `aria-valuenow`, focusable,
  arrow keys resize, Home/End jump.
* File tabs are a `tablist`; arrow keys move, Delete closes.
* Console output is `role="log"` (`aria-live="polite"`); run state
  changes go to a separate `role="status"` region.
* `F6` / `Shift+F6` cycles the panes; `Ctrl/Cmd+Enter` runs;
  `Ctrl/Cmd+.` stops. The editor does not trap Tab forever: Monaco's
  `Ctrl+M` toggle is announced in the editor's label, and `F6` always
  leaves.
* Light, dark and high-contrast themes follow `prefers-color-scheme` /
  `prefers-contrast` / `forced-colors`; AA contrast in all three.
* No axe violations (WCAG 2.1 A/AA + best-practice) in any view.

## Risks

* Snap!'s a11y overlay assumes it can position itself from the canvas
  rect — verify with a non-full-page canvas.
* Monaco's own DOM may trip axe rules; exclusions must be narrow and
  documented in the spec.

## Status

Implemented: `python.html`, `python/app.{css,js}`, `python/editor.js`,
`python/console.js`, `python/config.js`, `python/languages.js`.

Notes from implementation:

* Snap!'s accessibility overlay and keyboard textarea are re-parented
  into the "Snap! blocks" landmark (`app.adoptSnapElements`); they are
  positioned in document coordinates, so no ancestor of the pane may be
  a positioned element.
* If Monaco cannot be loaded the editor falls back to a `<textarea>`.
* Snap!'s accessibility layer handles `keydown` for the whole document;
  the page scopes it to the blocks pane (`app.scopeSnapKeys`), otherwise
  keys typed in the editor would operate the focused morph.
* The canvas is `tabindex="-1"` (it is `aria-hidden`); Tab starts at the
  skip links.
* Run / Stop are named "Run Python" / "Stop Python" for assistive
  technology, since Snap! has its own Stop button.
