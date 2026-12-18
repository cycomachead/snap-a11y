# Plan 0 — Overview and decisions

## Goal

A complete prototype in which the same program can be read, edited and run
as Snap! blocks **and** as Python text, side by side, in the browser, with
the text side fully usable from the keyboard and with a screen reader.

## Requirements → where they are handled

| Requirement (ticket) | Plan |
|---|---|
| Bidirectional editing of blocks, events, lambdas, comprehensions | 4 |
| OOP classes, decorators "handled specially" | 4 (decorators = events; classes = verbatim Python blocks) |
| Fully accessible text IDE | 1 |
| Run the Python stdlib in the browser, no server | 2 |
| Turtle graphics, possibly on the Snap! stage | 3 |
| Interactive Python mode | 2 |
| Open `*.py` files, multi-file projects | 2, 5 |
| Python behaves like Python, real error messages | 2 |
| Use Snap!'s extension interface, propose new APIs | 5 |
| Other languages later (JS, Ruby, Lua, WASM) | 0 (language registry), 5 |
| Do not dramatically alter the Snap! UI | 0 (second page) |
| Python-only view | 1 |
| Docs / screenshots for the Snap! Manual (Jupyter Book 2) | 6 |
| Snap!Cloud save / load | 5 |
| Test suite on GitHub Actions, incl. axe | 6 |

## Architecture

```
python.html ──────────────────────────────────────────────────────────────
│ toolbar (run / stop / view / files)                          DOM, ARIA │
├──────────────────────────────┬─────────────────────────────────────────┤
│ Snap! IDE (stock, embedded)  │ file tabs                               │
│  <canvas id="world">         │ Monaco editor (Python)                  │
│  + parallel a11y DOM         ├─────────────────────────────────────────┤
│                              │ console (output log + >>> REPL input)   │
└──────────────┬───────────────┴───────────────┬─────────────────────────┘
               │ sync.js (two-way, debounced)   │ runtime.js (postMessage)
        translate/*.js  ◄── Python AST (JSON) ──┤
               │                                ▼
        bridge.js ◄──── stage ops / events ── worker.js (module worker)
        (calls Snap! sprite                     Pyodide (CPython, WASM)
         methods / processes)                   py/snap.py, py/turtle.py
```

* **Main thread**: stock Snap! in a `<canvas>` next to ordinary DOM. The
  page owns the layout; Snap! is created with `new WorldMorph(canvas,
  false)` exactly like `pyret/inline.html`.
* **Worker**: CPython (Pyodide). Runs user code, the REPL, and also
  *parses* Python for the translator (`ast` → JSON), so syntax errors are
  the real ones.
* **Translators** are pure functions between Snap! script XML and the
  Python AST / source. They never touch Morphic, which keeps them
  testable and reusable for other languages.

## Decision records

### D1 — A second page, not a mode inside `snap.html`
`python.html` loads the unmodified `src/*.js` and adds DOM panes around
the canvas. *Why*: zero risk to the main UI, no `src/` patches to carry
against upstream, and the text editor must be real DOM to be accessible
(a Morphic text editor would need the whole parallel-DOM treatment).
*Trade-off*: the page reaches into a few IDE internals; these are listed
as proposed APIs in plan 5.

### D2 — Pyodide (CPython on WebAssembly), in a module web worker
*Why*: it is real CPython — full stdlib, real tracebacks, `ast`,
`micropip`. Skulpt / Brython are smaller but are re-implementations with
different error messages and partial stdlibs, which violates "Python must
behave like Python". A worker keeps the UI (and screen reader) responsive
and lets Stop always work (terminate + restart).
*Trade-off*: ~12 MB download (cached), a 2–3 s cold start.

### D3 — Blocking calls use WebAssembly stack switching (JSPI)
`input()`, timed blocks, reporters that ask the stage a question and
frame-by-frame animation all need Python to *wait* for the main thread.
Pyodide's `run_sync` (JSPI) does this without `SharedArrayBuffer`, so no
COOP/COEP headers are needed and the page stays a plain static site. It
also lets several event handlers run interleaved, like Snap! scripts.
Verified in a spike: two `callPromising` tasks interleave correctly.
*Fallback* when JSPI is missing: commands still work (they are
fire-and-forget messages), loops pace themselves with `time.sleep`, and
blocking features raise a clear error.

### D4 — Monaco as the editor
*Why*: the best-documented screen reader support of the browser editors
(dedicated accessibility mode, `Alt+F1` help, `Ctrl+M` tab trapping
toggle, high-contrast themes), familiar from VS Code, and its marker API
maps directly onto Python diagnostics. CodeMirror 6 is the fallback
candidate; the editor is wrapped in `python/editor.js` so that swapping
it does not touch the rest.

### D5 — Third-party code comes from a pinned CDN, overridable
Pyodide and Monaco load from jsDelivr at pinned versions
(`python/config.js`). `window.SnapPythonConfig` can point both at
self-hosted copies; the test suite does exactly that with the npm
packages, so CI is hermetic. *Why*: the repo stays a no-build static
site and gains no 90 MB of vendored files.

### D6 — Python is the semantic authority for text, Snap! for blocks
Running the green flag runs **blocks** in Snap!'s interpreter. Running
the editor runs **Python** in CPython, driving the same stage through the
`snap` module. The translators keep the two representations equivalent
for the supported subset; anything outside the subset survives as a
verbatim "Python code" block instead of being dropped (plan 4).

### D7 — Translation goes through Snap!'s script XML
Blocks → Python reads `scriptsOnlyXML()` / block definitions; Python →
blocks writes the same XML and loads it with the serializer. *Why*: XML
is the stable, documented interchange format of Snap! (and of its
extension API), so the translators are plain string/tree code.

### D8 — Python files are stored inside the project
Files travel in a hidden global variable of the project, so the normal
project XML — and therefore Snap!Cloud, local save, export — carries
them with no server change, and stock Snap! round-trips them (plan 5).

### D9 — A language registry
Python is registered through `SnapText.registerLanguage({...})` (editor
language id, file extension, runtime factory, translators). Nothing in
the shell is Python-specific. JavaScript, Lua (wasmoon) or Ruby
(ruby.wasm) would be additional registrations.

## Out of scope for the prototype

* Translating Python classes into sprites / clones (kept verbatim).
* Costume / sound editing from Python beyond the existing blocks.
* Offline (service worker) caching of Pyodide and Monaco.
* Touch-first layout.
