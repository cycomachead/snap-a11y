# Decision log — Snap<em>!</em> + Python side by side

Each entry: the context, what was decided, why, and what was rejected.
Entries are appended as decisions are made; a later entry may supersede an
earlier one (it says so). Measurements were taken in headless Chromium 151
on a 2-core machine unless noted.

---

## D1 — Ship as a Snap<em>!</em> library that autoloads an extension; leave `snap.html` alone

**Context.** The ticket asks to use Snap<em>!</em>'s extension interface as
much as possible and not to alter the main UI. Snap<em>!</em> already has an
extension mechanism: a blocks library (XML) may carry a hidden global
variable named `__module__<name>__` whose value is a script URL under an
allow-listed prefix (`libraries/`); `IDE_Morph.prototype.autoLoadExtensions`
loads it whenever a library or a project containing that variable is opened.

**Decision.** The feature is the library `libraries/python.xml` plus the
extension it points at, `libraries/python/init.js`. `snap.html` is not
edited. A separate launcher page, `python.html`, is `snap.html` plus one
script tag, for people who want to start in the side-by-side view.

**Why.** Zero cost and zero visible change for everyone who does not ask for
Python; a saved Python project re-opens with the pane in *any* page of this
fork because the project itself carries the autoload variable; the same
mechanism works on a deployment that allow-lists the extension.

**Rejected.** (a) A `<script>` tag in `snap.html` plus a settings-menu entry
(what `execution-log.js` does): simpler discovery, but it changes the main
page for all users and adds a menu item to the core UI. (b) An `<iframe>`
host page driving Snap<em>!</em> through the `postMessage` API: strong
isolation, but the API has no notion of scripts-changed events, block
highlighting by block, or direct access to sprites for a Python runtime.

## D2 — The pane is real DOM docked next to the canvas

**Context.** Morphic paints everything on one canvas; this fork mirrors
selected morphs into a parallel DOM for assistive technology. A text editor
needs IME, selection, clipboard, screen-reader text navigation.

**Decision.** The code pane is ordinary HTML outside the canvas.
`WorldMorph.prototype.fillPage` is wrapped so the world fills *the part of
the window the dock leaves free*; a splitter (`role="separator"`, arrow
keys) resizes the two.

**Why.** Native text editing semantics come for free, and the existing
parallel DOM keeps working because it positions itself from the canvas'
client rectangle. The wrap is a few lines and is inert when no dock is open.

**Rejected.** A Morphic text editor (no IME / screen-reader text model,
re-implementing an editor); an overlay floating above the canvas (hides
parts of the IDE and fights Morphic for pointer events).

## D3 — Monaco as the editor, loaded lazily, with a plain `<textarea>` fallback

**Context.** "Fully accessible text IDE, likely Monaco, TBD."

**Decision.** Monaco 0.58 through its AMD loader, pinned, fetched from a CDN
by default and from a configurable base URL otherwise (tests use
`tests/node_modules`). If Monaco cannot be loaded (offline, blocked CDN) the
pane falls back to a labelled `<textarea>` with the same API surface (value,
change events, markers as a list below the editor).

**Why.** Measured: loads in ≈ 0.4 s / ≈ 5 MB; exposes a `role="textbox"`
with our label through the browser's EditContext; axe reports no violations
on a page that hosts it. It ships screen-reader mode, an accessibility help
dialog, high-contrast themes and "Tab moves focus" out of the box.

**Rejected.** CodeMirror 6 (also accessible and much smaller; the ticket
names Monaco, and Monaco's diagnostics / decorations API is what the block ⇄
text highlighting needs — the editor host is an interface, so swapping it
later is a contained change). A bare textarea as the only editor (no syntax
colouring, no inline diagnostics).

**Follow-up.** Because the editor traps Tab for indentation, the pane adds a
documented escape: `Esc` then `Tab` / `Shift+Tab` leaves the editor; `F6`
cycles between Snap<em>!</em> and the pane's regions.

**Amended in step 2.** Monaco's *AMD* build is used, not the ESM build: the
ESM build imports CSS files and consists of several hundred modules, so it
needs a bundler, and this repository has no build step. The AMD loader's
global `define.amd` flag is removed after loading so UMD libraries loaded
later by other Snap<em>!</em> extensions still create their globals. One
Monaco model is shared by all documents (same interface as the text area);
the price is that undo history does not survive switching tabs.

## D4 — Pyodide (CPython compiled to WebAssembly) on the main thread

**Context.** "As much of the stdlib as possible in the browser", "Python
behaves like Python, real error messages", turtle on the Snap<em>!</em>
stage.

**Decision.** Pyodide 314.x (CPython 3.14), pinned, loaded lazily from a CDN
(or a configured base URL), running on the **main thread**.

**Why.** It *is* CPython: the real parser, the real tracebacks, almost the
whole standard library. On the main thread Python can call sprite methods
and read stage state synchronously, which the Snap<em>!</em> API needs
(`x_position()`, `touching(...)`, `key_pressed(...)` are synchronous
reporters).

**Rejected.** Skulpt / Brython (subset of the language and stdlib, their own
error messages). MicroPython-WASM (small, but a small stdlib and different
error text). Pyodide in a Web Worker: keeps the UI responsive by
construction, but every synchronous reporter would need `SharedArrayBuffer`
+ `Atomics.wait`, which requires cross-origin isolation headers that a
static Snap<em>!</em> deployment (and its cross-origin media, cloud and
library loading) does not have.

## D5 — Cooperative scheduling with JSPI stack switching

**Context.** Main-thread Python would freeze the page in `while True:` and
during `time.sleep()`, and Snap<em>!</em> runs many scripts concurrently.

**Decision.** Every running Python script is a *green thread*: a Python call
entered with `callPromising`, which may suspend on a JavaScript promise
(`pyodide.ffi.run_sync`). Three mechanisms, all verified experimentally:

1. **Time slicing.** `pyodide.setInterruptBuffer` accepts any object;
   Pyodide reads element `0` about every 50 loop iterations / calls. We pass
   an object whose `0` is a getter that returns SIGINT *once* when the
   running thread's deadline has passed. A Python-level SIGINT handler then
   suspends the thread until the scheduler resumes it. Cost: ≈ 15 % on a
   tight loop.
2. **Frame sync, like Snap<em>!</em>.** A loop that talked to the stage runs
   one iteration per frame. An API call marks the thread dirty and switches
   on `sys.monitoring` `JUMP` events; the first loop back-edge suspends the
   thread until the next frame and switches the events off again. Pure
   computation loops never see the hook and run at full speed.
3. **Stop.** The same handler raises `KeyboardInterrupt` in the user's code;
   suspended threads are woken and raise on resume.

The handler only acts when the interrupted frame chain contains the
scheduler's own entry frame; otherwise it re-arms and returns (it was found
to fire inside Pyodide's event-loop code otherwise).

**Why.** Snap<em>!</em>-like behaviour (animation, concurrency, a working
stop sign) with plain synchronous Python code — no `async` / `await` in what
learners write. An always-on `sys.monitoring` hook was measured at 11× on a
tight loop, hence the split between 1 and 2.

**Fallback.** Without JSPI (`WebAssembly.Suspending` undefined) scripts run
to completion one after another; `wait()` blocks; a watchdog offers to
interrupt after a few seconds. The pane says so.

## D6 — One Python program per project; sprite tabs share a namespace

**Context.** Snap<em>!</em> has global and sprite-local variables and
blocks, and scripts per sprite. Python has modules.

**Decision.** The project is one program. The pane shows it as tabs —
*Global* (global custom blocks and variables), one per sprite / the stage,
plus plain files. Sprite tabs are executed in order in a single namespace
(`__main__`), each compiled under its own file name so tracebacks say
`File "Sprite.py", line 3`. "The current sprite" is a property of the
running green thread (its *receiver*, exactly like a Snap<em>!</em>
process): `move(10)` moves the sprite whose script is running. Sprite-local
variables are `my.<name>`. Extra files are ordinary importable modules.

**Why.** Global variables are shared without ceremony (`global score`),
which every multi-sprite project needs; `move(10)` reads like the block.

**Rejected.** A module per sprite (a `global` assignment in one sprite's
module cannot rebind a name in another, so shared variables would need
qualification everywhere). A class per sprite with `self.move(10)` (very
Pythonic, but much noisier for the first hour, and the text for one script
would no longer sit next to that script). *Known cost:* two sprites that
each define a local block with the same name collide in Python; the
generator disambiguates such names with the sprite's name.

## D7 — The block ⇄ Python mapping

* **Scripts.** A hat block and its script ⇄ a decorated function
  (`@when_flag_clicked`, `@when_key_pressed("space")`, `@when_i_receive("go")`,
  `@when(lambda: …)` …). A script without a hat ⇄ `@script`. A custom block
  definition ⇄ a plain `def`. Top-level statements typed by the user ⇄ a
  green-flag script marked *main*, so "press the flag" and "run the
  program" mean the same thing in both views.
* **Control.** `if / elif / else`, `for _ in range(n)`, `while True`,
  `while not c`, `for i in range(a, b + 1)`, `for item in lst`, `return`,
  `with warp():`.
* **Expressions.** Python operators for arithmetic, comparison, boolean
  logic and `x if c else y`; f-strings and `join(...)` for text.
* **Rings.** A reporter ring ⇄ `lambda`; an empty slot ⇄ the parameter `_`;
  a command ring of one command ⇄ `lambda: command()`; a longer one ⇄ a
  nested `def` assigned to a script variable.
* **Higher-order functions.** `map` ⇄ `[f(x) for x in lst]`, `keep` ⇄
  `[x for x in lst if p(x)]`, both together ⇄ one comprehension;
  `combine` ⇄ `combine(lst, lambda a, b: …)`.
* **Lists are 1-based in Snap<em>!</em> and 0-based in Python.** The
  generator shifts: `item 1 of l` ⇄ `l[0]`, `item i of l` ⇄ `l[i - 1]`,
  `add x to l` ⇄ `l.append(x)`, `length of l` ⇄ `len(l)`.
* **Everything else** ⇄ a call to a function of the `snap` API, named after
  the block (`move(10)`, `turn_right(15)`, `say("Hello!", 2)`), overloaded
  by arity where Snap<em>!</em> has two blocks (`go_to(x, y)` /
  `go_to("mouse-pointer")`). Blocks without a hand-picked name get one
  derived from their spec, so every block has a spelling.
* **Names.** Snap<em>!</em> names may contain anything; they are mangled to
  identifiers (`my score` ⇄ `my_score`) through a per-project table so the
  original name is restored on the way back.

**Why.** The text should be Python a teacher would write, not a
serialization format; where the two languages differ the difference is
visible in the text instead of being hidden in a helper.

**Amended in step 5 (text → blocks).** Reading the text back in settled the
cases where the two notations do not line up one to one:

* *One spelling, two kinds of blocks.* An empty slot is written as the
  value it stands for (`move(0)`), `<true>` as a block and as a slot's own
  value are both `True`, the "10 ^" option of the *sqrt of* block and the
  power block are both `10 ** x`, a nested reporter's comment is written
  above its statement. Such blocks come back as the equivalent block the
  text names (a slot holding `0`, …) — and stay that from then on. Every
  other block of the palette comes back as itself.
* *One block, two meanings in Python.* Blocks have to pick a type where
  Python decides at run time: `+` is the sum block (which in
  Snap<em>!</em> adds lists item by item — it is not turned into
  "append"), unless one side is plainly a text, then it is `join`;
  `len(x)` is *length of list* unless `x` is plainly a text; `l[i]` is
  *item i + 1 of l*. A name that is assigned something only Python knows
  (a dictionary, a set, the result of a function without a block) is kept
  out of this: what is done to it stays Python.
* *Names.* Assigning makes the variable, as in Python: at the top level
  and under `global` a global variable, inside a function a script
  variable, `my.x` the sprite's own. A name that is only read and that
  nothing assigns is Python's (a module, a class) and stays Python.
* *Functions.* A top-level `def` is a custom block of that document (the
  Global document: for all sprites). It keeps being the same block when
  its body, its parameters or their types change; a change between
  command and reporter rebuilds the scripts that call it. A `def` with
  default values, `*args`, a decorator we do not know, `yield` … cannot be
  a block and stays Python — and so do the calls of it. A `def` inside a
  function is a ring in a script variable.

## D8 — Parse Python with CPython itself

**Decision.** Text → blocks uses `ast.parse` inside Pyodide; a small Python
helper dumps the tree (with positions and source segments) as JSON and the
JavaScript side builds Snap<em>!</em> script XML from it, which the stock
`SnapSerializer` turns into blocks.

**Why.** The grammar is exactly right by construction, new syntax arrives
with new Pyodide releases, and syntax errors shown while typing are
CPython's own. Going through the serializer reuses the best-tested block
construction path in Snap<em>!</em>.

**Rejected.** A JavaScript Python parser (tree-sitter, Lezer, Skulpt's): one
more large dependency, a second grammar to keep in sync, different error
messages. **Cost:** text → blocks needs Pyodide to be loaded; blocks → text
does not.

## D9 — "Handled specially": Python code blocks

**Decision.** Python that has no block equivalent (classes, decorators other
than the event decorators, `import`, `try`, `with`, comprehensions with
several clauses, dictionaries, …) is kept verbatim in blocks of a small
*Python* palette category: `python ⟨code⟩` (command and reporter),
`print`, `input`. In the Snap<em>!</em> engine these call Pyodide through
extension primitives (`py_exec`, `py_eval`, …).

**Why.** Nothing the user types is ever dropped or mangled by a round trip,
and a class remains editable — as text, inside its block.

**Amended in step 5.** The blocks are `python ⟨code⟩` (a command),
`python value ⟨code⟩` (a reporter), `print …` and `input …`; the first
three call the primitives `py_exec`, `py_eval` and `py_print`, `input` is
made of Snap<em>!</em>'s own *ask* and *answer*. The code of a block is run
with the variables of the script it sits in as its globals — script
variables, parameters, global variables, by their Python names; anything
else it binds (`import math`, `class Dog`) lands in the program's own
namespace, where the next block finds it. A Snap<em>!</em> list that the
code changes in place is changed in Snap<em>!</em>. Code is kept in the
largest unit that keeps its meaning: an expression where only that has no
block, a statement, a whole loop if it contains `break`, a whole function
if it contains `yield`.

## D10 — Two engines, one at a time

**Decision.** A project can be run by the Snap<em>!</em> evaluator (blocks)
or by CPython (the text). The pane's *Run* button and — while the pane is
open in a Python view — the green flag run the Python program; clicking a
script in the scripting area always evaluates those blocks with
Snap<em>!</em>. While a Python run is active, Snap<em>!</em>'s own hat
blocks are muted so an event is not handled twice. The stop sign stops
both.

## D11 — Persistence: inside the standard project file

**Decision.** Everything the pane needs is stored in one hidden global
variable, `__python__` (JSON: view mode, extra files, per-sprite text with a
hash of the blocks it corresponds to), next to the `__module__python__`
autoload variable. Python code blocks are ordinary custom blocks.

**Why.** The project XML stays a valid Snap<em>!</em> project, so the
Snap<em>!</em>Cloud, local export, backups, versions and remixing work
unchanged, and plain Snap<em>!</em> can still open the project. The hash
lets us keep the user's own formatting when the blocks were not changed
elsewhere, and regenerate the text when they were.

**Rejected.** A new XML element (plain Snap<em>!</em> would drop it on
re-save); a separate file format (no cloud support).

**Amended in step 5.** The first tenants of `__python__` are the parts of
the Global document that have no block: its Python code (`extras`: imports,
classes — with the place each piece had in the text) and the comments on
and places of the global variables (`vars`). `SnapPython.store` reads and
writes the variable; it is only created once there is something to keep.

**Amended in step 9.** The full content of `__python__` and the way typed
text is recognized again (a fingerprint of the *canonical* text of the
blocks, then an "adopt" pass that changes nothing) are described in the
outcome of `plans/09-project.md`. The answer to "special XMLs?" is no: a
project with Python is an ordinary project file, opens in plain
Snap<em>!</em>, and survives being saved there.

**Amended in step 9 (D10).** "A Python view" is the *Code only* view:
there the green flag runs the Python program; in *Blocks and code* it
runs the blocks. `SnapPythonConfig.flag` overrides.

## D12 — Tests

Playwright drives the real page; axe-core scans it; state is asserted
through `page.evaluate` into the live objects (as the existing suite does).
Pyodide and Monaco come from `tests/node_modules`, so CI does not depend on
a CDN. The workflow is `.github/workflows/tests.yml`.

## D13 — A language registry rather than a Python special case

**Decision.** The pane talks to a language plug-in through a small
interface (`generate`, `parse`, `run`, `stop`, `repl`, file extensions,
editor language id). Python is registered through it; tests register a
second, trivial language to keep the interface honest.

**Why.** JavaScript, Lua or Ruby (WASM builds exist for all three) can be
added without touching the pane, the dock or the persistence code.

---

*Second round: decisions made after the review of the prototype
(2026-12-21). Each says which earlier decision it changes.*

## D14 — Everything is installed locally (changes D3, D4, D12)

**Context.** The review: "everything should be installed/compiled
locally". D3 and D4 fetched Monaco and Pyodide from jsDelivr at run time
and D12 kept second copies for the tests.

**Decision.** `libraries/python/package.json` pins `pyodide` and
`monaco-editor` exactly and lists the Python packages to bring along
(NumPy, pandas, Matplotlib). `npm ci` in that folder runs
`libraries/python/tools/vendor.js`, which builds
`libraries/python/vendor/`: Pyodide's runtime files, the wheels of the
listed packages and of everything they depend on — downloaded once from
the Pyodide release of exactly the pinned version and checked against the
SHA-256 sums in Pyodide's own lock file — and Monaco's `min/vs` folder.
The defaults of `pyodideURL` and `monacoURL` are that folder. At run time
the page asks its own server and nobody else; before code runs, the
packages it imports are loaded from the same folder
(`runtime.ensurePackages`).

There is **no fallback to a CDN**. If the folder is missing, the editor
is the plain text area and Run says that Python is not installed and
which command installs it. A package that Pyodide knows but that was not
installed is named, with the line of `package.json` to add it to.

**Why not commit the files.** 47 MB of binaries (30 MB of them
WebAssembly and wheels) in a repository whose history is otherwise text;
`npm ci` is one command, reproducible from two lock files, and is what
CI and a deployment run anyway. The folder is git-ignored. The service
worker does not precache it (a missing install would break the precache
of Snap<em>!</em> itself); it keeps what a page fetched from it, so
Python works offline afterwards.

**"Compiled locally".** Pyodide is CPython compiled to WebAssembly by the
Pyodide project; compiling it ourselves needs their toolchain and hours
of build time and would produce the same pinned artefacts. The unit that
is reproducible here is "this version, these checksums". Monaco's AMD
build is used as shipped (D3). The manual's builder is now a pinned
dependency as well (`docs/python/manual/package.json`) instead of
`npx --yes`.

**Tests.** The suite uses the installed folder — the same files a site
serves — and no longer has copies of its own. Two tests listen to every
request of a page that opens the pane, loads Python, imports NumPy and
runs a program, and fail on any host that plain `snap.html` does not
contact as well. (Snap<em>!</em>'s own page contacts its cloud and its
usage counter; `python.html` is `snap.html` plus two script tags and
inherits that. The extension adds nothing.)

**Rejected.** A CDN with a local fallback (the first load would still
depend on a third party, and which copy is running becomes a matter of
luck); copying from `node_modules` at page load (a deployment would have
to serve `node_modules`).
