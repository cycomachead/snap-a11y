# Step 12 — Snap<em>!</em> and Python have separate environments

*Status: planned.*

The review: "Snap<em>!</em> and Python should definitely have separate
environments." The prototype did the opposite in three places — global
variables were mirrored between the two once per frame, `my.x` was the
sprite's Snap<em>!</em> variable, and the code of a `python` block saw
(and assigned) the variables of the script around it. This step removes
all three. It supersedes the parts of D6, D9 and D11 that describe the
sharing.

## The rule

There are two environments, and a name lives in one of them.

* **Python's**: the namespace of the program (`__main__`), the locals of
  its functions, and one set of attributes per sprite (`my.x`).
* **Snap<em>!</em>'s**: global variables, sprite variables, script
  variables.

Blocks and text remain two notations of one program — `set score to 0` is
written `score = 0` — but *which* environment holds `score` depends on who
runs the program: CPython keeps it in Python's, Snap<em>!</em>'s
evaluator in Snap<em>!</em>'s. Neither run changes the other's variables.
Values cross only where the program says so.

## Design

### A Python run

* Nothing is mirrored. After a run, Snap<em>!</em>'s variables are what
  they were; the console starts with the program's names only.
* `my.x` is Python's: a per-sprite attribute store. A clone starts with a
  copy of its parent's attributes, as a Snap<em>!</em> clone does.
  Reading an attribute that was never set is an `AttributeError`.
* The variable blocks keep their meaning *within Python*:
  `set_variable(name, value)` / `change_variable(name, delta)` (the forms
  used when the name is computed) bind Python names;
  `show_variable(name)` / `hide_variable(name)` put a watcher **for the
  Python variable** on the stage. The watcher is a display: a private
  variable frame that the runtime refreshes once per frame from Python.
  It is not saved with the project.
* **The explicit bridge.** `snap_variables` is a mapping onto
  Snap<em>!</em>'s variables as the current sprite sees them:
  `snap_variables["score"]`, `snap_variables["score"] = 3`,
  `"score" in snap_variables`, iteration. Values are converted as
  everywhere (lists are copied).

### Python code in blocks (Snap<em>!</em>'s evaluator)

* `python ⟨code⟩` and `python value ⟨code⟩` run in Python's namespace.
  They cannot see a Snap<em>!</em> variable.
* Both blocks get a variadic group of inputs, `with ⟨name⟩ = ⟨value⟩`:
  Snap<em>!</em> evaluates the values and hands them over; the code sees
  them under those names (for the time of this call; `my.x` as a name
  sets the sprite's Python attribute). This is how Snap<em>!</em>'s own
  *JavaScript function* block works: separate worlds, explicit inputs.
* A name the code *assigns* is assigned in Python. To take a value back
  into Snap<em>!</em>, read it: `set n to (python value ⟨n⟩)`.

### The two notations

* **Text → blocks.** For code that stays Python the parser works out
  what crosses: every Snap<em>!</em>-side variable the code *reads*
  becomes a `with name = (name)` pair; for every one it *assigns*, a
  `set name to (python value ⟨name⟩)` follows the block. The blocks then
  compute what the text computes, with every crossing visible.
* **Blocks → text.** A pair that passes a variable under its own name,
  and a `set` that directly follows a `python` block and reads the same
  name back, are exactly what the parser adds: they are not written. Any
  other pair is written as a call: `python("code", n=x + 1)`,
  `python_value("expr", n=x + 1)` — two functions of the `snap` module
  that do the same in a Python run.

### What goes

`bridge.syncGlobals`, `bridge.primeGlobals`, the mirror bookkeeping in
`_snaprt.py`, `library.scopeFor`, the write-back of lists, and the host
functions that read and wrote sprite variables for `my`.

## Known costs

* A watcher of a Snap<em>!</em> variable no longer follows a Python run
  (use `show_variable`, or `snap_variables[...] = ...`).
* When Snap<em>!</em> runs the blocks, all `python` blocks share Python's
  one namespace: a name that is local to a function in the text is a
  global there. Two scripts that use the same name in `python` blocks at
  the same time can step on each other.
* A slider on a Python watcher does not set the Python variable.

## Tests

`94-python-runtime` (no mirroring in either direction; `my` per sprite
and per clone; `snap_variables`; Python watchers appear, follow, are not
saved), `95-python-parse` (pairs and read-backs are added and hidden;
call forms both ways; round trip), `96-python-console` (the console does
not see Snap<em>!</em>'s variables), `99-python-project` (a saved
project carries no trace of a run).

## Outcome

*(filled in when the step lands)*
