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
    (IDE_Morph.prototype.recordUnsavedChanges), when it puts another scene
    in place (IDE_Morph.prototype.switchToScene) and, as a safety net, when
    a cheap signature of the project changes (sprites added / removed /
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

/*global IDE_Morph, SpriteMorph, StageMorph, Variable, localize*/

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
            pane.on('drop', data => this.dropped(data));
            pane.on('view', view => this.viewChanged(view));
            pane.on('built', () => this.buildFileMenu());
            if (pane.built) {
                this.buildFileMenu();
            }
            CodePane.languages.onChange(what => {
                if (what === 'current') {
                    // the documents are in another notation now
                    this.states.clear();
                }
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
        if (!pane.built) {return; }
        pane.setButtonVisible('run', CodePane.languages.supports('run'));
        pane.setButtonVisible('stop', CodePane.languages.supports('stop'));
        this.buildLanguageMenu();
        if (language) {
            pane.setPrompt(language.prompt || '>>>');
            pane.setPromptLabel(language.promptLabel, language.consoleTitle);
        }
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

    // what belongs to the project but is no block ////////////////////////

    project.store = {
        // One hidden global variable of the Snap! project holds, as JSON,
        // whatever the pane has to keep: the project's files, text that
        // has no blocks ... It is saved, loaded and shared with the
        // project like any other variable, and plain Snap! leaves it
        // alone. Its name comes from CodePane.config.stateName.
        name: function () {
            return (CodePane.config && CodePane.config.stateName) ||
                '__codepane__';
        },

        read: function (ide) {
            var variable = (ide || project.ide).globalVariables
                    .vars[this.name()],
                state;
            if (!variable || typeof variable.value !== 'string') {return {}; }
            try {
                state = JSON.parse(variable.value);
            } catch (err) {
                state = null;
            }
            return state && typeof state === 'object' ? state : {};
        },

        write: function (ide, state) {
            var vars = (ide || project.ide).globalVariables.vars,
                name = this.name(),
                text = JSON.stringify(state);
            if (vars[name]) {
                vars[name].value = text;
            } else if (text !== '{}') {
                vars[name] = new Variable(text, false, true); // hidden
            }
        },

        get: function (ide, key, fallback) {
            var state = this.read(ide);
            return Object.prototype.hasOwnProperty.call(state, key) ?
                state[key] : fallback;
        },

        set: function (ide, key, value) {
            var state = this.read(ide),
                isEmpty = value === undefined || value === null ||
                    (value instanceof Array && !value.length) ||
                    (typeof value === 'object' && !(value instanceof Array) &&
                        !Object.keys(value).length);
            if (isEmpty) {
                if (!Object.prototype.hasOwnProperty.call(state, key)) {
                    return;
                }
                delete state[key];
            } else {
                if (JSON.stringify(state[key]) === JSON.stringify(value)) {
                    return;
                }
                state[key] = value;
            }
            this.write(ide, state);
        }
    };

    // typed text, kept with the project //////////////////////////////////

    project.fingerprint = function (text) {
        // a short stand-in for a (long) text: FNV-1a, and the length
        var hash = 0x811c9dc5,
            i;
        text = String(text);
        for (i = 0; i < text.length; i += 1) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        return hash.toString(16) + ':' + text.length;
    };

    project.canonicalText = function (id) {
        // what the blocks of a document say by themselves, without any
        // memory of what was typed: the same blocks, the same text
        var language = CodePane.languages.current();
        return language.generate(
            this.targetFor(id),
            this.ide,
            {canonical: true}
        ).text;
    };

    project.rememberTexts = function () {
        // Keep, with the project, the text of every document that is not
        // simply what its blocks generate - next to a fingerprint of those
        // blocks. When the project is opened again and the blocks are
        // still the same, the text is the document again (loadTexts); if
        // they were changed in the meantime, the blocks are right.
        var pane = CodePane.pane,
            docs = {};
        if (!this.ide || !CodePane.languages.supports('generate') ||
                !CodePane.languages.supports('adopt')) {
            return; // (a language that cannot take its text back)
        }
        pane.documents.forEach(doc => {
            var canonical;
            if (doc.isFile || this.targetFor(doc.id) === undefined) {return; }
            try {
                canonical = this.canonicalText(doc.id);
            } catch (err) {
                return;
            }
            if (doc.text !== canonical) {
                docs[doc.id] = {
                    text: doc.text,
                    blocks: this.fingerprint(canonical)
                };
                if (this.state(doc.id).dirty) {
                    docs[doc.id].unread = true; // not valid code (yet)
                }
            }
        });
        this.store.set(this.ide, 'docs', docs);
    };

    project.loadTexts = function () {
        // a project was opened: the texts it was saved with wait here
        // until refresh() has looked at the blocks
        var stored = this.ide ? this.store.get(this.ide, 'docs', {}) : {};
        this.pendingTexts = stored && typeof stored === 'object' ?
            Object.assign({}, stored) : {};
    };

    project.restoreText = function (doc, state, generated) {
        // answer true if the document's text of last time is its text
        // again: it was kept, and the blocks have not changed since
        var kept = this.pendingTexts ? this.pendingTexts[doc.id] : null;
        if (!kept || !CodePane.languages.supports('adopt')) {return false; }
        delete this.pendingTexts[doc.id];
        if (typeof kept.text !== 'string' ||
                kept.blocks !== this.fingerprint(generated.text)) {
            return false;
        }
        doc.text = kept.text;
        state.generated = generated.text;
        state.map = [];
        state.mapText = generated.text;
        state.items = generated.items || [];
        state.dirty = !!kept.unread;
        state.toAdopt = !kept.unread;
        return true;
    };

    project.adoptPending = function (force) {
        // Text that came back with the project is only the document's
        // text so far. Tie its functions to their scripts again (so that
        // a block edit rewrites one function, not the document) - as soon
        // as the language can read text without making anyone wait.
        var pane = CodePane.pane,
            language = CodePane.languages.current(),
            waiting;
        if (!this.ide || !language || !language.adopt) {
            return Promise.resolve(0);
        }
        if (!force && language.isReady && !language.isReady()) {
            return Promise.resolve(0);
        }
        waiting = Array.from(this.states.keys()).filter(id =>
            this.states.get(id).toAdopt && pane.document(id));
        return waiting.reduce((chain, id) => chain.then(count => {
            var state = this.states.get(id),
                doc = pane.document(id),
                target = this.targetFor(id);
            if (!state || !state.toAdopt || !doc || target === undefined) {
                return count;
            }
            state.toAdopt = false;
            return Promise.resolve(language.adopt(doc.text, target, this.ide))
                .then(result => {
                    var generated;
                    if (pane.document(id) !== doc || state.dirty) {
                        return count;
                    }
                    generated = language.generate(target, this.ide);
                    state.generated = generated.text;
                    state.map = generated.map || [];
                    state.mapText = generated.text;
                    state.items = generated.items || [];
                    return count + (result && result.adopted || 0);
                }, err => {
                    window.console.error('CodePane adopt ' + id, err);
                    return count;
                });
        }), Promise.resolve(0));
    };

    project.viewChanged = function (view) {
        // the view a project was left in is the view it comes back in
        if (this.ide && !this.isRestoringView) {
            this.store.set(this.ide, 'view', view === 'code' ? 'code' : null);
        }
    };

    project.restoreView = function () {
        var pane = CodePane.pane,
            view = this.ide ? this.store.get(this.ide, 'view', null) : null;
        if (view === 'code' && pane.isOpen() && pane.view !== 'code') {
            this.isRestoringView = true;
            try {
                pane.setView('code');
            } finally {
                this.isRestoringView = false;
            }
        }
    };

    // files //////////////////////////////////////////////////////////////

    project.loadFiles = function () {
        // the files of the project that is open now
        var stored = this.ide ? this.store.get(this.ide, 'files', []) : [];
        this.files = (stored instanceof Array ? stored : []).filter(file =>
            file && typeof file.name === 'string'
        ).map(file => ({name: file.name, text: String(file.text || '')}));
        this.filesVersion = (this.filesVersion || 0) + 1;
    };

    project.saveFiles = function () {
        if (!this.ide) {return; }
        this.store.set(this.ide, 'files', this.files.map(file =>
            ({name: file.name, text: file.text})));
        this.filesVersion = (this.filesVersion || 0) + 1;
    };

    project.cleanFileName = function (name) {
        // a file name without folders or anything a file system minds
        var clean = String(name || '').split(/[\\/]/).pop()
            .replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim();
        return clean || 'file.txt';
    };

    project.uniqueFileName = function (name) {
        var clean = this.cleanFileName(name),
            dot = clean.lastIndexOf('.'),
            stem = dot > 0 ? clean.slice(0, dot) : clean,
            ext = dot > 0 ? clean.slice(dot) : '',
            candidate = clean,
            count = 1;
        while (this.files.some(file => file.name === candidate)) {
            count += 1;
            candidate = stem + '_' + count + ext;
        }
        return candidate;
    };

    project.file = function (name) {
        return this.files.find(file => file.name === name) || null;
    };

    project.addFile = function (name, text, options) {
        // add a file to the project (replacing one of the same name if
        // options.replace), show it as a tab; answers its document id
        var existing = options && options.replace ?
                this.file(this.cleanFileName(name)) : null,
            file = existing || {name: this.uniqueFileName(name), text: ''};
        file.text = String(text === undefined || text === null ? '' : text);
        if (!existing) {
            this.files.push(file);
        }
        this.saveFiles();
        this.changed();
        if (this.isActive()) {
            this.refresh(false);
            if (!options || options.activate !== false) {
                CodePane.pane.activate('file:' + file.name, false);
            }
        }
        return 'file:' + file.name;
    };

    project.removeFile = function (name) {
        var index = this.files.findIndex(file => file.name === name);
        if (index < 0) {return false; }
        this.files.splice(index, 1);
        this.saveFiles();
        this.changed();
        if (this.isActive()) {
            this.refresh(true);
        }
        return true;
    };

    project.openInto = function (id, text) {
        // make the text the text of a document - for a document that
        // stands for blocks, as if it had been typed there
        var pane = CodePane.pane,
            doc = pane.document(id),
            file;
        if (!doc) {return Promise.resolve(false); }
        pane.setText(id, text);
        if (doc.isFile) {
            file = this.file(id.slice(5));
            if (file) {
                file.text = text;
                this.saveFiles();
                this.changed();
            }
            return Promise.resolve(true);
        }
        this.state(id).dirty = true;
        return this.pushText(id);
    };

    project.documentFileName = function (doc) {
        // the name a document is saved under: "Sprite.py"
        var language = CodePane.languages.current(),
            ext = language && language.fileExtensions ?
                language.fileExtensions[0] : '.txt';
        if (doc.isFile) {return doc.title; }
        return this.cleanFileName(String(doc.title).replace(/\s+/g, '_')) +
            ext;
    };

    project.saveDocument = function (id) {
        var pane = CodePane.pane,
            doc = pane.document(id || pane.activeId);
        if (!doc) {return null; }
        pane.download(this.documentFileName(doc), doc.text || '');
        return this.documentFileName(doc);
    };

    project.receive = function (files, intoActive) {
        // files: [{name, text}] from the disk. One file may go *into* the
        // active document; everything else becomes files of the project.
        var pane = CodePane.pane,
            active = pane.activeDocument(),
            last = null;
        if (!files.length) {return Promise.resolve(null); }
        if (intoActive && files.length === 1 && active) {
            return this.openInto(active.id, files[0].text).then(() => {
                pane.announce(files[0].name + ' ' + tr('opened'), false);
                return active.id;
            });
        }
        files.forEach(file => {
            last = this.addFile(file.name, file.text, {activate: false});
        });
        if (last && this.isActive()) {
            pane.activate(last, false);
        }
        pane.announce(files.length === 1 ?
            files[0].name + ' ' + tr('added') :
            files.length + ' ' + tr('files added'), false);
        return Promise.resolve(last);
    };

    project.dropped = function (data) {
        // files were dropped onto the pane
        var pane = CodePane.pane,
            files = data && data.files ? Array.from(data.files) : [],
            active = pane.activeDocument();
        if (!files.length) {return Promise.resolve(null); }
        return pane.readFiles(files).then(read =>
            // a single file dropped onto an empty document is its text
            this.receive(read, read.length === 1 && !!active &&
                !active.isFile && !String(active.text || '').trim()));
    };

    project.acceptedFiles = function () {
        var extensions = ['.txt', '.csv', '.json', '.md'];
        CodePane.languages.list().forEach(language =>
            (language.fileExtensions || []).forEach(ext => {
                if (!extensions.includes(ext)) {extensions.unshift(ext); }
            }));
        return extensions.join(',');
    };

    project.buildFileMenu = function () {
        var pane = CodePane.pane;
        if (!pane.built || pane.buttons.file) {return; }
        pane.addMenu({
            id: 'file',
            label: tr('File'),
            icon: 'file',
            hint: tr('Open, add, save and remove files'),
            before: 'view-split',
            items: () => {
                var doc = pane.activeDocument();
                return [
                    {
                        id: 'open',
                        label: tr('Open into this document…'),
                        disabled: !doc || !!doc.readOnly,
                        action: () => pane.chooseFiles({
                            accept: this.acceptedFiles()
                        }).then(files => this.receive(files, true))
                    },
                    {
                        id: 'add',
                        label: tr('Add files…'),
                        action: () => pane.chooseFiles({
                            multiple: true,
                            accept: this.acceptedFiles()
                        }).then(files => this.receive(files, false))
                    },
                    {
                        id: 'new',
                        label: tr('New file…'),
                        action: () => this.newFile()
                    },
                    null,
                    {
                        id: 'save',
                        label: tr('Save as') + ' ' +
                            (doc ? this.documentFileName(doc) : ''),
                        disabled: !doc,
                        action: () => this.saveDocument()
                    },
                    null,
                    {
                        id: 'remove',
                        label: tr('Remove this file'),
                        disabled: !doc || !doc.isFile,
                        action: () => this.removeFile(doc.title)
                    }
                ].concat(this.exampleItems());
            }
        });
    };

    project.exampleItems = function () {
        // the example projects the language comes with, if any, at the
        // end of the File menu: {id, name, hint} each, opened by its id
        var language = CodePane.languages.current(),
            list = language && language.examples && language.openExample ?
                language.examples() : [];
        if (!list.length) {return []; }
        return [null].concat(list.map(each => ({
            id: 'example-' + each.id,
            label: tr('Example') + ': ' + each.name,
            hint: each.hint || null,
            action: () => language.openExample(each.id)
        })));
    };

    project.buildLanguageMenu = function () {
        // with more than one language around, the toolbar says which one
        // the pane is showing, and lets one choose
        var pane = CodePane.pane,
            languages = CodePane.languages,
            current = languages.current();
        if (!pane.built) {return; }
        if (!pane.buttons.language) {
            if (languages.list().length < 2) {return; }
            pane.addMenu({
                id: 'language',
                label: current ? current.name : tr('Language'),
                hint: tr('The language the code is shown in'),
                before: 'view-split',
                items: () => languages.list().map(language => ({
                    id: language.id,
                    label: language.name,
                    checked: language === languages.current(),
                    action: () => languages.setCurrent(language.id)
                }))
            });
        }
        pane.setButtonVisible('language', languages.list().length > 1);
        pane.setButtonLabel('language', current ? current.name :
            tr('Language'));
    };

    project.newFile = function () {
        // ask for a name - in one of Snap!'s dialogs - and add an empty
        // file of that name; answers a promise for the id of its document
        // (null if there is none)
        var language = CodePane.languages.current(),
            ext = language && language.fileExtensions ?
                language.fileExtensions[0] : '.txt';
        return CodePane.pane.askText(
            tr('Name of the new file'),
            'module' + ext
        ).then(name => {
            if (name === null || !String(name).trim()) {return null; }
            return this.addFile(String(name).trim(), '');
        });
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
            hint: tr('A file of the project'),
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

    project.sceneSwitched = function () {
        // Snap! has put another scene in place: a new project, one that
        // was opened, the IDE rebuilt. What was typed and has not become
        // blocks yet was typed for the last one. What is typed from now on
        // is for this one - so its documents are shown as soon as Snap! is
        // done, not at the next look at the project (poll): until then the
        // pane would go on showing the last one's, and what was typed
        // into them would be lost with them.
        window.clearTimeout(this.pushTimer);
        window.clearTimeout(this.pullTimer);
        if (this.sceneCheck) {return; }
        this.sceneCheck = Promise.resolve().then(() => {
            this.sceneCheck = null;
            this.poll();
        });
    };

    project.poll = function () {
        var signature;
        if (!this.isActive()) {return; }
        signature = this.computeSignature();
        if (signature !== this.signature ||
                this.variablesSeen !== this.ide.globalVariables) {
            // sprites came or went - or the whole project is another one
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
        if (this.variablesSeen !== ide.globalVariables) {
            // another project: it has files of its own, and nothing that
            // was typed for the last one is its text
            this.variablesSeen = ide.globalVariables;
            this.loadFiles();
            this.loadTexts();
            this.states.clear();
            structureChanged = true;
            window.setTimeout(() => this.restoreView(), 0);
        }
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
            if (!result.error && this.restoreText(doc, state, result)) {
                return; // the text the project was saved with
            }
            if (existing && state.generated === result.text) {
                // nothing changed in the blocks: keep the user's own text
                doc.text = existing.text;
                doc.markers = existing.markers;
            } else {
                doc.text = result.text;
                state.toAdopt = false; // the blocks have moved on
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
        this.rememberTexts();
        this.adoptPending(false);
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
                this.saveFiles();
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
            scope = this.ide ? this.ide.globalVariables : null,
            target,
            text = doc ? doc.text : null,
            state;
        if (!scope || scope !== this.variablesSeen) {
            // another project is in place than the one this text was
            // typed for (see sceneSwitched): it is not this one's code
            return Promise.resolve(false);
        }
        target = this.targetFor(id);
        state = this.state(id);
        if (!doc || target === undefined || !language || !language.parse) {
            return Promise.resolve(false);
        }
        window.clearTimeout(this.pushTimer);
        return Promise.resolve(language.parse(text, target, this.ide))
            .then(result => {
                var current = pane.document(id),
                    generated;
                if (!this.ide || this.ide.globalVariables !== scope) {
                    return false; // another project by now
                }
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
                    // what was typed is kept with the project all the same
                    this.rememberTexts();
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

    wrap(IDE_Morph.prototype, 'switchToScene', function () {
        project.sceneSwitched();
    });

    // a source file dropped onto Snap! itself (which would import it as a
    // text value for a variable) goes to the pane
    (function () {
        var original = IDE_Morph.prototype.droppedText;
        if (!original || original.codePaneWrapped) {return; }
        IDE_Morph.prototype.droppedText = function (aString, name, fileType) {
            var language = name ? CodePane.languages.forFileName(name) : null;
            if (project.ide === this && language && project.isActive() &&
                    !/^\s*</.test(aString)) {
                return project.receive([{
                    name: name,
                    text: String(aString).replace(/\r\n?/g, '\n')
                }], false);
            }
            return original.apply(this, arguments);
        };
        IDE_Morph.prototype.droppedText.codePaneWrapped = true;
    }());
}());
