/*

    pane.js

    the code pane: a text view of a Snap! project next to its blocks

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
    The pane is a morph, docked next to the IDE in Snap!'s own world
    (dock.js) and drawn with Snap!'s widgets (morphs.js):

        toolbar     run / stop, file, language, view, dock side, help, close
        tabs        one tab per document (the project's scripts, files)
        the editor  native text, in a hole of the pane (editor.js)
        status      a one-line live region
        handle      resizes the console
        console     title, Clear, and - native text again - its log and
                    its input line

    This file is what the pane shows and does. It knows nothing about any
    particular language (languages.js) or about how documents relate to
    sprites (project.js); it shows documents, reports what the user does
    through events, and offers a few services:

        CodePane.pane.open({view: 'split' | 'code'})
        CodePane.pane.close()
        CodePane.pane.setDocuments([{id, title, text, readOnly, hint}])
        CodePane.pane.activate(id)
        CodePane.pane.setText(id, text)
        CodePane.pane.setStatus(text, kind)       kind: info | ok | busy |
                                                        warning | error
        CodePane.pane.announce(text, assertive)
        CodePane.pane.print(text, stream)         stream: out | err | in |
                                                          result | info
        CodePane.pane.addButton({id, label, ...})
        CodePane.pane.addMenu({id, label, items})
        CodePane.pane.on(event, callback)

    events: open, close, view, side, activate(doc), edit(doc, text),
            cursor(doc, position), run, stop, input(text), built

    accessibility
    -------------
    * every control is a morph with a parallel element of the matching
      role (toolbar, button, tab list, tab, separator, status), a stop of
      the world's Tab ring, and follows the matching WAI-ARIA Authoring
      Practices pattern; menus are Snap!'s menus, the help is a Snap!
      dialog
    * F6 / Shift+F6 cycle keyboard focus between Snap!, the editor and the
      console; Escape then Tab leaves the editor
    * status changes are announced by the status line (a live region),
      errors through the world's live region

    prerequisites:
    --------------
    needs dock.js, morphs.js, editor.js, languages.js

*/

/*global localize, IDE_Morph, DialogBoxMorph, TextMorph, MorphicPreferences,
Point, WHITE, ZOOM*/


/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        pane;

    if (CodePane.pane) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    function el(tag, attributes, children) {
        // tiny DOM builder: el('div', {class: 'x', role: 'log'}, 'text')
        var node = document.createElement(tag);
        Object.keys(attributes || {}).forEach(key => {
            var value = attributes[key];
            if (value === null || value === undefined || value === false) {
                return;
            }
            if (key === 'class') {
                node.className = value;
            } else if (key === 'text') {
                node.textContent = value;
            } else {
                node.setAttribute(key, value === true ? '' : value);
            }
        });
        [].concat(children || []).forEach(child => {
            if (child === null || child === undefined) {return; }
            node.appendChild(
                typeof child === 'string' ?
                    document.createTextNode(child) : child
            );
        });
        return node;
    }

    pane = CodePane.pane = {
        morph: null,        // the CodePaneMorph (morphs.js)
        built: false,
        ide: null,
        editor: null,       // the editor instance (editor.js)
        editorReady: null,  // promise for it
        view: 'none',       // 'none' | 'split' | 'code'
        documents: [],
        activeId: null,
        listeners: {},
        buttons: {},        // id -> CodePaneButtonMorph
        menus: {},          // id -> {open, close}
        history: [],        // console input history
        historyIndex: -1,
        promptText: '>>>',  // what stands in front of the console's input
        promptLabel: null,  // its name for assistive technology
        statusText: '',
        statusKind: 'info',
        runState: 'idle',
        maxOutputNodes: 2000,
        consoleShare: 0.3,  // share of the pane's height
        stageShare: 0.3,    // the stage's largest share of the IDE's width
                            // while blocks and code are side by side
        minStageRatio: 0.25,
        stageBefore: null,  // the stage's scale before the pane opened
        themeKey: null,     // (morphs.js) what the pane is coloured for
        zoom: null          // the world's magnification the texts follow
    };

    // the element of the page that everything of the pane is inside: the
    // parallel element of its morph. null while the pane is closed.
    Object.defineProperty(pane, 'element', {
        get: function () {
            return this.morph ? this.morph.rootElement() : null;
        },
        enumerable: true
    });

    pane.world = function () {
        return this.morph && this.morph.world() ||
            (this.ide ? this.ide.world() : null) || window.world || null;
    };

    // events /////////////////////////////////////////////////////////////

    pane.on = function (name, callback) {
        (this.listeners[name] = this.listeners[name] || []).push(callback);
        return this;
    };

    pane.emit = function (name) {
        var args = Array.prototype.slice.call(arguments, 1);
        (this.listeners[name] || []).slice().forEach(callback => {
            try {
                callback.apply(this, args);
            } catch (err) {
                // one bad listener must not break the pane
                window.console.error('CodePane listener for ' + name, err);
            }
        });
    };

    // building ///////////////////////////////////////////////////////////

    pane.build = function () {
        // The native texts first - the editor's place and the console's
        // log and input line, ordinary HTML - then the morph that shows
        // them in its holes, with everything else drawn around them.
        if (this.built) {return this.morph; }

        this.editorHost = el('div', {class: 'cp-editor-host'});
        this.panel = el('div', {
            class: 'cp-panel',
            id: 'cp-panel',
            role: 'tabpanel'
        }, this.editorHost);

        this.output = el('div', {
            class: 'cp-output',
            id: 'cp-output',
            role: 'log',
            tabindex: '0',
            'aria-label': tr('Console output')
        });
        this.prompt = el('label', {
            class: 'cp-prompt',
            for: 'cp-input',
            text: '>>>'
        });
        this.input = el('textarea', {
            class: 'cp-input',
            id: 'cp-input',
            rows: '1',
            spellcheck: 'false',
            autocapitalize: 'off',
            autocomplete: 'off',
            'aria-label': tr('Console input'),
            'aria-describedby': 'cp-input-hint'
        });
        this.consoleSurface = el('div', {
            class: 'cp-console-text',
            id: 'cp-console-text'
        }, [
            // Snap!'s parallel tree is an "application": a screen reader
            // hands every key to it. The log is something to read line by
            // line, so it says that it is a document.
            el('div', {class: 'cp-output-frame', role: 'document'},
                this.output),
            el('div', {class: 'cp-input-row'}, [
                this.prompt,
                this.input,
                el('span', {
                    class: 'cp-sr-only',
                    id: 'cp-input-hint',
                    text: tr(
                        'Enter runs the input, Shift+Enter adds a line, ' +
                        'Up and Down recall earlier input.'
                    )
                })
            ])
        ]);

        this.morph = new CodePane.morphs.CodePaneMorph(this);
        this.themeKey = CodePane.themeKey();
        this.built = true;

        this.buildToolbar();
        this.wireConsole();

        // a file dropped on the pane is the pane's, not Snap!'s (which
        // listens on window and would import it as data, or as a project)
        window.addEventListener('drop', event => this.dropped(event), true);
        document.addEventListener('keydown', event =>
            this.globalKeydown(event), true);
        document.addEventListener('keydown', event =>
            this.keyUsedUp(event), false);

        this.setStatus(tr('Ready'), 'info');
        this.refreshPrompt();
        this.emit('built');
        return this.morph;
    };

    pane.relayout = function () {
        // something of the pane's chrome has changed its size or its place
        // in the order of things
        var morph = this.morph;
        if (!morph) {return; }
        morph.renumber();
        morph.fixLayout();
        morph.changed();
    };

    pane.dropped = function (event) {
        var data = event.dataTransfer,
            world = this.world(),
            morph = this.morph,
            box,
            inPane;
        if (!this.isOpen() || !morph || !world || !data || !data.files ||
                !data.files.length) {
            return;
        }
        box = world.worldCanvas.getBoundingClientRect();
        inPane = CodePane.dock.contains(event.target) ||
            morph.bounds.containsPoint(new Point(
                (event.clientX - box.left) / ZOOM,
                (event.clientY - box.top) / ZOOM
            ));
        if (!inPane) {return; }
        event.preventDefault();
        event.stopPropagation();
        this.emit('drop', data);
    };

    // toolbar ////////////////////////////////////////////////////////////

    pane.addButton = function (spec) {
        // spec: {id, label, icon, hint, action, toggle, before, end,
        // primary, haspopup}. Answer the button (a CodePaneButtonMorph).
        // `toggle` makes it a button that is on or off; `before` names
        // the button it goes in front of.
        var button;
        this.build();
        button = new CodePane.morphs.CodePaneButtonMorph(spec, this);
        this.morph.toolbar.addButton(
            button,
            spec.before ? this.buttons[spec.before] : null
        );
        this.buttons[spec.id] = button;
        this.relayout();
        return button;
    };

    pane.addMenu = function (spec) {
        // spec: {id, label, icon, hint, before, items: function () -> [
        //     {id, label, action, checked, disabled} | null (a line)]}
        // A toolbar button that opens a menu - one of Snap!'s menus:
        // Enter, Space or Down open it, the arrow keys move, Escape
        // closes it and goes back to the button. An item with `checked`
        // is one of several to choose from; a disabled item is left out
        // (Snap!'s menus list what can be done).
        var button = this.addButton(Object.assign({}, spec, {menu: true}));
        this.menus[spec.id] = {
            open: () => button.openMenu(),
            close: () => {
                var world = this.world();
                if (world && world.activeMenu) {
                    world.activeMenu.destroy();
                }
            }
        };
        return button;
    };

    pane.chooseFiles = function (options) {
        // let the user pick files from the disk; answers a promise for
        // [{name, text}] (empty if nothing was picked). options:
        // {multiple, accept}
        var input = this.fileInput;
        if (!input) {
            input = this.fileInput = el('input', {
                type: 'file',
                class: 'cp-file-input',
                id: 'cp-file-input',
                tabindex: '-1',
                'aria-hidden': 'true',
                hidden: ''
            });
            document.body.appendChild(input);
        }
        input.multiple = !!(options && options.multiple);
        input.accept = options && options.accept || '';
        input.value = '';
        return new Promise(resolve => {
            input.onchange = () => resolve(
                this.readFiles(Array.from(input.files || []))
            );
            // (no event tells that the dialog was cancelled: the promise
            // of a cancelled dialog simply stays open)
            input.click();
        });
    };

    pane.readFiles = function (files) {
        // answer a promise for [{name, text}] of File objects
        return Promise.all(files.map(file =>
            file.text().then(text => ({
                name: file.name,
                text: text.replace(/\r\n?/g, '\n')
            }))
        ));
    };

    pane.download = function (name, text, type) {
        // hand a text to the user as a file
        var url = URL.createObjectURL(new Blob(
                [text],
                {type: type || 'text/plain;charset=utf-8'}
            )),
            link = el('a', {href: url, download: name, hidden: ''});
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    pane.setButtonLabel = function (id, label) {
        var button = this.buttons[id];
        if (button && button.spec.label !== label) {
            button.setLabel(label);
            this.relayout();
        }
    };

    pane.setButtonEnabled = function (id, enabled) {
        // disabled toolbar buttons stay focusable so they remain discoverable
        var button = this.buttons[id];
        if (button) {
            button.setEnabled(!!enabled);
        }
    };

    pane.setButtonVisible = function (id, visible) {
        var button = this.buttons[id];
        if (!button || button.isVisible === !!visible) {return; }
        if (visible) {
            button.show();
        } else {
            button.hide();
        }
        this.relayout();
    };

    pane.setButtonPressed = function (id, pressed) {
        var button = this.buttons[id];
        if (button) {
            button.setPressed(pressed);
        }
    };

    pane.buildToolbar = function () {
        this.addButton({
            id: 'run',
            label: tr('Run'),
            icon: 'run',
            primary: true,
            hint: tr('Run the program') + ' (Ctrl+Enter)',
            action: () => this.emit('run')
        });
        this.addButton({
            id: 'stop',
            label: tr('Stop'),
            icon: 'stop',
            hint: tr('Stop the program') + ' (Ctrl+.)',
            action: () => this.emit('stop')
        });
        this.addButton({
            id: 'view-split',
            label: tr('Blocks and code'),
            icon: 'split',
            toggle: true,
            hint: tr('Show the blocks and the code side by side'),
            action: () => this.setView('split')
        });
        this.addButton({
            id: 'view-code',
            label: tr('Code only'),
            icon: 'code',
            toggle: true,
            hint: tr('Show the code and the stage, hide the blocks'),
            action: () => this.setView('code')
        });
        this.addButton({
            id: 'side',
            label: tr('Dock below'),
            icon: 'below',
            toggle: true,
            hint: tr('Put the code pane below Snap! instead of beside it'),
            action: () => this.setSide(
                CodePane.dock.side === 'bottom' ? 'right' : 'bottom'
            )
        });
        this.addButton({
            id: 'help',
            label: tr('Keys'),
            icon: 'help',
            end: true,
            haspopup: 'dialog',
            hint: tr('Keyboard shortcuts'),
            action: () => this.showHelp()
        });
        this.addButton({
            id: 'close',
            label: tr('Close'),
            icon: 'close',
            end: true,
            hint: tr('Close the code pane'),
            action: () => this.close(true)
        });
        // nothing can run until a language says it can
        this.setButtonVisible('run', false);
        this.setButtonVisible('stop', false);
        this.setRunState('idle');
    };

    pane.setRunState = function (state) {
        // idle | loading | running | listening - a language reports what
        // its program is doing; the buttons follow
        var active = state === 'running' || state === 'listening',
            root = this.element;
        this.runState = state;
        this.setButtonEnabled('stop', active);
        this.setButtonEnabled('run', state !== 'loading');
        if (root) {
            root.dataset.runState = state;
        }
        this.emit('runstate', state);
    };

    pane.helpRows = function () {
        return [
            ['F6', tr('next area: Snap!, editor, console')],
            ['Shift+F6', tr('previous area')],
            ['Tab, Shift+Tab', tr('next / previous control')],
            ['Escape, Tab', tr('leave the editor (Tab alone indents)')],
            ['Ctrl+M', tr('editor: switch Tab between indenting and ' +
                'moving focus')],
            ['F8', tr('editor: go to the next problem')],
            ['Alt+F1', tr('editor: accessibility help')],
            ['Ctrl+Enter', tr('run the program (in the editor)')],
            ['Ctrl+.', tr('stop')],
            [tr('Left / Right'), tr('move within the toolbar and the tabs')],
            [tr('Down'), tr('on a menu button: open its menu')],
            ['Ctrl+L', tr('in the console: clear the log')],
            [tr('Arrow keys'), tr('on a handle: resize')],
            [tr('Home / End'), tr('on a handle: largest / smallest')],
            ['Enter', tr('in the console: run the input')],
            ['Shift+Enter', tr('in the console: new line')],
            [tr('Up / Down'), tr('in the console: earlier / later input')]
        ];
    };

    pane.showHelp = function () {
        // the keyboard shortcuts, in one of Snap!'s dialogs. Its text is
        // the dialog's description, so a screen reader reads it out.
        var world = this.world(),
            dialog,
            body;
        if (!world) {return null; }
        dialog = new DialogBoxMorph();
        dialog.key = 'codepane-help';
        body = new TextMorph(
            this.helpRows().map(row =>
                row[0] + '  —  ' + row[1]).join('\n'),
            dialog.fontSize,
            dialog.fontStyle,
            true,
            false,
            'left',
            null,
            null,
            MorphicPreferences.isFlat ? null : new Point(1, 1),
            WHITE
        );
        dialog.labelString = tr('Keyboard shortcuts');
        dialog.createLabel();
        dialog.addBody(body);
        dialog.addButton('ok', tr('Close'));
        dialog.fixLayout();
        dialog.popUp(world);
        return dialog;
    };

    pane.askText = function (title, value) {
        // ask the user for a line of text, in one of Snap!'s dialogs;
        // answers a promise for it - null if the dialog went away without
        // an answer (cancelled, or replaced by the next one)
        var world = this.world();
        return new Promise(resolve => {
            var dialog,
                answered = false,
                answer = text => {
                    if (!answered) {
                        answered = true;
                        resolve(text);
                    }
                };
            if (!world) {return resolve(null); }
            dialog = new DialogBoxMorph(null, answer);
            dialog.key = 'codepane-ask';
            dialog.destroy = function () {
                DialogBoxMorph.prototype.destroy.call(this);
                answer(null);
            };
            dialog.prompt(title, value || '', world);
        });
    };

    // documents and tabs /////////////////////////////////////////////////

    pane.tabId = function (doc) {
        return 'cp-tab-' + String(doc.id).replace(/[^A-Za-z0-9_-]/g, '_');
    };

    pane.setDocuments = function (documents, activeId) {
        // replace the document list. Each document: {id, title, text,
        // readOnly, hint}. Keeps the active document if it still exists.
        var previous = this.activeId;
        this.documents = documents.slice();
        if (activeId !== undefined && this.document(activeId)) {
            this.activeId = activeId;
        } else if (!this.document(previous)) {
            this.activeId = this.documents.length ? this.documents[0].id : null;
        }
        this.renderTabs();
        this.showActiveDocument();
    };

    pane.document = function (id) {
        return this.documents.find(doc => doc.id === id) || null;
    };

    pane.activeDocument = function () {
        return this.document(this.activeId);
    };

    pane.renderTabs = function () {
        var morph = this.morph,
            world,
            hadFocus;
        if (!morph) {return; }
        world = morph.world();
        hadFocus = !!world &&
            morph.tabs.tabs.indexOf(world.focusedMorph) > -1;
        if (morph.tabs.setDocuments(this.documents)) {
            // other tabs than before
            this.relayout();
            if (hadFocus) {
                this.focusActiveTab();
            }
        }
    };

    pane.focusActiveTab = function () {
        var world = this.morph ? this.morph.world() : null,
            tab = this.morph ? this.morph.tabs.tabFor(this.activeId) : null;
        if (world && tab && world.setFocus) {
            world.setFocus(tab, {
                viaKeyboard: world.lastInputWasKeyboard,
                force: true
            });
        }
    };

    pane.activate = function (id, byUser) {
        var doc = this.document(id);
        if (!doc) {return; }
        if (this.activeId !== id) {
            this.activeId = id;
            this.renderTabs();
            this.showActiveDocument();
        }
        this.emit('activate', doc, !!byUser);
    };

    pane.editorLanguageFor = function (doc) {
        var current = CodePane.languages.current(),
            language = doc && doc.isFile ?
                CodePane.languages.forFileName(doc.title) : current;
        if (doc && doc.isFile && !language) {
            return 'plaintext';
        }
        return language ? language.editorLanguage || 'plaintext' :
            'plaintext';
    };

    pane.showActiveDocument = function () {
        // put the active document into the editor
        var doc = this.activeDocument();
        if (!this.built) {return; }
        if (doc) {
            // (the tab's parallel element: its text is the title)
            this.panel.setAttribute('aria-labelledby', this.tabId(doc));
        } else {
            this.panel.removeAttribute('aria-labelledby');
        }
        if (!this.editor) {return; }
        // a document switch starts a fresh undo history; an update of the
        // document that is already showing stays undoable
        this.editor.setValue(
            doc ? doc.text || '' : '',
            {reset: this.shownId !== (doc ? doc.id : null)}
        );
        this.shownId = doc ? doc.id : null;
        if (this.editor.setLanguage) {
            // a file is coloured by what it is (helpers.py, words.txt)
            this.editor.setLanguage(this.editorLanguageFor(doc));
        }
        this.editor.setReadOnly(!doc || !!doc.readOnly);
        this.editor.setLabel(this.editorLabel(doc));
        this.editor.setMarkers(doc && doc.markers ? doc.markers : []);
    };

    pane.editorLabel = function (doc) {
        var language = CodePane.languages.current(),
            name = language ? language.name : tr('Code');
        if (!doc) {return name; }
        if (doc.isFile) {
            // a file is what its name says, whatever the language
            return tr('File') + ' ' + doc.title +
                (doc.readOnly ? ', ' + tr('read only') : '');
        }
        return name + ' ' + tr('code for') + ' ' + doc.title +
            (doc.readOnly ? ', ' + tr('read only') : '');
    };

    pane.setText = function (id, text) {
        // programmatic change of a document's text (does not emit 'edit')
        var doc = this.document(id);
        if (!doc) {return; }
        doc.text = text;
        if (id === this.activeId && this.editor) {
            this.editor.setValue(text);
        }
    };

    pane.getText = function (id) {
        var doc = this.document(id === undefined ? this.activeId : id);
        return doc ? doc.text || '' : '';
    };

    pane.setMarkers = function (id, markers) {
        var doc = this.document(id);
        if (!doc) {return; }
        doc.markers = markers || [];
        if (id === this.activeId && this.editor) {
            this.editor.setMarkers(doc.markers);
        }
    };

    // the editor /////////////////////////////////////////////////////////

    pane.createEditor = function () {
        var language = CodePane.languages.current(),
            doc = this.activeDocument();
        if (this.editorReady) {return this.editorReady; }
        this.editorHost.setAttribute('aria-busy', 'true');
        this.editorReady = CodePane.editor.create(this.editorHost, {
            value: doc ? doc.text || '' : '',
            label: this.editorLabel(doc),
            language: language ? language.editorLanguage : null,
            readOnly: !doc || !!doc.readOnly,
            theme: this.isDark() ? 'dark' : 'bright'
        }).then(editor => {
            this.editor = editor;
            this.editorHost.removeAttribute('aria-busy');
            if (CodePane.editor.fellBackFrom) {
                // the richer editor could not be loaded (offline?)
                this.setStatus(
                    tr('Using the plain text editor') + ' (' +
                        CodePane.editor.fellBackFrom + ' ' +
                        tr('could not be loaded') + ')',
                    'warning'
                );
            }
            editor.onChange(text => {
                var active = this.activeDocument();
                if (!active) {return; }
                active.text = text;
                this.emit('edit', active, text);
            });
            editor.onCursor(position => {
                var active = this.activeDocument();
                if (active) {
                    this.emit('cursor', active, position);
                }
            });
            if (editor.setZoom) {
                editor.setZoom(ZOOM);
            }
            this.morph.colorHoles(); // (it may have a colour of its own)
            this.showActiveDocument();
            this.emit('editor', editor);
            return editor;
        });
        return this.editorReady;
    };

    // what the editor's hole (morphs.js) asks

    pane.enterEditor = function (backwards) {
        // the Tab ring has arrived at the editor
        var stops = this.editorStops();
        if (backwards && stops.length > 1) {
            return stops[stops.length - 1].focus();
        }
        if (this.editor) {
            this.editor.focus();
        }
    };

    pane.editorWantsTab = function () {
        // does the editor use the Tab key that was just pressed itself?
        // (it indents - until Escape was pressed, see editor.js)
        return !!this.editor && !!this.editor.wantsTab &&
            this.editor.wantsTab();
    };

    pane.editorStops = function () {
        // what Tab walks through inside the editor's hole once the editor
        // lets go of the key: an editor with a list of problems below it
        // has that list, a richer one is one stop
        if (!this.editor || this.editor.kind !== 'textarea') {return []; }
        return CodePane.editor.tabbables(this.panel);
    };

    pane.editorBackground = function () {
        // the colour behind the editor's text ([r, g, b]) if it is not the
        // one Snap!'s theme puts behind text
        return this.editor && this.editor.background ?
            this.editor.background() : null;
    };

    pane.leave = function (host, backwards) {
        // move focus to the control after / before a native text (which
        // has decided that a Tab key is not for it)
        var hole = CodePane.dock.holeOf(host);
        if (!hole) {return false; }
        return CodePane.dock.tabFrom(hole, backwards);
    };

    // status and announcements ///////////////////////////////////////////

    pane.setStatus = function (text, kind) {
        // the status line is a polite live region
        if (!this.built) {return; }
        kind = kind || 'info';
        if (this.statusText === text && this.statusKind === kind) {
            return;
        }
        this.statusText = text;
        this.statusKind = kind;
        this.morph.status.setText(text, kind);
    };

    pane.announce = function (text, assertive) {
        // speak without changing what is on screen - unless it is polite,
        // then the status line says it
        var world;
        if (!this.built) {return; }
        if (!assertive) {
            return this.setStatus(text, this.statusKind);
        }
        world = this.world();
        if (world && world.announce) {
            world.announce(text, {assertive: true});
        }
    };

    // console ////////////////////////////////////////////////////////////

    pane.print = function (text, stream) {
        // append text to the console output. Chunks of the same stream are
        // joined; a chunk need not end with a newline.
        var out = this.output,
            last,
            atBottom,
            node;
        if (!out || text === null || text === undefined || text === '') {
            return;
        }
        last = out.lastElementChild;
        atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 8;
        stream = stream || 'out';
        text = String(text);
        if (last && last.dataset.stream === stream &&
                !last.textContent.endsWith('\n')) {
            last.textContent += text;
        } else {
            node = el('span', {
                class: 'cp-line cp-stream-' + stream,
                'data-stream': stream,
                text: text
            });
            out.appendChild(node);
        }
        while (out.childElementCount > this.maxOutputNodes) {
            out.removeChild(out.firstElementChild);
        }
        if (atBottom) {
            out.scrollTop = out.scrollHeight;
        }
    };

    pane.println = function (text, stream) {
        var last = this.output ? this.output.lastElementChild : null;
        if (last && !last.textContent.endsWith('\n')) {
            last.textContent += '\n';
        }
        this.print(String(text) + '\n', stream);
    };

    pane.consoleText = function () {
        return this.output ? this.output.textContent : '';
    };

    pane.clearConsole = function () {
        if (!this.output) {return; }
        this.output.textContent = '';
        this.emit('clear');
    };

    // The input line of the console is the prompt of the language's
    // interactive mode (Python's >>>) and nothing else. A program that
    // asks its user something - input() - does that on the stage, with
    // Snap!'s own "ask": this line never turns into a question.

    pane.setPrompt = function (text) {
        // what stands in front of the console's input line
        this.promptText = String(text || '').trim() || '>>>';
        this.refreshPrompt();
    };

    pane.setPromptLabel = function (label, title) {
        // the name of the input line for assistive technology, and what
        // the title of the console says - "Console" unless the language
        // has something to add (which interactive mode this is)
        this.promptLabel = label || null;
        this.consoleTitleText = title || null;
        this.refreshPrompt();
    };

    pane.refreshPrompt = function () {
        if (!this.built) {return; }
        this.prompt.textContent = this.promptText;
        this.input.setAttribute('aria-label',
            this.promptLabel || tr('Console input'));
        this.morph.setConsoleTitle(this.consoleTitleText || tr('Console'));
    };

    pane.echo = function (text, prompt, continuation) {
        // show what was entered, behind the prompt it was entered at
        var lines = String(text).split('\n'),
            shown = this.output.textContent;
        if (shown && !shown.endsWith('\n')) {
            this.print('\n', this.output.lastElementChild.dataset.stream);
        }
        this.print(lines.map((line, i) =>
            (i === 0 ? prompt : continuation || prompt) + line
        ).join('\n') + '\n', 'in');
    };

    pane.wireConsole = function () {
        var input = this.input,
            myself = this;

        function fit() {
            // grow with its content, up to a few lines
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 120) + 'px';
        }

        input.addEventListener('input', fit);
        input.addEventListener('keydown', event => {
            var value = input.value,
                onFirstLine = value.lastIndexOf('\n',
                    input.selectionStart - 1) === -1,
                onLastLine = value.indexOf('\n', input.selectionEnd) === -1;
            if (event.key === 'Enter' && !event.shiftKey && !event.altKey &&
                    !event.isComposing) {
                event.preventDefault();
                myself.submitInput();
                fit();
            } else if (event.key === 'ArrowUp' && onFirstLine &&
                    myself.history.length) {
                if (myself.historyIndex === -1) {
                    myself.historyDraft = value;
                    myself.historyIndex = myself.history.length;
                }
                if (myself.historyIndex > 0) {
                    myself.historyIndex -= 1;
                    input.value = myself.history[myself.historyIndex];
                    fit();
                }
                event.preventDefault();
            } else if (event.key === 'ArrowDown' && onLastLine &&
                    myself.historyIndex !== -1) {
                myself.historyIndex += 1;
                if (myself.historyIndex >= myself.history.length) {
                    myself.historyIndex = -1;
                    input.value = myself.historyDraft || '';
                } else {
                    input.value = myself.history[myself.historyIndex];
                }
                fit();
                event.preventDefault();
            }
        });
        // (in the log as well as in the input line)
        this.consoleSurface.addEventListener('keydown', event => {
            if (event.key === 'l' && event.ctrlKey) {
                myself.clearConsole();
                event.preventDefault();
            }
        });
    };

    pane.submitInput = function () {
        var text = this.input.value;
        this.input.value = '';
        this.historyIndex = -1;
        this.historyDraft = '';
        this.emit('input', text);
    };

    pane.remember = function (text) {
        // add to the history of console input (Up / Down)
        if (text.trim() && this.history[this.history.length - 1] !== text) {
            this.history.push(text);
            if (this.history.length > 200) {
                this.history.shift();
            }
        }
    };

    pane.setInput = function (text) {
        // put text into the console's input line, cursor at its end
        this.input.value = text;
        this.input.dispatchEvent(new Event('input'));
        this.input.selectionStart = this.input.selectionEnd = text.length;
    };

    pane.setConsoleShare = function (share) {
        share = Math.max(0.1, Math.min(0.8, share));
        this.consoleShare = share;
        if (this.morph) {
            this.morph.fixLayout();
            this.morph.changed();
        }
        if (this.editor) {
            this.editor.layout();
        }
        this.savePreferences();
    };

    // keyboard: moving between areas /////////////////////////////////////

    pane.consoleElement = function () {
        // the console as a whole: its bar (Clear) and its text
        var group = this.morph ? this.morph.console : null;
        return group && group.a11yElement || this.consoleSurface;
    };

    pane.areas = function () {
        // the F6 ring: functions that move focus into each area (the
        // console is not one of them while the pane is too low to have
        // one, see the pane morph's fixLayout)
        var hole = this.morph ? this.morph.consoleHole : null;
        return [
            {
                name: 'snap',
                has: () => !CodePane.dock.contains(document.activeElement),
                focus: () => CodePane.dock.focusWorld()
            },
            {
                name: 'editor',
                has: () => this.panel.contains(document.activeElement),
                focus: () => this.editor && this.editor.focus()
            },
            {
                name: 'console',
                has: () => this.consoleElement().contains(
                    document.activeElement
                ),
                focus: () => this.input.focus()
            }
        ].filter(area => area.name !== 'console' || !hole || hole.isVisible);
    };

    pane.cycleArea = function (backwards) {
        var areas = this.areas(),
            current = areas.findIndex(area => area.has()),
            world = this.world(),
            next;
        if (current === -1) { // toolbar, tabs, handles: start at the editor
            current = backwards ? 2 : 0;
        }
        next = areas[(current + (backwards ? -1 : 1) + areas.length) %
            areas.length];
        if (world) {
            world.lastInputWasKeyboard = true;
            if (world.activeMenu) {
                // (one of my menus is open: the focus leaves it, as with
                // a press on a text - see the holes' pointerDown)
                world.activeMenu.destroy();
            }
        }
        next.focus();
        return next.name;
    };

    pane.globalKeydown = function (event) {
        var inPane;
        if (this.view === 'none') {return; }
        if (event.key === 'F6') {
            this.cycleArea(event.shiftKey);
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        inPane = CodePane.dock.contains(event.target);
        if (!inPane) {return; }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) &&
                this.panel.contains(event.target)) {
            this.emit('run');
            event.preventDefault();
            event.stopPropagation();
        } else if (event.key === '.' && (event.ctrlKey || event.metaKey)) {
            this.emit('stop');
            event.preventDefault();
            event.stopPropagation();
        }
    };

    pane.keyUsedUp = function (event) {
        // (after everybody else has seen the key) Enter closes one of
        // Snap!'s dialogs, and the dialog hands the focus back to where it
        // came from - a button of mine, say. The browser would go on and
        // press that button with the very same key stroke, or put a new
        // line into the text that now has the focus: the stroke is used up.
        var active = document.activeElement;
        if (event.key === 'Enter' && active !== event.target &&
                CodePane.dock.contains(active)) {
            event.preventDefault();
        }
    };

    // opening, closing, views ////////////////////////////////////////////

    pane.isOpen = function () {
        return this.view !== 'none';
    };

    pane.isDark = function () {
        return typeof IDE_Morph !== 'undefined' &&
            !IDE_Morph.prototype.isBright;
    };

    pane.syncTheme = function (force) {
        // follow Snap!'s theme and design (cheap while nothing changed)
        var key = CodePane.themeKey();
        if (!this.morph || (key === this.themeKey && !force)) {return; }
        this.themeKey = key;
        if (this.editor) {
            this.editor.setTheme(this.isDark() ? 'dark' : 'bright');
        }
        this.morph.restyle();
    };

    pane.tick = function () {
        // every frame while the pane is open (the morph's step)
        var root;
        this.syncTheme();
        if (this.zoom !== ZOOM) {
            // the world is magnified: so is the text
            this.zoom = ZOOM;
            root = this.element;
            if (root) {
                root.style.setProperty('--cp-zoom', String(ZOOM));
            }
            if (this.editor && this.editor.setZoom) {
                this.editor.setZoom(ZOOM);
            }
        }
    };

    pane.open = function (options) {
        var prefs,
            world,
            view;
        options = options || {};
        view = options.view === 'code' ? 'code' : 'split';
        this.ide = options.ide || this.ide;
        this.build();
        if (!this.isOpen()) {
            prefs = this.loadPreferences();
            world = this.ide ? this.ide.world() : window.world;
            if (this.ide && !this.stageBefore) {
                this.stageBefore = {ratio: this.ide.stageRatio};
            }
            CodePane.dock.onResize = () => {
                this.savePreferences();
                this.fitStage();
            };
            CodePane.dock.onLayout = () => {
                if (this.editor) {this.editor.layout(); }
            };
            this.consoleShare = Math.max(0.1, Math.min(
                0.8,
                prefs.consoleShare || this.consoleShare
            ));
            this.syncTheme(); // (it may have changed while I was closed)
            this.zoom = null;
            CodePane.dock.open(this.morph, {
                world: world,
                ide: this.ide,
                side: options.side || prefs.side || 'right',
                size: options.size || prefs.size ||
                    Math.round(world.width() * 0.4)
            });
            this.view = 'split';
            this.createEditor();
            this.emit('open');
        }
        this.setView(view);
        this.fitStage();
        return this;
    };

    pane.fitStage = function () {
        // Blocks, stage and code side by side need room. Snap! already
        // shrinks the stage when it gets narrow, but only as far as
        // leaving a sliver for the scripts - here the scripting area is the
        // point, so cap the stage at a share of the IDE's width. Closing
        // the pane puts the stage back the way it was found.
        var ide = this.ide,
            world,
            ratio;
        if (!ide || !ide.stage || ide.isAppMode || ide.config.noSprites) {
            return;
        }
        world = ide.world();
        if (this.view === 'split' && CodePane.dock.side === 'right') {
            ratio = Math.min(
                ide.stageRatio,
                Math.max(
                    this.minStageRatio,
                    CodePane.dock.rects().ide.width() * this.stageShare /
                        ide.stage.dimensions.x
                )
            );
        } else if (this.view === 'none' && this.stageBefore) {
            ratio = this.stageBefore.ratio;
            this.stageBefore = null;
        } else {
            return;
        }
        if (ratio !== ide.stageRatio) {
            ide.stageRatio = Math.min(1, ratio);
            ide.isSmallStage = ide.stageRatio !== 1;
            ide.setExtent(world.extent()); // re-checks the ratio, lays out
        }
    };

    pane.close = function (byUser) {
        if (!this.isOpen()) {return; }
        if (this.view === 'code') {
            this.setView('split'); // give the IDE its edit mode back
        }
        this.view = 'none';
        CodePane.dock.close();
        this.fitStage();
        this.emit('close', !!byUser);
        if (byUser) {
            CodePane.dock.focusWorld();
        }
    };

    pane.setView = function (view) {
        // 'split': blocks and code; 'code': code and the stage only
        var ide = this.ide,
            wasCode = this.view === 'code';
        if (view !== 'split' && view !== 'code') {return; }
        if (!this.isOpen()) {
            return this.open({view: view});
        }
        if (view !== this.view) {
            this.view = view;
            CodePane.dock.maximize(view === 'code');
            if (ide && ide.toggleAppMode && (view === 'code') !== wasCode) {
                ide.toggleAppMode(view === 'code');
            }
            this.emit('view', view);
        }
        this.setButtonPressed('view-split', view === 'split');
        this.setButtonPressed('view-code', view === 'code');
        this.setButtonPressed('side', CodePane.dock.side === 'bottom');
        this.fitStage();
    };

    pane.setSide = function (side) {
        CodePane.dock.setSide(side);
        this.setButtonPressed('side', side === 'bottom');
        this.fitStage();
        this.savePreferences();
        this.emit('side', side);
    };

    // preferences (the user's layout, kept in the browser) ///////////////

    pane.loadPreferences = function () {
        var ide = this.ide,
            raw;
        try {
            raw = ide && ide.getSetting ? ide.getSetting('codepane') : null;
            return raw ? JSON.parse(raw) : {};
        } catch (err) {
            return {};
        }
    };

    pane.savePreferences = function () {
        var ide = this.ide;
        if (!ide || !ide.saveSetting || !this.isOpen()) {return; }
        try {
            ide.saveSetting('codepane', JSON.stringify({
                size: CodePane.dock.size,
                side: CodePane.dock.side,
                consoleShare: this.consoleShare
            }));
        } catch (err) {
            return;
        }
    };
}());
