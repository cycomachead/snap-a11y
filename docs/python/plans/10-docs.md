# Plan 10 — The manual, the extension API, and a second language

*Status: done.* Requirements touched: R14 (documentation and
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
2. **Screenshots by script** — `tests/tools/docs-screenshots.js`
   (`npm run docs:screenshots`): drives the real page with Playwright and
   writes the manual's pictures; `tests/tools/docs-reference.js`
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

## Outcome

Done as planned.

* **The manual** is `docs/python/manual/`: `myst.yml` and eight chapters —
  overview, blocks and code, running, turtle graphics, files and projects,
  keyboard and screen readers, the block-by-block reference, limits.
  `mystmd` 1.15.0 builds it (`npx mystmd build --html`: 8 pages, no
  warnings); a CI job does the same with `--strict`. The pages refer only
  to each other and to `images/`, so the folder can go into the tree of
  the Snap<em>!</em> Manual as it is.
* **Nothing in the manual is hand-made that a script can make.** The seven
  pictures come from `tests/tools/docs-screenshots.js`, which drives the
  real page (Monaco, Pyodide, the stage); the table of all blocks as
  Python comes from the block map the translation uses
  (`tests/helpers/python-reference.js`). Every figure has a description
  for people who cannot see it.
* **The documentation is tested** (`tests/specs/88-python-docs.spec.js`):
  chapters listed and present, links and pictures resolve, no picture
  without description or without use, the pictures are exactly the ones
  the script makes, the reference equals what the block map generates
  today, every step of the roadmap is done and has an outcome, the files
  and specs that the documents name exist. Writing that test found two
  wrong file names in this very plan.
* **`EXTENSION-API.md`** lists what the plug-in takes from Snap<em>!</em>'s
  extension interface, the fifteen places where it wraps a method instead
  (each with the API that would replace the wrapper), the `CodePane` API,
  and what another language needs. One thing turned up while writing it:
  every extension primitive of Snap<em>!</em> is callable from Python
  (`extension("txt_to_utf8(txt)", "AB")`), because the *extension* blocks
  are blocks like any other.
* **The second language** is `libraries/codepane/lisp.js`: Snap<em>!</em>'s
  own Lisp notation, both ways, with a console — about 250 lines against
  the registry. It needed two small things from the pane that Python had
  not needed: a *Language* menu (shown when there is a choice) and the
  rule that only a language that can take its text back (`adopt`) has its
  text kept with the project.

### Checks

* `tests/specs/88-python-docs.spec.js`, 7 tests; `89-codepane-languages`,
  6 tests.
* The manual built locally with `mystmd` 1.15.0: 8 pages, no warnings.
* The whole suite, see the roadmap.

### Known limits

* The CI workflow (tests and manual) is written but has not run on GitHub
  from this branch.
* The manual is in English only; Snap<em>!</em>'s translation tables do
  not cover the pane's own strings yet (they all go through `localize`).
