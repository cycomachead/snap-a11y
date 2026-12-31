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

## Living in Morphic (step 14, D17)

The pane is a morph (`CodePaneMorph`, `codepane/morphs.js`), a child of
the world right after the IDE. Only the texts are DOM, on
`CodePaneHoleMorph`s.

- **Snap<em>!</em> tells the IDE to take the whole world in many places**
  (`toggleAppMode`, `setZoom`, `reactToWorldResize`, …). `dock.js` wraps
  `IDE_Morph.prototype.setExtent` and clamps to what the pane leaves;
  never size the IDE from the pane yourself, call `dock.layout()`.
- **The IDE has a smallest extent** (`minWidth()` ≈ 583, not a whole
  number) and ignores a smaller one. `dock.layout` measures what the IDE
  really took and lets the pane give way (`dock.squeeze`); below the
  pane's own minimum the IDE reaches under the pane.
- **`switchToScene` destroys every sibling of the IDE** without a `nag`
  flag (new project, open, `refreshIDE`). `CodePaneMorph.destroy` does
  nothing while docked; `dock.close()` clears `isOpen` first.
- **`IDE_Morph.fixLayout` re-adds the zoom bar** (a child of the *world*)
  in front of everything at the IDE's lower right: `dock.tidy()` after
  it, or it sits on the pane and counts as an obstacle of the texts.
- **`Morph.prototype.init` sets `this.holes = []`** (Morphic's untouchable
  regions): a method called `holes` is shadowed. The pane's is
  `textHoles()`.
- **`new TabMorph()` without a label throws** (`createIcon`): subclass
  with `Object.create(TabMorph.prototype)`.
- **Parallel elements are created in `children` order** when a morph
  enters the world. Keep `children` in reading order (the toolbar does:
  `this.children = this.buttons.slice()`), or the accessibility tree
  reads in the order things were added.
- **A hole's parallel element *is* the visible element**
  (`createAccessibleElement` adopts `pane.panel` / `pane.consoleSurface`,
  `opacity: 1`, pointer events on). The layer positions it. Each frame
  (`CodePaneMorph.step`) it is clipped around the other children of the
  world and of the hand (`obstacles`, `fullBoundsNoShadow`), and made
  `pointer-events: none` while a mouse button is down or the hand carries
  something — otherwise a drag that crosses the text stops being
  Morphic's.
- **A press on the canvas blurs whatever has the keyboard** and focuses
  Morphic's hidden input on the next cycle. A button pressed with the
  mouse therefore cannot keep the editor focused; `claimFocus()` makes it
  the morph **Tab** goes on from (`world.focusedMorph`) without moving
  native focus.
- **Enter on a dialog's button is handled on keydown; the keypress that
  follows goes to whatever has focus by then** — the `<button>` of the
  parallel tree that focus returned to, which Chrome then clicks.
  `pane.keyUsedUp` (bubble phase) prevents that for the pane's buttons.
- **Menus**: a `MenuMorph` gets focus itself and names its current item
  with `aria-activedescendant`; items are not focused. Name the menu
  (`menu.ariaLabel`) or it is called "menu". No disabled items: leave
  them out. Up and Down wrap; Home and End do nothing.
- **Without the layer** (`WorldMorph.prototype.accessibilityEnabled =
  false`) there is no `world.a11yRoot`, but `focusableMorphs` still
  exists: test `dock.hasRing()`, not the function. The pane then puts its
  texts into an element of its own (`useFallbackRoot`).
- Morphic listens for `drop` on `window` and imports whatever is dropped.
  `pane.dropped` is a capture-phase listener on `window`: a file dropped
  on the pane's elements *or inside its bounds on the canvas* is the
  pane's, and stops there.
- `accessibility.js` handles every `keydown` in the document. `dock.js`
  wraps `handleA11yKeydown`: keys in a hole are the text's (except a Tab
  the text does not want, see `editor.wantsTab`); foreign DOM is ignored
  — if you add focusable DOM outside the pane, check `dock.isForeign`.
- **Snap<em>!</em> replaces the project synchronously, the pane used to
  notice at its next poll** (up to 400 ms). Text typed in between was
  lost, and a pending push could have applied the old project's text to
  the new one's sprite of the same name. `project.js` wraps
  `switchToScene` (`sceneSwitched`) and `pushText` checks the project's
  identity before and after parsing.
- **The hand remembers what the mouse is over** (`mouseOverList`) and
  says `mouseLeave` at its next move — also to a morph that has left the
  world since. `ToggleButtonMorph.mouseLeave` then calls
  `this.world().hand`: an exception at every mouse move, and Snap<em>!</em>
  stops highlighting. Before a morph of the pane goes while the mouse may
  be on it, `dock.release(morph)`; the pane's buttons and tabs also
  survive a `mouseLeave` and a due hint bubble without a world.
- **What the IDE needs at least depends on its mode** (583 px editing,
  about 150 presenting), and `setZoom` runs `keepWithin(world)` on every
  child of the world. `dock.js` lays out again after `toggleAppMode` and
  `setZoom`; no part of the pane may reach out of its bounds
  (`fullBounds()`), or Snap<em>!</em> moves the pane.
- **Drawing order is `children` order, and so is the order in which
  parallel elements are made.** Where they differ (the selected tab is
  drawn last), override `createAccessibleElementTree` to walk the parts
  in reading order (`CodePaneTabsMorph`).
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
  item; `download.suggestedFilename()`. *New file…* asks in a Snap<em>!</em>
  dialog (`getByRole('dialog', { name: 'Name of the new file' })`), not
  with `window.prompt`.

## Testing what Morphic draws (step 14)

* The pane's buttons, tabs, handles and menu items have elements in the
  parallel tree, but those are `pointer-events: none`: `locator.click()`
  waits forever ("canvas intercepts pointer events"). Use
  `press(locator)` from `tests/helpers/python.js` — a real mouse click at
  the element's place, after checking that it is enabled. The editor and
  the console are real elements: plain `click()`.
* `opacity: 0` counts as visible for Playwright; use `toHaveCount(0)` for
  "gone".
* The current item of a menu: `toHaveAttribute('aria-activedescendant',
  'cp-menu-<button>-<item>')` on the menu, not `toBeFocused()` on the
  item.
* Status text is `CodePane.pane.statusText`; assertive announcements are
  the world's live region with `role="alert"` (`page.getByRole('alert')`).
* Geometry: `layout(page)` gives IDE, pane and its element in CSS pixels;
  a morph's bounds are in world pixels — multiply by `ZOOM`.
* After a press the mouse rests on the button: a help bubble may be in
  the next screenshot. Move the mouse away first (`docs-screenshots.js`
  does).
* **A press on the canvas gives the keyboard to Morphic one step later**
  (`world.onNextStep`, set in `WorldMorph.initEventListeners`): typing
  into the editor in the same frame goes nowhere — once in a dozen runs.
  `press()` waits for the step; a test that clicks the canvas with
  `page.mouse` and then types has to wait itself
  (`waitForFunction(() => !world.onNextStep)`).
* A test that passes alone and fails in the full run: repeat it
  (`--repeat-each=25`) before calling it a flake, and trace `focusin`
  with a stack — that is how the line above was found.
* **The parallel elements follow their morphs once per display cycle**
  (since the merge of main on 2026-12-31: `Morph.prototype.changed`
  queues, `WorldMorph.prototype.a11yFlushGeometry` writes after the
  repaint). An element that was just made or moved is still where it was
  — at the top left, for a new one — until the cycle is over: a forced
  click there presses something else (Snap!'s logo button, once), a
  `boundingBox()` reads the old size. `press()` and `layout()` let a
  cycle pass first (`frame(page)`: two animation frames); a spec that
  measures an element itself right after an action calls `frame(page)`.
  Playwright's own `click()` waits for a stable element, and
  `expect.poll` works as well.

## Green threads and `import` (D5 and D9 as amended)

* **To Python all green threads are one thread**: its import lock does
  not keep a second script out of a module that the first is half way
  through importing. `_snaprt._interruptible(frame)` therefore answers
  false while a library is being imported (an `importlib` frame is nearer
  to the running frame than any of the user's): no time slice, no frame
  sync, no stop. Do not add another way to suspend a thread that skips
  this check.
* **A thread the scheduler drops (`kill`, `reset`) never runs its
  `finally`.** Anything a thread holds while it can be suspended needs a
  way out: `_preparing` (who is running the Global document's Python) is
  only waited for while `host.isAlive` says so and the epoch is the same.
* **A stop inside the import of a compiled package is fatal for the
  session** (the extension modules are initialised once per process;
  the Python package around them is not). Reproduce with a program that
  imports pandas and a second **Run** 1.2 s after the first.
* **Blocks: the scripts of a green flag start in the same frame**, each
  Python block as its own thread. `library.early()` collects the code of
  the Python blocks that such scripts begin with; the ones that only
  import run first (`_import_early`). Everything else at the top of a
  sprite's document races with its handlers under the blocks engine - do
  not write examples or tests that rely on it.
* Each Python block costs at least a frame under the blocks engine (the
  primitive yields until the thread has ended): no Python blocks inside
  loops that should be fast.
* **Packages are loaded before code runs, from what the code says it
  imports** (`runtime.ensurePackages(sources)`) - and the code that runs
  is more than the text at hand: the Global document's Python and the
  project's modules (`runtime.moduleSources()`) belong to every list of
  sources, for a block, a document and the prompt alike.

## Sharing the frame with Snap! (D5 as amended)

* **Snap! 10.4+ "quicksteps"**: `StageMorph.scheduleFrame` keeps stepping
  every process that is not animated until the frame's 16.7 ms are used
  up. A primitive that waits by polling (`pushContext('doYield')`) is
  stepped thousands of times a frame - unless it sets
  `proc.isAnimated = true` in that step. Use `library.wait(proc)` for
  every wait of ours; Snap!'s own *wait*, *ask* and *url* blocks do spin.
* **A resumed green thread does not run at once.** `wait.resolve()` in
  the pump, then the browser continues the suspended stack in a task of
  its own: after the remaining callbacks of the frame, and when frames
  are back to back, after those of the next one too. Never count time
  for Python from the pump: `scheduler.running(id)` is called by Python
  at the start of a thread and after every `run_sync`, and arms the
  slice there.
* How it was found, and how to look again: `plt.show()` in a block took
  15 s. Wrap `WorldMorph.prototype.doOneCycle`, `ThreadManager.step` and
  `scheduler.suspend` with timers; a healthy frame has a world cycle
  well under a millisecond while only Python is busy, and slices of
  about 12 ms. A loop of 300 000 additions takes about 30 ms in a block
  and in a program alike.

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

### What crosses back (D15 as amended)

* `bridge.toSnap` is the one place where a Python value becomes a Snap!
  value. Lists, tuples, sets, ranges: a `List`, by value. Iterators and
  dictionary views: the list of what they yield, **made in Python**
  (`_snaprt._crossing` for what a block answers - in the block's thread,
  so a generator can wait and be stopped; `_snaprt.list_of` for inputs
  of blocks). Do not iterate a PyProxy of a view or an iterator in
  JavaScript: the items are borrowed proxies that are destroyed when the
  iteration ends ("This borrowed proxy was automatically destroyed").
* Everything else crosses as `value.copy()`: opaque, alive as long as
  Snap! keeps it.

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
* **The fork handles *ask* too** (`src/stage-accessibility.js`, merged in
  on 2026-12-31): its wrapper of `doAsk` calls
  `stage.a11yAskOpened(prompter, question, focus)` — the field's name
  (the question on one line, trimmed), the button *OK*, the announcement,
  and the keyboard back to the Stage or the sprite that had it.
  `bridge.tagPrompter` gives the **same** names, so the order of the two
  does not matter; keep them the same. `library.askPlain` calls
  `a11yAskOpened` itself, because a prompter without a question is not
  put up by `doAsk`.
* Who gets the keyboard after an answer: the pane's element if the
  question came while the keyboard was in the pane (`bridge.returnTo`,
  for one question or a row of answered ones — `bridge.returnFor`), the
  Stage if it was there (the fork). A question that is withdrawn must not
  leave `returnTo` behind: it would take the keyboard from the Stage
  after a later answer.
* **The manual's PDF copies are MyST's pages.** `utilities/docs-to-pdf.js`
  (main's tool for `docs/pdf/`) does not compile `docs/python/manual/*.md`
  itself: it prints the pages of the manual's own build
  (`_build/html`, made by `npm run build` there) and makes that build
  when it is missing or stale. It reads `myst.xref.json` (the pages),
  each page's JSON (`location`, `sha256`, `mdast` for pictures and links)
  and hides `.myst-top-nav` - if a newer mystmd lays its build out
  differently, the test "its PDF copies are the pages as MyST compiles
  them" in `88-python-docs` is where it shows. After changing a chapter:
  commit, `cd tests && npm run docs:pdf`, commit the PDFs
  (`docs/README.md`).
* The stage notices that a prompter is gone when it next looks — every
  250 ms (`StageMorph.prototype.a11ySyncInterval`). A test that opens a
  question right after another one was withdrawn calls
  `stage.a11ySync()` first; otherwise the fork takes the new question
  for one that follows the old.

## Whose project it is (step 16, D19)

* Python is not confined, so a project must not be able to bring Python
  along and have it run unasked. `SnapPython.trust.own` (a `WeakSet` of
  `Scene`s, kept in `init.js` from the moment it loads) says which
  scenes were made in this page; `trust.js` asks for the others.
* **Everything that starts Python goes through `trust.ensure()`**:
  `library.start`, `runtime.run`, `runtime.evaluate`. A fourth way to
  start Python needs the same line. `scheduler.spawn` is the only door;
  grep for it.
* It goes by provenance. Do not "improve" it by looking into the
  project (is there a python block?): a block's name can be computed.
* Fail closed: where the scene cannot be told, `isTrusted()` is false.
  The extension's primitives are callable before `SnapPython.ide` is set
  (`#run:` starts scripts as soon as Snap! is up) — `trust.ide()` looks
  the IDE up in the world. This was the hole in the first version.
* The wraps must be installed synchronously in `init.js`: a link can
  open or import something before the other files have been fetched.
* Tests that open a project of their own making and then run it call
  `allowPython(page)`; `prepareProject` does after importing blocks.
  `answerPython(page, 'Yes')` waits until a "Yes" counts
  (`trust.patience`).

## Examples and Matplotlib (step 15, D18)

* An example is built, not edited: change `examples/src/<id>/`, run
  `npm run examples:build` in `tests/`, look at the diff of the XML.
  Spec 87 compares the built files with what the sources build today
  (without thumbnail and pen trails, which depend on the machine).
* `snap_backend.py`: `show()` sets the figure's dpi so that it comes out
  in the stage's device pixels (`host.stageExtent()` gives width, height
  and the pen trails' pixel ratio), pastes `buffer_rgba()` through
  `host.pasteImage`, and puts the dpi back. Snap!'s retina patch makes
  `canvas.width` report logical pixels and `getImageData` return device
  pixels — count pixels from the image data, not from `canvas.width`.
* Waiting for a Python run to end in a test: not "nothing is running"
  (between pressing Run and the program there is Python to load, and
  packages), but the program's own end — status `Finished`, or
  `runtime.lastError` (`runToTheEnd` in spec 87).
* The examples' colours are a validated three-colour palette
  (`#257de0`, `#f47230`, `#00b894`); what the colours say is also said
  in words (legend, console table).

