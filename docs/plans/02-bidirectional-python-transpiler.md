# Plan 02: Bidirectional Snap! <-> Python Transpiler

## Status
- **Step**: 2 of 6
- **Goal**: Build a fast, lossless-for-supported-constructs bidirectional transpiler (`src/python/transpiler.js`) and Snap! Python extension block library (`libraries/python_module.xml`) covering blocks, events, custom functions, `lambda`, list comprehensions, turtle graphics, and special handling for full Python OOP `class` definitions, decorators, imports, and compound Python constructs.

---

## 1. Requirements & Design Challenges

1. **Bidirectional Editing (`Snap! Blocks <-> Python 3`)**:
   - Edits to Snap! blocks must immediately synthesize clean, idiomatic, runnable Python 3 code with a bidirectional **source map (`line <-> BlockMorph`)** so clicking or moving the cursor in the text IDE highlights the corresponding Snap! block (`flashSpriteScripts` / outline highlight).
   - Edits to Python 3 code must parse into a full Python 3 AST in `<5 ms` (even before Pyodide WASM finishes loading) and update the current sprite's scripts and custom blocks cleanly via `SnapSerializer`.
2. **Events & Hat Blocks**:
   - Snap! event hats (`receiveGo`, `receiveKey`, `receiveInteraction`, `receiveMessage`, `receiveCondition`, `receiveOnClone`) need an idiomatic Python representation that is also valid, executable Python when run inside Pyodide: **`@snap.when_*` decorators** on event handler functions (`def on_flag(): ...`), while detached block stacks map to top-level Python script sections (`# --- script ---`).
3. **First-Class `lambda` & List Comprehensions**:
   - Python `lambda x, y: expr` maps bidirectionally to Snap! `RingMorph` (`reifyReporter` / `reifyPredicate` with formal parameter `<list><l>x</l><l>y</l></list>`).
   - Python list comprehensions map bidirectionally to Snap!'s functional list HOFs:
     - `[expr for x in seq]` <-> `reportMap(ring(expr, [x]), seq)`
     - `[x for x in seq if cond]` <-> `reportKeep(ring(cond, [x]), seq)`
     - `[expr for x in seq if cond]` <-> `reportMap(ring(expr, [x]), reportKeep(ring(cond, [x]), seq))`
   - Higher-order calls `map(fn, seq)`, `filter(fn, seq)`, `reduce(fn, seq)`, and calling a ring/lambda `snap.call(fn, ...)` also round-trip cleanly.
4. **Full OOP (`class`), Custom Decorators, Imports, `try/except`, Dicts**:
   - Vanilla Snap! does not have primitive blocks for Python `class Foo(Bar):`, arbitrary `@decorators`, `import json`, `try/except`, or dictionary comprehensions.
   - **Decision**: Introduce structured **Python Extension Blocks** (`libraries/python_module.xml`, backed by `SnapExtensions.primitives` `py_*` in `control` / `operators` / `other` built-in categories so `SnapSerializer` never rejects them as unknown-category blocks):
     - `python class %name ( %bases ) %code`
     - `python decorated %decorators %code`
     - `python import %stmt`
     - `python print %mult%s`
     - `python exec %code`
     - `python eval %expr`
     - `call python %fn with %mult%s`
   - **Rationale**:
     1. **Lossless Round-Trip**: `Python -> Blocks -> Python` preserves exact `class` hierarchies, methods, `@decorators`, `try/except`, and stdlib `import` statements without data loss.
     2. **Visual Visibility & Editability in Snap!**: Users see clear, labeled Snap! blocks for classes, decorators, prints, and Python expressions right inside their Snap! scripts, and can inspect or edit them in Snap! or in Monaco.
     3. **Live Execution from Snap!**: Clicking or running these blocks inside Snap! invokes `py_exec` / `py_eval` / `py_call` in the Pyodide browser runtime.

---

## 2. Architecture of `src/python/transpiler.js`

1. **Python 3 Lexer (`tokenizePython`)**:
   - Handles `INDENT` / `DEDENT` / `NEWLINE` tracking (respecting parentheses/brackets/braces implicit line joining), triple-quoted strings (`'''`, `"""`), f-strings, raw strings, comments, numbers (int, float, hex/bin/oct), keywords, decorators `@`, and all Python 3 operators.
   - Preserves exact 1-based line and column positions for diagnostics and source mapping.
2. **Python 3 Recursive-Descent + Pratt Expression Parser (`parsePython`)**:
   - Produces a clean Python AST covering:
     - Module, `FunctionDef` (with decorators & default args), `ClassDef` (with decorators, bases, body), `Return`, `Assign`, `AugAssign`, `If` (`elif`/`else`), `For`, `While`, `With`, `Try`, `Import`, `ImportFrom`, `Global`, `Pass`, `Break`, `Continue`, `Delete`, `ExprStmt`.
     - Expressions: `Lambda`, `ListComp` (multi-clause & multi-filter), `DictComp`, `IfExp` (`a if c else b`), `BoolOp` (`and`, `or`), `UnaryOp` (`not`, `-`, `+`), `BinOp`, `Compare` (including chained comparisons & `in` / `not in`), `Call` (positional & keyword args), `Attribute`, `Subscript` (indexing & slices), `List`, `Tuple`, `Dict`, `FString`, `Constant`, `Name`.
   - Preserves exact source text slices (`sourceSlice(node)`) so compound constructs like `ClassDef`, custom-decorated defs, or `Try` capture verbatim source cleanly for `python class` / `python decorated` / `python exec` blocks.
3. **Python AST -> Snap! XML Generator (`pythonToSnapXML`)**:
   - Emits `<blocks>` XML for user `def` custom blocks + ensures `python_module.xml` helper definitions are installed when needed.
   - Emits `<scriptsonly>` XML for sprite scripts (hat scripts + top-level scripts), cleanly positioned vertically in the scripting area.
   - Handles Python 0-based list indexing `lst[i]` <-> Snap! 1-based `item (i + 1) of lst` with algebraic simplification (`(i - 1) + 1 -> i` and `(i + 1) - 1 -> i`) so repeated round-trips stay completely clean (`lst[0]` <-> `item 1 of lst`, `for i in range(1, 11):` <-> `for i = 1 to 10`)!
4. **Snap! Blocks / XML -> Python 3 Generator (`blocksToPython`)**:
   - Walks either live `SpriteMorph` (`sprite.scripts.children` + custom blocks) or parsed Snap! `XML_Element` trees.
   - Produces formatted 4-space indented PEP-8 Python 3 code + bidirectional `sourceMap` (`[{ startLine, endLine, scriptIndex, blockIndex, selector, blockMorph }]`).

---

## 3. Deliverables for Step 2

1. `docs/plans/02-bidirectional-python-transpiler.md` (this plan, committed first).
2. `libraries/python_module.xml` and entry in `libraries/LIBRARIES.json`.
3. `src/python/transpiler.js` (dual Browser + CommonJS module for fast Node unit verification and live browser use).
4. Verification of round-trip accuracy across events, motion/turtle, control flow, variables, lists, `lambda`, list comprehensions, custom `def` blocks, OOP `class`, and `@decorators`.
