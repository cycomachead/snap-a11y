# Plan 09 — The project: saving, views, the green flag

*Status: planned.* Requirements touched: R15 (works with the Snap!Cloud:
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
