# Step 1 — Transpiler (`python/py/snap_python/`)

**Status:** implemented (see "Outcome" below)

## Scope

* `py2snap.translate(source, context) -> Result(xml, diagnostics)`:
  parse with `ast.parse` (CPython's parser; a `SyntaxError` becomes a
  diagnostic with line/column and the exact CPython message), then emit a
  Snap! *sprite bundle*:
  ```xml
  <python-bundle>
    <variables>…sprite-local variables…</variables>
    <blocks>…sprite-local custom block definitions…</blocks>
    <scripts>…</scripts>
  </python-bundle>
  ```
  which the page applies to the sprite with Snap!'s own serializer.
* `snap2py.translate(bundle_xml) -> source`: the inverse, from the same
  bundle shape (produced in the page from the live sprite).
* `mapping.py`: one declarative table `selector ⇄ python function name +
  argument kinds`, used by both directions and by the docs generator.

## Mapping (see ADR-6)

| Python | Snap! |
|---|---|
| module-level statements | loose scripts (one script per consecutive run of statements, split on blank lines) |
| `@when_flag_clicked` / `@when_key_pressed(k)` / `@when_i_receive(m)` / `@when_clicked` / `@when_i_start_as_clone` | hat blocks |
| `def f(a, b): …` | sprite-local custom block `f %'a' %'b'` (command / reporter) |
| `x = e`, `x += e` | `set x to e`, `change x by e` |
| `if / elif / else` | `if … else` (nested) |
| `while True:` / `while c:` | `forever` / `repeat until not c` |
| `for _ in range(n)` / `for i in range(a, b+1)` / `for x in xs` | `repeat` / `for i = a to b` / `for each x in xs` |
| `return e` | `report e` |
| `lambda x: e` | ring with formal parameter `x` |
| `[e for x in xs]`, `[x for x in xs if c]`, `[e for x in xs if c]` | `map`, `keep`, `map` over `keep` |
| `functools.reduce(f, xs)` | `combine xs using f` |
| `a[i]`, `a.append(v)`, `len(a)`, `v in a` | `item (i+1) of a`, `add v to a`, `length of a`, `a contains v` |
| arithmetic / comparison / boolean operators | variadic Snap! operators |
| `"a" + s` (string operands) | `join` |
| `print(…)` | `console log` |
| `x = input(q)` | `ask q and wait` + `set x to answer` |
| anything else | *Python code* block (statement) / *Python expression* block |
| unmapped Snap! primitive | `block("selector", args…)` |

## Tests (`python/tests/`)

* unit tests per construct, both directions;
* round-trip: `snap2py(py2snap(src)) == src` for canonical sources, and
  idempotence `py2snap ∘ snap2py ∘ py2snap` for others;
* error reporting: syntax errors return a diagnostic and no XML.

## Outcome

* Implemented in `python/py/snap_python/` (`ir.py`, `mapping.py`,
  `py2snap.py`, `snap2py.py`); 83 pytest tests in `python/tests/`
  (`cd python && python -m pytest`).
* **snap2py emits through `ast.unparse`**, so the canonical style is
  CPython's (single-quoted strings, one blank line between top-level
  chunks). Opaque Python is spliced back verbatim via line markers, so
  comments *inside* opaque code survive. Comments elsewhere don't (the AST
  drops them) — but the text is only regenerated when blocks change, not
  after typing (see step 3).
* Round-trip guarantees, both enforced by tests: canonical Python →
  blocks → Python is identical; for any Python, blocks → Python → blocks
  is identical after the first conversion (idempotence).
* Variable declarations: module-level `name = literal` lines at the top
  (the *prologue*) declare sprite variables with initial values; names
  assigned by top-level code don't need a declaration line, so snap2py
  omits it for them. `global` names used only inside event handlers keep
  a declaration line.
* Sprite-local custom blocks are called with `scope="local"` (Snap!'s
  serializer needs this). Existing local blocks with Snap!-style specs
  (`draw square of size %n`) keep their spec when their Python twin
  (`draw_square_of_size`) is edited — the page passes them as
  `known_blocks`.
* Added beyond the plan: `[x, *xs]` ⇄ `in front of`, `[*a, *b]` ⇄
  `append`, `xs[1:]` ⇄ `all but first`, `next((x for x in xs if c), '')`
  ⇄ `find first`, `with warp():` ⇄ `warp`, `block("selector", …)` /
  `snap_xml("…")` fallbacks for Snap!-only blocks.
* Known lossy spots (documented in the reference): `letter i of s` and
  `item i of xs` both become `s[i - 1]` (→ `item`); `length of text` and
  `length of list` both become `len()`; tuples become lists; hat function
  names are regenerated (`on_green_flag`, …).
