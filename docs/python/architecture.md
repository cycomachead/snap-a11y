# Architecture

For the reasoning behind these choices see the decision records in
[](plans/00-overview-and-decisions.md).

## The pieces

```text
python.html
├─ src/*.js                    stock Snap! (unmodified), on <canvas id="world">
└─ python/
   ├─ config.js                CDN locations / self-hosting, options
   ├─ languages.js             language registry (SnapText)
   ├─ python-language.js       registers Python
   ├─ app.js, app.css          shell: layout, views, files, run/stop, keyboard
   ├─ editor.js                Monaco wrapper (textarea fallback)
   ├─ console.js               output log, prompt, input()
   ├─ runtime.js               main-thread client of the worker
   ├─ worker.js                module worker hosting Pyodide
   ├─ py/snapide.py            runner: files, tracebacks, REPL, tasks, ast → JSON
   ├─ py/snap.py               the `snap` module
   ├─ py/turtle.py             the `turtle` module
   ├─ bridge.js                executes stage operations, forwards stage events
   ├─ translate/mapping.js     the table of plain calls
   ├─ translate/blocks-to-python.js
   ├─ translate/python-to-blocks.js
   ├─ python-blocks.js         py_run / py_eval primitives, "Python" blocks
   ├─ sync.js                  two-way sync, linked files
   └─ project.js               files inside the project, dropped .py files
```

Nothing is built or bundled; every file is a plain script, like
Snap<em>!</em> itself.

## Threads

```text
            main thread                               worker
┌────────────────────────────────────┐      ┌───────────────────────────┐
│ Snap! (Morphic world, 60 fps)      │      │ CPython (Pyodide, WASM)   │
│ editor, console                    │      │ snapide.py                │
│                                    │ run  │                           │
│ runtime.js  ───────────────────────┼─────►│ exec(file)                │
│             ◄──────────────────────┼──────┤ stdout / stderr           │
│ bridge.js   ◄── ops (batched) ─────┼──────┤ snap.forward(10)          │
│             ◄── request ───────────┼──────┤ x_position()  ┐ waits     │
│             ─── reply ─────────────┼─────►│               ┘ (JSPI)    │
│             ─── event (key, click)─┼─────►│ @when_key_pressed         │
│ sync.js     ─── parse ─────────────┼─────►│ ast.parse → JSON          │
└────────────────────────────────────┘      └───────────────────────────┘
```

Python runs in a **module web worker**, so a long computation cannot
freeze the page or the screen reader, and Stop can always terminate it.

### Waiting without blocking

Python code is synchronous: `name = input()` and `x = x_position()` must
*return* a value that only the main thread can produce. The worker cannot
block on a message, so `snapide.blocking()` uses Pyodide's `run_sync`,
which is built on WebAssembly stack switching (JSPI): the Python stack is
parked, the worker's event loop runs, and the stack resumes when the reply
arrives.

Two more things fall out of this:

* **Tasks.** Each event function is started with `callPromising`. While
  one is parked, another runs; the result is cooperative scheduling with
  the same switch points as Snap<em>!</em> (end of a loop iteration,
  `wait`, timed blocks). The little task-local state there is (which
  sprite, warp depth) is saved and restored around every wait.
* **Polite stop.** A parked program is stopped by answering its pending
  request with "stopped"; every task then raises `KeyboardInterrupt` and
  unwinds. Only a program that never waits needs the worker to be
  terminated.

### Stage operations

`bridge.js` receives three kinds of work (see
[](plans/03-stage-bridge-and-turtle.md)):

1. **Direct calls** — a whitelist of synchronous sprite methods
   (`forward`, `gotoXY`, `setColor`, …), sent in batches, never waited
   for.
2. **Block runs** — everything else: the bridge instantiates the block
   with `blockForSelector`, replaces each input by a variable getter bound
   to a private frame holding the argument values, and starts a real
   `Process` with a completion callback. Any block, any value, exact
   Snap<em>!</em> semantics, including blocks that take time.
3. **Specials** — polygon fill, dots and text for `turtle`, stage colour.

Loop instrumentation gives Snap<em>!</em>-like timing: project files are
compiled through an `ast.NodeTransformer` that puts a call to
`__snap_frame__()` at the top of every `for` / `while` body. The call
does nothing unless the stage changed since the last frame; then it waits
for one animation frame. Line numbers are untouched, so tracebacks are
unaffected.

## Translation

Both translators are pure functions over data:

```text
Snap! scripts ──serialize──► script XML ──blocks-to-python.js──► Python text
Snap! scripts ◄──load──────  script XML ◄──python-to-blocks.js── Python AST (JSON)
                                                                    ▲
                                              CPython ast.parse ────┘ (in the worker)
```

* Python is parsed **by Python**. `snapide.parse()` returns `ast.parse`
  as JSON (with character columns and the comments from `tokenize`), so
  the page supports exactly the syntax of the interpreter it runs, and a
  syntax error is the interpreter's own.
* `mapping.js` is the single table of "plain call" blocks. It is read by
  both translators and sent to the worker, where `snap.py` builds its
  functions from it — a name that translates is a name that runs.
* `python-to-blocks.js` throws `Unsupported` for anything without a block
  counterpart. The exception is caught at the nearest place where the
  source can be kept verbatim: an expression becomes a *Python value*
  block, a statement a *Python* block; `break` propagates to its loop and
  `return` inside unsupported code to its function, so that what is kept
  always is valid Python on its own.
* `blocks-to-python.js` writes canonical Python with minimal parentheses
  from operator precedences, hoists script-valued rings into nested
  functions, and falls back to `block("selector", …)`.

## Sync

`sync.js` links one file to each sprite.

* **Blocks → text**: Snap<em>!</em> bumps `ide.version` on every edit;
  the sync polls it (150 ms) and regenerates the linked files.
* **Text → blocks**: after a pause in typing the text is parsed in the
  worker and, if valid, the sprite's variables, custom block definitions
  and scripts are rebuilt (`SnapSerializer.loadBlocks`,
  `SpriteMorph.synchScriptsFrom`).
* **No echo**: each file remembers the *canonical* text of its blocks.
  Turning text into blocks updates the canonical text but not the editor,
  so the user's formatting stays; the editor is rewritten only when the
  canonical text changes for another reason — somebody edited the blocks.

## Persistence

`project.js` serialises the files into a hidden global variable
(`__python_files__`) whenever they change, and reads it when the sync
notices that `ide.scene` was replaced. See [](files-and-projects.md).

## Tests

`tests/specs/90`–`96` (Playwright) cover the shell, accessibility (axe),
the runtime, the stage, the translators (table-driven), sync and
persistence; see [](plans/06-tests-docs-ci.md). Pyodide and Monaco are
served from `tests/node_modules`.
