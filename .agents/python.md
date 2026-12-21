# The Python code pane (libraries/codepane, libraries/python)

Plans, decisions and per-step outcomes are in `docs/python/`. This file is
only the hard-won, non-obvious part.

## Loading

- `snap.html` does not load any of it. The extension comes in through the
  library `libraries/python.xml` (hidden global variable
  `__module__python__` → `IDE_Morph.prototype.autoLoadExtensions`), through
  `python.html`, or through a project that carries that variable.
- `python.html` duplicates `snap.html`'s script list. A test compares the
  two — when you bump a `?version=` in `snap.html`, bump it in
  `python.html` too.
- New files under `libraries/python/` or `libraries/codepane/` must be
  added to `SnapPython.files` (`init.js`, load order matters) **and** to the
  precache list in `sw.js` (a test checks the latter; a missing file makes
  the whole service-worker install fail).

## Living next to Morphic

- Morphic's world wants the whole window. `dock.js` wraps
  `WorldMorph.prototype.fillPage`; with a panel docked it sizes canvas and
  world itself. Anything that needs the window size must go through
  `CodePane.dock`.
- Morphic listens for `drop` on `window` and imports whatever is dropped.
  The pane stops propagation of its own `drop` events.
- A click on the canvas takes keyboard focus back, but only on the *next
  world cycle* (`onNextStep`). Tests must poll.
- `accessibility.js` handles every `keydown` in the document. `dock.js`
  wraps `handleA11yKeydown` so keys typed in foreign DOM are ignored — if
  you add focusable DOM outside the pane, check `dock.isForeign`.
- `IDE_Morph.prototype.setExtent` rewrites `stageRatio` / `isSmallStage`
  whenever the world narrows and does not restore them; the pane does
  (`pane.fitStage`).
- `ide.refreshIDE()` (theme switch) rebuilds panes and re-opens the project:
  sprites are new objects afterwards. Never keep sprite references in the
  pane; look them up by name (`project.targetFor`).

- **morphic.js replaces the global `Node`.** `Node.DOCUMENT_POSITION_*`,
  `Node.ELEMENT_NODE` etc. are `undefined`; read DOM constants from an
  element (`el.DOCUMENT_POSITION_FOLLOWING`).

## Blocks and the serializer

- `sprite.synchScriptsFrom(xml)` (and `serializer.loadScripts`) look up
  custom blocks through `serializer.scene`. After a library import that is
  a brand-new empty scene, so custom blocks load as "Undefined!". Set
  `serializer.scene = new Scene(ide.stage)` first, reset it afterwards
  (what `loadScriptModel` does).
- A reporter dropped on a variadic slot's arrows is an `ArgLabelMorph`
  only for slots with a `collapse` label (sum, product, comparisons...).
  For the others (`join`, `list`, `with inputs`) the bare reporter sits
  where the `MultiArgMorph` was — check the slot kind from the spec.
- A boolean literal cannot live in an "any" slot (`setContents(true)`
  makes the text "true"); Snap! uses the `<true>` block there.
- `SpriteMorph.prototype.blockForSelector` applies `blockMigrations`:
  asking for `reportCostumes` gives a `reportGet` block.

## Pyodide

- JavaScript `null` arrives in Python as `jsnull`, not `None`. Functions
  that Python calls must answer `undefined` for "nothing".
- A JavaScript promise arrives as a `PyodideFuture`; a Python list passed
  to JavaScript is a `PyProxy` with `.type === 'list'`; a JavaScript array
  answered to Python is a `JsProxy` unless built with `pyodide.toPy`.
- Never return the runtime (or anything holding PyProxies) from
  `page.evaluate`: Playwright serializes it by walking every property and
  Python prints fifteen `TypeError`s. End with `.then(() => true)`.
- `pyodide.setInterruptBuffer` takes any object. Its element `0` must be a
  strictly one-shot signal or the Python handler recurses until the stack
  overflows.
- The SIGINT handler also fires inside Pyodide's own event-loop code;
  `_snaprt._on_signal` only acts when the stack contains `_run_user`.
- A thread that is stopped before its first step never runs (so no
  `finally`); tests must wait until the script is inside its loop.
- Tests of a group share one page (`sharedPage()` in the 94 spec): start
  each test from `runtime.stop(true)` + `resetSprite`.

## Monaco

- Its accessible text box is a 1 px `div.native-edit-context`
  (`role=textbox`). Assert names / descriptions on it, but click
  `.cp-editor-host` in tests.
- It defaults to CRLF under a Windows user agent (Playwright's Desktop
  Chrome profile!). `monaco.js` forces LF; never call `model.getValue()`
  directly, use `editor.getValue()`.

## axe

- Scan `#codepane` for the pane; a whole-page scan must filter the known
  `region` finding of plain Snap! (see `70-axe.spec.js`).
- axe treats an element covering most of the viewport as an open modal and
  then downgrades some findings to "incomplete". That is why
  `aria-hidden-focus` on the canvas never showed up on `snap.html`.

## Tests

- Pyodide, Monaco and the Python packages come from
  `libraries/python/vendor/` (git-ignored). `cd libraries/python && npm ci`
  builds it; `npm test` in `tests/` first checks that it is there
  (`pretest`). Never point anything at a CDN — two tests fail on any
  request to a host that plain `snap.html` does not contact.
- `helpers/python.js`: `loadPython(page, {config, query})` uses that
  install as it is. Use `{config: {editor: 'textarea'}}`
  for anything that is not about Monaco — it is faster and has plain
  `toHaveValue` semantics.
- The fixtures in `tests/fixtures` are cloud exports (`<snapdata>`), open
  them with `ide.droppedText(xml, name, '')`, not `loadProjectXML`.

## Text → blocks (step 5)

* **Never call `block.toScriptXML(serializer)` / `serializer.store()`
  yourself**: `store` tags every object with a `serializationID` and only
  `serialize()` flushes them again — a later project save would write
  `<ref>`s. Use `serializer.serialize(block)`, or better a serializer of
  your own (`SnapPython.signature` keeps one).
* **Blocks "for this sprite only" have `block.definition === null`**
  (`CustomCommandBlockMorph.refresh` drops it); find the definition with
  `sprite.getMethod(block.semanticSpec)` (`blockmap.definitionOf`).
* **`sprite.isSnapObject` does not exist** — it is the global function
  `isSnapObject(thing)`.
* **Custom block definitions are edited in place** (`spec`,
  `declarations`, `type`, `body`), then `block.refresh()` on every
  instance — what `BlockEditorMorph.updateDefinition` does. Replacing the
  definition object orphans instances in other sprites.
* `definition.blockSpec()` turns `$nl` into `%br`; build the spec of a
  `<custom-block s="…">` with `blockmap.blockSpecFor`, not with a regex.
* **A ring holds blocks, not literals**: `<autolambda><l>5</l></autolambda>`
  crashes the loader. `lambda: 5` becomes a command ring with `report 5`.
* Inside a custom block's body the caller's variables are not in the
  variable frame chain; the caller's context is the variable
  `Symbol.for('caller')` of the frame. (Nothing reads it any more: since
  step 12 a python block is handed its values, see below.)
* **Pyodide destroys a PyProxy that a JavaScript function returns to
  Python** ("This borrowed proxy was automatically destroyed"). Return
  `proxy.copy()` (`bridge.toPython` does).
* `exec(code, globals)` accepts a *subclass* of dict and then honours its
  `__getitem__` / `__setitem__` for global names, also inside functions
  defined by the code (`_snaprt._BlockEnv`). The exception is
  `STORE_GLOBAL` (an assignment under `global x` inside a function): it
  writes into the dict's own storage, past `__setitem__`.
* A decorated function's `lineno` is the line of `def`, not of the
  decorator; comments are not in the AST at all (tokenize), and a node's
  range does not include a trailing comment.
* Error bubbles are pictures; tests listen on `Process.prototype.handleError`.
* Test helpers: `applyPython(page, text, id)`, `scriptsXML(page)`,
  `roundTrip(page)`; `result.apply({rebuild: true})` builds everything
  from the text, also what the blocks already say.

## Console, turtle, files (steps 6 – 8)

* `pane.setText` does not emit `edit`; `project.openInto(id, text)` is
  "as if typed" (marks the document dirty and pushes it into blocks).
* A project switch is detected by `ide.globalVariables` being another
  object (`project.variablesSeen`), not by names.
* Python's files are in `/project` (cwd, first on `sys.path`);
  `runtime.syncFiles()` writes them when `project.filesVersion` changed.
* A stopped thread has `_CLEANUP_TIME` for its `finally`; before that it
  was parked when the slice interrupt hit a second time.
* `turtle.py` calls primitives with `_snap_call` (no frame sync) and paces
  itself by pixels per frame; per-run state resets via `_rt.on_new_run`.
* Lines one pixel wide are half transparent on the pen trails (they lie
  between two rows of pixels): compare colours, not alpha, in tests.
* Playwright: `page.waitForEvent('filechooser')` before clicking the menu
  item; `download.suggestedFilename()`; `window.prompt` via
  `page.once('dialog', ...)`.

## Separate environments (step 12, D15)

* Python's variables and Snap<em>!</em>'s are two sets. Do not add
  anything that copies between them implicitly; the crossings are
  `snap_variables[...]` (Python), the `with name = value` inputs of a
  python block and `python value <name>` (blocks).
* **A grouped variadic input (`%group%s%s`) evaluates to a list of
  two-item lists**, although the block's slots are flat
  (`library.flatPairs`).
* **Python iterating a JavaScript array destroys the PyProxies in it**
  ("This borrowed proxy was automatically destroyed at the end of a
  generator"). Hand Python `.copy()`s and keep the originals
  (`library.start`).
* `PythonError.message` is empty in this setup. Python code that
  JavaScript waits on writes its outcome into a JavaScript object
  (`state.value`, `state.error`: `_snaprt.run_block`, `read_name`).
* Python that runs outside a Python thread (a block's read-back, a ring
  called by Snap<em>!</em>) has no receiver: bracket the call with
  `scheduler.override.push(receiver)` / `pop()`.
* What a block hands to Python goes through `bridge.toPython(value,
  true)`: text that reads as a number becomes the number (slots hold
  text). Values that come from Python code keep their type.
* `_snapparse.crossing(code, mode)` is CPython's `symtable`: `reads`
  (looked up when the piece runs: its own level, lambdas, comprehensions,
  class bodies), `later` (only function bodies), `writes`. Comprehension
  variables are `is_comp_iter()` and are skipped; 3.14 has `annotation`
  child tables; a walrus in a top-level comprehension is found with
  `ast`, not in the table.
* The pairs and read-backs that the parser derives are *not written* in
  the text (`library.isBare`, `Generator.prototype.statements`); a pair
  that is anything else makes the block a call form `python("...", n=x)`.
  Change both sides together and run the `RAW` table of
  `tests/helpers/python-cases.js` (spec 95, round trip).
* **`Scene.toXML` leaves `SpriteMorph.prototype.blocks` clobbered** unless
  bracketed by `captureGlobalSettings()` / `applyGlobalSettings()`. In
  tests get the project with `ide.getProjectXML()` (`src/api.js`), never
  with `ide.serializer.serialize(new Project(...))` alone: the next
  palette refresh on that page fails with "Cannot set properties of null
  (setting 'isDraggable')".
* Tests of a group share a page: do not assert the complete list of
  global variables, compare with what was there before the run.

## Questions (step 13, D16)

* `input()` **is** the ask block: `_snaprt._input` -> `host.ask` ->
  `bridge.viaProcess('reportApplyExtension', ['py_input(prompt)', ...])`.
  Do not route it through `host.call`: `reportApplyExtension` looks like
  a synchronous reporter there, is tried with the stand-in process first,
  and `doAsk` would have put a prompter on the stage before the stand-in
  gives up - an orphan that nobody takes down.
* `Process.prototype.doAsk` answers `null` when the answer is in and
  `undefined` while it waits (it has pushed its own yield contexts by
  then): `py_input` just passes that on.
* An *ask* without a question does not ask (it cancels other questions
  and clears the answer). `input()` without a prompt must:
  `library.askPlain` puts up a bare `StagePrompterMorph(null)`.
* The prompter is tagged in a wrapper of `StagePrompterMorph.prototype
  .init` because `doAsk` adds it to the stage and calls
  `inputField.edit()` in one go: the parallel element has to exist, with
  role `textbox` and its name, before `world.a11yPrepareTextEdit` looks
  for it. The question reaches `init` through `bridge.asking` (a sprite's
  prompter is constructed without it - the bubble has it).
* Tests answer with `answerOnStage(page, text, question)` and look with
  `stageQuestion(page)` (`tests/helpers/python.js`); real key presses go
  to Morphic's key receiver (`world.keyboardHandler`).

