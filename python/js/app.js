/*
    app.js — the Snap! ⇄ Python page controller (python.html)

    Wires together:
      * the embedded Snap! IDE                       (snap-bridge.js)
      * the Python editor                            (editor.js)
      * the language service worker: text ⇄ blocks   (language-client.js)
      * the runtime worker: run, REPL, input()       (runtime-client.js)
      * the stage renderer for turtle / snap module  (stage-renderer.js)
      * the console                                  (console.js)

    Files: every sprite (and the stage) has a module, "<SpriteName>.py",
    which is kept in sync with its blocks; other modules ("helpers.py")
    are plain Python files of the project. All of them are stored in the
    project XML by src/python-mode.js.
*/

/* global SnapPython, IDE_Morph, SpriteMorph, StageMorph, Process, List,
   localize */

import {embedSnap, whenReady, readBundle, applyBundle, fingerprint,
    translationContext, moduleName, spriteState, stageInfo, spriteByName,
    allSprites} from './snap-bridge.js';
import {createEditor, matches} from './editor.js';
import {LanguageClient} from './language-client.js';
import {RuntimeClient} from './runtime-client.js';
import {StageRenderer, css2rgba} from './stage-renderer.js';
import {PythonConsole} from './console.js';
import {LANGUAGES} from './languages.js';

const VERSION = '2026-12-18';
const TEXT_SYNC_DELAY = 700;
const BLOCK_SYNC_DELAY = 400;
const $ = id => document.getElementById(id);

const DEFAULT_SOURCE = `from snap import *

@when_flag_clicked
def on_green_flag():
    pen_down()
    for _ in range(4):
        move(100)
        turn_right(90)
`;

/**
 * Self-hosted copies of Pyodide and Monaco in python/vendor/ (made by
 * python/tools/vendor.sh) are used instead of the CDN when present.
 * Answers absolute URLs (workers resolve relative ones differently).
 */
async function localVendor () {
    const found = {},
        probe = async (key, path, file) => {
            const url = new URL(path, location.href).href;
            try {
                const response = await fetch(url + file, {method: 'HEAD'});
                if (response.ok) {found[key] = url; }
            } catch (error) {
                // not there: use the CDN
            }
        };
    await Promise.all([
        probe('pyodide', 'python/vendor/pyodide/', 'pyodide.mjs'),
        probe('monaco', 'python/vendor/monaco/min/', 'vs/loader.js')
    ]);
    return found;
}

class PythonMode {

    constructor () {
        this.language = LANGUAGES.python;
        this.files = new Map(); // name -> {name, text, sprite, hash, dirty}
        this.current = null; // file name in the editor
        this.autoSync = true;
        this.textDirty = false; // editor changed since the last good sync
        this.applied = new Map(); // sprite name -> fingerprint we produced
        this.previousValues = new Map(); // sprite name -> var values
        this.suspendBlockEvents = 0;
        this.textTimer = null;
        this.blockTimer = null;
        this.syncing = Promise.resolve();
        this.pythonBroadcasts = new Set();
        window.pythonMode = this; // for tests and the curious
    }

    // -- startup ---------------------------------------------------------------

    async start () {
        const {ide, world} = embedSnap($('snap-container'),
            {preserveTitle: true}, $('blocks-region'));
        this.ide = ide;
        this.world = world;
        this.announce('Loading Snap!…');
        await whenReady(ide);
        this.hookSnap();

        this.console = new PythonConsole({
            output: $('output'),
            form: $('repl-form'),
            input: $('repl-input'),
            prompt: $('repl-prompt'),
            onLine: line => this.replLine(line),
            announce: text => this.announce(text)
        });
        this.renderer = new StageRenderer(ide, {
            onEvent: (kind, data) => this.runtime.event(kind, data),
            onBroadcast: (message, wait) => this.broadcastToSnap(message, wait)
        });

        const workerBase = 'python/worker/';
        const pyodide = {version: VERSION},
            vendor = await localVendor(),
            pyodideURL = new URLSearchParams(location.search).get('pyodide');
        if (pyodideURL) {
            pyodide.indexURL = new URL(pyodideURL, location.href).href;
        } else if (vendor.pyodide) {
            pyodide.indexURL = vendor.pyodide;
        }
        this.languageService = new LanguageClient({
            workerURL: workerBase + this.language.languageWorker +
                '?version=' + VERSION,
            pyodide
        });
        this.runtime = new RuntimeClient({
            workerURL: workerBase + this.language.runtimeWorker +
                '?version=' + VERSION,
            pyodide
        });
        this.wireRuntime();
        SnapPython.runtimeProvider = () => this.runtime;

        this.editor = await createEditor($('editor'), {
            monacoBase: vendor.monaco,
            value: '',
            label: 'Python code',
            describedBy: 'problems'
        });
        this.editor.onChange(() => this.textChanged());
        this.bindEditorKeys();
        this.bindUI();

        this.loadFilesFromScene();
        this.announce('Starting Python (the first start downloads about ' +
            '10 MB)…');
        this.runtime.start().catch(error => this.fatal(error));
        try {
            await this.languageService.start();
        } catch (error) {
            this.fatal(error);
            return;
        }
        // safety net for edits that bypass recordUnsavedChanges (e.g.
        // importing scripts): compare the current sprite's fingerprint
        setInterval(() => {
            if (this.autoSync && !this.textDirty && !this.blockTimer &&
                    document.visibilityState === 'visible') {
                this.maybeSyncBlocksToText();
            }
        }, 2000);
        document.body.dataset.ready = 'true';
        await this.openSpriteModule(ide.currentSprite, {announce: false});
        this.announce('Ready. Python ' + (this.languageService.pythonVersion ||
            '') + ' · editor: ' + this.editor.kind + '.');
    }

    fatal (error) {
        this.announce('Python could not be started: ' + error.message, true);
        $('runtime-state-text').textContent = 'unavailable';
    }

    // -- Snap! hooks -------------------------------------------------------

    hookSnap () {
        const mode = this,
            ide = this.ide,
            origRecord = IDE_Morph.prototype.recordUnsavedChanges,
            origSelect = IDE_Morph.prototype.selectSprite,
            origSwitchScene = IDE_Morph.prototype.switchToScene,
            origFireKey = StageMorph.prototype.fireKeyEvent,
            origInteraction = SpriteMorph.prototype.receiveUserInteraction,
            origStageInteraction = StageMorph.prototype.receiveUserInteraction,
            origLog = Process.prototype.log,
            origSetName = IDE_Morph.prototype.setProjectName;

        IDE_Morph.prototype.setProjectName = function () {
            const result = origSetName.apply(this, arguments);
            if (this === ide) {mode.updateTitle(); }
            return result;
        };
        IDE_Morph.prototype.recordUnsavedChanges = function (spriteName) {
            const result = origRecord.apply(this, arguments);
            if (this === ide && !mode.suspendBlockEvents) {
                mode.blocksChanged(spriteName);
            }
            return result;
        };
        IDE_Morph.prototype.selectSprite = function (sprite) {
            const result = origSelect.apply(this, arguments);
            if (this === ide && mode.editor) {
                mode.openSpriteModule(sprite);
            }
            return result;
        };
        IDE_Morph.prototype.switchToScene = function () {
            const result = origSwitchScene.apply(this, arguments);
            if (this === ide && mode.editor) {
                mode.loadFilesFromScene();
                mode.openSpriteModule(this.currentSprite, {force: true});
            }
            return result;
        };
        // keys and clicks reach a listening Python program
        StageMorph.prototype.fireKeyEvent = function (key) {
            const result = origFireKey.apply(this, arguments);
            mode.runtime && mode.runtime.event('key', {key: key.toLowerCase()});
            return result;
        };
        SpriteMorph.prototype.receiveUserInteraction = function (event) {
            const result = origInteraction.apply(this, arguments);
            if (event === 'clicked' && mode.renderer) {
                const id = this.pythonTurtleId ||
                    (this === mode.renderer.defaultSprite ? 'default' : null);
                if (id) {
                    mode.runtime.event('click', Object.assign({
                        sprite: id === 'default',
                        turtle: id
                    }, mode.stagePointer()));
                }
            }
            return result;
        };
        StageMorph.prototype.receiveUserInteraction = function (event) {
            const result = origStageInteraction.apply(this, arguments);
            if (event === 'clicked' && mode.runtime) {
                mode.runtime.event('click', mode.stagePointer());
            }
            return result;
        };
        // Snap!'s "console log" block prints into the Python console
        Process.prototype.log = function (data) {
            const items = data && data.itemsArray ? data.itemsArray() : [data];
            if (mode.console) {
                mode.console.write(items.map(each =>
                    each && each.itemsArray ? '[' + each.itemsArray().join(
                        ', ') + ']' : String(each)).join(' ') + '\n');
            }
            return origLog.apply(this, arguments);
        };
        // Snap! broadcasts reach Python's @when_i_receive handlers
        ide.addMessageListenerForAll(message => {
            if (this.pythonBroadcasts.has(message)) {
                this.pythonBroadcasts.delete(message);
                return;
            }
            this.runtime && this.runtime.event('message', {message});
        });
    }

    stagePointer () {
        const stage = this.ide.stage,
            hand = this.world.hand.position(),
            center = stage.center();
        return {
            x: Math.round((hand.x - center.x) / stage.scale),
            y: Math.round((center.y - hand.y) / stage.scale)
        };
    }

    broadcastToSnap (message, wait) {
        this.pythonBroadcasts.add(message);
        this.ide.broadcast(message);
    }

    // -- files -----------------------------------------------------------------

    updateTitle () {
        const name = this.ide.getProjectName();
        document.title = (name ? name + ' – ' : '') +
            'Snap! Python mode (prototype)';
    }

    loadFilesFromScene () {
        const scene = this.ide.scene;
        this.updateTitle();
        this.files = new Map();
        this.applied = new Map();
        SnapPython.filesOf(scene).forEach(file => {
            this.files.set(file.name, Object.assign({}, file));
        });
        this.renderFileTabs();
    }

    persistFiles () {
        const list = Array.from(this.files.values()).map(file => ({
            name: file.name,
            text: file.text,
            sprite: file.sprite || null,
            hash: file.hash || null
        }));
        SnapPython.setFiles(this.ide.scene, list);
    }

    spriteFile (sprite) {
        const name = moduleName(sprite);
        let file = this.files.get(name);
        if (!file) {
            file = {name, text: null, sprite: sprite.name, hash: null};
            this.files.set(name, file);
            this.renderFileTabs();
        }
        return file;
    }

    async openSpriteModule (sprite, options = {}) {
        if (!sprite) {return; }
        const file = this.spriteFile(sprite),
            fp = fingerprint(this.ide, sprite);
        if (file.text === null || file.hash !== fp) {
            // no text yet, or the blocks were edited elsewhere since
            const hasBlocks = sprite.scripts.children.length > 0 ||
                sprite.customBlocks.length > 0;
            if (!hasBlocks && file.text === null && sprite === this.ide
                    .sprites.at(1) && !this.ide.getProjectName()) {
                file.text = DEFAULT_SOURCE;
                file.hash = null;
                this.showFile(file.name);
                await this.syncTextToBlocks({announce: false, force: true});
            } else {
                file.text = await this.blocksToText(sprite);
                file.hash = fp;
                this.applied.set(sprite.name, fp);
                this.showFile(file.name);
            }
        } else {
            this.applied.set(sprite.name, fp);
            this.showFile(file.name);
        }
        this.persistFiles();
        if (options.announce !== false) {
            this.announce('Editing ' + file.name);
        }
    }

    showFile (name) {
        const file = this.files.get(name);
        if (!file) {return; }
        if (this.current && this.current !== name) {
            this.flushTextSync();
        }
        this.current = name;
        this.textDirty = false;
        this.editor.setValue(file.text || '');
        this.editor.setLabel('Python code: ' + name);
        this.editor.setDiagnostics([]);
        this.showProblems([]);
        $('editor-file-name').textContent = name;
        this.renderFileTabs();
    }

    currentFile () {
        return this.files.get(this.current);
    }

    currentSprite () {
        const file = this.currentFile();
        if (file && file.sprite) {
            return spriteByName(this.ide, file.sprite);
        }
        return null;
    }

    renderFileTabs () {
        const list = $('file-tabs'),
            names = Array.from(this.files.keys()).sort((a, b) => {
                const fa = this.files.get(a), fb = this.files.get(b);
                return (fa.sprite ? 0 : 1) - (fb.sprite ? 0 : 1) ||
                    a.localeCompare(b);
            });
        list.textContent = '';
        names.forEach(name => {
            const file = this.files.get(name),
                tab = document.createElement('button');
            tab.type = 'button';
            tab.setAttribute('role', 'tab');
            tab.id = 'file-tab-' + name.replace(/[^\w-]/g, '_');
            tab.setAttribute('aria-selected', String(name === this.current));
            tab.setAttribute('aria-controls', 'editor');
            tab.tabIndex = name === this.current ? 0 : -1;
            tab.dataset.file = name;
            tab.textContent = name;
            const kind = document.createElement('span');
            kind.className = 'kind';
            kind.textContent = file.sprite ?
                (file.sprite === this.ide.stage.name ? 'stage module' :
                    'sprite module, synced with blocks') :
                'module';
            tab.appendChild(kind);
            tab.addEventListener('click', () => this.selectFile(name));
            list.appendChild(tab);
        });
    }

    selectFile (name) {
        const file = this.files.get(name);
        if (!file) {return; }
        if (file.sprite) {
            const sprite = spriteByName(this.ide, file.sprite);
            if (sprite && sprite !== this.ide.currentSprite) {
                this.ide.selectSprite(sprite); // opens the module, too
                return;
            }
            if (sprite) {
                this.openSpriteModule(sprite);
                return;
            }
        }
        this.showFile(name);
        this.announce('Editing ' + name);
    }

    tabKeydown (event) {
        const tabs = Array.from($('file-tabs').querySelectorAll('[role=tab]')),
            index = tabs.indexOf(document.activeElement);
        if (index < 0) {return; }
        let next = null;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
            next = tabs[(index + 1) % tabs.length];
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
            next = tabs[(index - 1 + tabs.length) % tabs.length];
        } else if (event.key === 'Home') {
            next = tabs[0];
        } else if (event.key === 'End') {
            next = tabs[tabs.length - 1];
        }
        if (next) {
            event.preventDefault();
            next.focus();
            this.selectFile(next.dataset.file);
            setTimeout(() => {
                const again = $('file-tabs').querySelector(
                    `[data-file="${CSS.escape(next.dataset.file)}"]`);
                if (again) {again.focus(); }
            }, 50);
        }
    }

    addModule (name, text = '') {
        if (!name.endsWith('.py')) {name += '.py'; }
        const spriteMatch = allSprites(this.ide).find(s =>
            moduleName(s) === name);
        if (spriteMatch) {
            const file = this.spriteFile(spriteMatch);
            file.text = text;
            file.hash = null;
            if (this.ide.currentSprite !== spriteMatch) {
                this.ide.selectSprite(spriteMatch);
            }
            this.showFile(name);
            this.textDirty = true;
            return this.syncTextToBlocks();
        }
        this.files.set(name, {name, text, sprite: null, hash: null});
        this.persistFiles();
        this.showFile(name);
        return Promise.resolve();
    }

    async openFiles (fileList) {
        const files = Array.from(fileList).filter(f =>
            /\.py$/i.test(f.name));
        if (!files.length) {
            this.announce('No .py files were selected.', true);
            return;
        }
        for (const file of files) {
            const text = await file.text(),
                path = file.webkitRelativePath ?
                    file.webkitRelativePath.split('/').slice(1).join('/') :
                    file.name;
            await this.addModule(path || file.name, text);
        }
        this.announce('Opened ' + files.map(f => f.name).join(', '));
    }

    saveCurrentFile () {
        const file = this.currentFile();
        if (!file) {return; }
        const blob = new Blob([this.editor.getValue()],
                {type: 'text/x-python'}),
            link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = file.name.split('/').pop();
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        this.announce('Downloaded ' + link.download);
    }

    // -- sync: text → blocks ---------------------------------------------------

    textChanged () {
        const file = this.currentFile();
        if (!file) {return; }
        file.text = this.editor.getValue();
        this.textDirty = true;
        this.persistFiles();
        clearTimeout(this.textTimer);
        if (this.autoSync && file.sprite) {
            this.textTimer = setTimeout(() => this.syncTextToBlocks(),
                TEXT_SYNC_DELAY);
        } else if (!file.sprite) {
            this.textTimer = setTimeout(() => this.checkSyntax(),
                TEXT_SYNC_DELAY);
        }
    }

    flushTextSync () {
        if (this.textTimer) {
            clearTimeout(this.textTimer);
            this.textTimer = null;
            const file = this.currentFile();
            if (this.autoSync && file && file.sprite && this.textDirty) {
                this.syncTextToBlocks();
            }
        }
    }

    async checkSyntax () {
        const result = await this.languageService.toBlocks(
            this.editor.getValue(), {filename: this.current});
        this.showDiagnostics(result.diagnostics);
    }

    syncTextToBlocks (options = {}) {
        this.syncing = this.syncing.then(() => this.doSyncTextToBlocks(options))
            .catch(error => this.announce('Sync failed: ' + error.message,
                true));
        return this.syncing;
    }

    async doSyncTextToBlocks (options) {
        const file = this.currentFile(),
            sprite = this.currentSprite();
        clearTimeout(this.textTimer);
        this.textTimer = null;
        if (!file || !sprite) {return; }
        if (!this.textDirty && !options.force) {return; } // nothing new
        const source = this.editor.getValue(),
            result = await this.languageService.toBlocks(
                source, translationContext(this.ide, sprite));
        this.showDiagnostics(result.diagnostics);
        if (!result.ok) {
            if (options.announce !== false) {
                const d = result.diagnostics[0];
                this.announce(`Blocks not updated: ${d.message} (line ${d.line})`,
                    true);
            }
            return false;
        }
        if (this.editor.getValue() !== source) {
            return false; // typed on meanwhile; the next sync will catch up
        }
        this.suspendBlockEvents += 1;
        try {
            const outcome = applyBundle(this.ide, sprite, result.xml, {
                previousValues: this.previousValues.get(sprite.name)
            });
            this.previousValues.set(sprite.name, outcome.values);
            this.applied.set(sprite.name, outcome.fingerprint);
            file.text = source;
            file.hash = outcome.fingerprint;
            this.textDirty = false;
            this.ide.recordUnsavedChanges(sprite.name, ['python', 'sync']);
        } finally {
            this.suspendBlockEvents -= 1;
        }
        this.persistFiles();
        if (options.announce !== false) {
            this.announce(`Blocks updated from Python: ${result.scripts} ` +
                `script${result.scripts === 1 ? '' : 's'}, ${result.blocks} ` +
                `block${result.blocks === 1 ? '' : 's'}` +
                (result.opaque ? `, ${result.opaque} kept as Python code` :
                    '') + '.');
        }
        return true;
    }

    // -- sync: blocks → text ---------------------------------------------------

    blocksChanged (spriteName) {
        clearTimeout(this.blockTimer);
        this.blockTimer = setTimeout(() => {
            this.blockTimer = null;
            this.maybeSyncBlocksToText();
        }, BLOCK_SYNC_DELAY);
    }

    async maybeSyncBlocksToText (force = false) {
        const sprite = this.currentSprite(),
            file = this.currentFile();
        if (!sprite || !file) {return; }
        const fp = fingerprint(this.ide, sprite);
        if (!force && (!this.autoSync || fp === this.applied.get(sprite.name))) {
            return;
        }
        if (!force && this.textDirty) {
            this.announce('Blocks changed while the Python text has ' +
                'unsynced edits; the text was kept. Use “Blocks to ' +
                'Python” to replace it.', true);
            return;
        }
        await this.syncing;
        const text = await this.blocksToText(sprite);
        file.text = text;
        file.hash = fp;
        this.applied.set(sprite.name, fp);
        this.textDirty = false;
        this.editor.setValue(text);
        this.editor.setDiagnostics([]);
        this.showProblems([]);
        this.persistFiles();
        this.announce('Python updated from blocks.');
    }

    async blocksToText (sprite) {
        return this.languageService.toText(
            readBundle(this.ide, sprite),
            translationContext(this.ide, sprite)
        );
    }

    showDiagnostics (diagnostics) {
        this.editor.setDiagnostics(diagnostics);
        this.showProblems(diagnostics);
    }

    showProblems (diagnostics) {
        const list = $('problems');
        list.textContent = '';
        diagnostics.forEach(d => {
            const item = document.createElement('li'),
                button = document.createElement('button');
            button.type = 'button';
            button.textContent = `Line ${d.line}, column ${d.column + 1}: ` +
                d.message;
            button.addEventListener('click', () => {
                this.editor.revealLine(d.line, d.column + 1);
                this.editor.focus();
            });
            item.appendChild(button);
            list.appendChild(item);
        });
    }

    // -- running ---------------------------------------------------------------

    wireRuntime () {
        const rt = this.runtime;
        rt.onOutput = (text, stream) => this.console.write(text, stream);
        rt.onRender = commands => this.renderer.enqueue(commands);
        rt.onStatus = state => this.runtimeState(state);
        rt.onRequest = (kind, payload) => this.answer(kind, payload);
        rt.onReady = () => {
            this.console.note(`Python ${rt.pythonVersion} (Pyodide)` +
                (rt.hasSync ? '' : ' – input() and Stop-without-restart ' +
                    'need a cross-origin isolated page'));
        };
        rt.onFatal = error => this.fatal(error);
    }

    runtimeState (state) {
        const labels = {
            starting: 'starting…', idle: 'ready', running: 'running',
            done: 'finished', listening: 'listening for events',
            error: 'stopped with an error', stopped: 'stopped',
            failed: 'unavailable'
        };
        $('runtime-state-text').textContent = labels[state] || state;
        document.body.dataset.runtime = state;
        const running = state === 'running' || state === 'listening';
        $('stop-button').disabled = !running && state !== 'starting';
        if (state === 'error') {
            this.announce('The program stopped with an error, see the ' +
                'console.', true);
        } else if (state === 'done' && this.wasRunning) {
            this.announce('The program finished.');
        } else if (state === 'listening' && this.wasRunning) {
            this.announce('The program is listening for events. Press ' +
                'Stop to end it.');
        }
        this.wasRunning = state === 'running';
    }

    async answer (kind, payload) {
        const ide = this.ide,
            stage = ide.stage,
            sprite = this.renderer.defaultSprite || ide.currentSprite;
        switch (kind) {
        case 'input': {
            const answer = await this.console.ask(payload.prompt);
            return answer;
        }
        case 'mouse': {
            const p = this.stagePointer();
            return [p.x, p.y];
        }
        case 'mousedown':
            return this.world.hand.mouseButton === 'left';
        case 'key':
            return !!stage.keysPressed[payload.key] ||
                (payload.key === 'any key' &&
                    Object.keys(stage.keysPressed).some(k =>
                        stage.keysPressed[k]));
        case 'touching': {
            await new Promise(resolve => setTimeout(resolve, 20));
            const proc = new Process(null, sprite);
            return !!proc.objectTouchingObject(sprite, payload.name);
        }
        case 'position': {
            const other = spriteByName(ide, payload.name);
            if (!other || other === stage) {return [0, 0]; }
            return [other.xPosition(), other.yPosition()];
        }
        case 'color':
            return css2rgba(payload.value);
        }
        throw new Error('unknown request ' + kind);
    }

    collectFiles () {
        const files = {};
        this.files.forEach(file => {
            if (file.text !== null && file.text !== undefined) {
                files[file.name] = file.text;
            }
        });
        if (this.current) {
            files[this.current] = this.editor.getValue();
        }
        return files;
    }

    async run () {
        const file = this.currentFile();
        if (!file) {return; }
        this.flushTextSync();
        const sprite = this.currentSprite() || this.ide.currentSprite,
            context = {
                sprite: spriteState(sprite),
                stage: stageInfo(this.ide),
                spriteVars: Object.keys(sprite.variables.vars)
            };
        this.console.cancelInput();
        this.console.note('— running ' + file.name + ' —');
        this.renderer.begin(sprite);
        this.announce('Running ' + file.name + '…');
        this.wasRunning = true;
        try {
            await this.runtime.run(this.collectFiles(), file.name, context);
        } catch (error) {
            this.announce('Could not run: ' + error.message, true);
        }
    }

    async stop () {
        this.console.cancelInput();
        const how = await this.runtime.stop();
        this.renderer.queue = [];
        if (how === 'restarted') {
            this.console.note('— stopped (Python was restarted) —');
            this.announce('Stopped. Python was restarted.');
        } else if (how !== 'idle') {
            this.announce('Stopped.');
        }
    }

    async replLine (line) {
        try {
            const more = await this.runtime.repl(line);
            this.console.setMore(more);
        } catch (error) {
            this.console.write(String(error) + '\n', 'stderr');
        }
    }

    // -- UI ---------------------------------------------------------------------

    bindEditorKeys () {
        const e = this.editor;
        e.addKeybinding('F5', () => this.run());
        e.addKeybinding('Ctrl+Enter', () => this.run());
        e.addKeybinding('Shift+F5', () => this.stop());
        e.addKeybinding('Ctrl+.', () => this.stop());
        e.addKeybinding('F6', () => this.cycleRegion(1));
        e.addKeybinding('Shift+F6', () => this.cycleRegion(-1));
    }

    bindUI () {
        $('run-button').addEventListener('click', () => this.run());
        $('stop-button').addEventListener('click', () => this.stop());
        $('to-blocks-button').addEventListener('click', () => {
            const file = this.currentFile();
            if (!file || !file.sprite) {
                this.announce('Only sprite modules have blocks; ' +
                    this.current + ' is a plain module.', true);
                return;
            }
            this.syncTextToBlocks({force: true});
        });
        $('to-python-button').addEventListener('click',
            () => this.maybeSyncBlocksToText(true));
        $('auto-sync-button').addEventListener('click', event => {
            this.autoSync = !this.autoSync;
            event.currentTarget.setAttribute('aria-pressed',
                String(this.autoSync));
            this.announce('Auto sync ' + (this.autoSync ? 'on' : 'off'));
        });
        $('open-button').addEventListener('click', () => $('file-input').click());
        $('open-folder-button').addEventListener('click',
            () => $('folder-input').click());
        $('file-input').addEventListener('change', event => {
            this.openFiles(event.target.files);
            event.target.value = '';
        });
        $('folder-input').addEventListener('change', event => {
            this.openFiles(event.target.files);
            event.target.value = '';
        });
        $('save-button').addEventListener('click', () => this.saveCurrentFile());
        $('new-file-button').addEventListener('click', () => {
            $('new-file-dialog').showModal();
        });
        $('new-file-dialog').addEventListener('close', () => {
            const dialog = $('new-file-dialog');
            if (dialog.returnValue === 'ok') {
                this.addModule($('new-file-name').value.trim());
                this.editor.focus();
            }
        });
        $('help-button').addEventListener('click',
            () => $('help-dialog').showModal());
        $('back-button').addEventListener('click',
            () => SnapPython.handOff(this.ide, 'snap.html'));
        $('clear-console-button').addEventListener('click',
            () => this.console.clear());
        $('file-tabs').addEventListener('keydown', e => this.tabKeydown(e));
        document.querySelectorAll('input[name="view"]').forEach(radio =>
            radio.addEventListener('change', () => this.setView(radio.value)));
        this.bindToolbarKeys();
        document.addEventListener('keydown', event => this.globalKey(event));

        // dropping .py files anywhere opens them (Snap! gets everything else)
        document.addEventListener('drop', event => {
            const files = event.dataTransfer && event.dataTransfer.files;
            if (files && Array.from(files).some(f => /\.py$/i.test(f.name))) {
                event.preventDefault();
                event.stopImmediatePropagation();
                this.openFiles(files);
            }
        }, true);
    }

    bindToolbarKeys () {
        // a toolbar is one Tab stop; arrow keys move inside it
        const toolbar = document.querySelector('.toolbar'),
            items = () => Array.from(toolbar.querySelectorAll('button'))
                .filter(b => !b.disabled);
        const update = active => items().forEach(b =>
            b.tabIndex = b === active ? 0 : -1);
        update(items()[0]);
        toolbar.addEventListener('focusin', e => {
            if (e.target.tagName === 'BUTTON') {update(e.target); }
        });
        toolbar.addEventListener('keydown', event => {
            const list = items(),
                index = list.indexOf(document.activeElement);
            let next = null;
            if (event.key === 'ArrowRight') {
                next = list[(index + 1) % list.length];
            } else if (event.key === 'ArrowLeft') {
                next = list[(index - 1 + list.length) % list.length];
            } else if (event.key === 'Home') {
                next = list[0];
            } else if (event.key === 'End') {
                next = list[list.length - 1];
            }
            if (next) {
                event.preventDefault();
                update(next);
                next.focus();
            }
        });
        // keep a focusable stop if the current one becomes disabled
        new MutationObserver(() => {
            const list = items();
            if (list.length && !list.some(b => b.tabIndex === 0)) {
                update(list[0]);
            }
        }).observe(toolbar, {attributes: true, subtree: true,
            attributeFilter: ['disabled']});
    }

    inSnap (target) {
        return target && (target === this.world.worldCanvas ||
            target === this.world.keyboardHandler ||
            (this.world.a11yRoot && this.world.a11yRoot.contains(target)));
    }

    globalKey (event) {
        if (event.defaultPrevented) {return; }
        const inSnap = this.inSnap(event.target);
        if (matches(event, 'F5') || (!inSnap && matches(event, 'Ctrl+Enter'))) {
            event.preventDefault();
            this.run();
        } else if (matches(event, 'Shift+F5') || matches(event, 'Ctrl+.')) {
            event.preventDefault();
            this.stop();
        } else if (matches(event, 'F6') || matches(event, 'Shift+F6')) {
            event.preventDefault();
            this.cycleRegion(event.shiftKey ? -1 : 1);
        } else if (event.altKey && !event.ctrlKey && ['1', '2', '3'].includes(
                event.key) || ['Digit1', 'Digit2', 'Digit3'].includes(
                event.altKey && !event.ctrlKey ? event.code : '')) {
            event.preventDefault();
            const view = ['split', 'python', 'blocks'][
                Number(event.code.slice(-1) || event.key) - 1];
            this.setView(view);
        } else if (matches(event, 'Ctrl+Shift+O') ||
                matches(event, 'Ctrl+Shift+o')) {
            event.preventDefault();
            $('file-input').click();
        } else if (matches(event, 'Alt+h') || (event.altKey &&
                event.code === 'KeyH' && !event.ctrlKey)) {
            event.preventDefault();
            $('help-dialog').showModal();
        } else if (!inSnap && matches(event, 'Ctrl+s')) {
            event.preventDefault();
            this.persistFiles();
            this.ide.save();
        }
    }

    regions () {
        const view = document.body.dataset.view,
            regions = [document.querySelector('.toolbar')];
        if (view !== 'blocks') {
            regions.push($('file-tabs'), $('editor-region'));
        }
        regions.push($('blocks-region'), $('console-region'));
        return regions;
    }

    cycleRegion (direction) {
        const regions = this.regions(),
            active = document.activeElement;
        let index = regions.findIndex(r => r.contains(active));
        index = (index + direction + regions.length) % regions.length;
        this.focusRegion(regions[index]);
    }

    focusRegion (region) {
        if (region.id === 'editor-region') {
            this.editor.focus();
            this.announce('Python editor');
        } else if (region.id === 'blocks-region') {
            const root = this.world.a11yRoot,
                target = root && (root.querySelector('[tabindex="0"]') ||
                    root.querySelector('[tabindex]'));
            (target || this.world.worldCanvas).focus();
            this.announce('Snap! blocks. Press Tab to move through Snap!');
        } else if (region.id === 'console-region') {
            $('repl-input').focus();
        } else if (region.id === 'file-tabs') {
            const tab = region.querySelector('[aria-selected="true"]') ||
                region.querySelector('[role=tab]');
            if (tab) {tab.focus(); }
        } else {
            const first = region.querySelector('[tabindex="0"]') ||
                region.querySelector('button');
            if (first) {first.focus(); }
        }
    }

    setView (view) {
        const ide = this.ide;
        document.body.dataset.view = view;
        const radio = document.querySelector(
            `input[name="view"][value="${view}"]`);
        if (radio) {radio.checked = true; }
        if (view === 'python') {
            if (!ide.isAppMode) {ide.toggleAppMode(true); }
        } else if (ide.isAppMode) {
            ide.toggleAppMode(false);
        }
        requestAnimationFrame(() => {
            this.world.fillPage();
            this.editor.layout();
        });
        this.announce({
            split: 'Side by side view: Python and blocks',
            python: 'Python only view, with the Snap! stage',
            blocks: 'Blocks only view'
        }[view]);
    }

    announce (text, isError = false) {
        const status = $('status');
        // re-set the text so repeated messages are announced again
        status.textContent = '';
        status.classList.toggle('error', !!isError);
        setTimeout(() => {status.textContent = text; }, 30);
    }
}

const app = new PythonMode();
app.start().catch(error => {
    console.error(error);
    app.announce('The Python mode could not start: ' + error.message, true);
});
