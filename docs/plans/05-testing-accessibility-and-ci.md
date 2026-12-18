# Plan 05: Playwright + Axe Accessibility Test Suite and GitHub Actions CI

## Status
- **Step**: 5 of 6
- **Goal**: Author an automated Playwright + `@axe-core/playwright` test suite verifying WCAG accessibility, bidirectional Snap! <-> Python editing, client-side Pyodide execution, turtle graphics, interactive REPL, multi-file `.py` projects, and Snap!Cloud XML persistence, and configure GitHub Actions CI (`.github/workflows/tests.yml`).

---

## 1. Testing Strategy & Rationale

1. **Automated Accessibility Auditing (`tests/specs/90-python-a11y.spec.js`)**:
   - Uses `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `best-practice`) to scan the live rendered DOM across:
     - `snap.html#python` (Side-by-Side mode with Snap! parallel DOM + Monaco Editor + REPL)
     - `python.html` (dedicated Side-by-Side page)
     - `python.html?view=python-only` (Python-Only view with Stage/Turtle preview canvas)
     - Dark, Light, and High-Contrast themes
     - Error traceback state and multi-file tab / inline filename prompt state
   - Verifies keyboard accessibility:
     - WAI-ARIA `role="separator"` splitter keyboard resizing (`ArrowLeft` / `ArrowRight`)
     - WAI-ARIA `role="tablist"` / `role="tab"` keyboard switching (`ArrowRight` / `ArrowLeft`)
     - WCAG 2.1.2 No Keyboard Trap: `Tab` moves focus cleanly out of Monaco Editor when `Tab Moves Focus` (`tabFocusMode`) is active, and Morphic's `handleA11yKeydown` does not steal focus from the docked DOM pane.

2. **End-to-End Functional Verification (`tests/specs/95-python-prototype.spec.js`)**:
   - **Non-intrusive Snap! UI**: Verifies `snap.html` opens unchanged in `'snap'` mode and exposes `"Python Side-by-Side"` and `"Python-only View"` in Project Settings.
   - **Bidirectional Sync**: Tests `Python -> Blocks` and `Blocks -> Python` across event hats (`@snap.when_flag_clicked`), turtle loops, custom `def` blocks, `lambda` (`RingMorph`), list comprehensions (`reportMap` / `reportKeep`), OOP `class` and custom `@decorator` blocks, and cursor-to-block `flashOutline` highlighting.
   - **Pyodide Stdlib, Turtle Stage Graphics, & Real Errors**: Exercises client-side stdlib modules, verifies `import turtle` renders non-empty pixels onto `ide.stage.penTrails()`, and checks authentic CPython `SyntaxError` and `ZeroDivisionError` tracebacks + line-jump buttons.
   - **Interactive REPL**: Exercises single-line expressions and multi-line `def` blocks (`>>>` / `...`) sharing live state with the editor and stage.
   - **Multi-File `*.py` & Snap!Cloud XML**: Uploads multiple `.py` files with cross-file `from ... import ...` imports and round-trips the entire workspace through `ide.getProjectXML()` / `ide.loadProjectXML()`.

3. **GitHub Actions CI (`.github/workflows/tests.yml`)**:
   - Runs the Playwright + `axe-core` suite on `push` and `pull_request` using Node.js, caching npm packages, installing Chromium, and uploading Playwright HTML reports on failure.

---

## 2. Deliverables for Step 5

1. `docs/plans/05-testing-accessibility-and-ci.md` (this plan, committed first).
2. `tests/specs/90-python-a11y.spec.js`
3. `tests/specs/95-python-prototype.spec.js`
4. `.github/workflows/tests.yml`
5. Update `tests/README.md` documenting the new Python & accessibility test specs.
