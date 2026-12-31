# The extension interface: what was used, what was missing, what is new

The Python pane is a Snap<em>!</em> extension. This document is for people
who maintain Snap<em>!</em>'s extension interface (`docs/Extensions.md`) or
want to build something similar: it lists

1. how the plug-in uses the extension interface that exists,
2. where it had to reach past it — each a candidate for a new official
   API,
3. the API this work adds (`CodePane`), and
4. what it takes to bring another language.

Everything below is exercised by the test suite; file and function names
are given so the claims can be checked.

## 1. What comes from Snap!'s extension interface

| Mechanism | Used for | Where |
| --- | --- | --- |
| A library file listed in `libraries/LIBRARIES.json` | *Libraries… → Python (side by side)* | `libraries/python.xml` |
| The autoload variable: a hidden global variable `__module__<name>__` whose value is a script URL; `IDE_Morph.prototype.autoLoadExtensions` loads it after every project or library load | loading the plug-in with the library, and again with every project that was saved with it | `__module__python__` → `libraries/python/init.js` (allowed because `libraries/` is on `SnapExtensions.urls`) |
| `SnapExtensions.scripts` | telling Snap<em>!</em> the module is in, so it is not fetched twice (`python.html` loads it with a script tag) | `init.js` |
| `SnapExtensions.primitives` | `py_exec(code, with)`, `py_eval(code, with)`, `py_print(values)`, `py_input(prompt)` behind the blocks of the *Python* palette. They wait for Python frame by frame with the usual idiom (`proc.context.accumulator`, `pushContext('doYield')`) | `library.js` |
| A grouped variadic input of a custom block (`%group%s%s`, expanding by *name* = *value* pairs) | the explicit inputs of a *python* block — *python ⟨code⟩ with ⟨n⟩ = (n)*: the only way a value of Snap<em>!</em>'s reaches Python code in a block (D15). At run time the input is a list of two-item lists | `python.xml`, `library.js` (`flatPairs`) |
| A custom palette category in a library (`<palette>`) | the *Python* category | `python.xml` |
| `SnapExtensions.buttons.palette` | the *Python code pane* button in that category | `library.js` |
| Hidden global variables | the project's own state, as JSON: `__python__` | `codepane/project.js` (`project.store`) |
| The *extension* blocks themselves | **every extension primitive is callable from Python**: `extension("txt_to_utf8(txt)", "AB")` is the block *extension [txt_to_utf8(txt)] (AB)* | `blockmap.js` (`doApplyExtension` / `reportApplyExtension`) |

So a Snap<em>!</em> extension that adds primitives is usable from Python
without doing anything, and a library of custom blocks shows up as Python
functions (`def`s in the *Global* document) by itself.

## 2. Where the interface was not enough

Nothing in `src/` was changed. Where the plug-in needed more than the
extension interface offers, it wraps a method of a prototype at load time
— always calling the original, always guarded so that Snap<em>!</em>
without the pane behaves exactly as before (`tests/specs/90-python-pane`
asserts that `snap.html` loads none of it). Each row is a place where an
official hook would be better than a wrapper.

| Need | What the plug-in does today | An API that would replace it |
| --- | --- | --- |
| Room in the world for a morph beside the IDE (D17) | wraps `IDE_Morph.prototype.setExtent` — an IDE told to take the whole world takes what the docked morph leaves — and `fixLayout`, to keep the zoom buttons the IDE puts in front of everything clear of it (`codepane/dock.js`) | `ide.dock(morph, side, size)`: docked morphs the IDE lays out itself |
| Staying in the world when the scene is switched | `IDE_Morph.prototype.switchToScene` destroys every sibling of the IDE that is not a "nag": the pane's `destroy` does nothing while it is docked (`codepane/morphs.js`) | the same registry; or a flag like `nag` that means "keep me" |
| A native text element as part of a morph (the editor, the console) | `CodePaneHoleMorph` overrides `createAccessibleElement` / `destroyAccessibleElement` to make a real, visible element its parallel element, and cuts it out under whatever Morphic draws in front (`codepane/morphs.js`) | `morph.a11yNativeElement` in `src/accessibility.js`: an element that is shown, positioned by the layer, clipped under other morphs |
| Keys typed in such an element must not be taken by the layer, and **Tab** only where the text does not want it | wraps `WorldMorph.prototype.handleA11yKeydown` (`dock.js`) | part of the same: a native element is a stop of the Tab ring that handles its own keys |
| **Enter** that closes a dialog must not press the button that gets the focus back | a `<button>` of the parallel tree that is focused during a keydown is "clicked" by the browser on the keypress that follows; the pane cancels that for its own buttons (`pane.keyUsedUp`) | `preventDefault` in the layer's own key handling when a key closed a dialog or a menu |
| "The user changed the project" | wraps `IDE_Morph.prototype.recordUnsavedChanges` (`project.js`) | `ide.onEdit(callback)` |
| "Another sprite is being edited" | wraps `IDE_Morph.prototype.selectSprite` | an event |
| "Another project was opened" | wraps `IDE_Morph.prototype.switchToScene` and compares the identity of `ide.globalVariables` (`project.js`); `autoLoadExtensions` | `SnapExtensions.onProjectOpened` |
| A file of a kind Snap<em>!</em> does not know was dropped | wraps `IDE_Morph.prototype.droppedText` | `SnapExtensions.fileHandlers` keyed by extension |
| An entry in the settings menu | wraps `IDE_Morph.prototype.projectSettingsMenu` (`python.js`) | `SnapExtensions.menus` covers slot menus only; a hook for IDE menus |
| The green flag and the stop sign | wraps `IDE_Morph.prototype.runScripts` and `stopAllScripts` (`python.js`, `bridge.js`) | `ide.onGreenFlag(handler)` where a handler may take the event over; `ide.onStop` |
| Hearing Snap<em>!</em>'s events (keys, clicks, messages, clones) and keeping hat blocks quiet while another engine runs | wraps `allHatBlocksFor`, `allHatBlocksForKey`, `allHatBlocksForInteraction`, `allGenericHatBlocks`, `receiveUserInteraction`, `StageMorph.prototype.fireKeyEvent`, `SpriteMorph.prototype.clonify`; uses `stage.messageCallbacks['']` (`bridge.js`) | an event tap: `stage.addEventListener(kind, callback)` and a way to suspend hat blocks |
| Knowing that a question is being asked on the stage, and when it was answered; giving the answer field an accessible name | wraps `Process.prototype.doAsk` and `StagePrompterMorph.prototype.init` (`bridge.js`: `putUp`, `tagPrompter`) — Python's `input()` *is* the ask block (D16), its question and answer are logged in the console, and the field is a named text box in the parallel DOM | `stage.onQuestion(callback)` / `onAnswer`. (The other half of what was proposed here is there since 2026-12-31: `src/stage-accessibility.js` names the answer field of every *ask* and announces the question; the extension gives the same names and hands a question without words to `StageMorph.prototype.a11yAskOpened`) |
| Calling any primitive from outside a script | a stand-in `Process` for synchronous primitives, a real process for the rest (`bridge.call`, `bridge.viaProcess`) | `sprite.callBlock(selector, args)` returning a value or a promise |
| Building blocks from text | `SnapSerializer.loadScript` with `serializer.scene` pointed at the live stage (`apply.js`) | `sprite.scriptFromXML(xml)` |
| Changing a custom block's definition and having every instance follow | sets `spec`, `declarations`, `type`, `body` on the definition and calls `refresh()` on each instance, as `BlockEditorMorph.updateDefinition` does (`apply.js`) | `ide.updateBlockDefinition(definition, changes)` |
| Knowing which block has the keyboard focus or the mouse | wraps `IDE_Morph.prototype.scriptsSetCurrent`, `ScriptFocusMorph.prototype.fixLayout`; adds `BlockMorph.prototype.mouseEnter / mouseLeave` (`highlight.js`) | a "current block changed" event |
| Outlining a block without starting it | a `BlockHighlightMorph` of its own, marked so that it never replaces the glow of a running script (`highlight.js`) | `block.outline(color)` |
| A view without the blocks | `IDE_Morph.prototype.toggleAppMode` | (fine as it is) |
| Knowing where a project comes from — made here, or opened (D19) | wraps `IDE_Morph.prototype.init`, `newProject`, `openProject`, `openProjectString`, `rawOpenProjectString`, the four `rawOpen…String` imports and `SnapSerializer.prototype.serialize`, from the first moment (`init.js`, "whose project is it?") | `scene.origin` set by Snap<em>!</em> itself (`'new'`, `'file'`, `'cloud'`, `'url'` …), kept through its own re-opens, and an `onImport` event. Any extension that can do more than blocks can needs it — and so does the *JavaScript extensions* setting, which today is all or nothing |
| Asking the user Yes or No and hearing a "No" | `IDE_Morph.prototype.confirm` only calls back on "Yes": a `DialogBoxMorph` whose `destroy` reports the "No" (`trust.js`, as `pane.askText` does) | `ide.confirm(message, title, yes, no)` |
| Drawing a bitmap onto the stage (a Matplotlib figure) | writes into `stage.penTrails()` and resets `cachedPenTrailsMorph` (`bridge.js`, `pasteImage`) | `stage.pasteImage(imageData)` — what *paste on* does for a costume, for pixels |

## 3. What is new: `CodePane`

`libraries/codepane/` is language-neutral. It knows nothing about Python;
`libraries/python/` is one client of it, `libraries/codepane/lisp.js`
another. The files, in load order:

`dock.js` — `CodePane.dock`
: Docks a morph beside (or below) the IDE inside Snap<em>!</em>'s world
  and gives the IDE the rest: `open(morph, {world, ide, side, size})`,
  `close()`, `resize(size)`, `setSide('right' | 'bottom')`,
  `maximize(bool)`, `rects()` (where the IDE and the pane are),
  `layout()`. Knows which elements of the page belong to the docked morph
  (`contains(node)`, `holeOf(node)`) and where **Tab** goes from them
  (`tabFrom(morph, backwards)`).

`morphs.js` — `CodePane.morphs`
: What the pane is made of, all of it Snap<em>!</em>'s widgets or
  subclasses of them (D17): `CodePaneMorph` (the pane), `CodePaneBarMorph`
  and `CodePaneButtonMorph` (the toolbar; a button can be a toggle or open
  a `MenuMorph`), `CodePaneTabsMorph` / `CodePaneTabMorph` (`TabMorph`s),
  `CodePaneHandleMorph` (a separator that is dragged or moved with the
  arrow keys), `CodePaneStatusMorph`, and `CodePaneHoleMorph` — the place
  of a native text element. `CodePane.theme()` answers the colours, taken
  from the IDE's theme.

`languages.js` — `CodePane.languages`
: The registry: `register(language)`, `get(id)`, `list()`, `current()`,
  `setCurrent(id)`, `forFileName(name)`, `supports(feature)`,
  `onChange(callback)`.

`editor.js`, `monaco.js` — `CodePane.editor`
: An editor is anything with `getValue`, `setValue`, `onChange`,
  `onCursor`, `getCursor`, `setCursor`, `focus`, `hasFocus`, `setLabel`,
  `setLanguage`, `setReadOnly`, `setTheme`, `setMarkers`, `highlight`,
  `layout`, `dispose`. Two exist: Monaco (loaded lazily from a pinned
  URL) and a plain text area; `CodePane.editor.register` takes more.

`pane.js` — `CodePane.pane`
: The pane's state and its interface; it builds the native texts and the
  morph that shows them (`pane.morph`; `pane.built` says whether that has
  happened, `pane.element` is the pane's element in the page while it is
  open). Toolbar (`addButton(spec)`, `addMenu(spec)`, `setButtonEnabled /
  Visible / Pressed / Label`), document tabs (`setDocuments`, `activate`,
  `setText`, `setMarkers`), status line (`setStatus`, `statusText`,
  `announce`), console (`print`, `println`, `echo`, `clearConsole`,
  `setPrompt`, `setPromptLabel`), questions to the user in Snap<em>!</em>'s
  own dialogs (`askText(title, value)` answers a promise; `showHelp()`),
  files (`chooseFiles`, `download`), views (`open`, `close`,
  `setView('split' | 'code')`, `setSide`). Events with
  `pane.on(name, callback)`: `open`, `close`, `view`, `side`, `activate`,
  `edit`, `cursor`, `run`, `stop`, `input`, `drop`, `built`, `runstate`.

  A button is described, not built: `{id, label, icon, hint, action,
  toggle, primary, end, before}`; a menu button adds `items`, a function
  that answers `[{id, label, action, checked, disabled}]` (`null` for a
  line) each time the menu is opened. The pane draws the button, gives it
  its place in the Tab ring and its element (`#cp-<id>`, a menu item
  `#cp-menu-<id>-<item>`), and leaves an item that is `disabled` out of
  the menu, as Snap<em>!</em>'s own menus do.

`project.js` — `CodePane.project`
: Keeps the documents and the Snap<em>!</em> project in step: one document
  per sprite, the stage and the project; files; when to generate and when
  to parse; what to keep with the project. `project.store` reads and
  writes the hidden state variable (`get`, `set`); `addFile`,
  `removeFile`, `openInto`, `saveDocument`; `run`, `stop`,
  `consoleInput`.

### The language interface

A language is an object. Only `id` and `name` are required; the pane makes
of a language what it can do.

```js
CodePane.languages.register({
    id: 'python',
    name: 'Python',
    fileExtensions: ['.py'],
    editorLanguage: 'python',       // the editor's syntax colouring
    hasGlobalScope: true,           // false: no document for the project
    prompt: '>>> ',
    continuationPrompt: '... ',

    // blocks -> text. target: a sprite, the stage, or null (the project).
    // options.canonical: ignore whatever was typed (a fingerprint)
    generate(target, ide, options) {
        return {text, map: [{from, to, block}], items: [...]};
    },

    // text -> blocks: a promise for {ok, errors, status, apply(), map}
    parse(text, target, ide) {},

    // tie text that came back with a project to its blocks again,
    // changing nothing: a promise for {adopted, total}
    adopt(text, target, ide) {},
    isReady() {},                   // can text be read without a wait?

    run(ide) {}, stop(ide) {}, isRunning() {},

    // the console: a promise for {incomplete: true} or {}
    evaluate(source, ide, echo) {},

    // example projects the language comes with, for the File menu:
    // [{id, name, hint}] - and opening one, by its id
    examples() {}, openExample(id) {},

    activate(ide) {}                // the pane is shown with this language
});
```

| The language has … | … and the pane has |
| --- | --- |
| `generate` only | a read-only, live view of the blocks as text |
| + `parse` | editable documents; blocks follow the text |
| + `adopt` | typed text kept with the project and recognized again |
| `run` / `stop` | the Run and Stop buttons, Ctrl+Enter, Ctrl+. |
| `evaluate` | a working console |
| `examples` and `openExample` | *Example: …* items at the end of the *File* menu |
| a second registered language | a *Language* menu in the toolbar |

## 4. Bringing another language

`libraries/codepane/lisp.js` is the worked example: Snap<em>!</em>'s own
Lisp notation (`docs/Syntax.md`) as a second language of the pane, in one
file of about 250 lines — text next to the blocks, typing that becomes
blocks, a console, Run and Stop — using nothing but the registry.
`tests/specs/89-codepane-languages.spec.js` runs it next to Python and
checks that neither touches the other's text.

For a language with a runtime of its own — JavaScript, Lua, Ruby — the
pieces are the same as Python's, and the Python plug-in shows one way to
build each:

| Piece | Python's | For another language |
| --- | --- | --- |
| The mapping blocks ⇄ text | `blockmap.js` (names of blocks, kinds of slots — reusable), `generate.js`, `parse.js` | the block map can be shared; generator and parser are the language's |
| A parser | CPython's own `ast`, inside the runtime | whatever the language offers; a syntax tree with source positions is all `parse.js`-like code needs |
| The runtime | Pyodide (CPython on WebAssembly), fetched lazily from a pinned URL | **JavaScript**: none needed — run generated functions; `async` functions give the suspension points for free. **Lua**: a WebAssembly build (e.g. wasmoon); coroutines map directly onto the scheduler's threads. **Ruby**: ruby.wasm; needs stack switching like Python |
| Scripts side by side | `scheduler.js`: green threads on JSPI stacks, time slices, one loop round per frame | the scheduler's frame logic is not Python-specific; what differs is how a script is suspended |
| Calling Snap<em>!</em> | `bridge.js` (`call`, `fire`, value conversion) and a generated function per block (`snap.py`) | `bridge.call(selector, args)` can be called from any language; only value conversion is per language |
| Code that has no blocks | the blocks of `python.xml` and their primitives | the same pattern: one command and one reporter block holding source text |

What a language does **not** have to care about: the panel, focus and
keyboard handling, accessibility of the pane, documents and tabs, files,
the console's mechanics, saving with the project.

## 5. Configuration

`window.SnapPythonConfig`, set before `libraries/python/init.js` loads
(see `python.html`):

| Key | Default | Meaning |
| --- | --- | --- |
| `view` | `'split'` | `'split'`, `'code'`, or `'none'` (load, but stay closed) |
| `editor` | `'monaco'` | or `'textarea'` |
| `pyodideURL`, `monacoURL` | `libraries/python/vendor/pyodide/`, `…/vendor/monaco/vs` | where the two components are **on this site** — installed by `npm ci` in `libraries/python`; a deployment may keep them elsewhere on its own server. There is no CDN fallback |
| `manifestURL` | `libraries/python/vendor/manifest.json` | what was installed (used to say which Python package is missing) |
| `preload` | `true` | fetch Python in the background when the pane opens |
| `flag` | `'auto'` | what the green flag runs: `'python'`, `'blocks'`, or by view |
| `forceBlocking` | `false` | never suspend Python (as in a browser without JSPI) |

| `example` | — | the id of an example to open when the page has loaded (`'weather'`) |

`python.html` reads only `view`, `editor` and `example` from its URL —
enumerated values and an id that is looked up in the list of examples
shipped with the extension, never anything that decides where code is
loaded from.

## 6. Examples, and whose project it is

```js
SnapPython.examples.load()        // a promise for [{id, name, hint}]
SnapPython.examples.open(id)      // a promise: true once it is open

SnapPython.trust.isTrusted()      // may the open project's Python run?
SnapPython.trust.ensure(anew)     // a promise for true / false; asks
SnapPython.trust.allow(ide)       // the open project is the user's own
SnapPython.trust.revoke(ide)
```

An example is a Snap<em>!</em> project file in
`libraries/python/examples/`, listed in `index.json` there and built from
the text sources in `src/` by `npm run examples:build` (in `tests/`).
Adding one is adding a folder of sources and building.

A page that opens projects it vouches for — a course that links to its
own projects — may call `SnapPython.trust.allow()` after opening one, as
`examples.js` does. That is the page's own script deciding; nothing a
project or a link contains can call it. See D19 for what the question
protects and what it does not.

## 7. Serving it

`node libraries/python/tools/site.js <folder>` (after `npm ci` in
`libraries/python`) puts together what a static web server needs — and
nothing else — with every address relative. The folder gets an
`index.html` of its own that leads to `snap.html`, or with `--start
python.html` to the Python page (the repository's own index leads to
`tests.html`, the launcher of the fork's tests, which is not part of a
copy); Snap<em>!</em>'s usage counter is taken out of the pages unless
`--keep-analytics` is given.
