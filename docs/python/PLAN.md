# Snap! ⇄ Python: side-by-side prototype — plan

*Status: prototype implemented, December 2026 (all six steps; see each
plan's "Outcome"). Ticket: "Build a complete prototype of Snap! and
Python side-by-side".*

This is the top-level plan. Each step has its own plan file in
[`plans/`](plans/) that is written (and committed) **before** the step is
implemented and updated with what actually happened afterwards. Design
decisions and their rationale are recorded as short ADRs in
[`DECISIONS.md`](DECISIONS.md).

## Goals (from the ticket)

| # | Requirement | Where it is addressed |
|---|---|---|
| R1 | Bidirectional editing Snap! ⇄ Python for blocks, events, lambdas, list comprehensions | Step 1 (transpiler), Step 3 (live sync) |
| R2 | OOP classes, decorators, … "handled specially" | Step 1 — opaque, lossless *Python code* blocks (ADR-6) |
| R3 | Fully accessible text IDE (Monaco, TBD) | Step 3 — Monaco behind an editor adapter, textarea fallback (ADR-3) |
| R4 | As much of the stdlib as possible, in the browser | Step 2 — Pyodide (CPython → WebAssembly) in a Web Worker (ADR-2) |
| R5 | Turtle graphics, possibly on the Snap! stage | Step 2 — a pure-Python `turtle` that renders on the Snap! stage (ADR-7) |
| R6 | Interactive Python (REPL) | Step 2/3 — `pyodide.console` based REPL pane |
| R7 | Open `*.py` files, maybe multi-file projects | Step 4 — open/save files & folders, per-sprite modules + plain modules |
| R8 | Python behaves like Python, real error messages | ADR-2/ADR-4 — real CPython for parsing *and* running |
| R9 | Use Snap!'s extension interface; new APIs where needed | Step 4 — `SnapExtensions` primitives (`py_*`), `src/python-mode.js`; Step 6 — [EXTENDING.md](EXTENDING.md) |
| R10 | Future languages (JS, Lua, Ruby…) | ADR-8 — language registry: *language service* + *runtime* interfaces |
| R11 | Don't dramatically alter the main Snap! UI | ADR-1 — a second page, `python.html`; one menu item in `snap.html` |
| R12 | Python-only view | Step 3 — view switcher: side-by-side / Python only / blocks only |
| R13 | Docs + screenshots for the (Jupyter Book 2) manual | Step 6 — `docs/python/manual/` MyST pages + generated screenshots |
| R14 | Snap!Cloud save/load | Step 4 — Python sources ride inside the normal project XML (ADR-9) |
| R15 | Test suite in GitHub Actions, incl. axe | Step 5 — pytest (transpiler) + Playwright/axe (page) workflow |

## Architecture at a glance

```
python.html  (second page; snap.html is unchanged apart from one menu item)
┌───────────────────────────────┬───────────────────────────────────────┐
│ toolbar: Run ▸ Stop ■ View ▾ Sync ⇄ Open… Save…  (role=toolbar)       │
├──────────────┬────────────────┴───────────────────┬───────────────────┤
│ Files        │ Python editor (Monaco)             │ Snap! IDE         │
│ (tablist)    │                                    │ (embedded world:  │
│ Sprite.py    │  from snap import *                │  palette, scripts,│
│ Stage.py     │  @when_flag_clicked                │  stage)           │
│ helpers.py   │  def on_green_flag(): …            │                   │
├──────────────┴────────────────────────────────────┴───────────────────┤
│ Console / REPL (role=log + labelled input)    │ status (aria-live)    │
└───────────────────────────────────────────────────────────────────────┘

main thread                               Web Workers (Pyodide = CPython/WASM)
───────────                               ───────────────────────────────────
python/js/app.js  ── page controller       language-worker.js
python/js/sync.js ── text ⇄ blocks  ◀────▶   snap_python.py2snap  (ast → Snap XML)
python/js/editor.js  Monaco adapter          snap_python.snap2py  (Snap XML → source)
python/js/console.js REPL / output
python/js/stage-renderer.js  ◀──────────  runtime-worker.js
   (turtle + snap module commands             user program, REPL, stdlib,
    drawn by the real Snap! sprite)           turtle.py / snap.py runtime modules
```

Both translation directions are written in **Python** and run on **real
CPython** (in Pyodide in the browser, plain CPython in CI). That gives us
CPython's own parser and its exact `SyntaxError` messages, and lets the
transpiler be unit-tested with `pytest` without a browser.

## Steps

1. **Transpiler** — [`plans/01-transpiler.md`](plans/01-transpiler.md).
   `py2snap` / `snap2py` with a declarative mapping table, opaque fallback
   blocks, idiom recognition (list comprehensions ⇄ map/keep, `input()` ⇄
   ask/answer, 0- vs 1-based indexing). pytest suite with round-trip tests.
2. **Runtime** — [`plans/02-runtime.md`](plans/02-runtime.md). Pyodide in
   a Web Worker; stdout/stderr streaming; real tracebacks; Stop via
   interrupt buffer (KeyboardInterrupt) or worker restart; `input()`;
   `snap` and `turtle` modules rendering on the Snap! stage; REPL.
3. **The page** — [`plans/03-page.md`](plans/03-page.md). `python.html`
   embedding the full Snap! IDE next to Monaco; live bidirectional sync;
   views; diagnostics; keyboard shortcuts; landmarks/live regions.
4. **Files, projects, cloud, extension hooks** —
   [`plans/04-files-and-projects.md`](plans/04-files-and-projects.md).
   Open/save `.py` and folders, Python sources inside project XML,
   `SnapExtensions` primitives, "Python mode" menu item in `snap.html`.
5. **Tests & CI** — [`plans/05-tests-and-ci.md`](plans/05-tests-and-ci.md).
   pytest + Playwright + axe; GitHub Actions workflow.
6. **Docs** — [`plans/06-docs.md`](plans/06-docs.md). User guide (MyST /
   Jupyter Book 2 ready), mapping reference, screenshots, extension/API
   notes, roadmap of known gaps.

## Non-goals for the prototype

* Running *block* programs with Python semantics (or vice versa). Blocks
  run in Snap!'s interpreter, Python runs in CPython; the two share the
  stage. See ADR-5.
* Perfect fidelity for every Snap! primitive. Unmapped blocks round-trip
  through a generic `snap.block("selector", …)` call (ADR-6).
* Concurrency semantics of Snap! scripts in Python (Python is sequential).

## Where to go next

* **Classes ⇄ sprites.** A class whose methods use the `snap` vocabulary
  could map to a sprite (methods ⇄ sprite-local blocks, instances ⇄
  clones) instead of an opaque block.
* **Comments.** Map Python comments to Snap! comments attached to blocks,
  so they survive a blocks → Python rewrite.
* **Source positions.** Keep line numbers on blocks to highlight the block
  for the cursor's line (Snap!'s `flashSpriteScripts` API exists).
* **Concurrency.** Run event handlers as generators/asyncio tasks so
  several `while True` handlers can share the stage like Snap! scripts.
* **Offline.** Self-host Pyodide and Monaco and add `python/` to `sw.js`.
* **Upstream APIs.** See [EXTENDING.md](EXTENDING.md).
