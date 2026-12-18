/*

    src/python/workspace.js

    Multi-file Python project workspace, bidirectional Snap! <-> Python sync
    controller, live cursor-to-BlockMorph highlighter, and backwards-compatible
    Snap!Cloud <python-workspace> scene XML serializer/deserializer.

*/

/*global modules, window, SnapExtensions, SnapPythonTranspiler,
SnapPythonRuntime, IDE_Morph, SpriteMorph, BlockMorph, Color, XML_Element,
isString*/

/*jshint esversion: 11*/

if (typeof modules !== 'undefined') {
    modules['python/workspace'] = '2026-December-18';
}

(function () {
    'use strict';

    const STARTER_COMMENT =
        '# Write Python 3 or drag Snap! blocks — both stay in sync!\n';

    function defaultFilenameForSprite(spriteName) {
        const clean = String(spriteName || 'sprite')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_]+/g, '_')
            .replace(/^_+|_+$/g, '') || 'sprite';
        return (/^[0-9]/.test(clean) ? ('sprite_' + clean) : clean) + '.py';
    }

    function normalizePyFilename(name, fallback) {
        let s = String(name || '').trim().replace(/\\/g, '/');
        if (s.includes('/')) {
            s = s.slice(s.lastIndexOf('/') + 1);
        }
        if (!s) {
            s = fallback || 'module.py';
        }
        if (!s.toLowerCase().endsWith('.py')) {
            s += '.py';
        }
        return s;
    }

    class PythonWorkspace {
        constructor() {
            this.ide = null;
            this.files = new Map(); // filename -> { name, content, spriteName: string|null, sourceMap: [] }
            this.activeFile = null;
            this.autoSync = true;
            this.isApplyingToSnap = false;
            this.isUpdatingFromSnap = false;
            this.syncDebounceTimer = null;
            this.listeners = new Set();
            this.lastSyncStatus = {
                ok: true,
                message: 'Ready',
                diagnostics: []
            };
        }

        onChange(fn) {
            this.listeners.add(fn);
            return () => this.listeners.delete(fn);
        }

        emitChange(reason, extra) {
            const payload = Object.assign({ reason, workspace: this }, extra || {});
            this.listeners.forEach(fn => {
                try {
                    fn(payload);
                } catch (err) {
                    // ignore UI listener errors
                }
            });
        }

        bindIDE(ide) {
            if (!ide) {
                return;
            }
            this.ide = ide;
            if (this.files.size === 0) {
                this.initializeFromCurrentScene();
            }
        }

        allSpritesAndStage() {
            if (!this.ide) {
                return [];
            }
            const list = [];
            if (this.ide.sprites && typeof this.ide.sprites.asArray === 'function') {
                list.push(...this.ide.sprites.asArray());
            }
            if (this.ide.stage) {
                list.push(this.ide.stage);
            }
            return list.filter(Boolean);
        }

        findSpriteByName(spriteName) {
            if (!this.ide || !spriteName) {
                return null;
            }
            if (this.ide.stage && this.ide.stage.name === spriteName) {
                return this.ide.stage;
            }
            if (this.ide.sprites && typeof this.ide.sprites.asArray === 'function') {
                return this.ide.sprites.asArray().find(s => s && s.name === spriteName) || null;
            }
            return null;
        }

        findFileForSprite(spriteName) {
            if (!spriteName) {
                return null;
            }
            for (const entry of this.files.values()) {
                if (entry.spriteName === spriteName) {
                    return entry;
                }
            }
            return null;
        }

        uniqueFilename(desired) {
            const base = normalizePyFilename(desired);
            if (!this.files.has(base)) {
                return base;
            }
            const stem = base.slice(0, -3);
            let n = 2;
            while (this.files.has(stem + '_' + n + '.py')) {
                n += 1;
            }
            return stem + '_' + n + '.py';
        }

        initializeFromCurrentScene() {
            this.files.clear();
            this.activeFile = null;
            if (!this.ide) {
                return;
            }

            // Check if scene already carries deserialized <python-workspace> metadata
            const saved = this.ide.scene && this.ide.scene._pythonWorkspaceData;
            if (saved && Array.isArray(saved.files) && saved.files.length > 0) {
                this.autoSync = saved.autoSync !== false;
                saved.files.forEach(f => {
                    const fname = normalizePyFilename(f.name);
                    const sp = f.spriteName ? this.findSpriteByName(f.spriteName) : null;
                    let sourceMap = [];
                    if (sp && typeof SnapPythonTranspiler !== 'undefined') {
                        sourceMap = SnapPythonTranspiler.spriteToPython(sp, this.ide).sourceMap;
                    }
                    this.files.set(fname, {
                        name: fname,
                        content: String(f.content ?? ''),
                        spriteName: sp ? sp.name : (f.spriteName || null),
                        sourceMap
                    });
                });
                this.activeFile = (saved.activeFile && this.files.has(saved.activeFile)) ?
                    saved.activeFile : Array.from(this.files.keys())[0];
                this.setSyncStatus(true, 'Loaded Python workspace from project', []);
                this.emitChange('initialized');
                return;
            }

            // Otherwise synthesize sprite-bound .py files from the project's sprites
            const sprites = (this.ide.sprites && this.ide.sprites.asArray()) || [];
            sprites.forEach(sp => {
                this.ensureSpriteFile(sp);
            });
            // Include stage.py if Stage has scripts or there are no sprites
            if (this.ide.stage) {
                const stageHasScripts = (this.ide.stage.scripts &&
                    this.ide.stage.scripts.children &&
                    this.ide.stage.scripts.children.some(m => m instanceof BlockMorph));
                if (stageHasScripts || sprites.length === 0) {
                    this.ensureSpriteFile(this.ide.stage);
                }
            }

            const currentSp = this.ide.currentSprite;
            const currentEntry = currentSp && this.findFileForSprite(currentSp.name);
            this.activeFile = currentEntry ?
                currentEntry.name :
                (Array.from(this.files.keys())[0] || null);
            this.setSyncStatus(true, 'Synced with Snap! blocks', []);
            this.emitChange('initialized');
        }

        ensureSpriteFile(sprite) {
            if (!sprite) {
                return null;
            }
            const existing = this.findFileForSprite(sprite.name);
            if (existing) {
                return existing;
            }
            const fname = this.uniqueFilename(defaultFilenameForSprite(sprite.name));
            const generated = typeof SnapPythonTranspiler !== 'undefined' ?
                SnapPythonTranspiler.spriteToPython(sprite, this.ide) :
                { code: '', sourceMap: [] };
            const entry = {
                name: fname,
                content: generated.code || STARTER_COMMENT,
                spriteName: sprite.name,
                sourceMap: generated.sourceMap || []
            };
            this.files.set(fname, entry);
            return entry;
        }

        getFileList() {
            return Array.from(this.files.values());
        }

        getActiveEntry() {
            if (this.activeFile && this.files.has(this.activeFile)) {
                return this.files.get(this.activeFile);
            }
            const first = Array.from(this.files.values())[0] || null;
            if (first) {
                this.activeFile = first.name;
            }
            return first;
        }

        selectFile(filename, options) {
            if (!this.files.has(filename)) {
                return null;
            }
            const opts = options || {};
            this.activeFile = filename;
            const entry = this.files.get(filename);

            // If bound to a Snap! sprite, select that sprite in Snap! too
            if (!opts.fromSpriteSelect && entry.spriteName && this.ide) {
                const sp = this.findSpriteByName(entry.spriteName);
                if (sp && this.ide.currentSprite !== sp &&
                        typeof this.ide.selectSprite === 'function') {
                    this.isUpdatingFromSnap = true;
                    try {
                        this.ide.selectSprite(sp);
                    } finally {
                        this.isUpdatingFromSnap = false;
                    }
                }
            }
            this.clearBlockHighlights();
            this.emitChange('activeFileChanged', { file: entry });
            return entry;
        }

        createFile(name, initialContent, spriteName = null) {
            const fname = this.uniqueFilename(name || 'module.py');
            const entry = {
                name: fname,
                content: initialContent !== undefined ?
                    String(initialContent) :
                    '# ' + fname + '\n',
                spriteName,
                sourceMap: []
            };
            this.files.set(fname, entry);
            this.activeFile = fname;
            this.emitChange('filesChanged', { file: entry });
            return entry;
        }

        renameFile(oldName, newName) {
            if (!this.files.has(oldName)) {
                return null;
            }
            const cleanNew = normalizePyFilename(newName);
            if (cleanNew === oldName) {
                return this.files.get(oldName);
            }
            const targetName = this.files.has(cleanNew) ?
                this.uniqueFilename(cleanNew) : cleanNew;
            const rebuilt = new Map();
            let renamedEntry = null;
            this.files.forEach((entry, key) => {
                if (key === oldName) {
                    renamedEntry = Object.assign({}, entry, { name: targetName });
                    rebuilt.set(targetName, renamedEntry);
                } else {
                    rebuilt.set(key, entry);
                }
            });
            this.files = rebuilt;
            if (this.activeFile === oldName) {
                this.activeFile = targetName;
            }
            this.emitChange('fileRenamed', {
                oldName,
                newName: targetName,
                file: renamedEntry
            });
            return renamedEntry;
        }

        deleteFile(filename) {
            if (!this.files.has(filename) || this.files.size <= 1) {
                return false;
            }
            this.files.delete(filename);
            if (this.activeFile === filename) {
                this.activeFile = Array.from(this.files.keys())[0] || null;
            }
            this.emitChange('fileDeleted', { deletedName: filename });
            return true;
        }

        toggleBindActiveFileToCurrentSprite() {
            const entry = this.getActiveEntry();
            if (!entry || !this.ide || !this.ide.currentSprite) {
                return entry;
            }
            if (entry.spriteName) {
                entry.spriteName = null;
                entry.sourceMap = [];
                this.setSyncStatus(true, entry.name + ' is now a standalone Python module', []);
            } else {
                const spName = this.ide.currentSprite.name;
                // Unbind any previous file bound to that same sprite
                this.files.forEach(other => {
                    if (other !== entry && other.spriteName === spName) {
                        other.spriteName = null;
                    }
                });
                entry.spriteName = spName;
                this.syncPythonToBlocksNow(entry.name);
            }
            this.emitChange('bindingChanged', { file: entry });
            return entry;
        }

        async importExternalPyFiles(fileObjects, options) {
            const opts = options || {};
            const imported = [];
            for (const f of fileObjects) {
                const text = typeof f.content === 'string' ?
                    f.content : await f.text();
                const fname = normalizePyFilename(f.name);
                imported.push({ name: fname, content: text });
            }
            if (!imported.length) {
                return [];
            }

            // Single .py file opened when current sprite has no blocks yet ->
            // load directly into the current sprite's bound file (or bind it)
            // so its blocks appear immediately!
            if (imported.length === 1 && opts.syncSingleToCurrentSprite !== false && this.ide) {
                const single = imported[0];
                const curSprite = this.ide.currentSprite;
                const curBound = curSprite && this.findFileForSprite(curSprite.name);
                const spriteHasBlocks = curSprite && curSprite.scripts &&
                    curSprite.scripts.children.some(m => m instanceof BlockMorph);

                if (curBound && !spriteHasBlocks &&
                        (!curBound.content.trim() || curBound.content.trim() === STARTER_COMMENT.trim())) {
                    // Rename placeholder sprite.py to the opened file or update its content
                    curBound.content = single.content;
                    const targetEntry = (single.name !== curBound.name && !this.files.has(single.name)) ?
                        this.renameFile(curBound.name, single.name) : curBound;
                    this.activeFile = targetEntry.name;
                    if (this.autoSync) {
                        this.syncPythonToBlocksNow(targetEntry.name);
                    }
                    this.emitChange('filesImported', { imported: [targetEntry] });
                    return [targetEntry];
                }
            }

            const entries = [];
            imported.forEach((item, index) => {
                if (this.files.has(item.name)) {
                    const existing = this.files.get(item.name);
                    existing.content = item.content;
                    entries.push(existing);
                    if (existing.spriteName && this.autoSync) {
                        this.syncPythonToBlocksNow(existing.name);
                    }
                } else {
                    // Bind first imported file if explicitly requested
                    let bindTo = null;
                    if (index === 0 && opts.bindFirstToCurrentSprite &&
                            this.ide && this.ide.currentSprite) {
                        bindTo = this.ide.currentSprite.name;
                        this.files.forEach(other => {
                            if (other.spriteName === bindTo) {
                                other.spriteName = null;
                            }
                        });
                    }
                    const entry = {
                        name: item.name,
                        content: item.content,
                        spriteName: bindTo,
                        sourceMap: []
                    };
                    this.files.set(item.name, entry);
                    entries.push(entry);
                    if (bindTo && this.autoSync) {
                        this.syncPythonToBlocksNow(entry.name);
                    }
                }
            });

            // Prefer activating main.py if present in multi-file project, else first imported
            const mainEntry = entries.find(e => e.name.toLowerCase() === 'main.py') || entries[0];
            if (mainEntry) {
                this.activeFile = mainEntry.name;
            }
            if (typeof SnapPythonRuntime !== 'undefined' && SnapPythonRuntime.isReady()) {
                await SnapPythonRuntime.syncFiles(this.toPlainFilesObject());
            }
            this.setSyncStatus(
                true,
                'Opened ' + entries.length + ' Python file' + (entries.length === 1 ? '' : 's'),
                []
            );
            this.emitChange('filesImported', { imported: entries });
            return entries;
        }

        toPlainFilesObject() {
            const obj = {};
            this.files.forEach((entry, name) => {
                obj[name] = entry.content;
            });
            return obj;
        }

        setSyncStatus(ok, message, diagnostics) {
            this.lastSyncStatus = {
                ok: Boolean(ok),
                message: String(message || ''),
                diagnostics: diagnostics || []
            };
            this.emitChange('syncStatusChanged', { status: this.lastSyncStatus });
        }

        // Called when user types in Monaco Editor
        updateFileContentFromEditor(filename, newCode) {
            const entry = this.files.get(filename);
            if (!entry) {
                return;
            }
            entry.content = String(newCode ?? '');
            if (this.ide && this.ide.scene) {
                this.ide.scene.hasUnsavedEdits = true;
            }

            if (!entry.spriteName || !this.autoSync) {
                // Validate Python syntax lightly even for standalone modules
                this.validateSyntaxOnly(entry);
                return;
            }

            if (this.syncDebounceTimer) {
                window.clearTimeout(this.syncDebounceTimer);
            }
            this.syncDebounceTimer = window.setTimeout(() => {
                this.syncDebounceTimer = null;
                this.syncPythonToBlocksNow(entry.name);
            }, 300);
        }

        validateSyntaxOnly(entry) {
            if (typeof SnapPythonTranspiler === 'undefined') {
                return;
            }
            try {
                SnapPythonTranspiler.parsePython(entry.content);
                this.setSyncStatus(true, entry.name + ' (standalone Python module)', []);
            } catch (err) {
                const diag = {
                    filename: entry.name,
                    line: err.line || 1,
                    column: err.column || 1,
                    message: err.pyMessage || err.message
                };
                this.setSyncStatus(false, 'SyntaxError on line ' + diag.line + ': ' + diag.message, [diag]);
            }
        }

        syncPythonToBlocksNow(filename) {
            const entry = this.files.get(filename || this.activeFile);
            if (!entry || !this.ide || typeof SnapPythonTranspiler === 'undefined') {
                return false;
            }
            const sprite = entry.spriteName ?
                this.findSpriteByName(entry.spriteName) :
                this.ide.currentSprite;
            if (!sprite) {
                return false;
            }
            if (!entry.spriteName) {
                entry.spriteName = sprite.name;
            }

            this.isApplyingToSnap = true;
            try {
                const res = SnapPythonTranspiler.applyPythonToSprite(
                    entry.content,
                    sprite,
                    this.ide
                );
                // Refresh sourceMap against the newly materialized live BlockMorphs!
                const refreshed = SnapPythonTranspiler.spriteToPython(sprite, this.ide);
                entry.sourceMap = refreshed.sourceMap || [];
                this.setSyncStatus(
                    true,
                    'Synced ' + res.scriptCount + ' script' +
                        (res.scriptCount === 1 ? '' : 's') + ' -> ' + sprite.name,
                    []
                );
                this.emitChange('blocksSyncedFromPython', { file: entry, result: res });
                return true;
            } catch (err) {
                const diag = {
                    filename: entry.name,
                    line: err.line || 1,
                    column: err.column || 1,
                    message: err.pyMessage || err.message
                };
                this.setSyncStatus(
                    false,
                    'SyntaxError (line ' + diag.line + '): ' + diag.message,
                    [diag]
                );
                return false;
            } finally {
                this.isApplyingToSnap = false;
            }
        }

        // Called when Snap! blocks are edited directly on the canvas
        refreshFromSnapSprite(sprite) {
            if (this.isApplyingToSnap || !sprite || !this.ide ||
                    typeof SnapPythonTranspiler === 'undefined') {
                return;
            }
            this.isUpdatingFromSnap = true;
            try {
                const entry = this.ensureSpriteFile(sprite);
                const generated = SnapPythonTranspiler.spriteToPython(sprite, this.ide);
                entry.content = generated.code || STARTER_COMMENT;
                entry.sourceMap = generated.sourceMap || [];
                this.setSyncStatus(
                    true,
                    'Synced blocks from ' + sprite.name + ' -> ' + entry.name,
                    []
                );
                this.emitChange('pythonUpdatedFromBlocks', { file: entry, sprite });
            } finally {
                this.isUpdatingFromSnap = false;
            }
        }

        clearBlockHighlights() {
            if (!this.ide) {
                return;
            }
            this.allSpritesAndStage().forEach(sp => {
                if (sp && sp.scripts && typeof sp.scripts.unflashOutline === 'function') {
                    sp.scripts.unflashOutline();
                }
            });
        }

        highlightBlockForLine(lineNumber, isError = false) {
            const entry = this.getActiveEntry();
            if (!entry || !entry.spriteName || !Array.isArray(entry.sourceMap) || !this.ide) {
                return null;
            }
            const sp = this.findSpriteByName(entry.spriteName);
            if (!sp || !sp.scripts) {
                return null;
            }
            if (typeof sp.scripts.unflashOutline === 'function') {
                sp.scripts.unflashOutline();
            }
            // Pick innermost (smallest line span) matching sourceMap entry
            let best = null;
            let bestSpan = Infinity;
            entry.sourceMap.forEach(item => {
                if (lineNumber >= item.startLine && lineNumber <= item.endLine &&
                        item.blockMorph) {
                    const span = item.endLine - item.startLine;
                    if (span <= bestSpan) {
                        bestSpan = span;
                        best = item;
                    }
                }
            });
            if (best && best.blockMorph && typeof best.blockMorph.flashOutline === 'function') {
                const clr = isError ? new Color(230, 55, 55) : new Color(79, 193, 255);
                best.blockMorph.flashOutline(clr, isError ? 4 : 3);
                const w = this.ide.world && this.ide.world();
                if (w && typeof w.doOneCycle === 'function') {
                    w.doOneCycle();
                }
                return best.blockMorph;
            }
            return null;
        }

        // =====================================================================
        // Snap!Cloud / Project XML Serialization (<python-workspace>)
        // =====================================================================

        serializeToSceneBag(bag) {
            const mode = SnapExtensions.dock ? SnapExtensions.dock.getMode() : 'snap';
            if (mode !== 'snap') {
                bag.attributes.pythonmode = mode;
            }
            if (this.files.size === 0) {
                return;
            }
            // Only emit <python-workspace> if Python mode was used, multiple files exist,
            // or non-starter content exists, keeping pure vanilla Snap! XMLs clean!
            const hasSubstantialPython = mode !== 'snap' ||
                this.files.size > 1 ||
                Array.from(this.files.values()).some(
                    f => f.content.trim() && f.content.trim() !== STARTER_COMMENT.trim()
                );
            if (!hasSubstantialPython) {
                return;
            }

            const esc = str => XML_Element.prototype.escape(String(str ?? ''));
            let xml = '<python-workspace version="1"' +
                ' active="' + esc(this.activeFile || '') + '"' +
                ' autosync="' + (this.autoSync ? 'true' : 'false') + '">';
            this.files.forEach(entry => {
                xml += '<file name="' + esc(entry.name) + '"' +
                    (entry.spriteName ? ' sprite="' + esc(entry.spriteName) + '"' : '') +
                    '>' + XML_Element.prototype.escape(entry.content, true) + '</file>';
            });
            xml += '</python-workspace>';
            bag.elements.push(xml);
        }

        static deserializeFromSceneXML(scene, xmlNode) {
            if (!scene || !xmlNode) {
                return;
            }
            const modeAttr = xmlNode.attributes && xmlNode.attributes.pythonmode;
            if (modeAttr === 'split' || modeAttr === 'code') {
                scene._pythonMode = modeAttr;
            }
            const wsNode = typeof xmlNode.childNamed === 'function' ?
                xmlNode.childNamed('python-workspace') : null;
            if (!wsNode) {
                return;
            }
            const files = [];
            (wsNode.children || []).forEach(child => {
                if (child.tag === 'file' && child.attributes && child.attributes.name) {
                    files.push({
                        name: child.attributes.name,
                        spriteName: child.attributes.sprite || null,
                        content: child.contents || ''
                    });
                }
            });
            scene._pythonWorkspaceData = {
                activeFile: (wsNode.attributes && wsNode.attributes.active) || null,
                autoSync: !wsNode.attributes || wsNode.attributes.autosync !== 'false',
                files
            };
        }
    }

    const singleton = new PythonWorkspace();

    // Wire lifecycle events from SnapExtensions.events
    if (typeof SnapExtensions !== 'undefined' && SnapExtensions.events) {
        SnapExtensions.events.on('ideReady', ({ ide }) => {
            singleton.bindIDE(ide);
        });

        SnapExtensions.events.on('projectLoaded', ({ ide }) => {
            singleton.ide = ide;
            singleton.initializeFromCurrentScene();
            if (ide && ide.scene && ide.scene._pythonMode && SnapExtensions.dock) {
                SnapExtensions.dock.setMode(ide.scene._pythonMode, ide);
            }
        });

        SnapExtensions.events.on('newProject', ({ ide }) => {
            singleton.ide = ide;
            singleton.initializeFromCurrentScene();
        });

        SnapExtensions.events.on('spriteSelected', ({ ide, sprite }) => {
            if (singleton.isUpdatingFromSnap || !sprite) {
                return;
            }
            singleton.ide = ide;
            const current = singleton.getActiveEntry();
            // Switch active tab automatically if current tab is sprite-bound (not a pinned standalone helper)
            if (!current || current.spriteName) {
                const targetFile = singleton.ensureSpriteFile(sprite);
                if (targetFile) {
                    singleton.selectFile(targetFile.name, { fromSpriteSelect: true });
                }
            }
        });

        SnapExtensions.events.on('userEdit', ({ ide, spriteName, details }) => {
            if (singleton.isApplyingToSnap || !ide) {
                return;
            }
            // Refresh synced Python when scripts or blocks change in Snap!
            const action = Array.isArray(details) ? details : [];
            if (action.includes('save')) {
                return;
            }
            const sp = singleton.findSpriteByName(spriteName) || ide.currentSprite;
            if (sp) {
                singleton.refreshFromSnapSprite(sp);
            }
        });

        SnapExtensions.events.on('sceneSerialize', bag => {
            singleton.serializeToSceneBag(bag);
        });

        SnapExtensions.events.on('sceneDeserialize', ({ scene, xmlNode }) => {
            PythonWorkspace.deserializeFromSceneXML(scene, xmlNode);
        });

        SnapExtensions.events.on('fileDropped', payload => {
            if (payload.ext === '.py') {
                payload.handled = true;
                singleton.bindIDE(payload.ide);
                if (SnapExtensions.dock && SnapExtensions.dock.getMode() === 'snap') {
                    SnapExtensions.dock.setMode('split', payload.ide);
                }
                singleton.importExternalPyFiles([
                    { name: payload.name, content: payload.content }
                ]);
            }
        });
    }

    window.SnapPythonWorkspace = singleton;
    window.PythonWorkspaceClass = PythonWorkspace;
}());
