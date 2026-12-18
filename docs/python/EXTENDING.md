# Extending the Python mode, and the Snap! APIs it needs

## Adding another text language

The page talks to a language through two workers (`python/js/languages.js`):

**Language service** — messages `{id, type, …}` → `{id, ok, result|error}`:

| request | result |
|---|---|
| `{type: 'init', options}` | — |
| `{type: 'toBlocks', source, context}` | `{ok, xml, diagnostics: [{severity, message, line, column, endLine, endColumn}], scripts, blocks, opaque}` |
| `{type: 'toText', xml, context}` | source text |

`xml` is a *sprite bundle* (`<python-bundle>` with `<variables>`,
`<blocks>` (sprite-local custom block definitions), `<global-blocks>`
(helpers to install if missing) and `<scripts>`). `context` carries the
project's custom blocks (`knownBlocks`) and global variable names.

**Runtime** — see the header of `python/worker/runtime-worker.js`:
`run {files, main, context}`, `repl {line}`, `event {kind, data}`,
`eval {code, mode}`, plus streamed `stdout`/`stderr`, batched `render`
commands for `stage-renderer.js` (the command set is documented there),
`status` and synchronous `request`s (input, sensing).

A JavaScript mode could run user code in a worker with a `snap`/turtle
shim posting the same render commands; Lua via
[wasmoon](https://github.com/ceifa/wasmoon) or Fengari, Ruby via
[ruby.wasm](https://github.com/ruby/ruby.wasm). The transpiler is the
real work: write it in the language that has the best parser for the
target (we used CPython's own `ast` for Python) and reuse `mapping.py`'s
table idea.

## Extension primitives

`src/python-mode.js` registers these in `SnapExtensions.primitives`
(naming per [Extensions.md](../Extensions.md)):

| primitive | kind | notes |
|---|---|---|
| `py_exec(code)` | command | asynchronous: yields until Python finished |
| `py_eval(expression)` | reporter | lists/tuples become Snap! lists, dicts lists of pairs |
| `py_ready()` | predicate | |
| `py_files()` | reporter | names of the scene's Python files |
| `py_file(name)` | reporter | text of a Python file |

On `snap.html` the runtime starts on first use (a module worker; without
cross-origin isolation `input()` is unavailable). The *python* /
*python expression* helper blocks the translator creates for opaque code
are ordinary global custom blocks built on `py_exec` / `py_eval`.

## What we had to work around — proposed Snap! APIs

Everything above is additive: no Snap! source file was changed except one
guard in `src/accessibility.js`. These are the places where an official
hook would replace a workaround (in the spirit of
[A11Y-API-PROPOSAL.md](../A11Y-API-PROPOSAL.md)):

1. **Embedding a world in a page region.** `WorldMorph` either fills the
   window or keeps a fixed canvas size. We override `world.fillPage` to
   fill a container and drive it with a `ResizeObserver`.
   *Proposal:* `new WorldMorph(canvas, {fillElement: element})`.
2. **Keys aimed at the host page.** The accessibility layer's
   document-level keydown listener handled every key on the page.
   *Done in this fork:* `WorldMorph.a11yOwnsKeyEvent()`; plus the host may
   move `world.a11yRoot` / `world.keyboardHandler` into its own landmark
   (they are positioned in document coordinates, so any non-positioned
   parent works).
3. **Project-menu items for extensions.** `IDE_Morph.projectMenu` builds
   and pops up the menu in one function. We patch `MenuMorph.popup` for
   the duration of the call. *Proposal:* `SnapExtensions.menus.project`
   (an array of `{label, action, hint}`), mirroring
   `SnapExtensions.buttons.palette`.
4. **Extension data in projects.** We wrap `Scene.prototype.toXML` and
   `SnapSerializer.prototype.loadScene` (as the Execution Log does).
   *Proposal:* `scene.extensionData` — a map serialized as
   `<extension name="…">…</extension>` children of `<scene>`, preserved by
   Snap! even when the extension isn't loaded (today a Snap! *without*
   `src/python-mode.js`, e.g. upstream, drops our `<python>` element when
   it re-saves a project; the blocks survive, the Python text is then
   regenerated from them).
5. **Edit notifications.** `IDE_Morph.recordUnsavedChanges` is the closest
   thing to an "edited" event, but not every edit goes through it
   (`rawOpenScriptsOnlyString` doesn't), so we also poll a fingerprint.
   *Proposal:* `ide.addEditListener(fn)` firing for every change to
   scripts, custom blocks and variables, with the sprite and a reason
   (Tier 2 "observers" of the accessibility API proposal).
6. **Asynchronous extension primitives.** The accumulator +
   `pushContext('doYield')` pattern works but is undocumented.
   *Proposal:* let a primitive return a `Promise`; `Process` yields until
   it settles and reports its value or error.
7. **Replacing a sprite's program.** `applyBundle` (variables, local custom
   blocks, scripts in one go, resolving custom blocks against the live
   project) needs serializer internals (`loadBlocksModel`,
   `serializer.scene`). *Proposal:* `sprite.exportProgramXML()` /
   `sprite.importProgramXML(xml)` next to `scriptsOnlyXML` /
   `synchScriptsFrom`.
8. **Document title.** Embedding pages need `config.preserveTitle`
   (exists) — worth documenting in API.md.
9. **Service-worker caching.** The Python mode's own files (`python/`) are
   not in `sw.js`'s precache list yet, so it isn't available offline; the
   Pyodide distribution would have to be self-hosted for that, too.
