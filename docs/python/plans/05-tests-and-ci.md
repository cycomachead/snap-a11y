# Step 5 — Tests and CI

**Status:** planned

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
