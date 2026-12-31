# Plan 05 — Python → blocks, and keeping the two in step

*Status: done.* Requirements touched: R1 (bidirectional editing), R2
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

## Outcome

Done as planned, with the following decisions made on the way (the
mapping-level ones are recorded in `DECISIONS.md`, D7 / D9 / D11).

**The rule that makes it safe: a function whose text is what its blocks
generate is left alone.** `apply.js` first asks the generator what the
blocks say now, piece by piece; only pieces of the text that differ are
built. Reading in the text of a 4 MB project made of blocks touches not
one block morph (asserted for the three fixture projects); typing in one
function of an 800-line document takes about 120 ms (parse 80, apply 40)
and rebuilds that function only. Unchanged scripts keep their morphs,
their places and their running processes.

**Text that stays yours** turned out to need three things, not one:

* per function, the text it was made from, valid while the blocks
  serialize the same (`SnapPython.chunks`, a WeakMap);
* what that text *meant* (the plan's XML): the same text is rebuilt when
  its meaning changes — a call becomes a block call once the function
  exists;
* where it stood: the order of the pieces and the empty lines above them
  (`order` / `gap`). Without it the generator's own layout (custom blocks
  first) reshuffled a file after the first block edit, and could put a
  class after the code that needs it.

Together: a typed program comes back **byte for byte**, and after a block
is edited only that function's text changes.

**Custom blocks are updated in place**, the way the block editor does it
(header first, then bodies, then `refresh()` on every instance), instead
of being replaced through `replaceDoubleDefinitionsFor` as first planned:
the definition stays the same object, so instances in other sprites,
their inputs and block editors stay valid.

**Top-level statements** are one green flag script (`pyMain`); what has no
block sits in it as Python code, in place. Written back, each run of
statements goes where it stood, around the functions between them.

**Some things are only known at the end** — that a function cannot be a
block after all, that a name is no variable. The parser then converts
again, knowing better (`Parser.run`, at most a handful of passes, each a
few milliseconds).

**Scopes** follow Python: top-level functions do not see the main
script's loop variables; `global` / `nonlocal` are honoured; a name bound
by code that stays Python is declared as a script variable so both worlds
see it (imports excepted: modules live in Python's namespace).

### Checks

* `tests/specs/95-python-parse.spec.js`, 36 tests:
  * the three case tables backwards — 119 of 123 cases come back as the
    very same blocks; the other four are the "one spelling, two kinds of
    blocks" cases above, asserted to come back as the equivalent block and
    to be stable from then on;
  * 20 cases of Python as people write it → the blocks that mean it;
    12 cases of Python without blocks → "python" blocks, word for word;
  * hats, main script, variables, names with spaces, comments, syntax
    errors (CPython's message and line);
  * functions as custom blocks: Global and sprite-local, in-place update
    (same definition object, same instance morph), command ↔ reporter,
    functions that stay Python, the Global document's Python code;
  * the whole palette (252 blocks): every block comes back as a block
    that says the same text, 193 as the identical block, none as Python
    code;
  * the three fixture projects: untouched by their own text; rebuilt
    entirely from text they generate the same text again;
  * a 60-line program of dataclasses, decorators, `async`, `match`,
    `with`, `try`, walrus and comprehensions: byte for byte;
  * the blocks run in Snap!'s engine (classes, dictionaries, exceptions,
    script variables seen and set by Python code, errors in Python's
    words, `print`, `input`) and give the same output as the Run button;
  * the live view: typing makes blocks, errors are marked and the blocks
    wait, an unrelated edit leaves a running script running, block edits
    rewrite one function, documents follow each other, the cursor
    outlines blocks made from typed text; one test with Monaco; axe with
    an error showing.
* Specs 90 – 95 together: 170 tests, all passing.

### Known limits

* **Types.** Blocks choose where Python decides at run time (see D7):
  `xs + [x]` is Snap!'s sum, `len(word)` on a text needs `len(str(word))`
  to become *length of text*. Run by Python the text is always right; it
  is the block rendition that can differ. The error Snap! shows names the
  block.
* **Shape changes of a custom block that other documents use.** When a
  function turns from command into reporter, the calls in the document
  being edited are rebuilt; block instances in *other* sprites keep their
  old shape until their text is read again (Snap! itself prevents this
  change for blocks in use).
* **Deleting a function** leaves its calls in other documents as blocks
  without a definition ("Undefined!" after a reload), as a call of a
  function that does not exist would be in Python.
* **Inside an edited function** the user's layout is not kept: the
  function is written in the generator's words (comments stay, at the
  statements they belong to).
* **Block editors** that are open while the text changes their block show
  the old state; **undo** in the scripting area does not know about text
  edits (the editor has its own undo).
* Variables of a custom block itself ("block variables") become script
  variables when the function's text is edited; inputs keep their menus
  and defaults.
* The registry of typed text lives in memory: after a reload the text is
  the generator's until step 9 stores it with the project.
