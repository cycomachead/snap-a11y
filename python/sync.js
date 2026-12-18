// Snap! + Python - keeping blocks and text in step
//
// Every sprite (and the stage, once it has scripts) is linked to one text
// file named after it. This object
//
//   * notices changes on the Snap! side by polling `ide.version`, the
//     timestamp Snap! bumps on every user edit "so my observer can react",
//     and regenerates the linked files,
//   * translates text edits into blocks after a short pause, provided the
//     text is valid,
//   * follows sprite selection, renames, additions and deletions.
//
// Echo suppression: each linked file remembers the *canonical* text of its
// blocks (what blocks -> text last produced). A text edit that was turned
// into blocks updates the canonical form without touching the editor, so
// the user's own formatting and comments survive; the editor is only
// rewritten when the blocks' canonical text really changes, i.e. when
// somebody edited the blocks.
//
// Everything that reaches into Snap! internals is in this file and in
// bridge.js / project.js; see docs/python/extension-api.md for the APIs
// that would make those reaches unnecessary.

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    var POLL_INTERVAL = 150; // ms

    function Sync(app) {
        this.app = app;
        this.ide = app.ide;
        this.lastVersion = null;
        this.lastScene = null;
        this.lastSprite = null;
        this.applying = false; // true while text is being turned to blocks
        this.timers = new Map(); // file name -> pending translation timer
        this.generation = 0;
        this.enabled = true;
    }

    Sync.prototype.translator = function () {
        return this.app.language.translator || null;
    };

    Sync.prototype.start = function () {
        var app = this.app;
        if (!this.translator()) {return; }
        app.on('text-changed', (file, text) => this.textChanged(file, text));
        app.on('activate', (file, options) => this.fileActivated(file, options));
        app.on('files-restored', () => this.relink(true));
        if (!app.project) {
            app.on('project-loaded', () => this.relink(true));
        }
        this.relink(true);
        setInterval(() => this.poll(), POLL_INTERVAL);
    };

    // --- reading Snap! -------------------------------------------------------

    Sync.prototype.targets = function () {
        // the sprites that get a linked file: all sprites, and the stage
        // once it has scripts (or already has a file)
        var ide = this.ide,
            targets = ide.sprites.asArray().filter(sprite =>
                !sprite.isTemporary),
            stage = ide.stage;
        if (stage.scripts.children.some(m => m instanceof BlockMorph) ||
                this.app.fileForSprite(stage.name)) {
            targets.push(stage);
        }
        return targets;
    };

    Sync.prototype.fileNameFor = function (sprite) {
        var stem = String(sprite.name).trim()
            .replace(/[^\p{L}\p{N}_]+/gu, '_')
            .replace(/^_+|_+$/g, '') || 'sprite';
        return stem + this.app.language.extensions[0];
    };

    Sync.prototype.definitionsFor = function (sprite) {
        // the custom blocks a sprite can use, as translator input
        var stage = this.ide.stage,
            serializer = this.ide.serializer,
            collect = (defs, scope) => defs
                .filter(def => !def.isHelper && !def.selector &&
                    !def.primitive &&
                    !SnapPython.pythonBlocks.isPythonSpec(def.spec))
                .map(def => ({
                    def: def,
                    scope: scope,
                    spec: def.spec,
                    type: def.type,
                    category: def.category,
                    inputs: Array.from(def.declarations.values())
                        .map(declaration => declaration[0]),
                    xml: serializer.serialize(def)
                }));
        return collect(stage.globalBlocks, 'global').concat(
            sprite === stage ? [] : collect(sprite.customBlocks, 'sprite')
        );
    };

    Sync.prototype.variableNames = function (sprite) {
        return this.ide.stage.globalVariables().names().concat(
            sprite.variables.names()
        ).filter((name, i, all) => all.indexOf(name) === i);
    };

    Sync.prototype.blocksModel = function (sprite, file) {
        var declared = (file && file.declared) || {},
            names = this.variableNames(sprite);
        // a variable that was deleted in Snap! is no longer declared
        Object.keys(declared).forEach(name => {
            if (!names.includes(name)) {delete declared[name]; }
        });
        return {
            sprite: sprite.name,
            variableNames: names,
            scriptsXML: '<scripts>' +
                this.ide.serializer.serialize(sprite.scripts) + '</scripts>',
            definitions: this.definitionsFor(sprite),
            variables: Object.keys(declared).map(name => ({
                name: name,
                value: declared[name],
                declare: true
            }))
        };
    };

    Sync.prototype.generate = function (sprite, file) {
        return this.translator().fromBlocks(this.blocksModel(sprite, file));
    };

    // --- blocks -> text ------------------------------------------------------

    Sync.prototype.poll = function () {
        var ide = this.ide,
            file;
        if (!this.enabled) {return; }
        if (ide.scene !== this.lastScene || ide.stage !== this.lastStage) {
            // another project or scene was opened
            this.lastScene = ide.scene;
            this.lastStage = ide.stage;
            this.lastVersion = ide.version;
            this.lastSprite = ide.currentSprite;
            this.app.emit('project-loaded');
            return;
        }
        if (ide.version !== this.lastVersion && !this.applying) {
            this.lastVersion = ide.version;
            this.blocksChanged();
        }
        if (ide.currentSprite !== this.lastSprite) {
            this.lastSprite = ide.currentSprite;
            file = this.app.fileForSprite(ide.currentSprite.name);
            // follow the selection, unless the user is in a plain file
            if (file && this.app.active !== file.name &&
                    (!this.app.activeFile() || this.app.activeFile().sprite)) {
                this.app.activate(file.name, {fromSnap: true});
            }
        }
    };

    Sync.prototype.relink = function (initial) {
        // make the set of linked files match the set of sprites
        var app = this.app,
            targets = this.targets(),
            changed = false;

        // sprites that were renamed or removed
        app.files.filter(file => file.sprite).forEach(file => {
            var sprite = file.spriteRef,
                name;
            if (sprite && targets.includes(sprite)) {
                if (sprite.name !== file.sprite) {
                    name = app.uniqueName(this.fileNameFor(sprite));
                    file.sprite = sprite.name;
                    app.renameFile(file.name, name, true);
                    changed = true;
                }
                return;
            }
            sprite = targets.find(each => each.name === file.sprite &&
                !app.files.some(other => other.spriteRef === each));
            if (sprite) {
                file.spriteRef = sprite; // e.g. after a project was loaded
            } else {
                app.removeFile(file.name, true);
                changed = true;
            }
        });

        // sprites without a file
        targets.forEach(sprite => {
            var file = app.files.find(each => each.spriteRef === sprite),
                text;
            if (file) {return; }
            text = this.generate(sprite, null);
            file = app.addFile(
                app.uniqueName(this.fileNameFor(sprite)),
                text,
                {sprite: sprite.name, quiet: true}
            );
            file.spriteRef = sprite;
            file.canonical = text;
            file.declared = {};
            file.emitted = this.declaredIn(text);
            changed = true;
        });

        this.lastScene = this.ide.scene;
        this.lastStage = this.ide.stage;
        this.lastVersion = this.ide.version;
        if (initial) {
            this.blocksChanged(true);
            this.followSelection();
        }
        if (changed) {
            app.renderTabs();
            app.emit('files-changed');
        }
        this.showStatus();
    };

    Sync.prototype.followSelection = function () {
        var file = this.app.fileForSprite(this.ide.currentSprite.name);
        this.lastSprite = this.ide.currentSprite;
        if (file && (!this.app.activeFile() ||
                this.app.activeFile().sprite)) {
            this.app.activate(file.name, {fromSnap: true});
        }
    };

    Sync.prototype.declaredIn = function (text) {
        // the `name = constant` lines at the top of generated text
        var declared = {},
            lines = text.split('\n'),
            i, match;
        for (i = 0; i < lines.length; i += 1) {
            match = /^([A-Za-z_]\w*) = (.+)$/.exec(lines[i]);
            if (match) {
                try {
                    declared[match[1]] = JSON.parse(match[2]
                        .replace(/\bTrue\b/g, 'true')
                        .replace(/\bFalse\b/g, 'false')
                        .replace(/\bNone\b/g, 'null'));
                } catch (err) {
                    break;
                }
            } else if (lines[i].trim() && !/^(from|import|#)/.test(lines[i])) {
                break;
            }
        }
        return declared;
    };

    Sync.prototype.blocksChanged = function (quiet) {
        // regenerate every linked file whose blocks now read differently
        var app = this.app,
            updated = [];
        this.relinkIfNeeded();
        app.files.filter(file => file.sprite && file.spriteRef)
            .forEach(file => {
                var text;
                if (this.timers.has(file.name)) {
                    return; // the user is typing here; text wins for now
                }
                try {
                    text = this.generate(file.spriteRef, file);
                } catch (err) {
                    console.error(err);
                    return;
                }
                if (text === file.canonical) {return; }
                file.canonical = text;
                file.emitted = this.declaredIn(text);
                if (app.editor.getText(file.name) !== text) {
                    app.editor.setText(file.name, text);
                    file.text = text;
                    app.editor.setMarkers(file.name, []);
                    updated.push(file.name);
                }
                file.syncError = null;
                file.verbatim = 0;
            });
        if (updated.length) {
            app.emit('files-changed');
            if (!quiet) {
                app.setSyncStatus(
                    'Updated ' + updated.join(', ') + ' from the blocks'
                );
                clearTimeout(this.statusTimer);
                this.statusTimer = setTimeout(() => this.showStatus(), 2500);
                return;
            }
        }
        this.showStatus();
    };

    Sync.prototype.relinkIfNeeded = function () {
        var app = this.app,
            targets = this.targets(),
            linked = app.files.filter(file => file.sprite);
        if (targets.length !== linked.length || linked.some(file =>
                !targets.includes(file.spriteRef) ||
                file.spriteRef.name !== file.sprite)) {
            this.relink();
        }
    };

    // --- text -> blocks ------------------------------------------------------

    Sync.prototype.textChanged = function (file, text) {
        if (!file.sprite || !this.enabled) {return; }
        clearTimeout(this.timers.get(file.name));
        this.timers.set(file.name, setTimeout(
            () => this.translate(file),
            window.SnapPythonConfig.syncDelay
        ));
        if (file.name === this.app.active) {
            this.app.setSyncStatus('Editing… blocks update when you pause');
        }
    };

    Sync.prototype.flush = function () {
        // translate pending text edits now; -> Promise
        var pending = Array.from(this.timers.keys());
        pending.forEach(name => clearTimeout(this.timers.get(name)));
        return Promise.all(pending.map(name => {
            var file = this.app.file(name);
            return file ? this.translate(file) : null;
        }));
    };

    Sync.prototype.translate = function (file) {
        var app = this.app,
            sprite = file.spriteRef,
            text = app.editor.getText(file.name),
            generation = ++this.generation;
        if (!sprite) {
            this.timers.delete(file.name);
            return Promise.resolve();
        }
        return this.translator().toBlocks(text, app.runtime, {
            variables: this.variableNames(sprite),
            definitions: this.definitionsFor(sprite).map(def => ({
                spec: def.spec,
                type: def.type,
                category: def.category,
                scope: def.scope,
                inputs: def.inputs
            }))
        }).then(result => {
            if (app.editor.getText(file.name) !== text) {
                return; // edited again meanwhile; a newer timer is pending
            }
            this.timers.delete(file.name);
            if (!result) {return; }
            if (result.error) {
                file.syncError = result.error;
                app.editor.setMarkers(file.name, [{
                    line: result.error.line || 1,
                    column: result.error.column,
                    endLine: result.error.endLine,
                    endColumn: result.error.endLine ?
                        result.error.endColumn : undefined,
                    message: result.error.name + ': ' + result.error.message
                }]);
                this.showStatus();
                return;
            }
            try {
                this.applyModel(sprite, file, result.model);
                file.syncError = null;
                file.verbatim = result.model.verbatim;
                app.editor.setMarkers(file.name, []);
            } catch (err) {
                console.error(err);
                file.syncError = {
                    name: 'Snap!',
                    message: String(err && err.message || err)
                };
            }
            // the blocks now say what the text says: remember their
            // canonical form so that the poll does not echo it back
            file.canonical = this.generate(sprite, file);
            this.lastVersion = this.ide.version;
            if (generation === this.generation) {this.showStatus(); }
            app.emit('blocks-updated', file);
        }).catch(err => {
            console.error(err);
            this.timers.delete(file.name);
        });
    };

    Sync.prototype.applyModel = function (sprite, file, model) {
        // rebuild a sprite's scripts, definitions and variables from a
        // translated model
        var ide = this.ide,
            stage = ide.stage,
            serializer = ide.serializer,
            globals = stage.globalVariables(),
            declared = {},
            paletteDirty = false,
            head = '<blocks app="' + serializer.app + '" version="' +
                serializer.version + '">',
            existing = this.definitionsFor(sprite),
            wanted = new Set(model.definitions.map(def => def.spec)),
            loaded;

        this.applying = true;
        try {
            // 1. variables
            model.variables.forEach(variable => {
                var known = globals.vars[variable.name] ||
                        sprite.variables.vars[variable.name],
                    value = variable.value;
                if (value !== undefined) {declared[variable.name] = value; }
                if (!known) {
                    globals.addVar(variable.name, this.toSnap(
                        value === undefined ? 0 : value));
                    paletteDirty = true;
                } else if (value !== undefined && JSON.stringify(value) !==
                        JSON.stringify((file.emitted || {})[variable.name])) {
                    // the constant was edited in the text
                    known.value = this.toSnap(value);
                }
            });
            // declared: what the text declares, emitted again even when
            // no script uses it; emitted: the values the text last showed
            file.declared = declared;
            file.emitted = Object.assign({}, declared);

            // the "Python" blocks that hold verbatim code
            if (model.verbatim &&
                    SnapPython.pythonBlocks.ensureDefinitions(ide)) {
                paletteDirty = true;
            }

            // 2. custom block definitions: add / replace those in the
            // text, remove those the text no longer has
            if (model.definitions.length) {
                loaded = serializer.loadBlocks(
                    head +
                        model.definitions.filter(def =>
                            def.scope !== 'sprite').map(def => def.xml)
                            .join('') +
                        '<local>' + model.definitions.filter(def =>
                            def.scope === 'sprite').map(def => def.xml)
                            .join('') + '</local>' +
                        '</blocks>',
                    stage
                );
                loaded.global.forEach(def => {
                    def.receiver = stage;
                    stage.globalBlocks.push(def);
                    stage.replaceDoubleDefinitionsFor(def);
                });
                loaded.local.forEach(def => {
                    def.receiver = sprite;
                    sprite.customBlocks.push(def);
                    sprite.replaceDoubleDefinitionsFor(def);
                });
                paletteDirty = true;
            }
            existing.forEach(entry => {
                var owner = entry.scope === 'sprite' ? sprite : stage,
                    list = entry.scope === 'sprite' ? sprite.customBlocks :
                        stage.globalBlocks,
                    index = list.indexOf(entry.def);
                if (wanted.has(entry.spec) || index < 0) {return; }
                list.splice(index, 1);
                ide.sprites.asArray().concat([stage]).forEach(each =>
                    each.deleteAllBlockInstances(entry.def)
                );
                nop(owner);
                paletteDirty = true;
            });

            // 3. scripts (the serializer looks custom blocks up in its
            // current scene, cf. SnapSerializer.loadScriptModel)
            serializer.scene = new Scene(stage);
            sprite.synchScriptsFrom(
                '<scriptsonly app="' + serializer.app + '" version="' +
                    serializer.version + '">' +
                    model.scriptsXML.replace(/^<scripts>|<\/scripts>$/g, '') +
                    '</scriptsonly>'
            );
            sprite.scripts.cleanUp();

            if (paletteDirty) {
                ide.flushBlocksCache();
                ide.flushPaletteCache();
                ide.refreshPalette();
            }
        } finally {
            serializer.scene = new Scene();
            this.applying = false;
        }
    };

    Sync.prototype.toSnap = function (value) {
        return Array.isArray(value) ?
            new List(value.map(each => this.toSnap(each))) : value;
    };

    // --- selection and status --------------------------------------------------

    Sync.prototype.fileActivated = function (file, options) {
        var sprite = file.spriteRef;
        if (sprite && options.user && this.ide.currentSprite !== sprite &&
                !this.ide.isAppMode) {
            this.lastSprite = sprite;
            this.ide.selectSprite(sprite);
        }
        this.showStatus();
    };

    Sync.prototype.showStatus = function () {
        var app = this.app,
            file = app.activeFile();
        if (!file) {
            app.setSyncStatus('');
        } else if (!file.sprite) {
            app.setSyncStatus(
                'Plain ' + app.language.name + ' file, not linked to blocks'
            );
        } else if (file.syncError) {
            app.setSyncStatus(
                (file.syncError.line ? 'Line ' + file.syncError.line + ': ' :
                    '') + file.syncError.name + ': ' +
                    file.syncError.message + ' — blocks not updated',
                'error'
            );
        } else {
            app.setSyncStatus(
                'In sync with the blocks of ' + file.sprite +
                    (file.verbatim ? ' (' + file.verbatim + ' part' +
                        (file.verbatim === 1 ? '' : 's') +
                        ' kept as Python code blocks)' : '')
            );
        }
    };

    SnapPython.Sync = Sync;
}());
