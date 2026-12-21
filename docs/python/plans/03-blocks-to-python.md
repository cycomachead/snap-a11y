# Plan 03 — Blocks → Python

*Status: done.* Requirements touched: R1 (the blocks → text half), R10.

## Goal

With the pane open, the Python text of every sprite follows its blocks:
drag, drop, edit a slot, define a custom block — the text updates within a
frame or two, and it is Python a teacher would be happy to show. The text
is read-only until step 5 adds the way back.

## Deliverables

1. **`libraries/python/blockmap.js`** — the one table (roadmap §5):
   * a hand-picked Python name for every primitive of the standard palette
     (`forward` → `move`, `doGlide` → `glide`, …), overloads by arity where
     Snap<em>!</em> has two blocks for one idea (`say(text)` /
     `say(text, secs)`, `go_to(x, y)` / `go_to(target)`), and a derived
     name for anything not listed, so *every* block has a spelling;
   * slot metadata derived from Snap<em>!</em>'s own `labelParts` (numeric,
     read-only option, boolean, list, ring, upvar, C-slot, variadic);
   * identifier mangling (`my score` ⇄ `my_score`, reserved words and API
     names get a trailing underscore), stateless in both directions.
2. **`libraries/python/generate.js`** — walks the live block morphs:
   * scripts → decorated functions, custom block definitions → `def`,
     global variables → assignments in the *Global* document;
   * the special forms of decision D7 (control flow, operators with correct
     precedence and minimal parentheses, variables with `global` /
     `my.`, list idioms with index shifting, rings → `lambda` / nested
     `def`, `map` / `keep` → comprehensions, f-strings for `join`);
   * generic calls for everything else; comments → `#` lines;
   * a **source map**: for every block the range of text it produced.
3. **Live view** — `SnapPython.language.generate` plugged into the registry
   (the controller from step 1 already calls it on every recorded edit).
4. **Block ⇄ text highlighting** (`libraries/python/highlight.js`):
   * moving the editor's cursor outlines the innermost block that produced
     the text under it and scrolls it into view;
   * hovering a block, or moving Snap<em>!</em>'s keyboard / accessibility
     focus onto it, highlights its text in the editor.
5. **Tests** — `tests/specs/93-python-generate.spec.js`: a table of
   block → text cases built programmatically; precedence; scoping; the
   whole palette generates without error and the result **compiles as
   Python** (checked with a real `compile()` once step 4 provides
   Pyodide — until then with a syntactic smoke check); the three fixture
   projects generate; live update on drop / edit / delete; highlighting in
   both directions.

## Design notes

* Morph-walking (not XML): the generator needs the slot objects to tell a
  number from a text, an option from typed text, an empty slot from `0`,
  and it needs the morphs for the source map.
* Exactness over prettiness where they conflict: a construct is only
  generated if the parser of step 5 can turn it back into *the same*
  blocks. E.g. `if / else` with a nested `if` stays nested (Snap<em>!</em>
  has a separate variadic `if … else if …` block, which is what `elif`
  maps to).
* Empty slots become the neutral value of their type (`0`, `""`, `False`,
  `[]`), except inside a ring without formal parameters, where they are the
  implicit parameter `_`.
* The generated `snap` API names never shadow a Python builtin with
  different meaning; `round`, `min`, `max`, `abs`, `len`, `sum`, `ord`,
  `chr` are used where the semantics agree.

## Exit criteria

* Every primitive block in `SpriteMorph.prototype.blocks`, with its default
  inputs, generates text; no two different blocks generate the same call
  signature unless the block map declares the overload.
* The fixture projects (incl. the 4 MB one) generate without exceptions.
* Editing blocks updates the text; cursor and hover highlighting work with
  mouse and keyboard.

## Out of scope

Text → blocks (step 5), running (step 4).

## Outcome

`libraries/python/blockmap.js`, `generate.js` and `highlight.js`;
`tests/specs/93-python-generate.spec.js` (23 tests) driven by the case
table in `tests/helpers/python-cases.js` (≈ 120 block ⇄ text pairs, shared
with the parser tests of step 5).

Measured: the whole palette (255 primitives) generates in ≈ 12 ms; the
4 MB CS10 fixture (4 documents, ≈ 1000 lines of Python) in ≈ 25 ms, so the
controller simply regenerates every document on every recorded edit. All
generated text compiles with CPython (`compile()` in Pyodide, in the
tests).

Decisions made while implementing (now part of D7):

* **Locals may shadow API names they do not use.** Reserving every `snap`
  function name turned the default loop variable `item` into `item_` and a
  parameter `size` into `size_`. A local is now only kept clear of Python's
  own names and of the functions *that very script* calls; globals (which
  live in one shared namespace) are kept clear of all of them.
* **`elif` only for the variadic `if`.** `if / else` with a nested `if`
  stays nested, because Snap! has two different blocks and the text has to
  say which.
* **f-strings for `join`** whenever at least one part is computed and the
  literal parts contain nothing that needs escaping inside an f-string;
  otherwise `join(...)`. Both read back as the same block.
* **"Input list:" is star-args.** A list dropped onto the arrows of a
  variadic slot is `join(*parts)`, `f(*args)`; for the infix operators it
  is the matching Python function (`sum(xs)`, `min(xs)`, `all(xs)`).
* **Legacy twin blocks** (`reportTimer`, `reportLastAnswer`,
  `reportListLength`, `reportStringSize`, `reportFalse`) generate the same
  text as their modern counterparts; the parser will produce the modern
  one.
* **Command rings of more than one block** are written as a nested
  `def _ringN(...)` just before the statement that uses them, with
  `global` / `nonlocal` declarations as needed.
* **Type hints** carry a custom block's declared slot types (`float`,
  `str`, `bool`, `list`) and `-> bool` marks a predicate; undeclared
  ("any") inputs have none.

Known gaps, deliberately left:

* Hyper-blocks: Snap!'s `+` adds lists element-wise, Python's concatenates.
  The text is honest Python, so a project that relies on this behaves
  differently when run as Python (the CS10 fixture does). To be listed in
  the manual; a "Snap! arithmetic" option that writes `add(a, b)` instead
  is possible later.
* A text typed into a slot that happens to equal one of the slot's menu
  options (`split … by "letter"`) is indistinguishable from the option in
  the text.
* Highlighting does not reach into the block editor (a custom block's
  definition is generated from the stored definition, not from the copy
  the editor shows).

Discovered on the way: `SpriteMorph.prototype.synchScriptsFrom` resolves
custom blocks through the serializer's *current scene*, which is a fresh
empty one after any library import — scripts that use custom blocks then
load as "Undefined!" blocks. Tests (and step 5) set the scene the way
`SnapSerializer.prototype.loadScriptModel` does.
