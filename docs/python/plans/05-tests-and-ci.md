# Step 5 — Tests and CI

**Status:** implemented (see "Outcome" below)

* `python/tests/` — pytest for the transpiler (no browser, plain CPython).
* `tests/specs/90-python-*.spec.js` — Playwright:
  * page structure: landmarks, toolbar, labels, `role=log`, status;
  * axe-core scans of every view (side-by-side, Python only, blocks only),
    with the REPL open and after a run;
  * keyboard: F6 region cycling, shortcuts, toolbar arrow keys;
  * sync: Python → blocks (blocks appear in the sprite) and blocks →
    Python (editing a block updates the text);
  * runtime (needs Pyodide from the CDN; tagged `@pyodide`, longer
    timeouts): print, real traceback, `input()`, turtle moves the sprite,
    REPL, Stop interrupts an infinite loop;
  * files: open a `.py` via the file chooser; project XML round-trip keeps
    the Python files.
* The Playwright web server becomes `tests/serve.py`, a static server that
  can send COOP/COEP headers for `python.html` (needed for
  `SharedArrayBuffer`).
* `.github/workflows/tests.yml` — jobs: `transpiler` (pytest) and
  `browser` (Playwright, Chromium), uploading the HTML report on failure.

## Outcome

* pytest: 112 tests (`python/tests/`: transpiler, round trips, runtime
  modules under CPython, generated docs up to date).
* Playwright: `tests/specs/90-93` (47 tests, tagged `@python`), including
  axe scans of every view, with output/errors/dialogs, and of the textarea
  fallback; one run without cross-origin isolation.
* `tests/helpers/python.js` caches CDN responses (Pyodide, Monaco) on
  disk; the workflow caches that directory.
* `.github/workflows/tests.yml`: `transpiler` (CPython 3.12 + 3.14) and
  `browser` (all Playwright specs) jobs.
