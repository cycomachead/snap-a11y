# Step 16 — Python that comes with a project asks before it runs

*Status: done.*

Not asked for in the review: it was found while the examples were being
made openable by a link (step 15), and it had to be closed before the
prototype goes onto a public site (the deployment that was asked for).

## The gap

A Snap<em>!</em> project is confined. Its blocks can move sprites, ask
questions and fetch a URL, but they cannot reach the page they run in;
JavaScript in a project only works once the user has switched
*JavaScript extensions* on, and that setting is off again every time the
page is loaded.

Python is not confined: `import js` is the page — its cookies and
storage for the site, the cloud session, the DOM, the network. And since
the first step the extension's blocks have run Python for any project
that contains them. So a project could bring Python along and have it
run without anybody having agreed to that:

* opened from a file, or from the cloud — the green flag is enough, and a
  script under a generic *when* hat does not even wait for the flag;
* opened by a **link** — `#open:` and `#present:` open a project,
  `#run:` also starts it; the link is all a visitor has to follow;
* in plain `snap.html` as well: the project names the extension in its
  autoload variable, and Snap<em>!</em> loads it because it is one of the
  site's own libraries.

On a site that serves anything else under the same origin this is
script injection by link.

## Goal

A project cannot run Python unless the user's own project is what is
open, or the user has said yes — once per project, in words that say
what they are agreeing to. Typing Python into a new project and running
it stays what it was: nothing asks.

## Design

**Whose project is it?** Provenance, never content. `init.js` keeps a
set of the scenes that are the user's own:

| The scene | Own? |
|---|---|
| the one Snap<em>!</em> starts with, if the extension came with the page (`python.html`) | yes |
| a new project, a new scene | yes |
| any project that is opened — file, drop, cloud, browser storage, link, backup | no |
| the same project read in again by Snap<em>!</em> itself (another language, size of the blocks, look) | as before |
| one of the examples that come with the extension (opened by id from the extension's own folder) | yes |
| a project the user has answered "Yes" for | yes, all its scenes |

Blocks, sprites and scripts that are **imported** into a scene make it
not the user's own again (a library, a sprite file, a script picture
that carries its code).

The bookkeeping is in `init.js`, not in a file of its own, because it
has to be in place from the first moment: a link can open a project
before the rest of the extension has been fetched. It is six wraps of
`IDE_Morph` methods and one of the serializer, each calling the
original:

* `init` (only when no IDE exists yet), `newProject`, `openProject` —
  mark;
* `SnapSerializer.serialize`, `openProjectString`,
  `rawOpenProjectString` — recognise the project Snap<em>!</em> writes
  out and reads back in *in the same turn* by the identity of the text;
  nothing of it is kept afterwards;
* `rawOpenBlocksString`, `rawOpenSpritesString`, `rawOpenScriptString`,
  `rawOpenScriptsOnlyString` — unmark.

**Asking.** `trust.js`: `SnapPython.trust.ensure(anew)` answers a
promise for true or false. For a scene that is not the user's own it
puts up one of Snap<em>!</em>'s Yes / No dialogs — *Run Python?* — which
says that the project comes with Python, that Python can do everything
the page can, and to run it only if they trust where the project comes
from. One dialog, however many scripts are waiting. "Yes" makes the
project the user's own. After "No" nothing runs, the status line says
so, and nothing asks again until the user tries anew: the green flag,
*Run*, the prompt, a click on a script. (Scripts started by a key or a
generic *when* hat would otherwise ask sixty times a second.)

A "Yes" counts only once the question has been up for 0.7 seconds — a
click or an Enter that was on its way to something else must not answer
it, and a project can make one come: a game played with quick clicks
that then needs Python. "No" and Escape never wait.

Where it cannot be told which project is open, nothing runs.

**The gates.** Everything that starts Python goes through
`scheduler.spawn`, from three places, and each asks first:

* a python block — `library.start` (and the short cut that reads a
  Python variable is only taken for a project that may run Python);
* *Run* and the green flag of the Python view — `runtime.run`;
* the prompt of the console — `runtime.evaluate` (what the project
  defines runs along with what is entered).

A script that is stopped while the question is up does not run after a
"Yes" (this also ends a script that was stopped while Python was still
loading — it used to run anyway).

**Where JavaScript may run, Python may.** If the user has switched
*JavaScript extensions* on, projects can do everything already.

**What does not ask.** A Python *file* that the user opens in the pane
or drops on it: it is Python for everyone to see, in an editor, and it
does not run until they run it. Snap<em>!</em>'s own blocks (the *url*
block of a project fetches without a question, as in Snap<em>!</em>).

## Rejected

* *Tie it to "JavaScript extensions".* Then `python.html` would do
  nothing until a setting is found and switched on, and switching it on
  allows much more than this project's Python, for the whole session.
* *Decide by what is in the project* (no python blocks → nothing to ask
  about). A block's name can be computed; a redefined primitive or a
  ring in a variable does not look like Python. Provenance cannot be
  talked around.
* *Ask when the project is opened.* A question about something that may
  never happen, on every project, before the user has seen it.
* *A sandbox* (Python in a worker or a frame of another origin). The
  honest fix for untrusted code, and the end of the shared stage as it
  is built (D4, D5); out of reach for this step. Recorded as the way to
  go if projects are to be run for visitors who cannot be asked.

## Tests

New spec 85 (python trust):

* the start project and a new project run without a question; a new
  scene is the user's own; it stays so through `setBlocksScale` and
  `refreshIDE`, and nothing of the written text is kept;
* imported blocks make a project ask; a `.py` file opened in the pane
  does not;
* an opened project asks before a block runs Python — one dialog for two
  scripts, nothing runs while it is up, "Yes" runs it and nothing asks
  again;
* "No" runs nothing, a key does not ask again, the green flag does;
* *Run* asks, the prompt asks;
* a script stopped while the question is up does not run after "Yes";
* the answer is for the project: the next one asks again;
* *JavaScript extensions* on: no question;
* a `#run:` link does not get its Python run; blocks imported by an
  `#open:` link before the extension is there make the page ask;
* a "Yes" that comes at once does not count, a "No" does;
* axe on the dialog.

The specs that open a project of their own making and then run its
Python say so first (`allowPython` in `tests/helpers/python.js`).

## Outcome

Done as planned: `feat(python): Python that comes with a project asks
before it runs`. Decision D19. `libraries/python/trust.js` asks; the
bookkeeping is the section "whose project is it?" of
`libraries/python/init.js`.

Checks: spec 85 (15 tests), as listed above. Specs 98 and 99, which open
projects of their own making and then run them, say so first
(`allowPython`); `prepareProject` does after importing its blocks.

### What the tests found

* **The first version let Python run in the one case that matters
  most.** A `#run:` link opens a project and presses the green flag as
  soon as Snap<em>!</em> is up. By then the extension's blocks are
  registered, but the extension has not yet found the IDE — and "I do
  not know which project is open" was answered with "then nothing was
  opened: yes". The test with such a link counted two Python threads
  where none were allowed. Now the IDE is looked up in the world, and
  where no project can be told, nothing runs. `trust.js` is also loaded
  before the files that register the blocks.
* A "Yes" that could be given by a click already on its way (added
  after thinking about what a project can do while the question is up):
  it counts only after 0.7 seconds.

### Known limits

* One's own project asks, once, each time it is opened again: the page
  does not remember projects.
* In plain `snap.html` the project that brings the pane in asks once —
  also one that was only just started: the extension arrives after it
  and cannot tell where it came from. New projects after that are the
  user's own.
* "Yes" is all or nothing, and a person decides. The question guards
  Python, not what blocks may do: the *url* block of an opened project
  fetches before any Python block is reached.
* After a "No", each script that wanted Python ends with an error
  bubble.
* A `#run:` link in `python.html` starts the project while the extension
  is still loading; its python blocks fail or ask, whichever is there
  first.
* The question was not tried with a screen reader by a person; it is one
  of Snap<em>!</em>'s dialogs (a modal dialog whose text is its
  description, checked by the spec and by axe).
* This is consent, not confinement. Running projects for people who
  cannot be asked needs a sandbox (see "Rejected").
