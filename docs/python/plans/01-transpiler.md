# Step 1 — Transpiler (`python/py/snap_python/`)

**Status:** planned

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
