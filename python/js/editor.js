/*
    editor.js — the accessible code editor, behind a small adapter

    createEditor(container, options) answers an object with
        kind                       'monaco' | 'textarea'
        getValue() / setValue(text)
        onChange(callback)
        setDiagnostics([{severity, message, line, column, endLine,
                         endColumn}])
        revealLine(line, column), focus(), hasFocus()
        addKeybinding(spec, handler)   spec like 'F5', 'Ctrl+Enter'

    Monaco (the VS Code editor) is loaded from the CDN with its screen
    reader support switched on. If it can't be loaded (offline, blocked
    CDN, ?editor=textarea), a plain labelled <textarea> is used instead, so
    the page always stays usable. See docs/python/DECISIONS.md, ADR-3.
*/

export const MONACO_VERSION = '0.52.2';
export const MONACO_BASE =
    `https://cdn.jsdelivr.net/npm/monaco-editor@${MONACO_VERSION}/min/`;

function loadScript (src) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = () => reject(new Error('could not load ' + src));
        document.head.appendChild(script);
    });
}

function withTimeout (promise, ms, what) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(
            () => reject(new Error(what + ' timed out')), ms))
    ]);
}

async function loadMonaco (base) {
    if (window.monaco) {return window.monaco; }
    // let Monaco's own web workers load from the CDN, too
    window.MonacoEnvironment = {
        getWorkerUrl: () => 'data:text/javascript;charset=utf-8,' +
            encodeURIComponent(
                `self.MonacoEnvironment = {baseUrl: '${base}'};` +
                `importScripts('${base}vs/base/worker/workerMain.js');`
            )
    };
    await loadScript(base + 'vs/loader.js');
    window.require.config({paths: {vs: base + 'vs'}});
    return new Promise((resolve, reject) =>
        window.require(['vs/editor/editor.main'],
            () => resolve(window.monaco), reject));
}

export async function createEditor (container, options = {}) {
    const wanted = options.kind ||
        new URLSearchParams(location.search).get('editor') || 'monaco';
    if (wanted === 'monaco') {
        try {
            const monaco = await withTimeout(
                loadMonaco(options.monacoBase || MONACO_BASE),
                options.timeout || 20000,
                'loading the Monaco editor'
            );
            return monacoEditor(monaco, container, options);
        } catch (error) {
            console.warn('Python mode: falling back to a plain text area:',
                error);
        }
    }
    return textareaEditor(container, options);
}

// -- Monaco -------------------------------------------------------------------

function monacoEditor (monaco, container, options) {
    const editor = monaco.editor.create(container, {
        value: options.value || '',
        language: 'python',
        ariaLabel: options.label || 'Python code',
        accessibilitySupport: 'on',
        accessibilityPageSize: 50,
        automaticLayout: true,
        minimap: {enabled: false},
        fontSize: 15,
        lineNumbers: 'on',
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
        wordWrap: 'on',
        scrollBeyondLastLine: false,
        renderWhitespace: 'boundary',
        // keep the editor quiet for screen readers: no automatic popups
        quickSuggestions: false,
        suggestOnTriggerCharacters: false,
        parameterHints: {enabled: false},
        hover: {delay: 600},
        theme: 'vs'
    });
    const model = editor.getModel();
    // Python files use \n everywhere (Monaco defaults to \r\n on Windows)
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    let silent = false;

    const adapter = {
        kind: 'monaco',
        monaco,
        editor,
        getValue: () => model.getValue(monaco.editor.EndOfLinePreference.LF),
        setValue (text) {
            if (text === adapter.getValue()) {return; }
            const position = editor.getPosition();
            silent = true;
            try {
                // a raw, undoable model edit (Ctrl+Z gets back what was
                // there); editor-level edits would apply auto-indentation
                model.pushStackElement();
                model.pushEditOperations([], [{
                    range: model.getFullModelRange(),
                    text
                }], () => null);
                model.pushStackElement();
                if (position) {editor.setPosition(position); }
            } finally {
                silent = false;
            }
        },
        onChange (callback) {
            model.onDidChangeContent(() => {
                if (!silent) {callback(); }
            });
        },
        setDiagnostics (diagnostics) {
            monaco.editor.setModelMarkers(model, 'python', diagnostics.map(d => ({
                severity: d.severity === 'error' ?
                    monaco.MarkerSeverity.Error :
                    d.severity === 'warning' ?
                        monaco.MarkerSeverity.Warning :
                        monaco.MarkerSeverity.Info,
                message: d.message,
                startLineNumber: d.line,
                startColumn: (d.column || 0) + 1,
                endLineNumber: d.endLine || d.line,
                endColumn: (d.endColumn || (d.column || 0) + 1) + 1
            })));
        },
        revealLine (line, column = 1) {
            editor.revealLineInCenter(line);
            editor.setPosition({lineNumber: line, column});
        },
        focus: () => editor.focus(),
        hasFocus: () => editor.hasTextFocus(),
        setReadOnly: flag => editor.updateOptions({readOnly: !!flag}),
        setLabel: label => editor.updateOptions({ariaLabel: label}),
        addKeybinding (spec, handler) {
            const keys = spec.split('+'),
                key = keys.pop();
            let code = 0;
            keys.forEach(mod => {
                if (mod === 'Ctrl') {code |= monaco.KeyMod.CtrlCmd; }
                if (mod === 'Shift') {code |= monaco.KeyMod.Shift; }
                if (mod === 'Alt') {code |= monaco.KeyMod.Alt; }
            });
            const keyCode = monaco.KeyCode[key] ||
                monaco.KeyCode['Key' + key.toUpperCase()] ||
                (key === '.' ? monaco.KeyCode.Period : 0) ||
                (key === 'Enter' ? monaco.KeyCode.Enter : 0);
            editor.addCommand(code | keyCode, handler);
        },
        layout: () => editor.layout()
    };
    return adapter;
}

// -- plain textarea fallback ------------------------------------------------

function textareaEditor (container, options) {
    const area = document.createElement('textarea');
    area.className = 'plain-editor';
    area.value = options.value || '';
    area.spellcheck = false;
    area.setAttribute('autocapitalize', 'off');
    area.setAttribute('autocomplete', 'off');
    area.setAttribute('aria-label', options.label || 'Python code');
    area.setAttribute('aria-describedby', options.describedBy || '');
    container.appendChild(area);

    const bindings = [];
    let tabTraps = true;
    area.addEventListener('keydown', event => {
        // Tab indents; Escape releases it for one keystroke (like Monaco's
        // Ctrl+M), so keyboard users can always leave the editor
        if (event.key === 'Escape') {
            tabTraps = false;
            return;
        }
        if (event.key === 'Tab' && tabTraps && !event.shiftKey) {
            event.preventDefault();
            const start = area.selectionStart;
            area.setRangeText('    ', start, area.selectionEnd, 'end');
            area.dispatchEvent(new Event('input'));
            return;
        }
        if (event.key !== 'Tab') {tabTraps = true; }
        for (const [spec, handler] of bindings) {
            if (matches(event, spec)) {
                event.preventDefault();
                handler();
                return;
            }
        }
    });

    return {
        kind: 'textarea',
        element: area,
        getValue: () => area.value,
        setValue (text) {
            if (text === area.value) {return; }
            const start = area.selectionStart;
            area.value = text;
            area.selectionStart = area.selectionEnd =
                Math.min(start, text.length);
        },
        onChange (callback) {
            area.addEventListener('input', () => callback());
        },
        setDiagnostics (diagnostics) {
            area.setAttribute('aria-invalid',
                diagnostics.some(d => d.severity === 'error') ?
                    'true' : 'false');
        },
        revealLine (line, column = 1) {
            const lines = area.value.split('\n');
            let index = 0;
            for (let i = 0; i < line - 1 && i < lines.length; i += 1) {
                index += lines[i].length + 1;
            }
            area.focus();
            area.selectionStart = area.selectionEnd = index + column - 1;
        },
        focus: () => area.focus(),
        hasFocus: () => document.activeElement === area,
        setReadOnly: flag => {area.readOnly = !!flag; },
        setLabel: label => area.setAttribute('aria-label', label),
        addKeybinding (spec, handler) {
            bindings.push([spec, handler]);
        },
        layout () {}
    };
}

export function matches (event, spec) {
    const keys = spec.split('+'),
        key = keys.pop(),
        ctrl = keys.includes('Ctrl'),
        shift = keys.includes('Shift'),
        alt = keys.includes('Alt');
    return (event.ctrlKey || event.metaKey) === ctrl &&
        event.shiftKey === shift &&
        event.altKey === alt &&
        (event.key === key || event.key.toLowerCase() === key.toLowerCase() ||
            event.code === key || event.code === 'Digit' + key);
}
