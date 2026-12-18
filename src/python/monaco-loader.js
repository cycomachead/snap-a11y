/*

    src/python/monaco-loader.js

    Accessible Monaco Editor (v0.58.0) loader & unified editor wrapper:
      - Local-first AMD loader (./vendor/monaco/vs -> ./tests/node_modules/monaco-editor/min/vs -> CDN)
      - Graceful accessible <textarea> fallback for strictly offline environments
      - WCAG 2.1.2 Tab Focus Mode (`tabFocusMode`) support so Tab never traps keyboard users
      - Snap! (`snap.*`) and Turtle (`turtle.*`) Python autocompletion & hover docs
      - Inline diagnostic squiggles (`setModelMarkers`) from Python SyntaxError & tracebacks

*/

/*global modules, window, document, fetch, isString*/

/*jshint esversion: 11*/

if (typeof modules !== 'undefined') {
    modules['python/monacoLoader'] = '2026-December-18';
}

(function () {
    'use strict';

    const DEFAULT_MONACO_CDN_VS =
        'https://cdn.jsdelivr.net/npm/monaco-editor@0.58.0/min/vs';

    const SNAP_PYTHON_API_DOCS = [
        {
            label: '@snap.when_flag_clicked',
            insertText: '@snap.when_flag_clicked\ndef on_start():\n    ${1:pass}',
            detail: 'Snap! Event Decorator',
            doc: 'Runs the decorated function when the Snap! green flag is clicked (`receiveGo`).'
        },
        {
            label: '@snap.when_key_pressed',
            insertText: '@snap.when_key_pressed("${1:space}")\ndef on_key():\n    ${2:pass}',
            detail: 'Snap! Event Decorator',
            doc: 'Runs when the specified key is pressed (`receiveKey`).'
        },
        {
            label: '@snap.when_clicked',
            insertText: '@snap.when_clicked\ndef on_clicked():\n    ${1:pass}',
            detail: 'Snap! Event Decorator',
            doc: 'Runs when this sprite is clicked on the Snap! stage (`receiveInteraction`).'
        },
        {
            label: '@snap.when_message',
            insertText: '@snap.when_message("${1:go}")\ndef on_message():\n    ${2:pass}',
            detail: 'Snap! Event Decorator',
            doc: 'Runs when the sprite receives a Snap! broadcast message (`receiveMessage`).'
        },
        {
            label: 'snap.say',
            insertText: 'snap.say(${1:"Hello!"})',
            detail: 'snap.say(message, secs=None)',
            doc: 'Displays a speech bubble on the Snap! sprite (`say _ [for _ secs]`).'
        },
        {
            label: 'snap.think',
            insertText: 'snap.think(${1:"Hmm..."})',
            detail: 'snap.think(message, secs=None)',
            doc: 'Displays a thought bubble on the Snap! sprite.'
        },
        {
            label: 'snap.broadcast',
            insertText: 'snap.broadcast("${1:go}")',
            detail: 'snap.broadcast(message)',
            doc: 'Broadcasts a message to all Snap! sprites and Python `@snap.when_message` handlers.'
        },
        {
            label: 'snap.get_var',
            insertText: 'snap.get_var("${1:score}")',
            detail: 'snap.get_var(name)',
            doc: 'Reads a live Snap! sprite or global variable.'
        },
        {
            label: 'snap.set_var',
            insertText: 'snap.set_var("${1:score}", ${2:0})',
            detail: 'snap.set_var(name, value)',
            doc: 'Sets (or creates) a Snap! sprite or global variable.'
        },
        {
            label: 'turtle.forward',
            insertText: 'turtle.forward(${1:100})',
            detail: 'turtle.forward(distance)',
            doc: 'Moves the turtle sprite forward on the Snap! stage (`move _ steps`).'
        },
        {
            label: 'turtle.right',
            insertText: 'turtle.right(${1:90})',
            detail: 'turtle.right(angle)',
            doc: 'Turns the turtle sprite clockwise by `angle` degrees.'
        },
        {
            label: 'turtle.left',
            insertText: 'turtle.left(${1:90})',
            detail: 'turtle.left(angle)',
            doc: 'Turns the turtle sprite counter-clockwise by `angle` degrees.'
        },
        {
            label: 'turtle.goto',
            insertText: 'turtle.goto(${1:0}, ${2:0})',
            detail: 'turtle.goto(x, y)',
            doc: 'Moves the turtle sprite to `(x, y)` on the Snap! stage.'
        },
        {
            label: 'turtle.pendown',
            insertText: 'turtle.pendown()',
            detail: 'turtle.pendown()',
            doc: 'Puts the Snap! sprite pen down so movement draws on `stage.penTrails()`.'
        },
        {
            label: 'turtle.penup',
            insertText: 'turtle.penup()',
            detail: 'turtle.penup()',
            doc: 'Lifts the Snap! sprite pen up.'
        },
        {
            label: 'turtle.pencolor',
            insertText: 'turtle.pencolor("${1:#1e64eb}")',
            detail: 'turtle.pencolor(color)',
            doc: 'Sets the turtle pen color (CSS name, `#rrggbb`, or `(r, g, b)`).'
        },
        {
            label: 'turtle.pensize',
            insertText: 'turtle.pensize(${1:3})',
            detail: 'turtle.pensize(width)',
            doc: 'Sets the Snap! sprite pen stroke width.'
        },
        {
            label: 'turtle.circle',
            insertText: 'turtle.circle(${1:60})',
            detail: 'turtle.circle(radius, extent=None, steps=None)',
            doc: 'Draws a circle or arc of the given radius on the Snap! stage.'
        },
        {
            label: 'turtle.begin_fill',
            insertText: 'turtle.begin_fill()',
            detail: 'turtle.begin_fill()',
            doc: 'Begins recording vertices for a filled polygon on the Snap! stage.'
        },
        {
            label: 'turtle.end_fill',
            insertText: 'turtle.end_fill()',
            detail: 'turtle.end_fill()',
            doc: 'Fills the polygon traced since `begin_fill()` using `fillcolor`.'
        },
        {
            label: 'turtle.clear',
            insertText: 'turtle.clear()',
            detail: 'turtle.clear()',
            doc: 'Clears all pen trails on the Snap! stage.'
        }
    ];

    let monacoPromise = null;
    let providersRegistered = false;

    async function probeVsPath(vsBase) {
        try {
            const resp = await fetch(vsBase + '/loader.js', { method: 'HEAD' });
            if (resp && resp.ok) {
                return vsBase;
            }
        } catch (err) {
            // next candidate
        }
        return null;
    }

    async function resolveMonacoVsBase() {
        if (typeof window !== 'undefined' && isString(window.SNAP_MONACO_VS_URL) &&
                window.SNAP_MONACO_VS_URL.trim()) {
            return window.SNAP_MONACO_VS_URL.trim().replace(/\/+$/, '');
        }
        const localCandidates = [
            './vendor/monaco/vs',
            './tests/node_modules/monaco-editor/min/vs'
        ];
        for (const base of localCandidates) {
            const ok = await probeVsPath(base);
            if (ok) {
                return ok;
            }
        }
        return DEFAULT_MONACO_CDN_VS;
    }

    function registerPythonProviders(monaco) {
        if (providersRegistered || !monaco || !monaco.languages) {
            return;
        }
        providersRegistered = true;

        // Define WCAG 2.1 AA contrast-compliant themes (vanilla Monaco vs-dark
        // uses #608b4e for comments, which is 4.2:1 < 4.5:1 on #1e1e1e).
        if (monaco.editor && typeof monaco.editor.defineTheme === 'function') {
            monaco.editor.defineTheme('snap-py-dark', {
                base: 'vs-dark',
                inherit: true,
                rules: [
                    { token: 'comment', foreground: '85b872' },
                    { token: 'comment.python', foreground: '85b872' }
                ],
                colors: {
                    'editor.background': '#1e1e1e',
                    'editorLineNumber.foreground': '#9da5b4',
                    'editorLineNumber.activeForeground': '#f3f3f3'
                }
            });
            monaco.editor.defineTheme('snap-py-light', {
                base: 'vs',
                inherit: true,
                rules: [
                    { token: 'comment', foreground: '006600' },
                    { token: 'comment.python', foreground: '006600' },
                    { token: 'keyword', foreground: '0000b3' },
                    { token: 'keyword.python', foreground: '0000b3' },
                    { token: 'number', foreground: '075e3b' },
                    { token: 'string', foreground: '9e1c1c' }
                ],
                colors: {
                    'editor.background': '#ffffff',
                    'editorLineNumber.foreground': '#555555',
                    'editorLineNumber.activeForeground': '#1a1a1a'
                }
            });
        }

        monaco.languages.registerCompletionItemProvider('python', {
            triggerCharacters: ['.', '@'],
            provideCompletionItems(model, position) {
                const word = model.getWordUntilPosition(position);
                const range = {
                    startLineNumber: position.lineNumber,
                    endLineNumber: position.lineNumber,
                    startColumn: word.startColumn,
                    endColumn: word.endColumn
                };
                const suggestions = SNAP_PYTHON_API_DOCS.map(item => ({
                    label: item.label,
                    kind: monaco.languages.CompletionItemKind.Function,
                    documentation: item.doc,
                    detail: item.detail,
                    insertText: item.insertText,
                    insertTextRules:
                        monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    range
                }));
                return { suggestions };
            }
        });

        monaco.languages.registerHoverProvider('python', {
            provideHover(model, position) {
                const line = model.getLineContent(position.lineNumber);
                const wordInfo = model.getWordAtPosition(position);
                if (!wordInfo) {
                    return null;
                }
                const startIdx = Math.max(0, wordInfo.startColumn - 8);
                const windowSlice = line.slice(startIdx, wordInfo.endColumn + 10);
                const hit = SNAP_PYTHON_API_DOCS.find(item =>
                    windowSlice.includes(item.label.replace(/^@/, '')) ||
                    item.label.endsWith('.' + wordInfo.word)
                );
                if (!hit) {
                    return null;
                }
                return {
                    contents: [
                        { value: '**`' + hit.detail + '`**' },
                        { value: hit.doc }
                    ]
                };
            }
        });
    }

    function loadMonaco() {
        if (typeof window !== 'undefined' && window.monaco && window.monaco.editor) {
            registerPythonProviders(window.monaco);
            return Promise.resolve(window.monaco);
        }
        if (monacoPromise) {
            return monacoPromise;
        }

        monacoPromise = (async () => {
            try {
                const vsBase = await resolveMonacoVsBase();
                await new Promise((resolve, reject) => {
                    if (typeof window.require === 'function' && window.require.config) {
                        resolve();
                        return;
                    }
                    const script = document.createElement('script');
                    script.src = vsBase + '/loader.js';
                    script.async = true;
                    script.onload = () => resolve();
                    script.onerror = () => reject(new Error('Failed to load Monaco loader.js'));
                    document.head.appendChild(script);
                });

                const monaco = await new Promise((resolve, reject) => {
                    const timeout = window.setTimeout(() => {
                        reject(new Error('Timed out loading Monaco Editor'));
                    }, 15000);
                    window.require.config({ paths: { vs: vsBase } });
                    window.require(['vs/editor/editor.main'], () => {
                        window.clearTimeout(timeout);
                        resolve(window.monaco);
                    }, err => {
                        window.clearTimeout(timeout);
                        reject(err);
                    });
                });

                registerPythonProviders(monaco);
                return monaco;
            } catch (err) {
                monacoPromise = null;
                return null; // caller uses accessible <textarea> fallback
            }
        })();

        return monacoPromise;
    }

    function monacoThemeFor(themeName) {
        if (themeName === 'light') {
            return 'snap-py-light';
        }
        if (themeName === 'hc') {
            return 'hc-black';
        }
        return 'snap-py-dark';
    }

    async function createCodeEditor(mountEl, options) {
        const opts = options || {};
        const initialValue = String(opts.value ?? '');
        const initialFilename = String(opts.filename || 'sprite.py');
        let tabMovesFocus = opts.tabMovesFocus !== false; // default true for WCAG 2.1.2 no-trap!
        let suppressChange = false;

        const monaco = opts.forceFallback ? null : await loadMonaco();

        if (monaco && monaco.editor) {
            const overflowHost = opts.overflowHost || mountEl;
            const models = new Map();

            function getOrCreateModel(filename, content, lang) {
                if (models.has(filename)) {
                    const m = models.get(filename);
                    if (content !== undefined && m.getValue() !== content) {
                        m.setValue(content);
                    }
                    return m;
                }
                const uri = monaco.Uri.parse('inmemory://snap-python/' + encodeURIComponent(filename));
                const existing = monaco.editor.getModel(uri);
                if (existing) {
                    if (content !== undefined && existing.getValue() !== content) {
                        existing.setValue(content);
                    }
                    models.set(filename, existing);
                    return existing;
                }
                const created = monaco.editor.createModel(
                    String(content ?? ''),
                    lang || 'python',
                    uri
                );
                models.set(filename, created);
                return created;
            }

            const firstModel = getOrCreateModel(initialFilename, initialValue, 'python');
            monaco.editor.setTheme(monacoThemeFor(opts.theme));

            const editor = monaco.editor.create(mountEl, {
                model: firstModel,
                theme: monacoThemeFor(opts.theme),
                ariaLabel: 'Python Code Editor — ' + initialFilename,
                accessibilitySupport: 'on',
                tabFocusMode: tabMovesFocus,
                automaticLayout: true,
                minimap: { enabled: false },
                fontSize: 13.5,
                lineNumbers: 'on',
                scrollBeyondLastLine: false,
                tabSize: 4,
                insertSpaces: true,
                wordWrap: 'on',
                fixedOverflowWidgets: false,
                overflowWidgetsDomNode: overflowHost
            });

            // Ensure any internal inputarea/edit-context nodes carry explicit accessible labels
            function patchInternalA11yAttrs(fname) {
                const labelText = 'Python Code Editor — ' + fname;
                mountEl.querySelectorAll('textarea.inputarea, .native-edit-context').forEach(node => {
                    if (!node.getAttribute('aria-label')) {
                        node.setAttribute('aria-label', labelText);
                    }
                });
            }
            patchInternalA11yAttrs(initialFilename);

            editor.onDidChangeModelContent(() => {
                if (suppressChange) {
                    return;
                }
                if (typeof opts.onChange === 'function') {
                    opts.onChange(editor.getValue());
                }
            });

            editor.onDidChangeCursorPosition(e => {
                if (typeof opts.onCursorLine === 'function' && e && e.position) {
                    opts.onCursorLine(e.position.lineNumber, e.position.column);
                }
            });

            editor.onDidChangeConfiguration(() => {
                try {
                    const current = Boolean(
                        editor.getOption(monaco.editor.EditorOption.tabFocusMode)
                    );
                    if (current !== tabMovesFocus) {
                        tabMovesFocus = current;
                        if (typeof opts.onTabFocusModeChange === 'function') {
                            opts.onTabFocusModeChange(tabMovesFocus);
                        }
                    }
                } catch (err) {
                    // ignore if option index differs
                }
            });

            // Ctrl+Enter / Cmd+Enter runs the code directly from the editor
            editor.addCommand(
                monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
                () => {
                    if (typeof opts.onRunShortcut === 'function') {
                        opts.onRunShortcut();
                    }
                }
            );

            return {
                isMonaco: true,
                getRawEditor() {
                    return editor;
                },
                getValue() {
                    return editor.getValue();
                },
                setValue(nextCode) {
                    const str = String(nextCode ?? '');
                    if (editor.getValue() === str) {
                        return;
                    }
                    suppressChange = true;
                    try {
                        editor.setValue(str);
                    } finally {
                        suppressChange = false;
                    }
                },
                setFile(filename, content, language) {
                    suppressChange = true;
                    try {
                        const m = getOrCreateModel(filename, content, language || 'python');
                        editor.setModel(m);
                        editor.updateOptions({
                            ariaLabel: 'Python Code Editor — ' + filename
                        });
                        patchInternalA11yAttrs(filename);
                    } finally {
                        suppressChange = false;
                    }
                },
                removeFileModel(filename) {
                    const m = models.get(filename);
                    if (m) {
                        m.dispose();
                        models.delete(filename);
                    }
                },
                setTheme(themeName) {
                    monaco.editor.setTheme(monacoThemeFor(themeName));
                },
                setDiagnostics(filename, diagnosticsList) {
                    const m = models.get(filename) || editor.getModel();
                    if (!m) {
                        return;
                    }
                    const markers = (diagnosticsList || []).map(d => ({
                        severity: d.severity === 'warning' ?
                            monaco.MarkerSeverity.Warning :
                            monaco.MarkerSeverity.Error,
                        message: String(d.message || 'Python error'),
                        startLineNumber: Math.max(1, +d.line || 1),
                        startColumn: Math.max(1, +d.column || 1),
                        endLineNumber: Math.max(1, +d.endLine || +d.line || 1),
                        endColumn: Math.max(2, +d.endColumn || (+d.column || 1) + 20)
                    }));
                    monaco.editor.setModelMarkers(m, 'snap-python', markers);
                },
                clearAllDiagnostics() {
                    models.forEach(m => {
                        monaco.editor.setModelMarkers(m, 'snap-python', []);
                    });
                },
                revealLine(lineNumber, column = 1) {
                    const ln = Math.max(1, +lineNumber || 1);
                    const col = Math.max(1, +column || 1);
                    editor.revealLineInCenter(ln);
                    editor.setPosition({ lineNumber: ln, column: col });
                    editor.focus();
                },
                setTabMovesFocus(flag) {
                    tabMovesFocus = Boolean(flag);
                    editor.updateOptions({ tabFocusMode: tabMovesFocus });
                    if (typeof opts.onTabFocusModeChange === 'function') {
                        opts.onTabFocusModeChange(tabMovesFocus);
                    }
                },
                getTabMovesFocus() {
                    return tabMovesFocus;
                },
                layout() {
                    editor.layout();
                },
                focus() {
                    editor.focus();
                },
                dispose() {
                    models.forEach(m => m.dispose());
                    models.clear();
                    editor.dispose();
                }
            };
        }

        // Accessible <textarea> fallback editor
        const textarea = document.createElement('textarea');
        textarea.className = 'snap-py-fallback-textarea';
        textarea.setAttribute('aria-label', 'Python Code Editor — ' + initialFilename);
        textarea.spellcheck = false;
        textarea.autocapitalize = 'off';
        textarea.autocomplete = 'off';
        textarea.value = initialValue;
        mountEl.innerHTML = '';
        mountEl.appendChild(textarea);

        const fileBuffers = new Map([[initialFilename, initialValue]]);
        let currentFilename = initialFilename;

        textarea.addEventListener('input', () => {
            fileBuffers.set(currentFilename, textarea.value);
            if (!suppressChange && typeof opts.onChange === 'function') {
                opts.onChange(textarea.value);
            }
        });

        const reportLine = () => {
            if (typeof opts.onCursorLine === 'function') {
                const upto = textarea.value.slice(0, textarea.selectionStart || 0);
                const ln = upto.split('\n').length;
                opts.onCursorLine(ln, 1);
            }
        };
        textarea.addEventListener('keyup', reportLine);
        textarea.addEventListener('click', reportLine);

        textarea.addEventListener('keydown', event => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                if (typeof opts.onRunShortcut === 'function') {
                    opts.onRunShortcut();
                }
                return;
            }
            if (event.ctrlKey && (event.key === 'm' || event.key === 'M')) {
                event.preventDefault();
                tabMovesFocus = !tabMovesFocus;
                if (typeof opts.onTabFocusModeChange === 'function') {
                    opts.onTabFocusModeChange(tabMovesFocus);
                }
                return;
            }
            if (event.key === 'Tab' && !tabMovesFocus) {
                event.preventDefault();
                const start = textarea.selectionStart;
                const end = textarea.selectionEnd;
                textarea.value = textarea.value.slice(0, start) + '    ' + textarea.value.slice(end);
                textarea.selectionStart = textarea.selectionEnd = start + 4;
                fileBuffers.set(currentFilename, textarea.value);
                if (typeof opts.onChange === 'function') {
                    opts.onChange(textarea.value);
                }
            }
        });

        return {
            isMonaco: false,
            getRawEditor() {
                return textarea;
            },
            getValue() {
                return textarea.value;
            },
            setValue(nextCode) {
                const str = String(nextCode ?? '');
                suppressChange = true;
                textarea.value = str;
                fileBuffers.set(currentFilename, str);
                suppressChange = false;
            },
            setFile(filename, content) {
                currentFilename = filename;
                const val = content !== undefined ? String(content) : (fileBuffers.get(filename) || '');
                fileBuffers.set(filename, val);
                suppressChange = true;
                textarea.value = val;
                textarea.setAttribute('aria-label', 'Python Code Editor — ' + filename);
                suppressChange = false;
            },
            removeFileModel(filename) {
                fileBuffers.delete(filename);
            },
            setTheme() {},
            setDiagnostics() {},
            clearAllDiagnostics() {},
            revealLine(lineNumber) {
                const lines = textarea.value.split('\n');
                const target = Math.max(1, Math.min(lines.length, +lineNumber || 1));
                let offset = 0;
                for (let i = 0; i < target - 1; i += 1) {
                    offset += lines[i].length + 1;
                }
                textarea.focus();
                textarea.setSelectionRange(offset, offset + (lines[target - 1] || '').length);
            },
            setTabMovesFocus(flag) {
                tabMovesFocus = Boolean(flag);
                if (typeof opts.onTabFocusModeChange === 'function') {
                    opts.onTabFocusModeChange(tabMovesFocus);
                }
            },
            getTabMovesFocus() {
                return tabMovesFocus;
            },
            layout() {},
            focus() {
                textarea.focus();
            },
            dispose() {
                textarea.remove();
            }
        };
    }

    window.SnapPythonMonaco = {
        loadMonaco,
        createCodeEditor,
        SNAP_PYTHON_API_DOCS
    };
}());
