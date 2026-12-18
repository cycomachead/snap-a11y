# Snap! ⇄ Python: design decisions (ADRs)

Short architecture decision records. Each says what we decided, what else
we considered, and why. Newest decisions are appended at the end; a
superseded decision is marked, not deleted.

---

## ADR-1 — A second page (`python.html`), not a change to the Snap! IDE

**Decision.** The prototype lives on its own page, `python.html`, which
embeds the *complete, unmodified* Snap! IDE (an `IDE_Morph` in a
`WorldMorph` sized to a container) next to the Python panes. `snap.html`
only gains one menu item ("Open in Python mode…") from an additive
extension file, `src/python-mode.js`.

**Alternatives.** (a) A Snap! "mode" that docks a DOM editor over the
canvas inside `snap.html`; (b) an iframe; (c) a Snap! library only.

**Why.** The ticket requires not dramatically altering the main UI. A
second page keeps all Python code out of `src/` (upstream-friendly, like
`pyret/inline.html`, which already embeds Snap! without an iframe), avoids
cross-frame focus/a11y problems of an iframe, and still gives users the
full Snap! IDE (palette, cloud menu, sprites) in the blocks pane.

## ADR-2 — Pyodide (CPython compiled to WebAssembly) in Web Workers

**Decision.** Python runs in [Pyodide](https://pyodide.org) (pinned
version 314.0.8 = CPython 3.14, loaded from the jsDelivr CDN) inside a
dedicated *module* Web Worker (Pyodide ≥ 314 refuses classic workers). A
*second* worker runs the language service (transpiler).

**Alternatives.** Skulpt / Brython (JS re-implementations of Python),
MicroPython-WASM, server-side execution.

**Why.** "Python must behave like Python, including real error messages"
and "as much of the stdlib as possible". Only Pyodide is actual CPython:
real tracebacks, real `SyntaxError`s, the full pure-Python stdlib
(`collections`, `itertools`, `dataclasses`, `re`, `json`, `fractions`,
`statistics`, …) and installable wheels (`micropip`). Skulpt/Brython
diverge from CPython in error messages and stdlib coverage. MicroPython is
small but not CPython. Server execution is ruled out by the ticket.
Running in a worker keeps the Snap! world responsive and lets **Stop**
work: with cross-origin isolation we use Pyodide's interrupt buffer (a
real `KeyboardInterrupt`), otherwise we terminate and restart the worker.
Separating the language service into its own worker means a long-running
user program never blocks the text ⇄ blocks sync. Cost: ~2× Pyodide
memory, and the first load downloads ~10 MB (cached afterwards).

## ADR-3 — Monaco editor behind an adapter, with a textarea fallback

**Decision.** Monaco (the VS Code editor) is the text editor, configured
with `accessibilitySupport: 'on'`, an accessible name, and its built-in
accessibility help (Alt+F1) and Tab-trapping toggle (Ctrl+M) documented
in the page help. It sits behind a small adapter (`python/js/editor.js`:
`getValue`, `setValue`, `onChange`, `setDiagnostics`, `revealLine`,
`focus`) so CodeMirror 6 (the other serious accessible candidate) or a
plain `<textarea>` can be swapped in. If the CDN is unreachable the
adapter falls back to an accessible `<textarea>` automatically.

Pinned to Monaco 0.52.2 (the last line with the AMD loader we use from the
CDN). The adapter forces LF line endings (Monaco defaults to CRLF on
Windows) and applies sync updates as undoable raw model edits.

**Why.** Monaco is the editor blind developers already use in VS Code;
its screen reader mode is mature (line-by-line reading, diff/diagnostic
announcements, accessible help). CodeMirror 6 has an excellent native
`contenteditable` model and is lighter; the adapter keeps that option
open (ticket says "Monaco, but TBD"). The fallback means the page never
becomes unusable because a CDN is blocked.

## ADR-4 — The transpiler is written in Python and uses CPython's `ast`

**Decision.** `py2snap` parses with `ast.parse` and emits Snap! XML;
`snap2py` reads Snap! XML (`xml.etree`) and emits Python source. Both live
in `python/py/snap_python/`, are plain stdlib Python, and run in the
language worker in the browser and under `pytest` in CI.

**Why.** Reusing CPython's parser guarantees we accept exactly the
language users run, and surfaces CPython's own syntax errors. Generating
and consuming Snap!'s *XML* (rather than poking `BlockMorph`s from JS)
reuses Snap!'s serializer for everything (custom block definitions,
variables, rings, upvars) and makes the transpiler testable without a
browser.

## ADR-5 — Two runtimes, one stage

**Decision.** *Run* in the Python pane runs the Python text in CPython.
The green flag / clicking blocks runs blocks in Snap!'s interpreter. Both
draw on the same Snap! stage, because Python's `snap` and `turtle`
modules render by driving the real Snap! sprite.

**Why.** Compiling blocks to Python (or Python to blocks) for *execution*
would make one of the two languages behave unlike itself. Keeping each
language's own semantics is what lets "Python behave like Python" while
blocks behave like Snap!. The transpiler is about *editing*, not running.

## ADR-6 — The mapping: Snap!-named functions, idioms, and lossless fallbacks

**Decision.**

* Every sprite (and the stage) is a Python **module** (`Sprite.py`). Its
  global variables are sprite-local Snap! variables (unless a Snap!
  *global* variable of that name exists); each `def` is a sprite-local
  custom block (command if it never `return`s a value, reporter otherwise).
* Hat-block scripts are **decorated functions**:
  `@when_flag_clicked`, `@when_key_pressed("space")`,
  `@when_i_receive("go")`, `@when_i_am("clicked")`,
  `@when_i_start_as_clone`, `@when(lambda: condition)`.
  Their function names are generated (`on_green_flag`, `on_key_space`, …).
* Loose scripts (no hat) are top-level statements, in script order.
* Primitives map to functions of a `snap` module named after the block
  (`move(10)`, `turn_right(15)`, `say("Hi")`, `go_to(0, 0)`), so the
  mapping is 1:1 and reversible. Python builtins/idioms are recognised in
  both directions: `print` ⇄ `console log`, `len`, `random.randint` ⇄
  `pick random`, `math.sqrt` ⇄ `sqrt of`, `for i in range(a, b + 1)` ⇄
  `for i = a to b`, `for _ in range(n)` ⇄ `repeat n`, `while True` ⇄
  `forever`, list comprehensions ⇄ `map` / `keep`, `lambda` ⇄ rings,
  `functools.reduce` ⇄ `combine`, `x = input(q)` ⇄ `ask q and wait` +
  `set x to answer`, `+` with strings ⇄ `join`.
* Indexing: Python is 0-based, Snap! lists are 1-based. `a[i]` becomes
  `item (i + 1) of a` and `item i of a` becomes `a[i - 1]`; constants are
  folded so `a[0]` ⇄ `item 1 of a` round-trips exactly.
* **Anything else is preserved, never dropped**: Python constructs without
  a block equivalent (classes, decorators other than events, `try`,
  `with`, `import`s of other modules, comprehensions with several `for`s,
  …) become a *Python code* block holding the exact source text, and
  Snap! primitives without a Python mapping become
  `snap.block("selector", args…)` calls. Both round-trip.

**Why.** Users must be able to move freely between the two views without
losing work. A 1:1 function vocabulary is easy to read, easy to document
as a table, and reversible; idiom recognition keeps generated Python
idiomatic; opaque blocks give "OOP/decorators handled specially" a safe
default that can be refined later (e.g. classes ⇄ sprites with methods).

## ADR-7 — `turtle` re-implemented in Python, rendered on the Snap! stage

**Decision.** CPython's `turtle` needs Tk, which does not exist in the
browser. We ship our own pure-Python `turtle` module with the standard
API (`Turtle`, `Screen`, `forward`/`fd`, `left`/`lt`, `circle`, `goto`,
`penup`, `color`, `begin_fill`/`end_fill`, `write`, `speed`, `onkey`,
`ontimer`, `mainloop`, …). The turtle *state* (position, heading, pen) is
kept in Python so queries like `pos()` are synchronous and exact; drawing
commands are posted to the page and executed by real Snap! sprites (the
default turtle is the current sprite; extra `Turtle()`s are temporary
sprites). `speed()` is honoured by sleeping in the worker for the same
time the page animates the move.

**Why.** The ticket suggests using the Snap! stage. Doing so means turtle
drawings and block drawings share one canvas, pen trails, `pen trails`
costume export, and the stage's existing accessibility.

## ADR-8 — Language registry: language service + runtime

**Decision.** The page talks to a language through two interfaces:
*language service* (`toBlocks(source) → {xml, diagnostics}`,
`toText(xml) → source`) and *runtime* (`run`, `stop`, `repl`, events).
Python is the first entry in `python/js/languages.js`.

**Why.** JavaScript, Lua (Fengari/wasmoon) and Ruby (ruby.wasm) all have
in-browser runtimes; a JS/Lua mapping would reuse the same page, sync,
storage and stage renderer, and only add a transpiler + worker.

## ADR-9 — Python sources travel inside the normal Snap! project XML

**Decision.** The project XML gets an additional `<python>` element per
scene (written by wrapping `Scene.prototype.toXML`, read by wrapping
`SnapSerializer.prototype.loadScene`, the same technique the Execution Log
extension uses):

```xml
<python version="1">
  <file name="helpers.py">…</file>                  <!-- plain module -->
  <file name="Sprite.py" sprite="Sprite" hash="…">…</file>  <!-- sprite module -->
</python>
```

The *blocks* remain the source of truth for sprites; the stored text for a
sprite module (which keeps the user's formatting, comments and opaque
Python) is only used while the stored `hash` of the sprite's scripts still
matches — if the project was edited in plain Snap! since, the text is
regenerated from the blocks.

**Why.** Projects stay ordinary Snap! projects: they save to and load
from the Snap!Cloud, localstore and files with no server change, open in
plain Snap! (which ignores the element), and a "Python project" is simply
a Snap! project with extra files.

## ADR-10 — Accessibility is a first-class acceptance criterion

**Decision.** Every new UI surface is native HTML with landmarks, labels,
`role=log`/`aria-live` regions for program output and sync status, a
`role=toolbar` with roving focus, keyboard shortcuts that don't collide
with screen readers (F5/Ctrl+Enter run, Shift+F5/Ctrl+. stop, F6 cycles
panes), and is covered by axe scans in CI. Blocks stay accessible through
this fork's parallel-DOM layer (`src/accessibility.js`).

## ADR-11 — Handing projects between snap.html and python.html

**Decision.** "Python mode…" stores the project XML in `localStorage`
under a fixed key and navigates to `python.html#python-handoff`; the
receiving page opens it once its IDE has started and deletes the key.
"Back to Snap!" does the reverse.

**Alternatives.** `sessionStorage` (first implementation), the `#open:`
URL anchor (projects can be megabytes), `postMessage` between windows.

**Why.** `python.html` is cross-origin isolated (COOP), so navigating to
it switches browsing-context groups, and `sessionStorage` did not survive
that in Chromium. Snap! also rewrites the URL hash during startup, so the
`#python-handoff` flag is read when `python-mode.js` loads.

## ADR-12 — Blocks win on conflict, typing is never overwritten silently

**Decision.** Text → blocks happens 700 ms after typing stops, only for
valid Python. Blocks → text happens after Snap! edits, *unless* the editor
has typing that hasn't become blocks yet — then the text is kept and the
status bar says so. A fingerprint of the sprite's program (stored with the
Python file in the project) decides whether saved text is still current.

**Why.** Losing what someone just typed is the worst failure of a
two-view editor; regenerating text from blocks loses only formatting.
