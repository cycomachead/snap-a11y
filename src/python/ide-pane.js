/*

    src/python/ide-pane.js

    Accessible DOM UI for the Snap! + Python Side-by-Side and Python-Only
    development environment:
      - Non-intrusive Project Settings menu integration & URL mode activation
      - Accessible toolbar, ARIA tablist for multi-file *.py projects, inline file naming
      - Monaco Editor (with Tab Focus Mode toggle & accessible fallback)
      - Live 480x360 Snap! Stage / Turtle preview canvas in Python-Only view
      - Interactive Python Console (REPL) with authentic tracebacks & clickable line jumps

*/

/*global modules, window, document, Blob, URL, FileReader, SnapExtensions,
SnapPythonWorkspace, SnapPythonRuntime, SnapPythonMonaco, SymbolMorph,
MorphicPreferences, Point, localize, isString*/

/*jshint esversion: 11*/

if (typeof modules !== 'undefined') {
    modules['python/idePane'] = '2026-December-18';
}

(function () {
    'use strict';

    const ui = {
        mounted: false,
        mountingPromise: null,
        editor: null,
        theme: 'dark',
        showStagePreviewInCodeMode: true,
        replIncomplete: false,
        replHistory: [],
        replHistoryIdx: -1,
        stagePreviewTimer: null,
        els: {}
    };

    function currentIDE() {
        if (SnapPythonWorkspace && SnapPythonWorkspace.ide) {
            return SnapPythonWorkspace.ide;
        }
        if (typeof window !== 'undefined' && window.world && window.world.children) {
            return window.world.children.find(
                m => m && m.constructor && m.constructor.name === 'IDE_Morph'
            ) || null;
        }
        return null;
    }

    function announceToA11y(text, assertive = false) {
        const ide = currentIDE();
        const w = ide && typeof ide.world === 'function' ? ide.world() : window.world;
        if (w && typeof w.announce === 'function' && !w._extA11ySuspended) {
            w.announce(text, { assertive });
        }
        if (ui.els.srLive) {
            ui.els.srLive.setAttribute('aria-live', assertive ? 'assertive' : 'polite');
            ui.els.srLive.textContent = '';
            window.setTimeout(() => {
                if (ui.els.srLive) {
                    ui.els.srLive.textContent = text;
                }
            }, 30);
        }
    }

    function createButton(label, className, attrs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className || 'snap-py-btn';
        btn.textContent = label;
        if (attrs) {
            Object.entries(attrs).forEach(([k, v]) => {
                if (v !== null && v !== undefined) {
                    btn.setAttribute(k, String(v));
                }
            });
        }
        return btn;
    }

    async function ensureMounted() {
        if (ui.mounted) {
            return;
        }
        if (ui.mountingPromise) {
            return ui.mountingPromise;
        }

        ui.mountingPromise = (async () => {
            const host = SnapExtensions.dock.getHost();
            const dockContainer = SnapExtensions.dock.getContainer();
            dockContainer.setAttribute('data-theme', ui.theme);
            host.innerHTML = '';

            const shell = document.createElement('div');
            shell.className = 'snap-py-shell';

            // Screen-reader live region dedicated to the Python IDE (active in both split and code-only modes)
            const srLive = document.createElement('div');
            srLive.className = 'snap-py-sr-only';
            srLive.setAttribute('role', 'status');
            srLive.setAttribute('aria-live', 'polite');
            srLive.setAttribute('aria-atomic', 'true');
            shell.appendChild(srLive);

            // 1. Top Toolbar
            const toolbar = document.createElement('div');
            toolbar.className = 'snap-py-toolbar';
            toolbar.setAttribute('role', 'toolbar');
            toolbar.setAttribute('aria-label', 'Python IDE controls');

            const leftGroup = document.createElement('div');
            leftGroup.className = 'snap-py-toolbar-group';

            const title = document.createElement('span');
            title.className = 'snap-py-title';
            title.textContent = 'Python 3';
            leftGroup.appendChild(title);

            const runBtn = createButton('\u25B6 Run', 'snap-py-btn snap-py-btn-run', {
                'aria-label': 'Run Python file (Ctrl+Enter)',
                'data-testid': 'py-run-btn'
            });
            const syncBtn = createButton('\u21C4 Sync Blocks', 'snap-py-btn', {
                'aria-label': 'Sync Python code to Snap! blocks',
                'data-testid': 'py-sync-btn'
            });
            const autoSyncBtn = createButton('Auto-Sync', 'snap-py-btn', {
                'aria-pressed': String(SnapPythonWorkspace.autoSync),
                'aria-label': 'Automatically sync Python and Snap! blocks',
                'data-testid': 'py-autosync-btn'
            });
            const openBtn = createButton('Open .py', 'snap-py-btn', {
                'aria-label': 'Open one or more Python .py files',
                'data-testid': 'py-open-btn'
            });
            const saveBtn = createButton('Save .py', 'snap-py-btn', {
                'aria-label': 'Download active Python .py file',
                'data-testid': 'py-save-btn'
            });

            const fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = '.py,text/x-python';
            fileInput.multiple = true;
            fileInput.hidden = true;
            fileInput.setAttribute('aria-label', 'Upload Python .py files');
            fileInput.setAttribute('data-testid', 'py-file-input');

            leftGroup.append(runBtn, syncBtn, autoSyncBtn, openBtn, saveBtn, fileInput);

            const rightGroup = document.createElement('div');
            rightGroup.className = 'snap-py-toolbar-group';

            const tabFocusBtn = createButton('Tab Moves Focus', 'snap-py-btn', {
                'aria-pressed': 'true',
                'aria-label': 'Tab key moves focus instead of indenting (Ctrl+M)',
                'data-testid': 'py-tabfocus-btn'
            });

            const themeSelect = document.createElement('select');
            themeSelect.className = 'snap-py-select';
            themeSelect.setAttribute('aria-label', 'Python editor color theme');
            themeSelect.setAttribute('data-testid', 'py-theme-select');
            [
                ['dark', 'Dark Theme'],
                ['light', 'Light Theme'],
                ['hc', 'High Contrast']
            ].forEach(([val, text]) => {
                const opt = document.createElement('option');
                opt.value = val;
                opt.textContent = text;
                if (val === ui.theme) {
                    opt.selected = true;
                }
                themeSelect.appendChild(opt);
            });

            const splitViewBtn = createButton('Side-by-Side', 'snap-py-btn', {
                'aria-pressed': String(SnapExtensions.dock.getMode() === 'split'),
                'aria-label': 'Side-by-Side Snap! and Python view',
                'data-testid': 'py-view-split'
            });
            const codeViewBtn = createButton('Python Only', 'snap-py-btn', {
                'aria-pressed': String(SnapExtensions.dock.getMode() === 'code'),
                'aria-label': 'Python-Only full-window view',
                'data-testid': 'py-view-code'
            });
            const snapViewBtn = createButton('Snap! Only', 'snap-py-btn', {
                'aria-label': 'Return to Snap! blocks-only full window',
                'data-testid': 'py-view-snap'
            });

            rightGroup.append(tabFocusBtn, themeSelect, splitViewBtn, codeViewBtn, snapViewBtn);
            toolbar.append(leftGroup, rightGroup);
            shell.appendChild(toolbar);

            // 2. Multi-File Tab Bar + File Actions
            const filesBar = document.createElement('div');
            filesBar.className = 'snap-py-files-bar';

            const tablist = document.createElement('div');
            tablist.className = 'snap-py-tablist';
            tablist.setAttribute('role', 'tablist');
            tablist.setAttribute('aria-label', 'Python project files');

            const fileActions = document.createElement('div');
            fileActions.className = 'snap-py-file-actions';

            const newFileBtn = createButton('+ File', 'snap-py-btn', {
                'aria-label': 'Create new Python file',
                'data-testid': 'py-newfile-btn'
            });
            const bindSpriteBtn = createButton('Sprite Linked', 'snap-py-btn', {
                'aria-pressed': 'true',
                'aria-label': 'Link active Python file with current Snap! sprite blocks',
                'data-testid': 'py-bind-btn'
            });
            const renameFileBtn = createButton('Rename', 'snap-py-btn', {
                'aria-label': 'Rename active Python file',
                'data-testid': 'py-rename-btn'
            });
            const deleteFileBtn = createButton('Delete', 'snap-py-btn', {
                'aria-label': 'Delete active Python file',
                'data-testid': 'py-delete-btn'
            });
            const stageToggleBtn = createButton('Stage Preview', 'snap-py-btn', {
                'aria-pressed': String(ui.showStagePreviewInCodeMode),
                'aria-label': 'Toggle Snap! Stage and Turtle preview panel',
                'data-testid': 'py-stage-toggle-btn'
            });
            stageToggleBtn.hidden = SnapExtensions.dock.getMode() !== 'code';

            fileActions.append(newFileBtn, bindSpriteBtn, renameFileBtn, deleteFileBtn, stageToggleBtn);
            filesBar.append(tablist, fileActions);
            shell.appendChild(filesBar);

            // Inline Accessible File Name Form (avoids modal window.prompt())
            const inlinePrompt = document.createElement('form');
            inlinePrompt.className = 'snap-py-repl-form';
            inlinePrompt.hidden = true;
            inlinePrompt.setAttribute('aria-label', 'File name form');
            const inlineLabel = document.createElement('label');
            inlineLabel.textContent = 'File name:';
            inlineLabel.htmlFor = 'snap-py-filename-input';
            const inlineInput = document.createElement('input');
            inlineInput.id = 'snap-py-filename-input';
            inlineInput.type = 'text';
            inlineInput.className = 'snap-py-repl-input';
            inlineInput.setAttribute('data-testid', 'py-filename-input');
            const inlineOk = createButton('OK', 'snap-py-btn snap-py-btn-run');
            inlineOk.type = 'submit';
            const inlineCancel = createButton('Cancel', 'snap-py-btn');
            inlinePrompt.append(inlineLabel, inlineInput, inlineOk, inlineCancel);
            shell.appendChild(inlinePrompt);

            // 3. Status & Sync Diagnostics Bar
            const statusBar = document.createElement('div');
            statusBar.className = 'snap-py-status-bar';
            statusBar.setAttribute('data-testid', 'py-status-bar');
            const syncMsgEl = document.createElement('span');
            syncMsgEl.textContent = 'Ready';
            const runtimeMsgEl = document.createElement('span');
            runtimeMsgEl.textContent = 'Python runtime: on demand';
            statusBar.append(syncMsgEl, runtimeMsgEl);
            shell.appendChild(statusBar);

            // 4. Main Area: Code Editor Tabpanel + Stage/Turtle Preview (in Python-Only view)
            const mainArea = document.createElement('div');
            mainArea.className = 'snap-py-main';

            const editorPanel = document.createElement('div');
            editorPanel.id = 'snap-py-editor-panel';
            editorPanel.className = 'snap-py-editor-panel';
            editorPanel.setAttribute('role', 'tabpanel');
            editorPanel.setAttribute('aria-label', 'Python source editor');

            const editorMount = document.createElement('div');
            editorMount.className = 'snap-py-editor-mount';
            editorMount.setAttribute('data-testid', 'py-editor-mount');

            const overflowHost = document.createElement('div');
            overflowHost.className = 'monaco-editor';
            editorPanel.append(editorMount, overflowHost);

            const stagePreview = document.createElement('div');
            stagePreview.className = 'snap-py-stage-preview';
            stagePreview.setAttribute('role', 'region');
            stagePreview.setAttribute('aria-label', 'Snap! Stage and Turtle Preview');
            stagePreview.hidden = true;

            const stageHeader = document.createElement('div');
            stageHeader.className = 'snap-py-stage-preview-header';
            const stageTitle = document.createElement('span');
            stageTitle.textContent = 'Stage / Turtle Graphics';
            const clearStageBtn = createButton('Clear Stage', 'snap-py-btn', {
                'aria-label': 'Clear turtle drawings on Snap! stage',
                'data-testid': 'py-clear-stage-btn'
            });
            stageHeader.append(stageTitle, clearStageBtn);

            const stageCanvas = document.createElement('canvas');
            stageCanvas.className = 'snap-py-stage-canvas';
            stageCanvas.width = 480;
            stageCanvas.height = 360;
            stageCanvas.setAttribute('role', 'img');
            stageCanvas.setAttribute(
                'aria-label',
                'Live preview of Snap! Stage and Python turtle drawings'
            );
            stageCanvas.setAttribute('data-testid', 'py-stage-canvas');
            stagePreview.append(stageHeader, stageCanvas);

            mainArea.append(editorPanel, stagePreview);
            shell.appendChild(mainArea);

            // 5. Interactive Python REPL & Output Console
            const consolePane = document.createElement('div');
            consolePane.className = 'snap-py-console';
            consolePane.setAttribute('role', 'region');
            consolePane.setAttribute('aria-label', 'Interactive Python Console');

            const consoleHeader = document.createElement('div');
            consoleHeader.className = 'snap-py-console-header';
            const consoleTitle = document.createElement('span');
            consoleTitle.textContent = 'Interactive Python Console (REPL & Output)';
            const consoleBtns = document.createElement('div');
            consoleBtns.className = 'snap-py-toolbar-group';
            const clearConsoleBtn = createButton('Clear', 'snap-py-btn', {
                'aria-label': 'Clear Python console output',
                'data-testid': 'py-clear-console-btn'
            });
            const resetPyBtn = createButton('Reset Runtime', 'snap-py-btn', {
                'aria-label': 'Reset Python interpreter state',
                'data-testid': 'py-reset-btn'
            });
            consoleBtns.append(clearConsoleBtn, resetPyBtn);
            consoleHeader.append(consoleTitle, consoleBtns);

            const consoleLog = document.createElement('div');
            consoleLog.className = 'snap-py-console-log';
            consoleLog.setAttribute('role', 'log');
            consoleLog.setAttribute('aria-live', 'polite');
            consoleLog.setAttribute('aria-label', 'Python console output');
            consoleLog.setAttribute('tabindex', '0');
            consoleLog.setAttribute('data-testid', 'py-console-log');

            const replForm = document.createElement('form');
            replForm.className = 'snap-py-repl-form';
            replForm.setAttribute('aria-label', 'Interactive Python REPL prompt');

            const replPrompt = document.createElement('span');
            replPrompt.className = 'snap-py-repl-prompt';
            replPrompt.setAttribute('aria-hidden', 'true');
            replPrompt.textContent = '>>>';

            const replInput = document.createElement('input');
            replInput.type = 'text';
            replInput.className = 'snap-py-repl-input';
            replInput.setAttribute('aria-label', 'Interactive Python REPL input');
            replInput.setAttribute('data-testid', 'py-repl-input');
            replInput.placeholder = 'Enter Python expression or statement...';
            replInput.autocomplete = 'off';
            replInput.spellcheck = false;

            const replEvalBtn = createButton('Eval', 'snap-py-btn', {
                'aria-label': 'Evaluate interactive Python line',
                'data-testid': 'py-repl-submit'
            });
            replEvalBtn.type = 'submit';

            replForm.append(replPrompt, replInput, replEvalBtn);
            consolePane.append(consoleHeader, consoleLog, replForm);
            shell.appendChild(consolePane);

            host.appendChild(shell);

            ui.els = {
                shell,
                srLive,
                runBtn,
                syncBtn,
                autoSyncBtn,
                openBtn,
                saveBtn,
                fileInput,
                tabFocusBtn,
                themeSelect,
                splitViewBtn,
                codeViewBtn,
                snapViewBtn,
                tablist,
                newFileBtn,
                bindSpriteBtn,
                renameFileBtn,
                deleteFileBtn,
                stageToggleBtn,
                inlinePrompt,
                inlineLabel,
                inlineInput,
                inlineCancel,
                statusBar,
                syncMsgEl,
                runtimeMsgEl,
                editorPanel,
                editorMount,
                overflowHost,
                stagePreview,
                stageCanvas,
                clearStageBtn,
                consoleLog,
                clearConsoleBtn,
                resetPyBtn,
                replForm,
                replPrompt,
                replInput
            };

            // Initialize workspace from IDE if not yet populated
            const ide = currentIDE();
            if (ide) {
                SnapPythonWorkspace.bindIDE(ide);
            }
            const active = SnapPythonWorkspace.getActiveEntry() ||
                SnapPythonWorkspace.createFile('sprite.py');

            // Create Monaco (or accessible fallback) editor
            ui.editor = await SnapPythonMonaco.createCodeEditor(editorMount, {
                filename: active.name,
                value: active.content,
                theme: ui.theme,
                tabMovesFocus: true,
                overflowHost,
                onChange(newCode) {
                    const cur = SnapPythonWorkspace.getActiveEntry();
                    if (cur) {
                        SnapPythonWorkspace.updateFileContentFromEditor(cur.name, newCode);
                    }
                },
                onCursorLine(lineNumber) {
                    if (SnapExtensions.dock.getMode() === 'split') {
                        SnapPythonWorkspace.highlightBlockForLine(lineNumber, false);
                    }
                },
                onTabFocusModeChange(enabled) {
                    tabFocusBtn.setAttribute('aria-pressed', String(enabled));
                    tabFocusBtn.textContent = enabled ? 'Tab Moves Focus' : 'Tab Indents Code';
                },
                onRunShortcut() {
                    runActiveFile();
                }
            });

            wireUIEvents();
            renderTabs();
            updateViewButtons();
            updateSyncBanner(SnapPythonWorkspace.lastSyncStatus);
            appendLogEntry('meta', 'Interactive Python 3 ready. Type expressions below or click Run.');
            ui.mounted = true;
        })();

        return ui.mountingPromise;
    }

    function appendLogEntry(kind, text, errorObj) {
        if (!ui.els.consoleLog) {
            return;
        }
        if (text) {
            const div = document.createElement('div');
            div.className = 'snap-py-log-entry' +
                (kind === 'stderr' ? ' snap-py-log-stderr' :
                 kind === 'meta' ? ' snap-py-log-meta' :
                 kind === 'input' ? ' snap-py-log-input' : '');
            div.textContent = text.endsWith('\n') ? text.slice(0, -1) : text;
            ui.els.consoleLog.appendChild(div);
        }
        if (errorObj && errorObj.line) {
            const fname = errorObj.filename || (SnapPythonWorkspace.getActiveEntry() || {}).name || 'sprite.py';
            if (SnapPythonWorkspace.files.has(fname)) {
                const jumpBtn = document.createElement('button');
                jumpBtn.type = 'button';
                jumpBtn.className = 'snap-py-err-jump';
                jumpBtn.textContent = 'Go to ' + fname + ', line ' + errorObj.line;
                jumpBtn.addEventListener('click', () => {
                    SnapPythonWorkspace.selectFile(fname);
                    if (ui.editor) {
                        ui.editor.revealLine(errorObj.line, errorObj.column || 1);
                    }
                    SnapPythonWorkspace.highlightBlockForLine(errorObj.line, true);
                });
                ui.els.consoleLog.appendChild(jumpBtn);
            }
        }
        ui.els.consoleLog.scrollTop = ui.els.consoleLog.scrollHeight;
    }

    function renderTabs() {
        if (!ui.els.tablist) {
            return;
        }
        const files = SnapPythonWorkspace.getFileList();
        const active = SnapPythonWorkspace.getActiveEntry();
        ui.els.tablist.innerHTML = '';

        files.forEach((entry, index) => {
            const isSelected = Boolean(active && entry.name === active.name);
            const tabId = 'snap-py-tab-' + index;
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.id = tabId;
            tab.className = 'snap-py-tab';
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', String(isSelected));
            tab.setAttribute('aria-controls', 'snap-py-editor-panel');
            tab.setAttribute('tabindex', isSelected ? '0' : '-1');
            tab.setAttribute('data-filename', entry.name);

            const nameSpan = document.createElement('span');
            nameSpan.textContent = entry.name;
            tab.appendChild(nameSpan);

            if (entry.spriteName) {
                const badge = document.createElement('span');
                badge.className = 'snap-py-tab-badge';
                badge.textContent = entry.spriteName;
                tab.appendChild(badge);
            }

            tab.addEventListener('click', () => {
                SnapPythonWorkspace.selectFile(entry.name);
            });

            tab.addEventListener('keydown', event => {
                let targetIdx = null;
                if (event.key === 'ArrowRight') {
                    targetIdx = (index + 1) % files.length;
                } else if (event.key === 'ArrowLeft') {
                    targetIdx = (index - 1 + files.length) % files.length;
                } else if (event.key === 'Home') {
                    targetIdx = 0;
                } else if (event.key === 'End') {
                    targetIdx = files.length - 1;
                }
                if (targetIdx !== null) {
                    event.preventDefault();
                    SnapPythonWorkspace.selectFile(files[targetIdx].name);
                    const btns = ui.els.tablist.querySelectorAll('[role="tab"]');
                    if (btns[targetIdx]) {
                        btns[targetIdx].focus();
                    }
                }
            });

            ui.els.tablist.appendChild(tab);
            if (isSelected && ui.els.editorPanel) {
                ui.els.editorPanel.setAttribute('aria-labelledby', tabId);
            }
        });

        if (ui.els.bindSpriteBtn && active) {
            const linked = Boolean(active.spriteName);
            ui.els.bindSpriteBtn.setAttribute('aria-pressed', String(linked));
            ui.els.bindSpriteBtn.textContent = linked ?
                ('Linked: ' + active.spriteName) : 'Link to Sprite';
        }
        if (ui.els.deleteFileBtn) {
            ui.els.deleteFileBtn.disabled = files.length <= 1;
        }
    }

    function updateSyncBanner(status) {
        if (!ui.els.statusBar || !status) {
            return;
        }
        ui.els.syncMsgEl.textContent = status.message || 'Ready';
        ui.els.statusBar.setAttribute('data-error', status.ok ? 'false' : 'true');
        if (ui.editor) {
            const active = SnapPythonWorkspace.getActiveEntry();
            if (active) {
                ui.editor.setDiagnostics(active.name, status.diagnostics || []);
            }
        }
    }

    function updateViewButtons() {
        if (!ui.els.splitViewBtn) {
            return;
        }
        const mode = SnapExtensions.dock.getMode();
        ui.els.splitViewBtn.setAttribute('aria-pressed', String(mode === 'split'));
        ui.els.codeViewBtn.setAttribute('aria-pressed', String(mode === 'code'));
        ui.els.stageToggleBtn.hidden = mode !== 'code';
        ui.els.stageToggleBtn.setAttribute('aria-pressed', String(ui.showStagePreviewInCodeMode));

        const showStage = mode === 'code' && ui.showStagePreviewInCodeMode;
        ui.els.stagePreview.hidden = !showStage;
        if (showStage) {
            startStagePreviewMirror();
            renderStagePreviewOnce();
        } else {
            stopStagePreviewMirror();
        }
        if (ui.editor) {
            window.setTimeout(() => ui.editor.layout(), 20);
        }
    }

    function renderStagePreviewOnce() {
        if (!ui.els.stageCanvas || ui.els.stagePreview.hidden) {
            return;
        }
        const ide = currentIDE();
        if (!ide || !ide.stage || typeof ide.stage.thumbnail !== 'function') {
            return;
        }
        try {
            const snapThumb = ide.stage.thumbnail(new Point(480, 360), null, false);
            const ctx = ui.els.stageCanvas.getContext('2d');
            if (ctx && snapThumb) {
                ctx.clearRect(0, 0, 480, 360);
                ctx.drawImage(snapThumb, 0, 0, 480, 360);
            }
        } catch (err) {
            // ignore transient canvas resize
        }
    }

    function startStagePreviewMirror() {
        if (ui.stagePreviewTimer) {
            return;
        }
        ui.stagePreviewTimer = window.setInterval(renderStagePreviewOnce, 120);
    }

    function stopStagePreviewMirror() {
        if (ui.stagePreviewTimer) {
            window.clearInterval(ui.stagePreviewTimer);
            ui.stagePreviewTimer = null;
        }
    }

    async function runActiveFile() {
        const active = SnapPythonWorkspace.getActiveEntry();
        if (!active) {
            return null;
        }
        if (ui.editor) {
            active.content = ui.editor.getValue();
        }
        if (active.spriteName && SnapPythonWorkspace.autoSync) {
            SnapPythonWorkspace.syncPythonToBlocksNow(active.name);
        }
        if (ui.editor) {
            ui.editor.clearAllDiagnostics();
        }
        SnapPythonWorkspace.clearBlockHighlights();

        const ide = currentIDE();
        const targetSprite = active.spriteName ?
            SnapPythonWorkspace.findSpriteByName(active.spriteName) :
            (ide && ide.currentSprite);

        appendLogEntry('meta', '--- Running ' + active.name + ' ---');
        try {
            const res = await SnapPythonRuntime.runCode(active.content, {
                ide,
                sprite: targetSprite,
                filename: active.name,
                files: SnapPythonWorkspace.toPlainFilesObject(),
                triggerFlag: true
            });
            renderStagePreviewOnce();
            if (!res.ok && res.error) {
                const err = res.error;
                if (ui.editor) {
                    ui.editor.setDiagnostics(err.filename || active.name, [err]);
                }
                if (err.filename === active.name && err.line) {
                    SnapPythonWorkspace.highlightBlockForLine(err.line, true);
                }
                if (ui.els.consoleLog) {
                    // Add clickable jump button below the streamed traceback
                    appendLogEntry(null, '', err);
                }
                updateSyncBanner({
                    ok: false,
                    message: err.type + ' on line ' + err.line + ': ' + err.message,
                    diagnostics: [err]
                });
                announceToA11y('Python error: ' + err.type + ': ' + err.message, true);
            } else {
                announceToA11y('Finished running ' + active.name, false);
            }
            return res;
        } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            appendLogEntry('stderr', msg);
            announceToA11y('Python runtime error: ' + msg, true);
            return { ok: false, error: { message: msg } };
        }
    }

    function openInlineFilenameForm(mode) {
        const active = SnapPythonWorkspace.getActiveEntry();
        ui.els.inlinePrompt.dataset.mode = mode;
        ui.els.inlineLabel.textContent = mode === 'rename' ? 'Rename to:' : 'New file name:';
        ui.els.inlineInput.value = mode === 'rename' && active ?
            active.name :
            SnapPythonWorkspace.uniqueFilename('helper.py');
        ui.els.inlinePrompt.hidden = false;
        ui.els.inlineInput.focus();
        ui.els.inlineInput.select();
    }

    function closeInlineFilenameForm() {
        ui.els.inlinePrompt.hidden = true;
    }

    function wireUIEvents() {
        // Runtime streaming stdout/stderr & status updates
        SnapPythonRuntime.onOutput(({ kind, text }) => {
            appendLogEntry(kind === 'stderr' ? 'stderr' : 'stdout', text);
        });

        SnapPythonRuntime.onStatusChange(({ status, detail }) => {
            if (ui.els.runtimeMsgEl) {
                ui.els.runtimeMsgEl.textContent = detail || ('Python: ' + status);
            }
        });

        SnapExtensions.events.on('pythonStageUpdated', () => {
            renderStagePreviewOnce();
        });

        // Workspace change synchronization
        SnapPythonWorkspace.onChange(evt => {
            if (!ui.editor) {
                return;
            }
            if (['initialized', 'filesChanged', 'fileRenamed', 'fileDeleted',
                 'filesImported', 'activeFileChanged', 'bindingChanged'].includes(evt.reason)) {
                if (evt.reason === 'fileDeleted' && evt.deletedName) {
                    ui.editor.removeFileModel(evt.deletedName);
                }
                if (evt.reason === 'fileRenamed' && evt.oldName) {
                    ui.editor.removeFileModel(evt.oldName);
                }
                const active = SnapPythonWorkspace.getActiveEntry();
                if (active) {
                    ui.editor.setFile(active.name, active.content, 'python');
                }
                renderTabs();
            } else if (evt.reason === 'pythonUpdatedFromBlocks') {
                const active = SnapPythonWorkspace.getActiveEntry();
                if (active && evt.file && active.name === evt.file.name) {
                    ui.editor.setValue(active.content);
                }
                renderTabs();
            } else if (evt.reason === 'syncStatusChanged') {
                updateSyncBanner(evt.status);
            }
        });

        // Toolbar actions
        ui.els.runBtn.addEventListener('click', () => runActiveFile());

        ui.els.syncBtn.addEventListener('click', () => {
            const active = SnapPythonWorkspace.getActiveEntry();
            if (!active) {
                return;
            }
            if (ui.editor) {
                active.content = ui.editor.getValue();
            }
            const ok = SnapPythonWorkspace.syncPythonToBlocksNow(active.name);
            announceToA11y(
                ok ? ('Synced ' + active.name + ' to Snap! blocks') :
                     SnapPythonWorkspace.lastSyncStatus.message,
                !ok
            );
        });

        ui.els.autoSyncBtn.addEventListener('click', () => {
            SnapPythonWorkspace.autoSync = !SnapPythonWorkspace.autoSync;
            ui.els.autoSyncBtn.setAttribute('aria-pressed', String(SnapPythonWorkspace.autoSync));
            if (SnapPythonWorkspace.autoSync) {
                SnapPythonWorkspace.syncPythonToBlocksNow();
            }
        });

        ui.els.openBtn.addEventListener('click', () => {
            ui.els.fileInput.value = '';
            ui.els.fileInput.click();
        });

        ui.els.fileInput.addEventListener('change', async () => {
            const files = Array.from(ui.els.fileInput.files || []);
            if (files.length > 0) {
                await SnapPythonWorkspace.importExternalPyFiles(files);
                announceToA11y('Opened ' + files.length + ' Python file' + (files.length === 1 ? '' : 's'));
            }
        });

        ui.els.saveBtn.addEventListener('click', () => {
            const active = SnapPythonWorkspace.getActiveEntry();
            if (!active) {
                return;
            }
            if (ui.editor) {
                active.content = ui.editor.getValue();
            }
            const blob = new Blob([active.content], { type: 'text/x-python;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = active.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        });

        ui.els.tabFocusBtn.addEventListener('click', () => {
            if (!ui.editor) {
                return;
            }
            ui.editor.setTabMovesFocus(!ui.editor.getTabMovesFocus());
        });

        ui.els.themeSelect.addEventListener('change', () => {
            ui.theme = ui.els.themeSelect.value;
            SnapExtensions.dock.getContainer().setAttribute('data-theme', ui.theme);
            if (ui.editor) {
                ui.editor.setTheme(ui.theme);
            }
        });

        ui.els.splitViewBtn.addEventListener('click', () => {
            setPythonViewMode('split');
        });

        ui.els.codeViewBtn.addEventListener('click', () => {
            setPythonViewMode('code');
        });

        ui.els.snapViewBtn.addEventListener('click', () => {
            setPythonViewMode('snap');
        });

        // File bar actions
        ui.els.newFileBtn.addEventListener('click', () => openInlineFilenameForm('create'));
        ui.els.renameFileBtn.addEventListener('click', () => openInlineFilenameForm('rename'));

        ui.els.inlineCancel.addEventListener('click', () => {
            closeInlineFilenameForm();
            ui.els.newFileBtn.focus();
        });

        ui.els.inlineInput.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeInlineFilenameForm();
                ui.els.newFileBtn.focus();
            }
        });

        ui.els.inlinePrompt.addEventListener('submit', event => {
            event.preventDefault();
            const rawName = ui.els.inlineInput.value.trim();
            const mode = ui.els.inlinePrompt.dataset.mode;
            closeInlineFilenameForm();
            if (!rawName) {
                return;
            }
            if (mode === 'rename') {
                const active = SnapPythonWorkspace.getActiveEntry();
                if (active) {
                    SnapPythonWorkspace.renameFile(active.name, rawName);
                }
            } else {
                SnapPythonWorkspace.createFile(rawName);
            }
            if (ui.editor) {
                ui.editor.focus();
            }
        });

        ui.els.bindSpriteBtn.addEventListener('click', () => {
            SnapPythonWorkspace.toggleBindActiveFileToCurrentSprite();
        });

        ui.els.deleteFileBtn.addEventListener('click', () => {
            const active = SnapPythonWorkspace.getActiveEntry();
            if (active) {
                SnapPythonWorkspace.deleteFile(active.name);
            }
        });

        ui.els.stageToggleBtn.addEventListener('click', () => {
            ui.showStagePreviewInCodeMode = !ui.showStagePreviewInCodeMode;
            updateViewButtons();
        });

        ui.els.clearStageBtn.addEventListener('click', () => {
            const ide = currentIDE();
            if (ide && ide.stage && typeof ide.stage.clear === 'function') {
                ide.stage.clear();
                if (ide.world && ide.world()) {
                    ide.world().doOneCycle();
                }
                renderStagePreviewOnce();
            }
        });

        // Console & Interactive REPL
        ui.els.clearConsoleBtn.addEventListener('click', () => {
            ui.els.consoleLog.innerHTML = '';
        });

        ui.els.resetPyBtn.addEventListener('click', async () => {
            await SnapPythonRuntime.reset();
            ui.replIncomplete = false;
            ui.els.replPrompt.textContent = '>>>';
            appendLogEntry('meta', 'Python interpreter reset.');
        });

        ui.els.replInput.addEventListener('keydown', event => {
            if (event.key === 'ArrowUp') {
                if (ui.replHistory.length > 0) {
                    event.preventDefault();
                    if (ui.replHistoryIdx < 0) {
                        ui.replHistoryIdx = ui.replHistory.length - 1;
                    } else {
                        ui.replHistoryIdx = Math.max(0, ui.replHistoryIdx - 1);
                    }
                    ui.els.replInput.value = ui.replHistory[ui.replHistoryIdx];
                }
            } else if (event.key === 'ArrowDown') {
                if (ui.replHistory.length > 0 && ui.replHistoryIdx >= 0) {
                    event.preventDefault();
                    ui.replHistoryIdx += 1;
                    if (ui.replHistoryIdx >= ui.replHistory.length) {
                        ui.replHistoryIdx = -1;
                        ui.els.replInput.value = '';
                    } else {
                        ui.els.replInput.value = ui.replHistory[ui.replHistoryIdx];
                    }
                }
            }
        });

        ui.els.replForm.addEventListener('submit', async event => {
            event.preventDefault();
            const line = ui.els.replInput.value;
            ui.els.replInput.value = '';
            if (line.trim()) {
                ui.replHistory.push(line);
                ui.replHistoryIdx = -1;
            }
            const prefix = ui.replIncomplete ? '... ' : '>>> ';
            appendLogEntry('input', prefix + line);

            const ide = currentIDE();
            try {
                if (SnapPythonWorkspace.files.size > 0) {
                    await SnapPythonRuntime.syncFiles(SnapPythonWorkspace.toPlainFilesObject());
                }
                const res = await SnapPythonRuntime.evalInteractive(line, {
                    ide,
                    sprite: ide && ide.currentSprite
                });
                ui.replIncomplete = Boolean(res.incomplete);
                ui.els.replPrompt.textContent = ui.replIncomplete ? '...' : '>>>';
                if (ui.replIncomplete && !ui.els.replInput.value) {
                    ui.els.replInput.value = '    ';
                }
                renderStagePreviewOnce();
                if (!res.ok && res.error) {
                    announceToA11y('Python error: ' + res.error.type + ': ' + res.error.message, true);
                }
            } catch (err) {
                const msg = err && err.message ? err.message : String(err);
                appendLogEntry('stderr', msg);
                ui.replIncomplete = false;
                ui.els.replPrompt.textContent = '>>>';
            }
        });

        // Support dragging & dropping *.py files directly onto the Python IDE shell
        ui.els.shell.addEventListener('dragover', event => {
            event.preventDefault();
        });

        ui.els.shell.addEventListener('drop', async event => {
            const dropped = Array.from((event.dataTransfer && event.dataTransfer.files) || [])
                .filter(f => f.name && f.name.toLowerCase().endsWith('.py'));
            if (dropped.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                await SnapPythonWorkspace.importExternalPyFiles(dropped);
                announceToA11y('Dropped ' + dropped.length + ' Python file' + (dropped.length === 1 ? '' : 's'));
            }
        });
    }

    async function setPythonViewMode(mode, ideArg) {
        const ide = ideArg || currentIDE();
        if (mode === 'snap') {
            SnapPythonWorkspace.clearBlockHighlights();
            SnapExtensions.dock.setMode('snap', ide);
            updateViewButtons();
            return 'snap';
        }
        await ensureMounted();
        // Refresh active sprite's blocks -> Python when opening from vanilla Snap!
        if (SnapExtensions.dock.getMode() === 'snap' && ide && ide.currentSprite) {
            const active = SnapPythonWorkspace.getActiveEntry();
            if (active && active.spriteName === ide.currentSprite.name) {
                SnapPythonWorkspace.refreshFromSnapSprite(ide.currentSprite);
            }
        }
        SnapExtensions.dock.setMode(mode === 'code' ? 'code' : 'split', ide);
        updateViewButtons();
        // Warm up Pyodide asynchronously in the background when Python view opens
        SnapPythonRuntime.init({ ide }).catch(() => {});
        return SnapExtensions.dock.getMode();
    }

    // =========================================================================
    // Project Settings Menu & URL Hash / Default Mode Integration
    // =========================================================================

    function detectInitialModeFromURL() {
        if (typeof window === 'undefined') {
            return null;
        }
        if (isString(window.SNAP_PYTHON_DEFAULT_MODE) &&
                ['split', 'code'].includes(window.SNAP_PYTHON_DEFAULT_MODE)) {
            const params = new URLSearchParams(window.location.search || '');
            const view = (params.get('view') || params.get('mode') || '').toLowerCase();
            if (view === 'python-only' || view === 'code') {
                return 'code';
            }
            if (view === 'snap') {
                return 'snap';
            }
            return window.SNAP_PYTHON_DEFAULT_MODE;
        }
        const hash = (window.location.hash || '').toLowerCase();
        if (hash === '#python-only' || hash === '#code') {
            return 'code';
        }
        if (hash === '#python' || hash === '#split') {
            return 'split';
        }
        const params = new URLSearchParams(window.location.search || '');
        const modeParam = (params.get('mode') || params.get('view') || '').toLowerCase();
        if (modeParam === 'python-only' || modeParam === 'code') {
            return 'code';
        }
        if (modeParam === 'python' || modeParam === 'split') {
            return 'split';
        }
        return null;
    }

    if (typeof SnapExtensions !== 'undefined' && SnapExtensions.events) {
        SnapExtensions.events.on('ideReady', ({ ide }) => {
            const initialMode = detectInitialModeFromURL();
            if (initialMode && initialMode !== 'snap') {
                setPythonViewMode(initialMode, ide);
            }
        });

        SnapExtensions.events.on('dockModeChanged', ({ mode, ide }) => {
            if (mode !== 'snap' && !ui.mounted) {
                setPythonViewMode(mode, ide);
            } else if (ui.mounted) {
                updateViewButtons();
            }
        });

        SnapExtensions.events.on('projectSettingsMenu', ({ ide, menu }) => {
            if (!menu || !Array.isArray(menu.items) || typeof SymbolMorph === 'undefined') {
                return;
            }
            const size = MorphicPreferences.menuFontSize * 0.75;
            const curMode = SnapExtensions.dock.getMode();
            const isSplit = curMode === 'split';
            const isCode = curMode === 'code';

            const anchorLabels = [localize('Execution Log'), localize('Blocks only')];
            let insertIdx = -1;
            menu.items.forEach((each, i) => {
                if (Array.isArray(each[0]) && isString(each[0][1]) &&
                        anchorLabels.includes(each[0][1].trim())) {
                    insertIdx = i;
                }
            });

            const splitItem = [
                [
                    new SymbolMorph(isSplit ? 'checkedBox' : 'rectangle', size),
                    '  ' + localize('Python Side-by-Side')
                ],
                () => setPythonViewMode(isSplit ? 'snap' : 'split', ide),
                'open or close the accessible\nPython 3 side-by-side editor\nand interactive REPL',
                null,
                false,
                false
            ];

            const codeItem = [
                [
                    new SymbolMorph(isCode ? 'checkedBox' : 'rectangle', size),
                    '  ' + localize('Python-only View')
                ],
                () => setPythonViewMode(isCode ? 'snap' : 'code', ide),
                'switch to full-window Python 3\nwith stage/turtle preview',
                null,
                false,
                false
            ];

            if (insertIdx < 0) {
                menu.items.push(splitItem, codeItem);
            } else {
                menu.items.splice(insertIdx + 1, 0, splitItem, codeItem);
            }
        });
    }

    window.SnapPythonIDE = {
        ensureMounted,
        setMode: setPythonViewMode,
        getMode: () => SnapExtensions.dock.getMode(),
        runActiveFile,
        getEditor: () => ui.editor,
        getElements: () => ui.els
    };
}());
