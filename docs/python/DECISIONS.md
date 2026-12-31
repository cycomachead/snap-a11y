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

*Superseded by D17: the pane is a morph in Snap<em>!</em>'s world, and
only its texts are DOM. What follows is the first version, kept for the
reasoning about text — which still holds.*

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

**Amended on 2026-12-21: a library is imported in one go.** The handler
acted wherever the user's code was on the stack — also in the middle of
an `import`. Two things were wrong with that, both found while the
examples of step 15 were tried:

* A script that is suspended half way through an import leaves modules
  that are half there, and the next script sees them: to Python's import
  lock all green threads are one thread. Two scripts that started
  together and both needed `statistics` ended in `ImportError: cannot
  import name 'Decimal' from partially initialized module 'decimal'`,
  every other time.
* A script that is *stopped* half way through an import of a package
  with compiled parts cannot import it again. Stop, or the green flag a
  second time, during the three seconds that `import pandas` takes, and
  pandas was broken until the page was reloaded (`partially initialized
  module 'pandas' has no attribute '_pandas_parser_CAPI'`).

So the handler (and the frame sync) now leave a thread alone while it is
importing a library: neither a time slice nor a stop gets in. "Library"
is anything that is not the user's own — the documents, the code of
blocks, the prompt and the project's files are, and a loop at the top of
one of the project's files can still be stopped
(`_snaprt._interruptible`). The price: the page stands still while a
large package is imported for the first time, and Stop waits for the
import to end. Rejected: an import lock for green threads plus stops and
dropped threads that wait for imports — it keeps the page alive for
those seconds at the cost of a good deal of machinery in the scheduler;
and importing packages ahead in a thread of the runtime's own, which may
be worth doing later.

**Amended on 2026-12-21: Python shares the frame with Snap<em>!</em>'s
"quicksteps".** A plain loop inside a Python block ran about 25 times
slower when Snap<em>!</em> ran the blocks than when Python ran the text
(300 000 additions: 0.81 s against 0.03 s), and `plt.show()` took 15
seconds. Two things came together, both measured:

* Since version 10.4 Snap<em>!</em> fills what is left of a frame with
  more steps of every script that does not animate anything
  (`StageMorph.scheduleFrame`). The script that waits for a Python block
  polls — so it was stepped some 4 600 times a frame, and Snap<em>!</em>
  used all of the frame's 17 ms.
* The browser does not continue a suspended Python stack at once when
  the scheduler asks for it: it does so in a task of its own, after the
  frame's callbacks — after Snap<em>!</em>'s 17 ms. The time slice was
  counted from the moment the scheduler asked, so it was over before the
  thread ran: Python got about 0.1 ms in every second frame.

So (1) a script that waits for Python counts as animated — one step per
frame (`library.wait`: `proc.isAnimated`), which is all a poll needs —
and (2) Python reports when a thread really runs
(`scheduler.running`, called at the start of a thread and after every
wait), and the slice, and the frame's budget of Python time, are counted
from there. The second matters when scripts of Snap<em>!</em>'s own are
busy at the same time: Python then gets its 12 ms after Snap<em>!</em>'s
17, where it used to get next to nothing. Rejected: switching
Snap<em>!</em>'s quicksteps off while Python runs — the setting is the
user's.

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

**Amended in step 12 (D15).** "Shared" here is about the documents of one
Python program: they share Python's namespace. It never meant shared with
Snap<em>!</em> — `my.<name>` and the globals of a Python run are
Python's, see D15.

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

**Amended in step 12 (D15).** The sentence about the variables of the
script no longer holds: the code of a block sees no variable of
Snap<em>!</em>'s. The blocks are `python ⟨code⟩ with ⟨name⟩ = ⟨value⟩ …`
and `python value ⟨code⟩ with …` (primitives `py_exec(code, with)`,
`py_eval(code, with)`): what the code is to know is handed to it, and what
it leaves is read back with a block. D15 has the rules.

**Amended on 2026-12-21: the imports of a document come first.** In
Python the top of a file has run before any of its functions is called.
As blocks, the top of a sprite's document is a green flag script like
the others (D7), and Snap<em>!</em> starts the scripts of a green flag
together: the script that uses a module could be running before the one
that imports it — `NameError: name 'csv' is not defined`, depending on
which block got to Python first. Before any Python block runs its code,
the pieces of code that green flag scripts *begin with* and that only
import are now run (`library.early`, `_snaprt._import_early`); the import
blocks then find their modules imported. And one thread at a time
prepares the namespace: the Global document's Python used to run once
for every script that started in the same frame. What a document sets up
at its top *other* than imports is still a script among scripts under
Snap<em>!</em>'s engine: constants belong in the Global document (they
become global variables) or in the function that needs them.

**Amended in step 13 (D16).** The `input ⟨prompt⟩` block is no longer made
of *ask* and *answer*; it calls the primitive `py_input(prompt)`, which
is what Python's own `input()` calls as well.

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

## D15 — Snap<em>!</em> and Python have separate environments (changes D6, D9)

**Context.** The review: "Snap<em>!</em> and Python should definitely have
separate environments." The prototype shared in three places: global
variables were copied between the two once per frame, `my.x` was the
sprite's Snap<em>!</em> variable, and the code of a *python* block ran
with the variables of the script around it as its globals.

**Decision.** A name lives in one of two environments, and nothing keeps
the two equal.

* **Python's:** the namespace of the program, the locals of its
  functions, and what Python keeps per sprite (`my.x`; a clone starts
  with a copy of its parent's).
* **Snap<em>!</em>'s:** global, sprite and script variables.

Blocks and text are still two notations of one program — `set score to 0`
is written `score = 0` — but which environment holds `score` depends on
who runs the program. CPython keeps it in Python's; Snap<em>!</em>'s
evaluator in Snap<em>!</em>'s. A value crosses only where the program
says so:

| Who runs | The crossing | Direction |
|---|---|---|
| Python (**Run**, the console) | `snap_variables["score"]` — a mapping onto Snap<em>!</em>'s variables as the current sprite sees them; assigning a new name makes a global variable | both |
| Snap<em>!</em> (a *python* block) | `with ⟨name⟩ = ⟨value⟩`: Snap<em>!</em> evaluates the value and hands it over under that name | Snap<em>!</em> → Python |
| Snap<em>!</em> | `set n to (python value ⟨n⟩)`: read what the code left | Python → Snap<em>!</em> |

*In a Python run* nothing of Snap<em>!</em>'s is read or written behind
the program's back. `set_variable`, `change_variable`, `show_variable`
and `hide_variable` are about Python's variables; `show_variable` puts a
watcher for the Python variable on the stage (a display that the runtime
refreshes once per frame; it is not saved and goes with the next run).

*When Snap<em>!</em> runs a python block*, its code runs in Python's
namespace:

* a handed name that the code only **reads** is the code's own while it
  runs (and for the functions and lambdas it defines), in place of a
  Python variable of that name;
* a handed name that the code **assigns** is Python's variable: it is set
  to the handed value first, then the code runs. Reading it back
  afterwards never fails, whatever path the code took;
* `my.x` as a name is the current sprite's `my.x`, in the same way;
* a handed **list** is a copy; if the code changed it in place, the
  Snap<em>!</em> list it came from gets the new items when the block is
  done (the same list, so every variable that holds it sees them);
* a text that reads as a number is handed over as that number — a slot
  that says `3` holds the text "3" in Snap<em>!</em>, and `n + 1` should
  not be a `TypeError`;
* the Python of the Global document that has no blocks (imports,
  classes) has run in that namespace before the first block does.

*The two notations.* Nobody is asked to write the crossings by hand:

* **Text → blocks.** For code that stays Python, CPython's own `symtable`
  says which names it looks up when it runs, which only a function body
  inside it looks up later, and which it binds. Every name it reads that
  is Snap<em>!</em>'s — a variable, a parameter, a custom block of the
  document (handed over as a ring), the `_` of an empty slot — becomes a
  `with` pair; for every Snap<em>!</em> variable it binds, a
  `set v to (python value ⟨v⟩)` follows the block.
* **Blocks → text.** A pair that hands a variable over under its own
  name, and a `set` that reads the same name back right after the block,
  are exactly what the parser adds: they are not written. Any other pair
  is written as a call — `python("total += n", n=score * 2)`,
  `python_value("n * 2", n=score + 1)` — two functions of the `snap`
  module that do the same in a Python run. `python_value("score")`
  alone is "Python's `score`", where `score` would be the blocks' one.

**Why.** Each side behaves like itself. Python's scoping is Python's
(nothing appears in or vanishes from a namespace between two lines), and
a Snap<em>!</em> script's variables change only where a block says so.
The earlier mirror had to guess what "the same variable" meant for
values that exist on one side only (a dictionary, an object) and lost
updates when both sides wrote in one frame. Explicit inputs are also how
Snap<em>!</em>'s own *JavaScript function* block meets another language.

**Rejected.** Keeping the mirror for "simple" values only (two rules to
learn, and the border runs through the middle of a list of lists).
Handing every variable in scope to every block automatically at run time
(the script would not say what crosses, and a block would cost a copy of
every list in the project). Making the user write all pairs (the text
view would read `python("…", total=total, names=names)` for what is one
line of Python).

**Known costs.**

* When Snap<em>!</em> runs the blocks, code in a python block runs at
  Python's top level: a name it assigns is a Python global, and two
  scripts that use the same name at the same time can step on each
  other. (When Python runs the text, locals are locals.)
* A function or method that is kept as Python looks its free names up in
  Python when it is called. If such a name is a variable that blocks
  assign, Snap<em>!</em>'s run of the blocks ends with a `NameError` —
  with a sentence that says Snap<em>!</em> has a variable of that name
  and how to hand it over. Passing it as a parameter always works. (A
  lambda or a nested function defined in a block that was handed the name
  keeps the value it was handed.)
* Text that reads as a number arrives as a number: a zip code typed as
  `007` is `7` in the block's code. `python("…", code=str(x))` — or
  quoting in the code — keeps a text.
* Watchers of Snap<em>!</em> variables do not follow a Python run; the
  slider of a Python watcher does not set the Python variable.
* A list that is written back loses the identity of lists nested in it
  (they are new lists with the right items).
* `global x` inside a function *defined in a block that was handed
  names* assigns in that block's own environment, not in the namespace
  (CPython's `STORE_GLOBAL` writes past the lookup that the handed names
  use). `nonlocal` cannot reach a script variable from a block.
* A walrus assignment to a Snap<em>!</em> variable inside a kept
  *expression* is not read back (only statements get read-backs).
* Hand-made pairs that the parser would add anyway are not written, so
  after an edit of the text the parser decides again which pairs there
  are.

**Amended on 2026-12-21: iterators cross as lists.** What a *python
value* block answers crosses into Snap<em>!</em> as a value: numbers,
texts and booleans as they are, lists, tuples, sets and ranges as lists.
Everything else used to cross as an opaque Python object — which is right
for a dictionary or a `DataFrame` (Snap<em>!</em> keeps it and hands it
back), and useless for what `zip()`, `enumerate()`, `map()` or a
generator answer: `for pair in zip(names, ages):` is a *for each* block,
*for each* wants a list, and the script stopped with "expecting a list".
An **iterator**, and the **keys, values and items of a dictionary**, now
cross as the list of what they yield. The iterator is used up — a loop
over it would leave it that way too — and that happens in Python, in the
block's own thread (`_snaprt._crossing`): a generator that waits works,
one that never ends is stopped by the stop sign. The same holds for such
a value given to a block as its input when Python runs the text
(`say(zip(a, b))`). The cost: `it = iter(names)` followed by `next(it)`
in a later block does not work when Snap<em>!</em> runs the blocks — the
variable holds a list by then. Python that steps through an iterator by
hand belongs into one block (a function, a `while` loop with `break`).

**Projects of the first version.** Their python blocks had no inputs
(`python %code`, calling `py_exec(code)`). When such a project is opened,
the definitions are updated in place — every block in every script gets
the empty `with` input and keeps its code — and the old primitive names
keep working. The code of such a block no longer sees the script's
variables; the pairs appear the next time that script's text is turned
into blocks (any edit of it), and until then a missing name is reported
with the hint above.

## D16 — *ask* is `input()`; the console is interactive mode (changes D7, D9)

**Context.** The review: "ask should be like input, we should distinguish
between interactive mode like input and when the actual input function is
called." In the first version Snap<em>!</em>'s *ask* block was written
`ask("…")` with `answer()` beside it; Python's `input()` was something
else, read from the one input line of the console; and that line was the
`>>>` prompt as well — one field, relabelled `?`, did both jobs.

**Decision.**

1. **One mechanism.** `input(prompt)` *is* Snap<em>!</em>'s ask. The
   sprite says the question in its speech bubble (the stage and hidden
   sprites show it in the answer box), the answer is typed into the field
   at the bottom of the stage, and the call returns it — a `str`, as
   always. This is `Process.prototype.doAsk`, unchanged, whoever runs the
   program: the primitive `py_input(prompt)` calls it for the blocks, and
   Python's `input()` runs that primitive in a Snap<em>!</em> process of
   the current sprite. `answer()` reports the last answer after either.
2. **One spelling.**

   | Blocks | Python |
   |---|---|
   | *ask ⟨q⟩ and wait* | `input(q)` |
   | *ask ⟨q⟩ and wait*, directly followed by *set [v] to (answer)* | `v = input(q)` |
   | *answer* | `answer()` |
   | *input ⟨q⟩* (the reporter of the Python library) | `input(q)` inside an expression: `say(join("Hello ", input("Name?")))` |

   `ask(q)` is still read — and still a function, `input` under the
   block's name — but no longer written.
3. **The console is interactive mode, and only that.** Its input line is
   Python's `>>>` prompt: named *Python prompt (interactive mode)*, under
   the title *Console — interactive Python*. It never turns into a
   question. While a program waits for an answer the status line says
   *Waiting for an answer on the stage*, and the prompt goes on running
   Python. When the answer is in, question and answer are written to the
   log on one line (`Who are you? Ada`), so the log reads like a terminal
   session — for either engine.
4. **Accessible.** The answer field of the stage is a text box in the
   parallel DOM, named by the question (*Answer* if there is none), with
   a button *OK*; the question is announced. Whoever was typing in the
   pane when the question came — in the editor, at the prompt — gets the
   keyboard back after the last answer.

**Why.** A learner who moves from *ask* to `input()` should find the same
thing, not a second way of being asked that lives in another corner of
the window. And a field that is sometimes a Python prompt and sometimes
the program's question cannot be told apart by its position, only by a
one-character label — least of all by someone who does not see it.

**Where Snap<em>!</em> and Python differ, Python's `input()` wins for
`input()`, the block for `ask()`:**

* `input()` without a prompt (and `input("")`) still asks: the answer
  field appears alone. An *ask* block without a question asks nothing —
  that is written `ask("")`, and `x = input()` is the library's
  *input ⟨⟩* reporter, which asks.
* A list as the question offers its items to choose from, as the block
  does — also for `input([...])`, where CPython would print the list.
  (Text → blocks cannot know whether `input(options)` holds a list, so
  the two engines have to agree whatever it holds.)

**How it is done without touching `src/`.** `bridge.js` wraps
`Process.prototype.doAsk` and `StagePrompterMorph.prototype.init` at
load time: to name the answer field, to log question and answer, and to
return the keyboard. The *ask* block of a project that never opens the
pane is not changed by this — though while the extension is loaded its
answer field is named too, which plain Snap<em>!</em> in this fork does
not do yet (a candidate for `src/accessibility.js`).

**Amended on 2026-12-31: the fork names the field itself.** With the
merge of main the fork got `src/stage-accessibility.js`: the Stage is a
stop of the Tab ring that passes keys on to the project, and for every
*ask* it names the answer field after the question, announces the
question and gives the keyboard back to the Stage if that is where it
was. Two layers that name the same field must not disagree, so the
extension now gives exactly the fork's names — the question on one line,
without the spaces around it, and *OK* for the button (it was *Accept
the answer*) — and it makes no difference which of the two was first. A
question without words, which only `input()` puts up, is handed to the
fork's handler (`StageMorph.prototype.a11yAskOpened`) so that it is
treated like any other. What stays the extension's own: the log of
question and answer, and the keyboard going back to the *pane* — for one
question, or for a row of them; a question that was withdrawn (Stop) is
owed nothing.

**Rejected.** Keeping the question in the console and only relabelling
it more clearly (still one field for two things, and *ask* and `input`
would remain two mechanisms). A dialog box for `input()` (a third
mechanism; modal; hides the stage the question is about).

**Known costs.**

* A browser without WebAssembly stack switching cannot suspend Python:
  there `input()` uses the browser's own prompt dialog, as before.
* `input(q)` where `q` turns out to be the empty text at run time asks
  when Python runs the text and does not when Snap<em>!</em> runs the
  *ask* block it became.
* `v = input(q)` written as *set [v] to (input ⟨q⟩)* by hand comes back
  from the text as the two blocks *ask* and *set* (one spelling, two
  shapes of blocks — the class of D7's "one spelling" cases).
* The keyboard goes to the stage when a question comes, as with any
  *ask* in Snap<em>!</em> — also for someone typing in the editor at
  that moment. It comes back afterwards, but what was typed in between
  went into the answer.

## D17 — The pane is drawn by Morphic; only its texts are HTML (supersedes D2)

**Context.** The review: "Render the 'chrome' around the Python editor w/
Morphic." In the first version (D2) the pane was an HTML panel beside a
canvas that had been made narrower for it: toolbar, tabs, menus,
splitter, status line and console frame were DOM elements with a style
sheet that imitated Snap<em>!</em>. It sat next to Snap<em>!</em> without
being part of it: its own menus and dialogs, its own focus handling, its
own idea of a theme and of zoom; a block or a dialog dragged towards it
went under it.

**Decision.**

1. **The world fills the page again, and the pane is a morph in it.**
   `CodePaneMorph` is a child of the world, right after the IDE in its
   list of children. `dock.js` no longer wraps `WorldMorph.fillPage`; it
   wraps `IDE_Morph.prototype.setExtent` so that the IDE, whenever it is
   told to take the whole world (Snap<em>!</em> does that itself in many
   places), takes what the pane leaves.
2. **Everything that is not text is Snap<em>!</em>'s own widgets.** The
   toolbar's buttons are `ToggleButtonMorph`s, the documents are
   `TabMorph`s like the ones above the scripting area, *File* and the
   language button open `MenuMorph`s, the keyboard help and the name of a
   new file are `DialogBoxMorph`s, a button's hint is a help bubble. The
   colours are the IDE theme's, in both themes; the magnification is the
   world's.
3. **The texts stay HTML, in holes.** The editor (Monaco or the text
   area), the console's log and its `>>>` line are real elements: text
   needs an IME, a selection, the clipboard and a screen reader's text
   model (the reason for D2 and D3, unchanged). Each sits on a
   `CodePaneHoleMorph`, a rectangle of the pane whose element in the
   fork's parallel tree *is* the visible element — so the layer's own
   geometry sync keeps it on its morph through moves, resizes and zoom.
4. **Morphic stays in front.** Each frame a hole cuts itself out
   (`clip-path`) where another morph of the world is in front of it — a
   menu, a dialog, a help bubble, a block on the hand — so that what
   Snap<em>!</em> draws there shows and gets the mouse. While a mouse
   button is down on the canvas, or the hand carries something, the
   texts take no mouse events at all: a drag that crosses them goes on
   being Snap<em>!</em>'s.
5. **One accessibility layer.** The pane's morphs opt into
   `src/accessibility.js` as Snap<em>!</em>'s own do. They are stops of
   the world's Tab ring, get its focus ring, and speak through its live
   region. Roles, names and ids are the ones the HTML pane had (a region
   *Code*; a toolbar; a tab list; separators with a value; a status; a
   region *Console* with a log) — the specs of step 1 needed their clicks
   changed, not their expectations.

**Why.** One toolkit instead of two. The pane now *is* Snap<em>!</em>:
it changes with the theme without a second colour table, is magnified
with everything else, its menus and dialogs behave like every other menu
and dialog (keyboard, focus return, `aria-activedescendant`), and
something dragged across it stays visible. And there is one place where
the question "what does assistive technology get?" is answered.

**How it is done without touching `src/`.** Three wraps, each calling
the original and inert without a docked pane: `IDE_Morph.setExtent`
(room for the pane), `IDE_Morph.fixLayout` (the fork's zoom buttons,
which the IDE keeps at its lower right in front of everything, stay
clear of the pane), `WorldMorph.handleA11yKeydown` (keys typed into a
text are the text's; **Tab** is the ring's only where the text does not
want it). Snap<em>!</em> destroys every sibling of the IDE when it
switches scenes: the pane's `destroy` does nothing while it is docked.

**Rejected.**

* *Drawing the text with Morphic too.* No IME, no native selection or
  clipboard, no text model for a screen reader.
* *Keeping the HTML panel and styling it to look like Snap<em>!</em>.* It
  would still be a second toolkit, with its own menus, focus and zoom.
* *The canvas over the editor, with a transparent hole in it.* Every
  pointer and keyboard event would have to be forwarded by hand.

**Known costs.**

* What is in front of a text is cut out by its bounding rectangle: the
  rounded corners of a dialog over the editor show the editor's
  background, not its text, and a shadow is not drawn on text.
* Snap<em>!</em>'s menus have no disabled items; what cannot be done is
  left out (*Remove this file* is in the menu only when a file is
  showing).
* A press on a button is a press on the canvas, and takes the keyboard
  out of the text, as every press on Snap<em>!</em> does. **Tab** then
  goes on from that button.
* Dialogs are centred in the window, not in the pane.
* The IDE has a smallest size. Where the window is too narrow for both,
  the pane gives way, down to 240 pixels; narrower still and the IDE
  reaches under the pane. `IDE_Morph.maxZoom` does not know about the
  pane either: at the highest magnifications the same happens.
* A pane docked below that is lower than about 190 pixels (a small
  window at twice the size) has no room for a console and shows none.
* Being a morph among Snap<em>!</em>'s means following what Snap<em>!</em>
  does to its world: the dock lays out again when the IDE changes
  between editing and presenting or changes its magnification, and tells
  the hand to let go of the pane before it leaves the world. (Both were
  missing at first; a review found them — see the plan of step 14.)
* Monaco keeps its own two themes; its background is close to, not the
  same as, the colour of the IDE's panes.
* Without the accessibility layer (`accessibilityEnabled = false`) there
  is no parallel tree: the pane then places its texts itself and works
  with mouse and keyboard, with nothing said to assistive technology
  about its buttons — like the rest of Snap<em>!</em> in that mode.

## D18 — Examples are projects built from readable sources; Matplotlib draws on the stage

**Context.** The review: "Also show some examples of the URL block and
data scienc-y projects." Three questions came with that: where do
examples live and how does one get at them; how does a data project show
its result, when the one place a Snap<em>!</em> program draws on is the
stage; and how do they stay true as the mapping between text and blocks
changes.

**Decision.**

1. **Three examples, each for one thing.** *Weather* — the **url**
   block: a forecast fetched from the web, read with Python's `json`,
   drawn with the pen; nearly all of it is ordinary blocks. *Penguins* —
   a table from the web, read by a **module of the project** with `csv`
   and `statistics`, plotted by the sprite, summary on the console.
   *Planets* — the usual tools: **pandas** reads a file of the project,
   **NumPy** fits Kepler's third law, **Matplotlib** shows it. It opens
   in the *Code only* view, as a Python program with a stage.
2. **Sources are text; the project files are built.** An example is a
   folder `libraries/python/examples/src/<id>/` — `Sprite.py`, further
   files, `example.json` (name, hint, view, notes). `npm run
   examples:build` types them into the pane of the real page and saves
   what Snap<em>!</em> saves: `<id>.xml` and `index.json`. So the blocks
   in an example are, by construction, what the parser makes of its
   text; spec 87 fails if the files that are checked in are not what the
   sources build today.
3. **Opened by id.** The pane's *File* menu lists them (*Example:
   Weather* …) — the language says which there are, the pane does not
   know about Python. `python.html?example=<id>` opens one with the page.
   The id is looked up in the index that ships with the extension;
   nothing that is typed or linked decides where a project is fetched
   from (the page takes enumerated values from its address, never a
   location).
4. **`plt.show()` paints the stage.** `snap_backend.py` is a Matplotlib
   backend on top of Agg: the figure is rendered at the size and pixel
   density of the stage and pasted into the pen trails, like a stamp —
   *clear* wipes it, sprites move over it, it is in the stage's picture.
   A figure that was not given a size gets the shape of the stage.
   What is shown is also *said*: a line on the console with the title,
   the axes and what is plotted (`Figure on the stage: "…" (x / y): 1
   line, 1 set of points`) — the stage is a picture, and a screen reader
   gets the console.
5. **The tests do not need the web.** The two addresses the examples
   fetch from are answered from `tests/fixtures/web/`; the spec fails on
   any other request.

**Why.** A learner reads examples as text, in a diff, in a review; a
project file is neither. Building them through the real pane makes each
build a test of the whole chain, and three of the fixes of this round
came out of the first builds (see the plan of step 15). The stage is the
shared output device of both languages (D4): a second, HTML output area
for figures would be a second place to look, to describe and to save.

**Rejected.**

* *Project files made by hand in the IDE.* They drift from what the
  text would build, and nobody can review them.
* *`?open=<url>` for arbitrary projects.* A link that decides where code
  comes from; see D19 for what even an id took.
* *Matplotlib's own HTML canvas backend, in a panel.* Interactive, but a
  second output next to the stage, unknown to Snap<em>!</em> and to the
  accessibility layer.
* *Examples as Snap<em>!</em> "Examples" in the project dialog.* That
  list is Snap<em>!</em>'s, in `Examples/`; adding to it changes what
  plain Snap<em>!</em> shows.

**Known costs.**

* A figure is a bitmap of the stage's size: small on a small stage, and
  not sharper when the stage is enlarged afterwards. It is not
  interactive (no zoom, no hover).
* The description is made from titles, labels and counts; it does not
  read values off the plot. The data itself is on the console only if
  the program prints it, as the examples do.
* *Weather* and *Penguins* need the network when they are run, and the
  two services to be there: Open-Meteo's forecast API and a file of the
  palmerpenguins repository on GitHub. *Weather* asks for the forecast
  of one place (Berkeley), written into its address.
* The vendored Matplotlib warns about its own calls (`The width
  parameter as float was deprecated`); that one message is filtered when
  the runtime is set up.

## D19 — Python that comes with a project asks before it runs

**Context.** Blocks are confined; Python is not (`import js` is the
page). Since the first step, the extension's blocks ran Python for any
project that contained them: one opened from a file or the cloud, or by
a link — `#run:` even starts it — and in plain `snap.html` as well,
because a project can name the extension for autoloading. Snap<em>!</em>
itself is careful here: JavaScript in a project needs *JavaScript
extensions*, which the user must switch on and which is off again with
every page load. The extension had made that care void. It was found
while step 15 gave the page a parameter that opens a project.

**Decision.**

1. **A project's Python runs if the project is the user's own.** Own is
   what was made in this page: the project Snap<em>!</em> starts with
   (when the extension comes with the page, as in `python.html`), a new
   project, a new scene; also an example that ships with the extension.
   A project that was **opened** — file, drop, cloud, browser storage,
   backup, link — is not.
2. **Any other project asks, once.** The first time its Python is about
   to run — a block, the green flag in the Python view, *Run*, the
   prompt — one of Snap<em>!</em>'s dialogs asks *Run Python?* and says
   why it asks: the project comes with Python, Python can do everything
   the page can, run it only if you trust where it comes from. "Yes"
   makes the project the user's own. After "No" nothing of it runs and
   nothing asks again until the user tries anew (the green flag, *Run*,
   the prompt, a click on a script). A "Yes" counts only once the
   question has been up for 0.7 seconds: a click or an Enter that was on
   its way to something else must not answer it, and a project can make
   one come (a game played with quick clicks that then needs Python).
3. **By provenance, not by content.** `init.js` keeps the set of own
   scenes from the moment it is loaded, by wrapping the few `IDE_Morph`
   methods through which every project and every import passes. It does
   not look into projects. Where it cannot be told which project is open
   — Snap<em>!</em>'s scripts can call the extension's blocks before the
   extension has found the IDE — nothing runs. (The first version of
   this step answered "nothing was opened, so yes" there; the test with
   a `#run:` link found it.)
4. **Imports make a project ask again**: blocks, sprites, scripts. The
   same project read back in by Snap<em>!</em> itself (language, block
   size, look) stays what it was, recognised by the identity of the text
   that was written out in the same turn.
5. **Where JavaScript may run, Python may**: with *JavaScript
   extensions* switched on there is no question.
6. **A Python file is not a project.** Opening a `.py` file in the pane
   does not make anything ask: it is shown as what it is, and runs when
   the user runs it.

**Why.** The promise that a Snap<em>!</em> project is safe to open is
Snap<em>!</em>'s, and an extension that is installed on a site must not
take it away from the site's users — least of all through a link.
Asking at the moment of running, once per project, costs the user of
their own projects nothing and the reader of somebody else's one click
with the reason given.

**Rejected.** Tying it to *JavaScript extensions* (python.html would do
nothing until a setting is found; and the setting allows far more);
deciding by what is in the project (a block's name can be computed);
asking when a project is opened (a question about something that may
never happen); a sandbox — Python in a worker or in a frame of another
origin — which is the real answer for code nobody can vouch for, and
gives up the shared stage as built (D4, D5).

**Known costs.**

* One's own project asks, once, each time it is opened again: the page
  does not remember projects. (It could, by a digest kept in the
  browser; not done.) In plain `snap.html` the project that brings the
  pane in asks once as well: the extension arrives after it.
* "Yes" is all or nothing, and it is a person deciding. A project that
  runs for visitors who cannot judge it — a gallery, an embedded
  presentation — should not be given a "Yes" by the embedding page
  unless the site vouches for it.
* The question protects Python. What blocks may do without asking is
  Snap<em>!</em>'s business and unchanged: the *url* block of an opened
  project fetches before any Python block is reached.
* After a "No" the scripts that wanted Python end with an error bubble
  each (*Python was not allowed to run in this project*).
* A link that opens *and starts* a project (`#run:`) in `python.html`
  starts it while the extension is still loading: its python blocks
  fail or ask, depending on which is there first.
