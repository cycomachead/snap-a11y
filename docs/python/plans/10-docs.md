# Plan 10 — The manual, the extension API, and a second language

*Status: planned.* Requirements touched: R14 (documentation and
screenshots that can go into the Snap! Manual), R10 (new APIs for
extensions), R11 (further languages), R9.

## Goal

Somebody who has never seen this branch can use the Python pane from the
manual, somebody who wants to bring another language can do it from the
API description — and both documents are checked: the pictures are made
by a script, the second language exists and is tested.

## Deliverables

1. **`docs/python/manual/`** — a MyST project (the format of the Snap!
   Manual, Jupyter Book 2): `myst.yml` and the chapters
   * *Python in Snap!* — what it is, the three ways in, a first program;
   * *Blocks and code* — how the two notations correspond (the table of
     D7 for readers), what stays Python, comments and names, text that
     stays yours;
   * *Running* — Run and Stop, the console, `input()`, errors, the green
     flag in the two views, what "one loop per frame" means;
   * *Turtle graphics*;
   * *Files and projects* — `.py` in and out, modules, data, saving and
     the cloud;
   * *Keyboard and screen readers*;
   * *The snap module* — every block's function, generated from the block
     map;
   * *Limits* — collected from the plans' outcomes.
   The chapters are self-contained Markdown with relative images, so the
   folder can be dropped into the manual's tree.
2. **Screenshots by script** — `tests/tools/python-screenshots.js`
   (`npm run docs:screenshots`): drives the real page with Playwright and
   writes the manual's pictures; `tests/tools/python-reference.js`
   (`npm run docs:reference`) writes the function table.
3. **`docs/python/EXTENSION-API.md`** — how the plug-in uses Snap!'s
   extension interface (library file, autoload variable, primitives,
   palette button, hidden state variable), what had to be wrapped, and the
   API this work adds for others: the dock, the pane, the editor
   interface, the language registry, the project store.
4. **A second language** — `libraries/codepane/lisp.js`: Snap!'s own Lisp
   notation (`docs/Syntax.md`) as a language of the pane, both ways,
   using nothing but the registry — the proof that the pane is not a
   Python pane. With two languages registered the toolbar offers a
   *Language* menu.
5. **Tests** — `tests/specs/89-codepane-languages.spec.js`: the registry,
   the menu, Lisp both ways, a language that only generates (read-only
   pane, no Run button), switching back and forth; a check that every
   picture and chapter the manual refers to exists. CI: a job that builds
   the manual with `mystmd`.

## Exit criteria

* `mystmd build --html` builds the manual without warnings about missing
  files.
* Re-running the screenshot script reproduces every picture.
* The Lisp plug-in round-trips a script and never touches Python's code.

## Out of scope

Translations of the manual, a tutorial sequence for a course.
