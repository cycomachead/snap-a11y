# Plan 09 — The project: saving, views, the green flag

*Status: done.* Requirements touched: R15 (works with the Snap!Cloud:
saving / loading), R13 (a Python-only view), R12 (do not alter the main
UI), R1.

## Goal

A project that was worked on in Python is still that when it comes back —
from a file, from the cloud, in plain Snap<em>!</em>: the text as it was
typed, the files, the view it was left in. And the two big buttons of
Snap<em>!</em> do what one expects in each view.

## Decisions to carry out (D10, D11)

* **The project file stays a standard Snap<em>!</em> project.** Blocks are
  the truth. Everything else — typed text, files, Python without blocks,
  the view — is JSON in the hidden variable `__python__`; the hidden
  variable `__module__python__` brings the extension back. Nothing new in
  the XML, so the cloud, export, backups and remixing need no change, and
  Snap<em>!</em> without the extension opens the project and keeps both
  variables when it saves again.
* **Typed text is kept next to a fingerprint of the blocks it belongs
  to.** On opening, text whose blocks are still the same is the document
  again (and its functions are tied to their scripts again, without
  rebuilding anything); text whose blocks were changed elsewhere is
  dropped — the blocks are shown as they are.
* **Views.** *Blocks and code* is Snap<em>!</em> with its Python next to
  it: the green flag runs the blocks. *Code only* is a Python editor with
  a stage: the green flag runs the Python program. *Run* always runs
  Python; the stop sign stops whatever runs. One engine at a time.

## Deliverables

1. **`project.js`**: `rememberTexts()` — after every change, the text of
   each document that is not simply what the blocks generate, with the
   fingerprint of the blocks (the generated text without any memory of
   what was typed); `loadTexts()` when a project is opened; the view.
2. **`generate.js`**: a *canonical* mode that ignores what was typed
   (kept chunks, names, the main-script mark, order).
3. **`apply.js`**: an *adopt* mode — tie the pieces of a text to the
   scripts and definitions that are exactly its blocks, change nothing.
   Run when a project with stored text is opened, once Python is there.
4. **`python.js` / `runtime.js`**: the green flag and the view; a Python
   program ends when the blocks are started, and the other way round.
5. **Tests** — `tests/specs/99-python-project.spec.js`: save → new →
   open (text, order, names, top-level code, files, view; blocks
   untouched); blocks changed behind the text's back; the same project in
   `snap.html`; a save to and a load from a mocked cloud; the views; the
   green flag and the stop sign in both views.

## Exit criteria

* A typed program survives save and load byte for byte, and after that a
  block edit still changes only that function.
* The project XML validates as a plain Snap<em>!</em> project (it opens
  in `snap.html`), and a cloud round trip (mocked) loses nothing.
* In the Python-only view the green flag runs Python.

## Out of scope

Server-side support in the Snap!Cloud (none is needed), collaborative
editing, version history of the text.

## Outcome

Done as planned. Nothing was added to Snap<em>!</em>'s project format and
nothing is needed from the Snap<em>!</em>Cloud.

**What is in `__python__` now** (JSON, only the keys that have content):

| key | what | written by |
| --- | --- | --- |
| `docs` | per document: the text as typed, and a fingerprint of the blocks it belongs to (`unread` if it was not valid code yet) | `project.rememberTexts` |
| `files` | the project's files: name and text | `project.saveFiles` |
| `extras`, `vars` | the Global document's Python without blocks; comments on and places of the global variables | `apply.js` |
| `view` | `"code"` if the project was left in the Python-only view | `project.viewChanged` |

* **The fingerprint is of the canonical text** — what the blocks generate
  with no memory of what was typed (`generate(…, {canonical: true})`:
  no kept chunks, no remembered names, no top-level statements, the
  default order). The same blocks give the same canonical text whether
  they were just typed or just loaded, so comparing fingerprints says
  "these are still the blocks of that text" without the extension having
  been around in between.
* **Coming back is two steps.** The stored text is the document's text at
  once (no Python needed). Tying each function to its script again — so
  that the next block edit rewrites one function, and so that top-level
  statements stay top-level — needs the parser: `apply.js` *adopt* mode
  builds each piece off-screen, and where an existing script serializes
  the same, the two belong together. Nothing is built into the project.
  It runs as soon as Python is loaded.
* **The "Python" blocks are recognized by what they do**, not only by
  their palette category — a project saved without its custom categories
  used to come back with `python("import random")` calls.
* **Views.** *Code only* is Snap<em>!</em>'s presentation mode with the
  pane next to the stage (step 1); it is now saved with the project and
  restored when the project opens.
* **The green flag** (`IDE_Morph.prototype.runScripts`) runs the Python
  program in the *Code only* view and the blocks in *Blocks and code*;
  `SnapPythonConfig.flag` (`'python'` / `'blocks'`) settles it for both.
  Starting the blocks ends a Python program and the other way round; the
  stop sign stops either (since step 4).

### Checks

`tests/specs/99-python-project.spec.js`, 9 tests: a typed program (top
level code around a function, its own names, spacing and comments, a
file) through save → new project → open: the text at once, the blocks
identical, then adopted (main script and names marked, the generator
writes the typed text, a block edit changes one function, the program
runs); blocks edited behind the text's back (the blocks win, the stale
text is dropped from the store); text that was not valid code; a save to
and a load from a mocked cloud (`saveProjectToCloud` →
`rawOpenCloudDataString`); the same project in `snap.html` (the extension
is fetched because the project names it; hidden variables are not in the
palette); Snap<em>!</em> with the extension unreachable keeps both
variables byte for byte; the Python-only view and its restoration; the
green flag in both views; one engine at a time; the stop sign.

The whole suite: 282 tests — 260 passing, 22 skipped (the `fixme` specs of
the accessibility work that were skipped before this branch), none failing.

### Known limits

* The Snap<em>!</em>Cloud was not available to test against; the cloud
  test replaces `cloud.saveProject` and feeds what was sent back through
  `rawOpenCloudDataString`, which is the code path of *Open… → Cloud*.
* A sprite that is renamed while the pane is closed loses its typed text
  (documents are stored under the sprite's name); the blocks are kept.
* Global variables' values are part of the Global document: if they
  changed between saving and opening, that document is shown in the
  generator's words (its comments and Python code are kept separately).
