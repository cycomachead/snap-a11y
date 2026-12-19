/*

    project.js

    keeps the code pane and the Snap! project in step

    written by the snap-a11y contributors

    Copyright (C) 2026 by the snap-a11y contributors

    This file is part of Snap!.

    Snap! is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as
    published by the Free Software Foundation, either version 3 of
    the License, or (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <http://www.gnu.org/licenses/>.


    what this is
    ------------
    The controller between the IDE and the pane. It is language-neutral: it
    decides *which* documents exist and *when* text or blocks have to be
    brought up to date, and asks the current language (languages.js) to do
    the translating.

    Documents of a project:

        global          the project's global scope (custom blocks for all
                        sprites, global variables)
        stage           the stage's scripts
        sprite:<name>   one per sprite
        file:<name>     plain files that are not tied to blocks

    blocks -> text happens when Snap! reports a user edit
    (IDE_Morph.prototype.recordUnsavedChanges) and, as a safety net, when a
    cheap signature of the project changes (sprites added / removed /
    renamed, another project opened).

    text -> blocks happens a moment after the user stops typing, if the
    language can parse; see `pushText`.

    The handful of IDE_Morph methods this file wraps are wrapped once, call
    the original first, and do nothing unless the pane is attached to that
    IDE.

    prerequisites:
    --------------
    needs pane.js, languages.js, gui.js

*/

/*global IDE_Morph, SpriteMorph, StageMorph, localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        project;

    if (CodePane.project) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    project = CodePane.project = {
        ide: null,
        states: new Map(),  // document id -> {generated, edited, map, ...}
        files: [],          // [{name, text}] plain files of the project
        pullDelay: 60,      // ms after a block edit before text is refreshed
        pushDelay: 450,     // ms after typing stops before blocks follow
        pollInterval: 400,  // ms between project signature checks
        isApplying: false,  // true while *we* are changing blocks
        signature: null
    };

    // attaching //////////////////////////////////////////////////////////

    project.attach = function (ide) {
        var pane = CodePane.pane;
        if (this.ide === ide) {return; }
        this.ide = ide;
        pane.ide = ide;
        if (!this.wired) {
            this.wired = true;
            pane.on('activate', (doc, byUser) => this.activated(doc, byUser));
            pane.on('edit', (doc, text) => this.edited(doc, text));
            pane.on('open', () => {
                this.languageChanged();
                this.refresh(true);
            });
            pane.on('cursor', (doc, pos) => this.cursorMoved(doc, pos));
            pane.on('run', () => this.run());
            pane.on('stop', () => this.stop());
            pane.on('input', text => this.consoleInput(text));
            CodePane.languages.onChange(() => {
                if (pane.isOpen()) {
                    this.languageChanged();
                    this.refresh(true);
                }
            });
            window.setInterval(() => this.poll(), this.pollInterval);
        }
        if (pane.isOpen()) {
            this.refresh(true);
        }
    };

    project.isActive = function () {
        return !!this.ide && CodePane.pane.isOpen();
    };

    // running ////////////////////////////////////////////////////////////

    project.languageChanged = function () {
        // show the buttons the current language can serve, and give it a
        // chance to warm up
        var pane = CodePane.pane,
            language = CodePane.languages.current();
        if (!pane.element) {return; }
        pane.setButtonVisible('run', CodePane.languages.supports('run'));
        pane.setButtonVisible('stop', CodePane.languages.supports('stop'));
        if (language && language.activate && this.warmedUp !== language) {
            this.warmedUp = language;
            language.activate(this.ide);
        }
    };

    project.run = function () {
        var language = CodePane.languages.current();
        if (!language || !language.run || !this.ide) {
            return Promise.resolve(false);
        }
        return Promise.resolve(language.run(this.ide)).catch(err => {
            window.console.error('CodePane run', err);
            CodePane.pane.setStatus(String(err && err.message || err), 'error');
            return false;
        });
    };

    project.stop = function () {
        var language = CodePane.languages.current();
        if (!language || !language.stop || !this.ide) {
            return Promise.resolve();
        }
        return Promise.resolve(language.stop(this.ide));
    };

    // the console ////////////////////////////////////////////////////////

    project.consoleInput = function (text) {
        // a line (or several) was entered at the console's prompt: let the
        // language evaluate it. A statement that is not complete yet comes
        // back into the input line, to be continued.
        var pane = CodePane.pane,
            language = CodePane.languages.current(),
            prompt = language ? language.prompt || '>>> ' : '>>> ',
            more = language ? language.continuationPrompt || '... ' : '... ',
            source = text.replace(/[ \t]+$/, ''),
            echoed = false,
            echo = () => {
                if (!echoed) {
                    echoed = true;
                    pane.echo(source.replace(/\n+$/, ''), prompt, more);
                    pane.remember(source.replace(/\n+$/, ''));
                    pane.setPrompt(prompt);
                }
            };
        if (!language || !language.evaluate || !this.ide) {
            return Promise.resolve(false);
        }
        if (!source.trim()) {
            pane.setPrompt(prompt);
            return Promise.resolve(false);
        }
        return Promise.resolve(language.evaluate(source, this.ide, echo))
            .then(result => {
                var last, indent;
                if (result && result.incomplete) {
                    // back into the input line, one line further
                    last = source.split('\n').pop();
                    indent = /^[ \t]*/.exec(last)[0] +
                        (/:\s*$/.test(last) ? '    ' : '');
                    pane.setInput(source + '\n' + indent +
                        pane.input.value);
                    pane.setPrompt(more);
                    return false;
                }
                echo();
                return true;
            }).catch(err => {
                echo();
                window.console.error('CodePane console', err);
                pane.println(String(err && err.message || err), 'err');
                return false;
            });
    };

    // documents //////////////////////////////////////////////////////////

    project.sprites = function () {
        // the project's sprites in corral order, without temporary clones
        var ide = this.ide;
        if (!ide || !ide.sprites) {return []; }
        return ide.sprites.asArray().filter(each =>
            each instanceof SpriteMorph && !each.isTemporary);
    };

    project.idFor = function (target) {
        if (!target) {return 'global'; }
        if (target instanceof StageMorph) {return 'stage'; }
        return 'sprite:' + target.name;
    };

    project.targetFor = function (id) {
        // answer the sprite / stage of a document, null for the global
        // scope, undefined for a document that is not tied to blocks
        var ide = this.ide,
            name;
        if (!ide) {return undefined; }
        if (id === 'global') {return null; }
        if (id === 'stage') {return ide.stage; }
        if (id.indexOf('sprite:') === 0) {
            name = id.slice(7);
            return this.sprites().find(each => each.name === name);
        }
        return undefined;
    };

    project.describe = function () {
        // answer the list of documents the current project consists of
        var ide = this.ide,
            language = CodePane.languages.current(),
            docs = [];
        if (!ide) {return docs; }
        if (!language || language.hasGlobalScope !== false) {
            docs.push({
                id: 'global',
                title: tr('Global'),
                hint: tr('Blocks and variables for all sprites')
            });
        }
        docs.push({id: 'stage', title: ide.stage.name || tr('Stage')});
        this.sprites().forEach(sprite =>
            docs.push({id: this.idFor(sprite), title: sprite.name}));
        this.files.forEach(file => docs.push({
            id: 'file:' + file.name,
            title: file.name,
            isFile: true
        }));
        return docs;
    };

    project.computeSignature = function () {
        // cheap fingerprint of everything that changes the set of documents
        // or the selected one
        var ide = this.ide;
        if (!ide || !ide.stage || !ide.currentSprite) {return ''; }
        return [
            ide.scene ? ide.scene.name : '',
            ide.stage.name,
            this.idFor(ide.currentSprite),
            this.sprites().map(each => each.name).join('\u0001'),
            this.files.map(each => each.name).join('\u0001'),
            CodePane.languages.currentId
        ].join('\u0002');
    };

    project.poll = function () {
        var signature;
        if (!this.isActive()) {return; }
        signature = this.computeSignature();
        if (signature !== this.signature) {
            this.refresh(true);
        }
        CodePane.pane.syncTheme();
    };

    project.state = function (id) {
        var state = this.states.get(id);
        if (!state) {
            state = {generated: null, map: [], dirty: false};
            this.states.set(id, state);
        }
        return state;
    };

    // blocks -> text /////////////////////////////////////////////////////

    project.refresh = function (structureChanged) {
        // bring the pane's documents up to date with the project
        var pane = CodePane.pane,
            ide = this.ide,
            language = CodePane.languages.current(),
            canGenerate = CodePane.languages.supports('generate'),
            canParse = CodePane.languages.supports('parse'),
            signature,
            docs,
            active;
        if (!this.isActive()) {return; }
        // sprites added / removed / renamed / selected since the last look?
        // (a block edit and a new sprite both arrive as "user edits")
        signature = this.computeSignature();
        structureChanged = structureChanged || signature !== this.signature;
        this.signature = signature;
        docs = this.describe();
        docs.forEach(doc => {
            var state = this.state(doc.id),
                existing = pane.document(doc.id),
                file,
                result;
            if (doc.isFile) {
                file = this.files.find(each => 'file:' + each.name === doc.id);
                doc.text = file ? file.text : '';
                doc.readOnly = false;
                return;
            }
            doc.readOnly = !canParse;
            if (!canGenerate) {
                doc.text = existing ? existing.text : '';
                return;
            }
            if (state.dirty && existing) {
                // the user's text has not made it into blocks yet (it does
                // not parse): leave it alone until it does, or until the
                // blocks themselves are edited (see blocksEdited)
                doc.text = existing.text;
                doc.markers = existing.markers;
                return;
            }
            try {
                result = language.generate(this.targetFor(doc.id), ide);
            } catch (err) {
                window.console.error('CodePane generate ' + doc.id, err);
                result = {
                    text: existing ? existing.text : '',
                    map: [],
                    error: err
                };
            }
            if (existing && state.generated === result.text) {
                // nothing changed in the blocks: keep the user's own text
                doc.text = existing.text;
                doc.markers = existing.markers;
            } else {
                doc.text = result.text;
            }
            state.generated = result.text;
            state.map = result.map || [];
            state.mapText = result.text; // the text the map describes
            state.items = result.items || [];
        });
        // forget documents that no longer exist
        Array.from(this.states.keys()).forEach(id => {
            if (!docs.some(doc => doc.id === id)) {
                this.states.delete(id);
            }
        });
        active = structureChanged || !pane.document(pane.activeId) ?
            this.preferredDocument(docs) : pane.activeId;
        this.updatePane(docs, active);
    };

    project.preferredDocument = function (docs) {
        // the document of the sprite being edited in Snap!, unless the user
        // is looking at something that has no sprite (a file, the globals)
        var pane = CodePane.pane,
            current = pane.document(pane.activeId),
            wanted = this.idFor(this.ide.currentSprite);
        if (current && this.targetFor(current.id) === undefined &&
                docs.some(doc => doc.id === current.id)) {
            return current.id;
        }
        if (current && current.id === 'global' && this.keepGlobal) {
            return 'global';
        }
        return docs.some(doc => doc.id === wanted) ? wanted : pane.activeId;
    };

    project.updatePane = function (docs, activeId) {
        // hand the documents to the pane, touching the DOM only if needed
        var pane = CodePane.pane,
            old = pane.documents,
            sameTabs = old.length === docs.length && old.every((doc, i) =>
                doc.id === docs[i].id && doc.title === docs[i].title &&
                    !!doc.readOnly === !!docs[i].readOnly);
        if (!sameTabs) {
            pane.setDocuments(docs, activeId);
            return;
        }
        docs.forEach(doc => {
            var existing = pane.document(doc.id);
            if (existing.text !== doc.text) {
                pane.setText(doc.id, doc.text);
            }
        });
        if (activeId && activeId !== pane.activeId) {
            pane.activate(activeId, false);
        }
    };

    project.blocksEdited = function (spriteName) {
        // Snap! recorded a user edit: refresh the text shortly afterwards
        var id;
        if (!this.isActive() || this.isApplying) {return; }
        // editing blocks overrides text that never parsed
        id = spriteName === this.ide.stage.name ? 'stage' :
            'sprite:' + spriteName;
        if (this.states.has(id)) {
            this.states.get(id).dirty = false;
        }
        if (this.states.has('global')) {
            this.states.get('global').dirty = false;
        }
        window.clearTimeout(this.pullTimer);
        this.pullTimer = window.setTimeout(
            () => this.refresh(false),
            this.pullDelay
        );
    };

    // text -> blocks /////////////////////////////////////////////////////

    project.edited = function (doc, text) {
        var file;
        if (doc.isFile) {
            file = this.files.find(each => 'file:' + each.name === doc.id);
            if (file) {
                file.text = text;
                this.changed();
            }
            return;
        }
        if (!CodePane.languages.supports('parse')) {return; }
        this.state(doc.id).dirty = true;
        window.clearTimeout(this.pushTimer);
        this.pushTimer = window.setTimeout(
            () => this.pushText(doc.id),
            this.pushDelay
        );
        CodePane.pane.setStatus(tr('Editing…'), 'info');
    };

    project.pushText = function (id) {
        // parse the document's text and, if it is valid, update the blocks.
        // Answers a promise for true (blocks updated) / false (not).
        var pane = CodePane.pane,
            language = CodePane.languages.current(),
            doc = pane.document(id),
            target = this.targetFor(id),
            text = doc ? doc.text : null,
            state = this.state(id);
        if (!doc || target === undefined || !language || !language.parse) {
            return Promise.resolve(false);
        }
        window.clearTimeout(this.pushTimer);
        return Promise.resolve(language.parse(text, target, this.ide))
            .then(result => {
                var current = pane.document(id),
                    generated;
                if (!current || current.text !== text) {
                    return false; // edited again in the meantime
                }
                pane.setMarkers(id, result.errors || []);
                if (!result.ok) {
                    pane.setStatus(
                        result.status ||
                            tr('The blocks wait until the code is valid'),
                        'warning'
                    );
                    return false;
                }
                this.isApplying = true;
                try {
                    result.apply();
                } finally {
                    this.isApplying = false;
                }
                state.dirty = false;
                // remember what the new blocks generate, so that the user's
                // own formatting survives until the blocks really change
                if (language.generate) {
                    generated = language.generate(target, this.ide);
                    state.generated = generated.text;
                    // the parser's own map describes the user's text; the
                    // generator's describes the text it would write
                    state.map = result.map || generated.map || [];
                    state.mapText = result.map ? text : generated.text;
                    state.items = generated.items || [];
                }
                pane.setStatus(tr('Blocks are up to date'), 'ok');
                this.changed();
                // what was typed here may show in other documents, too (a
                // new global variable, a function that was renamed)
                this.refresh(false);
                return true;
            }).catch(err => {
                window.console.error('CodePane parse ' + id, err);
                pane.setStatus(String(err && err.message || err), 'error');
                return false;
            });
    };

    project.flush = function () {
        // push any pending text edit right now (e.g. before running)
        var pane = CodePane.pane,
            pending = pane.documents.filter(doc =>
                !doc.isFile && this.state(doc.id).dirty);
        window.clearTimeout(this.pushTimer);
        return pending.reduce(
            (chain, doc) => chain.then(() => this.pushText(doc.id)),
            Promise.resolve()
        );
    };

    project.changed = function () {
        // tell Snap! the project has unsaved changes
        var ide = this.ide;
        if (!ide) {return; }
        ide.scene.hasUnsavedEdits = true;
        if (ide.controlBar && ide.controlBar.updateLabel) {
            ide.controlBar.updateLabel();
        }
    };

    // following the selection ////////////////////////////////////////////

    project.activated = function (doc, byUser) {
        // the user picked a tab: select that sprite in Snap! too
        var target = this.targetFor(doc.id),
            ide = this.ide;
        this.keepGlobal = byUser && doc.id === 'global';
        if (!byUser || !ide || !target) {return; }
        if (ide.currentSprite !== target) {
            this.isSelecting = true;
            try {
                ide.selectSprite(target);
            } finally {
                this.isSelecting = false;
            }
            this.signature = this.computeSignature();
        }
    };

    project.spriteSelected = function (sprite) {
        // the user picked a sprite in Snap!: show its document
        var pane = CodePane.pane,
            id = this.idFor(sprite);
        if (!this.isActive() || this.isSelecting) {return; }
        this.keepGlobal = false;
        if (pane.document(id)) {
            pane.activate(id, false);
            this.signature = this.computeSignature();
        }
    };

    project.cursorMoved = function (doc, position) {
        // overridden / extended by highlight.js
        return [doc, position];
    };

    // wrapping the IDE ///////////////////////////////////////////////////

    function wrap(proto, name, after) {
        var original = proto[name];
        if (!original || original.codePaneWrapped) {return; }
        proto[name] = function () {
            var result = original.apply(this, arguments);
            if (project.ide === this) {
                try {
                    after.apply(this, arguments);
                } catch (err) {
                    window.console.error('CodePane ' + name, err);
                }
            }
            return result;
        };
        proto[name].codePaneWrapped = true;
    }

    wrap(IDE_Morph.prototype, 'recordUnsavedChanges', function (spriteName) {
        project.blocksEdited(spriteName || this.currentSprite.name);
    });

    wrap(IDE_Morph.prototype, 'selectSprite', function (sprite) {
        project.spriteSelected(sprite);
    });
}());
