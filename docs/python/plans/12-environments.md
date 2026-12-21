# Step 12 — Snap<em>!</em> and Python have separate environments

*Status: done.*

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

Done; the decision is D15. Two things turned out differently from the
plan above, both because the first attempt at "blocks compute what the
text computes" failed on real programs:

* **Who gets a pair is decided by Python, not by a list of names in
  scope.** `_snapparse.crossing()` asks CPython's `symtable` which names
  a kept piece looks up when it runs, which only a function inside it
  looks up later, and which it binds. Custom blocks of the document used
  by the code are handed over too (as rings), and so is the `_` of an
  implicit ring parameter.
* **A handed name that the code assigns is seeded, not shadowed.** The
  plan had every handed name local to the call. Then
  `total = total + n` in a block would have assigned a local that the
  read-back could not see. Now such a name is Python's variable: set to
  the handed value first, then assigned by the code.

Also added on the way:

* text that reads as a number is handed over as a number (a slot holds
  text; `n + 1` raised `TypeError` in the first run of the test table);
* a list changed in place by the code goes back into the Snap<em>!</em>
  list (the plan dropped this; `names.sort()` in a block silently doing
  nothing was worse than the copy);
* the Global document's kept Python (imports, classes) runs once as a
  prelude before the first block or console line uses the namespace;
* `python value ⟨name⟩` with nothing handed over is answered at once, so
  that nothing can run between a block and its read-back;
* a `NameError` for a name that Snap<em>!</em> has as a variable says so
  and how to hand it over;
* projects saved by the first version: their python blocks (no inputs)
  are updated in place when the project is opened.

### Checks

| Check | Result |
|---|---|
| `94-python-runtime` "Python has its own variables: a run sees none of Snap!'s, and changes none" | pass |
| `94-python-runtime` "snap_variables is the way across, in both directions" | pass |
| `94-python-runtime` "my.<name> is the sprite's, in Python; a clone starts with a copy" | pass |
| `94-python-runtime` "the variable blocks are about Python's variables; show_variable puts a watcher on the stage" (also: not in the saved project) | pass |
| `94-python-runtime` "python(code, name=value) and python_value: a python block with inputs, as text" | pass |
| `95-python-parse` the `RAW` table (23 kept-code cases: pairs, read-backs, `my.x`, rings, `_`, `del`, call forms) in both directions | pass |
| `95-python-parse` "Python code in a block is handed the variables it names; what it assigns is read back" (run by Snap<em>!</em>) | pass |
| `95-python-parse` "Python's variables and Snap!'s are two sets" | pass |
| `95-python-parse` "numbers typed into slots are numbers for Python; lists are handed over whole" | pass |
| `95-python-parse` "the Python of the Global document is there for every script that Snap! runs" | pass |
| `95-python-parse` error test: the hint on a `NameError` for a Snap<em>!</em> variable | pass |
| `96-python-console` "the console has Python's variables; Snap!'s are reached through snap_variables", "the Python of the Global document is there at the prompt", `my` per sprite at the prompt | pass |
| `99-python-project` first-version projects: blocks updated in place, old primitive names | 2 of 2 pass |
| specs 88 – 99 together after the change | see the roadmap, section 8 |

The first run of the old tests against the new code failed in 9 places
of `95` (the old block shapes, a `total` that used to be mirrored) and
in the tests of `94` and `96` that asserted the sharing; those tests
were rewritten to assert the separation instead.

### Limits

Listed in D15 ("Known costs") and in the manual's *Limits* page. The ones
that surprised:

* A function **kept as Python** that uses a variable which blocks assign
  works when Python runs the text and stops with a `NameError` (plus the
  hint) when Snap<em>!</em> runs the blocks — a kept function looks its
  names up in Python when called, and a pair on the block that defines
  it would hand over the value of that moment, silently stale later.
  Loud was chosen over wrong.
* `007` handed over by a block is `7`.
* When Snap<em>!</em> runs the blocks, a name that a python block
  assigns is one Python global for the whole project.
* `global x` in a function defined in a block *that was handed names*
  assigns in that block's environment (CPython's `STORE_GLOBAL` bypasses
  the mapping).

### Not done

* `99-python-project` has no test of its own for "a saved project
  carries no trace of a run"; the watcher test in `94` asserts that the
  project XML has no watcher and that Snap<em>!</em>'s variable names are
  unchanged.
* A first-version project's python blocks get their `with` pairs only
  when their script's text is next turned into blocks.
