/*

    monaco.js

    the Monaco editor inside the code pane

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
    The Monaco implementation of the editor interface declared in editor.js.
    Monaco itself (https://github.com/microsoft/monaco-editor, MIT) is not
    part of this repository: its AMD build is installed by the language
    plug-in (for Python: "npm ci" in libraries/python puts it into
    libraries/python/vendor/monaco/vs) and loaded the first time an editor
    is needed, from

        CodePane.config.monacoURL      that "vs" directory

    If it cannot be loaded, editor.js falls back to the plain text area.

    Why the AMD build: the ESM build imports CSS files and consists of
    several hundred modules, i.e. it needs a bundler, and this repository
    has no build step.

    Monaco's loader installs a global AMD define(). UMD libraries loaded
    afterwards (by other Snap! extensions) would see `define.amd` and
    register as AMD modules instead of creating their globals, so that flag
    is removed once Monaco is in. Monaco's own lazily loaded chunks call
    define() without looking at the flag.

    prerequisites:
    --------------
    needs editor.js

*/

/*global CodePane, localize, monaco, require*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var loading = null;

    if (CodePane.editor.MonacoEditor) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    function config() {
        return CodePane.config || {};
    }

    // loading Monaco /////////////////////////////////////////////////////

    function loadScript(url) {
        return new Promise((resolve, reject) => {
            var node = document.createElement('script');
            node.src = url;
            node.onload = resolve;
            node.onerror = () => reject(new Error('cannot load ' + url));
            document.head.appendChild(node);
        });
    }

    function loadMonaco() {
        // answer a promise for the global `monaco` namespace
        var base = String(config().monacoURL || '').replace(/\/+$/, ''),
            timeout = config().monacoTimeout || 20000;
        if (window.monaco && window.monaco.editor) {
            return Promise.resolve(window.monaco);
        }
        if (loading) {return loading; }
        if (!base) {
            return Promise.reject(new Error('no Monaco URL configured'));
        }
        loading = new Promise((resolve, reject) => {
            var timer = window.setTimeout(
                () => reject(new Error('loading Monaco timed out')),
                timeout
            );
            loadScript(base + '/loader.js').then(() => {
                // the loader resolves relative to the page, so make the
                // base absolute (it may well be a path like /vendor/...)
                var absolute = new URL(base, document.baseURI).href;
                require.config({paths: {vs: absolute}});
                require(['vs/editor/editor.main'], () => {
                    window.clearTimeout(timer);
                    if (window.define && window.define.amd) {
                        delete window.define.amd; // see the note above
                    }
                    resolve(window.monaco);
                }, err => {
                    window.clearTimeout(timer);
                    reject(err instanceof Error ? err :
                        new Error('cannot load Monaco: ' +
                            (err && err.message || err)));
                });
            }).catch(err => {
                window.clearTimeout(timer);
                reject(err);
            });
        });
        loading.catch(() => {loading = null; }); // allow a later retry
        return loading;
    }

    // MonacoEditor ///////////////////////////////////////////////////////

    function MonacoEditor(host, options, api) {
        this.kind = 'monaco';
        this.host = host;
        this.monaco = api;
        this.changeListeners = [];
        this.cursorListeners = [];
        this.isSetting = false;     // true while *we* change the text
        this.escapePending = false; // Escape was pressed: Tab leaves
        this.decorations = null;
        this.build(options || {});
    }

    MonacoEditor.prototype.themeName = function (theme) {
        return theme === 'dark' ? 'vs-dark' : 'vs';
    };

    MonacoEditor.prototype.build = function (options) {
        var api = this.monaco,
            hint = document.createElement('span'),
            mount = document.createElement('div'),
            myself = this;

        this.host.classList.add('cp-editor-monaco');
        hint.className = 'cp-sr-only';
        hint.id = 'cp-editor-hint';
        hint.textContent = tr(CodePane.editor.escapeHint);
        mount.className = 'cp-monaco';
        this.host.appendChild(hint);
        this.host.appendChild(mount);
        this.hint = hint;

        this.theme = this.themeName(options.theme);
        this.editor = api.editor.create(mount, {
            value: options.value || '',
            language: options.language || 'plaintext',
            theme: this.theme,
            readOnly: !!options.readOnly,
            ariaLabel: options.label || tr('Code editor'),
            automaticLayout: true,
            minimap: {enabled: false},
            fontSize: 13,
            lineHeight: 20,
            tabSize: 4,
            insertSpaces: true,
            detectIndentation: false,
            scrollBeyondLastLine: false,
            renderLineHighlight: 'line',
            lineNumbersMinChars: 3,
            folding: true,
            wordWrap: 'off',
            accessibilitySupport: 'auto',
            // plain word-based suggestions are enough, and quieter for
            // screen reader users than pop-ups on every keystroke
            quickSuggestions: false,
            suggestOnTriggerCharacters: false,
            wordBasedSuggestions: 'currentDocument',
            parameterHints: {enabled: false},
            lightbulb: {enabled: 'off'},
            stickyScroll: {enabled: false},
            unicodeHighlight: {ambiguousCharacters: false},
            padding: {top: 6, bottom: 6},
            scrollbar: {alwaysConsumeMouseWheel: false},
            // files dropped on the pane are the pane's (pane.js)
            dropIntoEditor: {enabled: false}
        });
        this.model = this.editor.getModel();
        this.useLF();
        this.describe();

        this.model.onDidChangeContent(() => {
            if (myself.isSetting) {return; }
            var text = myself.getValue();
            myself.changeListeners.forEach(fn => fn(text));
        });
        this.editor.onDidChangeCursorPosition(() => {
            var position = myself.getCursor();
            myself.cursorListeners.forEach(fn => fn(position));
        });
        this.editor.onKeyDown(event => myself.keydown(event));
        this.editor.onDidBlurEditorText(() => {myself.escapePending = false; });
    };

    MonacoEditor.prototype.useLF = function () {
        // Monaco picks CRLF on Windows. Text, character offsets (block
        // highlighting, the cursor) and everything downstream count a line
        // break as one character, so the model always uses LF.
        var wasSetting = this.isSetting;
        this.isSetting = true;
        try {
            this.model.setEOL(this.monaco.editor.EndOfLineSequence.LF);
        } finally {
            this.isSetting = wasSetting;
        }
    };

    MonacoEditor.prototype.describe = function () {
        // attach the "Escape, then Tab" hint to whatever element Monaco
        // exposes as the text box (it differs between input strategies)
        var box = this.host.querySelector('[role="textbox"]') ||
                this.host.querySelector('textarea');
        if (box && box.getAttribute('aria-describedby') !== this.hint.id) {
            box.setAttribute('aria-describedby', this.hint.id);
        }
    };

    MonacoEditor.prototype.keydown = function (event) {
        var KeyCode = this.monaco.KeyCode;
        if (event.keyCode === KeyCode.Escape) {
            this.escapePending = true; // Monaco still closes its widgets
            return;
        }
        if ([KeyCode.Shift, KeyCode.Ctrl, KeyCode.Alt, KeyCode.Meta]
                .indexOf(event.keyCode) > -1) {
            return; // on the way to Shift+Tab
        }
        if (event.keyCode === KeyCode.Tab && this.escapePending &&
                !event.ctrlKey && !event.altKey && !event.metaKey) {
            this.escapePending = false;
            event.preventDefault();
            event.stopPropagation();
            CodePane.editor.leave(this.host, event.shiftKey);
            return;
        }
        this.escapePending = false;
    };

    MonacoEditor.prototype.wantsTab = function () {
        // does a Tab key indent (true), or move the focus on? It moves on
        // after Escape, in a text that cannot be edited, and while Monaco's
        // own "Tab moves focus" mode is on (Ctrl+M)
        var option = this.monaco.editor.EditorOption;
        if (this.escapePending) {return false; }
        try {
            return !this.editor.getOption(option.readOnly) &&
                !this.editor.getOption(option.tabFocusMode);
        } catch (err) {
            return true;
        }
    };

    MonacoEditor.prototype.background = function () {
        // the colour behind my text, as [r, g, b]: what the pane shows
        // where it has to cut a piece out of me (morphs.js)
        return this.theme === 'vs-dark' ? [30, 30, 30] : [255, 255, 254];
    };

    MonacoEditor.prototype.setZoom = function (factor) {
        // the world is magnified: so is the text
        this.editor.updateOptions({
            fontSize: Math.round(13 * factor),
            lineHeight: Math.round(20 * factor)
        });
    };

    MonacoEditor.prototype.getValue = function () {
        return this.model.getValue(
            this.monaco.editor.EndOfLinePreference.LF
        );
    };

    MonacoEditor.prototype.setValue = function (text, options) {
        // options.reset: start over (another document). Otherwise the
        // change is a single undoable edit that keeps cursor and scroll.
        var view;
        if (this.getValue() === text && !(options && options.reset)) {
            return;
        }
        this.isSetting = true;
        try {
            if (options && options.reset) {
                this.model.setValue(text);
                this.useLF(); // setValue goes back to the platform default
                this.editor.setPosition({lineNumber: 1, column: 1});
                this.editor.setScrollTop(0);
            } else {
                view = this.editor.saveViewState();
                this.editor.pushUndoStop();
                this.model.pushEditOperations(
                    [],
                    [{range: this.model.getFullModelRange(), text: text}],
                    () => null
                );
                this.editor.pushUndoStop();
                if (view) {
                    this.editor.restoreViewState(view);
                }
            }
        } finally {
            this.isSetting = false;
        }
        this.clearHighlight();
    };

    MonacoEditor.prototype.onChange = function (callback) {
        this.changeListeners.push(callback);
    };

    MonacoEditor.prototype.onCursor = function (callback) {
        this.cursorListeners.push(callback);
    };

    MonacoEditor.prototype.getCursor = function () {
        var position = this.editor.getPosition() ||
            {lineNumber: 1, column: 1};
        return {
            line: position.lineNumber,
            column: position.column,
            offset: this.model.getOffsetAt(position)
        };
    };

    MonacoEditor.prototype.setCursor = function (line, column) {
        var position = {lineNumber: line, column: column || 1};
        this.editor.setPosition(position);
        this.editor.revealPositionInCenterIfOutsideViewport(position);
    };

    MonacoEditor.prototype.focus = function () {
        this.editor.focus();
    };

    MonacoEditor.prototype.hasFocus = function () {
        return this.editor.hasTextFocus();
    };

    MonacoEditor.prototype.setLabel = function (text) {
        this.editor.updateOptions({ariaLabel: text});
        this.describe();
    };

    MonacoEditor.prototype.setLanguage = function (id) {
        this.monaco.editor.setModelLanguage(this.model, id || 'plaintext');
    };

    MonacoEditor.prototype.setReadOnly = function (bool) {
        this.editor.updateOptions({readOnly: !!bool});
    };

    MonacoEditor.prototype.setTheme = function (theme) {
        var name = this.themeName(theme);
        if (this.theme !== name) {
            this.theme = name;
            this.monaco.editor.setTheme(name);
        }
    };

    MonacoEditor.prototype.setMarkers = function (markers) {
        var api = this.monaco,
            severity = {
                error: api.MarkerSeverity.Error,
                warning: api.MarkerSeverity.Warning,
                info: api.MarkerSeverity.Info
            },
            model = this.model;
        this.markers = markers || [];
        api.editor.setModelMarkers(model, 'codepane', this.markers.map(m => {
            var line = Math.max(1, Math.min(model.getLineCount(), m.line || 1)),
                endLine = Math.max(line, Math.min(
                    model.getLineCount(),
                    m.endLine || line
                )),
                column = Math.max(1, m.column || 1),
                endColumn = m.endColumn ||
                    (endLine === line && !m.endLine ?
                        Math.max(column + 1,
                            model.getLineMaxColumn(line))
                        : model.getLineMaxColumn(endLine));
            return {
                severity: severity[m.severity || 'error'],
                message: m.message,
                startLineNumber: line,
                startColumn: column,
                endLineNumber: endLine,
                endColumn: endColumn
            };
        }));
    };

    MonacoEditor.prototype.clearHighlight = function () {
        if (this.decorations) {
            this.decorations.clear();
        }
    };

    MonacoEditor.prototype.highlight = function (range) {
        // show which text belongs to a block
        var from, to, monacoRange;
        this.clearHighlight();
        if (!range) {return; }
        from = this.model.getPositionAt(range.from);
        to = this.model.getPositionAt(range.to);
        monacoRange = new this.monaco.Range(
            from.lineNumber,
            from.column,
            to.lineNumber,
            to.column
        );
        if (!this.decorations) {
            this.decorations = this.editor.createDecorationsCollection();
        }
        this.decorations.set([{
            range: monacoRange,
            options: {
                className: 'cp-block-highlight',
                overviewRuler: {
                    color: 'rgba(230, 160, 40, 0.9)',
                    position: this.monaco.editor.OverviewRulerLane.Full
                }
            }
        }]);
        if (!this.hasFocus()) {
            this.editor.revealRangeInCenterIfOutsideViewport(monacoRange);
        }
    };

    MonacoEditor.prototype.layout = function () {
        this.editor.layout();
    };

    MonacoEditor.prototype.dispose = function () {
        this.editor.dispose();
        if (this.model) {
            this.model.dispose();
        }
        this.host.classList.remove('cp-editor-monaco');
        this.host.textContent = '';
        this.changeListeners = [];
        this.cursorListeners = [];
    };

    CodePane.editor.MonacoEditor = MonacoEditor;
    CodePane.editor.loadMonaco = loadMonaco;

    CodePane.editor.register({
        kind: 'monaco',
        isAvailable: () => (config().editor || 'monaco') === 'monaco' &&
            !!config().monacoURL,
        create: (host, options) => loadMonaco().then(api =>
            new MonacoEditor(host, options, api))
    }, true); // preferred
}());
