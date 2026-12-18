# Extension interface: what is used, what is missing, adding a language

One goal of the prototype was to learn how far Snap<em>!</em>'s existing
extension and embedding interfaces carry something like this. This page
is the answer.

## What `python.html` uses as-is

| Interface | Used for |
|---|---|
| Embedding (`new WorldMorph(canvas, false)`, `new IDE_Morph()`), as in `pyret/inline.html` | Snap<em>!</em> inside a page that has other content |
| `SnapExtensions.primitives` (`docs/Extensions.md`) | `py_run(code)` and `py_eval(code)`, called by the *Python* blocks |
| `IDE_Morph.getProjectXML` / `loadProjectXML`, `stop`, `getProjectName` (`docs/API.md`) | tests, stopping, the page title |
| `SpriteMorph.scriptsOnlyXML` / `synchScriptsFrom` (the API's `getSpriteScriptsXML` / `loadSpriteScriptsXML`) | reading and replacing a sprite's scripts |
| `SnapSerializer.loadBlocks` and block library XML | creating custom block definitions |
| `ide.version` ("so my observer can react") | noticing edits |
| Hidden variables (`<variable hidden="true">`) | storing the files in the project |
| `ThreadManager.startProcess` with a callback and a variable frame | running a block for Python |
| `#open:`, `#present:`, `#run:` URLs | unchanged |

No file in `src/` was modified.

## Where it had to reach into internals

Each of these works today, but relies on something that is not a
documented interface. They are listed as proposals, smallest first.

### 1. Scope the accessibility key handler to the world

`src/accessibility.js` registers its `keydown` listener on `document`
and acts on every key, wherever it was typed. Embedded in a page with
other controls, {kbd}`Tab`, {kbd}`Enter` and {kbd}`Space` typed in a text
editor would also operate the focused morph. `app.scopeSnapKeys()`
replaces the listener with one that checks the event target.

**Proposal:** `handleA11yKeydown` returns early unless the event target is
the canvas, the keyboard handler or inside the overlay root. Similarly the
canvas should not be a tab stop (`tabindex="0"`) while it is
`aria-hidden`.

### 2. Let the host own the canvas size

With `fillPage` off, nothing resizes the world. `app.fitWorld()`
re-implements the second half of `WorldMorph.fillPage` and then moves the
accessibility overlay and the keyboard textarea, which Snap<em>!</em>
appends to `<body>`, into the host's landmark.

**Proposal:** `world.resizeTo(width, height)` (canvas, extent,
`reactToWorldResize`, overlay); and an option for the parent element of
the overlay and the keyboard handler.

### 3. Embedding options without a forced new project

Passing *any* configuration to `IDE_Morph` makes `applyConfigurations`
build a new project, which also clears the URL hash — so an embedder that
wants `noDevWarning` loses `#open:`. The page therefore passes no
configuration at all and sets `config.preserveTitle` afterwards.

**Proposal:** separate "appearance" options from the ones that imply a
fresh project.

### 4. A change notification

Polling `ide.version` works and is cheap, but it cannot say *what*
changed, and a project switch has to be detected by comparing
`ide.scene`.

**Proposal:** `ide.onChange(callback)` with the arguments
`recordUnsavedChanges` already receives (sprite name, details), plus a
`'project'` event.

### 5. Replace a sprite's program in one call

Rebuilding a sprite from text takes three steps with private knowledge in
between: load definitions and install them the way
`rawOpenBlocksString(…, silently)` does, delete definitions that are gone
(`deleteAllBlockInstances`), then `synchScriptsFrom` — after setting
`serializer.scene` so that custom blocks resolve
(cf. `loadScriptModel`).

**Proposal:** `ide.loadSpriteScriptsXML(xml, spriteName)` accepting a
`<blocks>` section alongside the scripts, replacing rather than merging.
(As it stands the documented `loadSpriteScriptsXML` ignores its sprite
argument: `this.spriteNamed(name)` refers to an undefined `name`.)

### 6. Run one block and get the result

`bridge.runBlock` builds a block, replaces its inputs with variable
getters, starts a process and overrides `handleError` on the instance to
catch errors instead of showing a bubble.

**Proposal:** `ide.evaluateBlock(selector, args, spriteName, onDone,
onError)`.

### 7. Suspend hat blocks

While a Python program handles keys and clicks, the equivalent hat blocks
must stay quiet. The bridge wraps `StageMorph.prototype.fireKeyEvent` and
`SpriteMorph.prototype.receiveUserInteraction`.

**Proposal:** a per-stage event filter:
`stage.eventFilter = (kind, argument, sprite) => boolean`.

### 8. A place for extensions to keep project data

A hidden variable does the job and survives stock Snap<em>!</em>. A
named, documented key/value store in the project
(`<extension-data name="python">…`) would be cleaner and could be kept out
of "unused variables" tooling.

### 9. The caller's variables in an extension primitive

The *Python* blocks are custom blocks whose body calls the primitive. To
share the variables visible where the block is *used*, the primitive looks
up `Symbol.for('caller')` in the process's variable frame — the same
mechanism Snap<em>!</em> uses for *this [caller]*.

**Proposal:** document it, or pass the calling context to extension
primitives.

## Self-hosting Pyodide and Monaco

Define `window.SnapPythonConfig` before `python/config.js` loads:

```html
<script>
    window.SnapPythonConfig = {
        pyodideURL: '/vendor/pyodide/',                 // has pyodide.mjs
        monacoURL: '/vendor/monaco-editor/min/vs'       // has loader.js
    };
</script>
```

Both directories are what the `pyodide` and `monaco-editor` npm packages
contain; the test suite points them at `tests/node_modules`.

Other options: `view` (`'split'`, `'python'`, `'blocks'`), `syncDelay`
(ms before a text edit is translated), `remember` (keep the view and pane
sizes in `localStorage`).

## Adding a language

The shell knows nothing about Python. A language is one call:

```js
SnapText.registerLanguage({
    id: 'lua',
    name: 'Lua',
    extensions: ['.lua'],
    editorLanguage: 'lua',          // Monaco language id
    comment: '--',
    starter: '',

    // an object with the methods of python/runtime.js
    createRuntime: host => new LuaRuntime(host),

    // optional: without it, files are plain text that can be run
    translator: {
        fromBlocks: (model, options) => source,
        toBlocks: (source, runtime, options) =>
            Promise.resolve({model} /* or {error} */)
    }
});
```

**Runtime.** `start()`, `run(files, options)`, `stop()`, `repl(line)`,
`parse(source)`, `evaluate(code, mode, sprite, variables)`,
`sendEvent(event, payload)`, `isBusy()`, and a `state`. It reports through
the `host` callbacks: `onOutput`, `onState`, `onError`, `onRequest` (a
blocking question to the page), `onOps` (stage operations) and
`onSubscribe`. `bridge.js` is language-neutral: any runtime that emits
the same operations drives the stage.

**Translator.** The *model* is Snap<em>!</em>'s own XML:

```js
{
    scriptsXML: '<scripts>…</scripts>',
    definitions: [{spec, type, category, scope, xml}],
    variables: [{name, value}]
}
```

so a translator never touches Morphic. `translate/mapping.js` is
reusable as it is — the table of selectors and slot kinds is not specific
to Python, only its first column is.

Candidates that run client-side: JavaScript (a sandboxed worker), Lua
(wasmoon), Ruby (ruby.wasm). What a second language would force is the
one Python-specific thing left in the shell: `app.start()` takes the
*first* registered language; a project with files of several languages
needs a runtime per language.
