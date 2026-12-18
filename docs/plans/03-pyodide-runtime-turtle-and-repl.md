# Plan 03: Client-Side Python Runtime (Pyodide WASM), Turtle Stage Bridge, and Interactive REPL

## Status
- **Step**: 3 of 6
- **Goal**: Run real CPython + Standard Library 100% client-side in the browser via Pyodide WebAssembly, render Python `turtle` graphics directly on Snap!'s `StageMorph`, surface real Python tracebacks/diagnostics, provide an interactive multi-line Python REPL, and expose `py_*` Snap! extension primitives.

---

## 1. Architectural Decisions & Rationale

### ADR-03: Pyodide (CPython-on-WASM) with Local-First + CDN Fallback Loader
- **Decision**: Use **Pyodide (`v0.29.5`)** as the in-browser Python engine.
- **Rationale**:
  - Runs genuine CPython 3 in WebAssembly completely inside the browser without any server execution.
  - Ships the full CPython Standard Library (`math`, `random`, `statistics`, `itertools`, `functools`, `collections`, `dataclasses`, `json`, `re`, `datetime`, `fractions`, `decimal`, `unittest`, `ast`, `code`, `pathlib`, etc.) in `python_stdlib.zip`.
  - Produces **authentic Python error messages and tracebacks** (`SyntaxError` with line/column/caret, `IndentationError`, `NameError`, `TypeError`, `ZeroDivisionError`, etc.) rather than approximate JS-transpiler errors.
  - Supports an in-memory POSIX filesystem (`/workspace_py` on `sys.path`) so multi-file Python projects (`import helper`, `from models import Player`) execute natively.
- **Loading Strategy**:
  - Probes in order: `window.SNAP_PYODIDE_URL` -> `./vendor/pyodide/pyodide.js` -> `./tests/node_modules/pyodide/pyodide.js` -> `https://cdn.jsdelivr.net/pyodide/v0.29.5/full/pyodide.js`.
  - Installing `pyodide@0.29.5` in `tests/package.json` allows local development and GitHub Actions CI to serve Pyodide locally at `127.0.0.1` speed with zero external CDN dependency, while keeping the Git repository free of 13 MB WASM binaries.

### ADR-04: Python `turtle` & `snap` Modules Bridged to Snap!'s `StageMorph` / `SpriteMorph`
- **Decision**: Install pure-Python `turtle` and `snap` modules inside Pyodide backed by a synchronous JS bridge (`__snap_bridge__`) bound to the active `IDE_Morph` and target `SpriteMorph`.
- **Rationale**:
  - Standard Python `import turtle` and `from turtle import *` scripts (plus OOP `t = turtle.Turtle()`, `turtle.Screen()`) draw directly onto Snap!'s `stage.penTrails()` canvas and move/rotate actual Snap! sprites (`forward`, `backward`, `right`, `left`, `goto`, `setx`, `sety`, `setheading`, `home`, `circle`, `dot`, `pendown`, `penup`, `pensize`, `pencolor`, `fillcolor`, `color`, `begin_fill`, `end_fill` via `SpriteMorph.prototype.drawPath`, `clear`, `reset`, `stamp`, `write`, `showturtle`, `hideturtle`, `bgcolor`).
  - If `Stage` is currently selected in the IDE corral, turtle commands automatically resolve to the first `SpriteMorph` (creating one if none exists) so `turtle.forward(...)` always has a valid turtle sprite.
  - `import snap` bridges speech bubbles (`say`, `think`), broadcasts (`broadcast`), live Snap! global & sprite variables (`get_var`, `set_var`), sensing, and `@snap.when_*` event decorators.

### ADR-05: Interactive Python Mode (`code.InteractiveConsole`)
- **Decision**: Back the interactive console with Python's own stdlib `code.InteractiveConsole` sharing `__main__.__dict__` with editor script runs.
- **Rationale**:
  - Multi-line compound statements (`def`, `class`, `for`, `if`) automatically return `incomplete = True`, prompting `... ` until completed.
  - Expressions entered at `>>> ` automatically display their `repr()` via `sys.displayhook`, and all functions/variables/classes defined in the editor or in previous REPL lines remain live in session scope.

### ADR-06: Non-Blocking `SnapExtensions.primitives` (`py_*`) via `doYield`
- **Decision**: Use Snap!'s `proc.context.accumulator` + `proc.pushContext('doYield')` pattern (matching `src_load(url)` in `src/extensions.js`) when a `py_*` extension block is clicked before Pyodide finishes loading, then execute synchronously once Pyodide is ready and convert Python values <-> Snap! primitives / `List`s recursively.

---

## 2. Deliverables for Step 3

1. `docs/plans/03-pyodide-runtime-turtle-and-repl.md` (this plan, committed first).
2. `src/python/runtime.js`:
   - Local-first Pyodide WASM loader & virtual filesystem (`/workspace_py`) sync for multi-file `.py` projects
   - Authentic CPython traceback cleaner & structured `{ type, message, filename, line, column, traceback }` diagnostic parser
   - Complete `turtle` module + `snap` module bound to Snap!'s live `IDE_Morph` / `StageMorph` / `SpriteMorph`
   - Stateful `evalInteractive(line)` REPL engine
   - `SnapExtensions.primitives` (`py_ready`, `py_exec`, `py_eval`, `py_call`, `py_print`, `py_class`, `py_decorated`, `py_transpile`, `py_sync_blocks`)
   - Registration of `'python'` in `SnapExtensions.languages`
3. `tests/package.json` & `tests/package-lock.json` updated with `pyodide@0.29.5` for fast, deterministic local & CI browser execution.
