---
title: "What does not work (yet)"
short_title: Limits
---

This is a prototype. What it cannot do is listed here rather than left to
be found.

## Blocks and code

* **Types.** Blocks choose where Python decides at run time: `xs + [x]`
  is Snap<em>!</em>'s *+* (which adds lists item by item), `len(word)` on
  a text needs `len(str(word))` to become *length of text*. Run with
  **Run**, the text is always right; it is the blocks that can differ.
* **A few blocks share a spelling.** An empty slot is written as the value
  it stands for (`move(0)`); `True` is both the block and a slot's own
  value. Such blocks come back as the equivalent block the text names.
* **Inside a function whose blocks were edited**, your own layout is not
  kept: the function is written in the generator's words (comments stay
  with their statements).
* **A custom block that changes from command to reporter** takes the
  scripts of the document being edited along; uses in *other* sprites
  keep their old shape until their text is read again.
* **A deleted function** leaves its calls in other documents as blocks
  without a definition.
* A block editor that is open while the text changes its block shows the
  old state. Undo in the scripting area does not know about text edits
  (the editor has its own undo).

## Running

* **Python and Snap<em>!</em> keep separate variables**
  ([](#two-sets-of-variables)). What follows from that:
  * A watcher of a Snap<em>!</em> variable does not move during a Python
    run (`show_variable` shows the Python one); the slider of a Python
    watcher does not set the variable.
  * A list is copied when it crosses from one side to the other. (Code
    in a *python* block that changes a list in place changes the
    Snap<em>!</em> list it was handed; lists nested in it are replaced by
    new ones.)
  * A function that is kept as Python — one with default values, a
    method of a class — finds the names it uses in Python. If it uses a
    variable that blocks assign, the blocks run by Snap<em>!</em> stop
    with a `NameError` that says so. Pass the value as a parameter. (Run
    by Python, the text works as written.)
  * When Snap<em>!</em> runs the blocks, a name that the code of a
    *python* block assigns is one Python variable for the whole project —
    also inside a custom block, where the text has a local variable.
  * What a block hands over is a number if it reads like one: `007`
    arrives as `7`.
* **The scripts of a green flag start together** when Snap<em>!</em>
  runs the blocks, and the top of a sprite's document is one of them.
  Its `import`s have happened before any script needs them; whatever
  else it sets up may not have. Put a value that other scripts use into
  the Global document (there `name = value` makes a variable before
  anything runs), or into the function that needs it. (Run by Python,
  the documents run from top to bottom first, as files do.)
* **While a library is imported, the page waits** — for pandas a few
  seconds, the first time. Nothing can interrupt an import: **Stop**
  takes effect when it is done.
* A Python function that Snap<em>!</em> calls as a ring runs to its end;
  it cannot `wait`.
* Browsers without WebAssembly stack switching (JSPI) run a Python
  program without concurrency and without animation; `input()` then uses
  the browser's own dialog instead of asking on the stage.
* `input(q)` asks even if `q` is empty; the *ask* block it is written as
  does not. The two engines differ for a question that only turns out to
  be empty when the program runs.
* Threads (`threading`), sockets and anything else a web page may not do
  are not available.
* Of the packages beyond the standard library, the ones the site
  installed can be imported — NumPy, pandas and Matplotlib unless the
  site changed the list. Nothing is downloaded when a program runs, so
  `micropip.install(...)` of anything else does not work.

## Turtle

* The turtle looks like Snap<em>!</em>'s arrow; there are no custom
  shapes. `clear()` wipes the whole stage. No `undo()`.

## Files and projects

* No folders, packages or binary files.
* A project of your own asks ["Run Python?"](#run-python) once each time
  you open it again: the page does not remember which projects are
  yours. In Snap<em>!</em> itself (not `python.html`) the project you
  import the Python library into asks once, too.
* A link that opens a project *and starts it* (`#run:`) starts it while
  the pane is still loading; its Python blocks then ask, or fail.
* A Matplotlib figure is a picture of the stage's size: not sharper on
  an enlarged stage, and not interactive. What `show()` says about it on
  the console comes from titles, labels and counts, not from the values.
* The examples *Weather* and *Penguins* fetch from the web when they
  run.
* A sprite that is renamed while the pane is closed loses its typed text
  (not its blocks).
* Saving to the Snap<em>!</em>Cloud needs nothing new on the server; it
  was tested against a stand-in, not against the real service.

## The console

* No completion, no `help()` paging.

## The pane

* A menu, a dialog or a block being dragged that is in front of the
  editor or the console covers a rectangle of the text — also where its
  own corners are round.
* A press with the mouse on a button of the pane takes the keyboard out
  of the text, as every press on Snap<em>!</em> does. **F6**, or a click
  into the text, brings it back.
* Dialogs open in the middle of the window, which may be over the pane.
* In a window too narrow for Snap<em>!</em> and the pane the pane becomes
  narrower, down to 240 pixels; in a narrower window still, and at the
  highest magnifications, Snap<em>!</em> reaches under the pane. *Dock
  below* or *Code only* make room.
* Docked below in a small window at a high magnification, the pane may
  be too low for its console: it then shows the editor and the status
  line only. At the side there is room for both.
* The automated checks know the names, roles and states the pane
  announces. It has not been tried with a screen reader by a person.
