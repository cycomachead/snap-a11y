// Snap! + Python - the text editor
//
// A thin wrapper around the Monaco editor (decision D4). Everything the rest
// of the page needs from "an editor" goes through this class, so that Monaco
// can be swapped (e.g. for CodeMirror 6) without touching app.js. If Monaco
// cannot be loaded at all - offline, blocked CDN - a plain <textarea> takes
// its place: less comfortable, but every feature keeps working.

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    var monacoPromise = null;

    function loadMonaco() {
        var base = window.SnapPythonConfig.monacoURL;
        if (monacoPromise) {return monacoPromise; }
        monacoPromise = new Promise((resolve, reject) => {
            var script = document.createElement('script');
            script.src = base + '/loader.js';
            script.onerror = () => reject(
                new Error('could not load the Monaco editor from ' + base)
            );
            script.onload = () => {
                // Monaco's AMD loader defines window.require
                window.require.config({paths: {vs: base}});
                window.require(
                    ['vs/editor/editor.main'],
                    () => resolve(window.monaco),
                    reject
                );
            };
            document.head.appendChild(script);
        });
        return monacoPromise;
    }

    function preferredTheme() {
        var dark = window.matchMedia('(prefers-color-scheme: dark)').matches,
            contrast = window.matchMedia('(prefers-contrast: more)').matches ||
                window.matchMedia('(forced-colors: active)').matches;
        if (contrast) {return dark ? 'hc-black' : 'hc-light'; }
        return dark ? 'vs-dark' : 'vs';
    }

    // Editor ////////////////////////////////////////////////////////////

    function Editor(container, handlers) {
        this.container = container;
        this.handlers = handlers || {}; // onChange(name, text), onFocus()
        this.monaco = null; // null while loading / when falling back
        this.instance = null;
        this.textarea = null;
        this.files = new Map(); // name -> {model | text, language}
        this.active = null;
        this.silent = false;
        this.kind = 'pending'; // 'monaco' | 'textarea'
    }

    Editor.prototype.start = function () {
        return loadMonaco().then(
            monaco => this.startMonaco(monaco),
            err => {
                console.warn(err);
                this.startTextarea();
            }
        );
    };

    Editor.prototype.startMonaco = function (monaco) {
        var pending = Array.from(this.files.entries());
        this.monaco = monaco;
        this.kind = 'monaco';
        this.container.textContent = '';
        this.instance = monaco.editor.create(this.container, {
            model: null,
            theme: preferredTheme(),
            automaticLayout: true,
            minimap: {enabled: false},
            fontSize: 14,
            tabSize: 4,
            insertSpaces: true,
            detectIndentation: false,
            scrollBeyondLastLine: false,
            renderLineHighlight: 'all',
            // let the screen reader decide; Monaco then switches to its
            // accessible rendering (no virtualised lines in the a11y tree)
            accessibilitySupport: 'auto',
            ariaLabel: this.ariaLabel(''),
            // announce errors as the cursor reaches them
            accessibilityVerbose: true,
            fixedOverflowWidgets: true,
            'semanticHighlighting.enabled': false,
            unicodeHighlight: {ambiguousCharacters: false}
        });
        ['(prefers-color-scheme: dark)', '(prefers-contrast: more)',
            '(forced-colors: active)'].forEach(query =>
            window.matchMedia(query).addEventListener('change', () =>
                monaco.editor.setTheme(preferredTheme())
            )
        );
        this.instance.onDidChangeModelContent(() => {
            if (this.silent || !this.active) {return; }
            if (this.handlers.onChange) {
                this.handlers.onChange(this.active, this.getText(this.active));
            }
        });
        this.instance.onDidFocusEditorText(() => {
            if (this.handlers.onFocus) {this.handlers.onFocus(); }
        });
        // files that were opened while Monaco was still loading
        this.files = new Map();
        pending.forEach(([name, file]) =>
            this.openFile(name, file.text, file.language)
        );
        if (this.active) {this.activate(this.active); }
    };

    Editor.prototype.startTextarea = function () {
        var area = document.createElement('textarea');
        this.kind = 'textarea';
        area.className = 'fallback-editor';
        area.spellcheck = false;
        area.setAttribute('aria-label', this.ariaLabel(this.active || ''));
        area.addEventListener('input', () => {
            var file = this.files.get(this.active);
            if (!file) {return; }
            file.text = area.value;
            if (!this.silent && this.handlers.onChange) {
                this.handlers.onChange(this.active, area.value);
            }
        });
        area.addEventListener('focus', () => {
            if (this.handlers.onFocus) {this.handlers.onFocus(); }
        });
        this.container.textContent = '';
        this.container.appendChild(area);
        this.textarea = area;
        if (this.active) {this.activate(this.active); }
    };

    Editor.prototype.ariaLabel = function (name) {
        return 'Python editor' + (name ? ', ' + name : '') +
            (this.kind === 'textarea' ? '' :
                    '. Alt+F1 for accessibility help, ' +
                    'Control+M toggles whether Tab moves focus.');
    };

    // files -------------------------------------------------------------

    Editor.prototype.uriFor = function (name) {
        return this.monaco.Uri.parse('inmemory://project/' +
            encodeURIComponent(name));
    };

    Editor.prototype.openFile = function (name, text, language) {
        var file = this.files.get(name);
        if (file) {
            this.setText(name, text);
            return;
        }
        file = {text: text, language: language || 'python', model: null};
        if (this.monaco) {
            file.model = this.monaco.editor.createModel(
                text,
                file.language,
                this.uriFor(name)
            );
            file.model.setEOL(this.monaco.editor.EndOfLineSequence.LF);
        }
        this.files.set(name, file);
    };

    Editor.prototype.removeFile = function (name) {
        var file = this.files.get(name);
        if (!file) {return; }
        if (file.model) {file.model.dispose(); }
        this.files.delete(name);
        if (this.active === name) {
            this.active = null;
            if (this.instance) {this.instance.setModel(null); }
            if (this.textarea) {this.textarea.value = ''; }
        }
    };

    Editor.prototype.renameFile = function (oldName, newName, language) {
        var text = this.getText(oldName),
            wasActive = this.active === oldName;
        this.removeFile(oldName);
        this.openFile(newName, text, language);
        if (wasActive) {this.activate(newName); }
    };

    Editor.prototype.activate = function (name) {
        var file = this.files.get(name);
        this.active = name;
        if (!file) {return; }
        if (this.instance) {
            this.instance.setModel(file.model);
            this.instance.updateOptions({ariaLabel: this.ariaLabel(name)});
        } else if (this.textarea) {
            this.textarea.value = file.text;
            this.textarea.setAttribute('aria-label', this.ariaLabel(name));
        }
    };

    Editor.prototype.getText = function (name) {
        var file = this.files.get(name);
        if (!file) {return ''; }
        return file.model ? file.model.getValue() : file.text;
    };

    Editor.prototype.setText = function (name, text) {
        // replace a file's contents programmatically (a translation from
        // blocks): no change event, undo history and cursor are kept
        var file = this.files.get(name),
            selections;
        if (!file || this.getText(name) === text) {return; }
        this.silent = true;
        try {
            file.text = text;
            if (file.model) {
                selections = this.active === name && this.instance ?
                    this.instance.getSelections() : null;
                file.model.pushEditOperations(
                    selections,
                    [{range: file.model.getFullModelRange(), text: text}],
                    () => selections
                );
                file.model.pushStackElement();
            } else if (this.textarea && this.active === name) {
                this.textarea.value = text;
            }
        } finally {
            this.silent = false;
        }
    };

    // diagnostics -------------------------------------------------------

    Editor.prototype.setMarkers = function (name, markers) {
        // markers: [{line, column?, endLine?, endColumn?, message,
        //            severity?: 'error' | 'warning' | 'info'}]
        var file = this.files.get(name),
            monaco = this.monaco;
        if (!file) {return; }
        file.markers = markers || [];
        if (!monaco || !file.model) {return; }
        monaco.editor.setModelMarkers(
            file.model,
            'snap-python',
            file.markers.map(m => {
                var line = Math.min(
                        Math.max(1, m.line || 1),
                        file.model.getLineCount()
                    ),
                    endLine = Math.min(
                        Math.max(line, m.endLine || line),
                        file.model.getLineCount()
                    );
                return {
                    startLineNumber: line,
                    startColumn: m.column ||
                        file.model.getLineFirstNonWhitespaceColumn(line) || 1,
                    endLineNumber: endLine,
                    endColumn: m.endColumn ||
                        file.model.getLineMaxColumn(endLine),
                    message: m.message,
                    severity: {
                        warning: monaco.MarkerSeverity.Warning,
                        info: monaco.MarkerSeverity.Info
                    }[m.severity] || monaco.MarkerSeverity.Error
                };
            })
        );
    };

    Editor.prototype.getMarkers = function (name) {
        var file = this.files.get(name);
        return (file && file.markers) || [];
    };

    Editor.prototype.revealLine = function (line, column) {
        var area = this.textarea, lines, offset;
        if (this.instance) {
            this.instance.revealLineInCenter(line);
            this.instance.setPosition({lineNumber: line, column: column || 1});
        } else if (area) {
            lines = area.value.split('\n');
            offset = lines.slice(0, line - 1).join('\n').length +
                (line > 1 ? 1 : 0);
            area.setSelectionRange(offset, offset + (lines[line - 1] || '').length);
        }
    };

    Editor.prototype.focus = function () {
        if (this.instance) {
            this.instance.focus();
        } else if (this.textarea) {
            this.textarea.focus();
        } else {
            this.container.closest('section').focus();
        }
    };

    Editor.prototype.hasFocus = function () {
        return this.container.contains(document.activeElement);
    };

    Editor.prototype.addAction = function (id, label, keys, run) {
        // keys: array of strings like 'CtrlCmd+Enter'
        var monaco = this.monaco;
        if (!this.instance) {return; }
        this.instance.addAction({
            id: id,
            label: label,
            keybindings: keys.map(combo => combo.split('+').reduce(
                (code, part) => code | (
                    monaco.KeyMod[part] || monaco.KeyCode[part]
                ),
                0
            )),
            run: run
        });
    };

    SnapPython.Editor = Editor;
}());
