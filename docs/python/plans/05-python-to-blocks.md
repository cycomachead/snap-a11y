# Plan 05 — Python → blocks, and keeping the two in step

*Status: planned.* Requirements touched: R1 (bidirectional editing), R2
(classes, decorators & co. "handled specially"), R8, R9.

## Goal

The Python text becomes editable. A moment after the user stops typing —
if the text is valid Python — the blocks of that sprite are what the text
says. Everything step 3 can write, this step can read back as *the same
blocks*; everything else Python offers is kept, verbatim, in "Python code"
blocks. Editing blocks afterwards changes only the text of the script that
was edited.

## Deliverables

1. **`libraries/python/py/_snapparse.py`** — `ast.parse` plus a compact JSON
   dump: node types and fields, source ranges as UTF-16 offsets (so
   JavaScript can slice the text and highlight it), and the comments, which
   the AST does not carry (`tokenize`). A `SyntaxError` comes back with
   CPython's message and position.
2. **`libraries/python/parse.js`** — the inverse of `generate.js`:
   * statements and expressions → Snap! script XML, slot by slot (a string
     in an option slot becomes an option, a number text stays a number,
     `rgb(…)` in a colour slot becomes a colour …);
   * decorated functions → scripts with the matching hat block; `@script`
     → a script without a hat; plain `def` → a custom block (type hints
     become slot types, `-> bool` a predicate, a `return` with a value a
     reporter); top-level statements → the *main* green-flag script;
   * scope analysis as Python does it (assigned names are local unless
     declared `global`) → script variables, `global` variables (created if
     missing), `my.x` → the sprite's own;
   * `lambda` → rings, `_` → empty slots, nested `def` → a ring in a script
     variable (`_ringN` helpers are folded back into the block that used
     them), list comprehensions → `map` / `keep`, f-strings → `join`,
     subscripts with the index shifted back, `elif` → the variadic `if`;
   * anything else → a *Python code* block holding the source text. A loop
     containing `break` / `continue`, a function containing `yield` … is
     kept whole, so the code keeps its meaning.
3. **`libraries/python/library.js` + `libraries/python.xml`** — the Python
   blocks: `python ⟨code⟩` (command), `python value ⟨code⟩` (reporter),
   `print …`, `input …`, in a *Python* palette category, backed by the
   extension primitives `py_exec`, `py_eval`, `py_print`. Inside Snap!'s
   evaluator they run their code with CPython, seeing the script's own
   variables.
4. **Applying** (`libraries/python/apply.js`): custom block definitions are
   created / updated / removed through `SnapSerializer` (so every instance
   in the project follows); variables are declared; the sprite's scripts
   are replaced script by script — a script whose blocks did not change
   keeps its morph, its position and its running process.
5. **Text that stays yours.** When blocks are edited, only the text of the
   edited script is regenerated; the other functions keep the user's
   wording, comments and names (a registry from script → the text it was
   parsed from, valid as long as the script serializes the same).
6. **The pane**: documents are editable; syntax errors are marked with
   CPython's message while the blocks keep their last valid state; the
   status line says which of the two is ahead.
7. **Tests** — `tests/specs/95-python-parse.spec.js`: the whole case table
   of step 3 backwards (text → blocks XML) and as a round trip
   (blocks → text → blocks is the identity; text → blocks → text is
   stable); the palette and the fixtures round-trip; Python-only
   constructs survive as code blocks and run in both engines; typing in
   the editor updates the scripting area and vice versa; positions and
   running scripts survive an unrelated edit; syntax errors.

## Exit criteria

* For every case of `python-cases.js`: `parse(generate(blocks))`
  serializes to the same XML as `blocks`.
* For the three fixture projects: generate → parse → generate gives the
  same text.
* A file full of classes, decorators, `try`, `with`, imports and
  comprehensions round-trips byte for byte through the blocks.

## Out of scope

Refactoring-aware sync (renaming a function updates its callers in other
documents), preserving the layout of text *inside* an edited script.
