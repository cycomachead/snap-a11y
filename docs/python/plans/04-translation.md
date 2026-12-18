# Plan 4 — Blocks ⇄ Python translation and live sync

## Deliverables

* `python/translate/mapping.js` — the declarative table.
* `python/translate/blocks-to-python.js` — script XML → Python source.
* `python/translate/python-to-blocks.js` — Python AST (JSON from
  CPython's `ast`) → script XML.
* `python/sync.js` — keeps a sprite's scripts and its Python file in
  step.

## Mapping (summary; the full table is generated into the docs)

| Snap! | Python |
|---|---|
| hat blocks | decorated functions: `@when_flag_clicked`, `@when_key_pressed("space")`, `@when_i_receive("go")`, `@when_clicked` |
| command / reporter blocks | calls into `snap` (turtle-compatible names where they exist: `forward`, `right`, `goto`, `pendown`, …) |
| `repeat n` / `forever` / `repeat until` / `for i = a to b` / `for each` | `for _ in range(n)` / `while True` / `while not c` / `for i in range(a, b + 1)` / `for x in xs` |
| `if`, `if else`, reporter-`if` | `if` / `elif` / `else`, conditional expression |
| arithmetic, comparison, boolean operators | Python operators |
| `set` / `change` / script variables | assignment / augmented assignment |
| list blocks | list literals, indexing (1-based ⇄ 0-based, folded for constants), `append`, `len`, `in`, … |
| `map` / `keep` / `combine` | list comprehensions, `reduce` |
| rings | `lambda` (reporter rings) or a named local `def` (command rings) |
| `call` / `run` | call expression |
| custom block definitions | `def` (command or reporter by whether it returns a value) |
| `warp` | `with warp():` |
| block comments | `#` comments on the preceding line |
| *anything else in Python* | "Python code" command / reporter block holding the source verbatim |
| *anything else in Snap!* | `snap.block("selector", …)` generic call |

The last two rows are the guarantee that translation never loses code:
classes, `try`, `with`, imports, decorators other than events, etc. stay
runnable Python inside a single block, and unknown or extension blocks
stay callable from Python.

## Sync rules

* One Python file is linked to each sprite / the stage (`Sprite.py`).
  Other files are plain Python and never translated.
* Blocks changed → regenerate the linked file (debounced). Text changed
  → parse in the worker → if it is valid Python, rebuild the sprite's
  scripts; if not, leave the blocks alone and show the syntax error.
* The side that originated a change is never rewritten by its own echo:
  each direction records the canonical form it produced, and an update
  whose canonical form is unchanged is dropped.
* Selecting a sprite in Snap! selects its file and vice versa.

## Status

Implemented: `python/translate/*.js`, `python/sync.js`,
`python/python-blocks.js`.

Changes to the plan:

* Edits on the Snap! side are noticed by polling `ide.version` instead of
  wrapping `recordUnsavedChanges`: no patching at all.
* Verbatim Python lives in two custom blocks (*Python*, *Python value*)
  with a multi-line code slot, whose bodies call the extension
  primitives; the caller's variables are found through
  `Symbol.for('caller')`.
* Neighbouring verbatim statements share one block, and a compound
  statement with only Python inside is kept whole.
* Scripts are emitted in scripting-area order (not hats first), so text
  comes back in the order it was written.
* `name = constant` lines at the top declare variables; a file remembers
  which names the *user* declared separately from the values last shown.
