# Plan 03 — Blocks → Python

*Status: planned.* Requirements touched: R1 (the blocks → text half), R10.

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
