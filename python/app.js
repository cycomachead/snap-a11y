// Snap! + Python - the page shell
//
// Creates the embedded Snap! IDE, the editor and the console, and owns
// everything that is "application" rather than "language": layout, views,
// files, running and stopping, keyboard model, status announcements.
//
// The shell is language-neutral; Python arrives through the language
// registry (python/languages.js, python/python-language.js).

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {},
        config = window.SnapPythonConfig,
        $ = id => document.getElementById(id);

    var app = SnapPython.app = {
        ide: null,
        world: null,
        editor: null,
        console: null,
        runtime: null,
        language: null,
        bridge: null,
        sync: null,
        project: null,
        files: [], // [{name, text, sprite}] - sprite: linked sprite or null
        active: null, // name of the file shown in the editor
        view: 'split',
        listeners: {} // tiny event bus, see on() / emit()
    };

    // --- event bus -------------------------------------------------------

    app.on = function (event, callback) {
        (this.listeners[event] = this.listeners[event] || []).push(callback);
    };

    app.emit = function (event, ...args) {
        (this.listeners[event] || []).forEach(callback => callback(...args));
    };

    // --- preferences -----------------------------------------------------

    function remember(key, value) {
        if (!config.remember) {return; }
        try {
            localStorage.setItem('-snap-python-' + key, value);
        } catch (err) { /* private mode */ }
    }

    function recall(key) {
        if (!config.remember) {return null; }
        try {
            return localStorage.getItem('-snap-python-' + key);
        } catch (err) {
            return null;
        }
    }

    // --- status ----------------------------------------------------------

    app.setStatus = function (text) {
        $('run-status').textContent = text;
    };

    app.setSyncStatus = function (text, state) {
        var element = $('sync-status');
        if (element.textContent !== text) {element.textContent = text; }
        element.dataset.state = state || 'ok';
    };

    // --- Snap! -------------------------------------------------------------

    app.startSnap = function () {
        var canvas = $('world'),
            FPS = 60,
            lastTime = 0,
            world,
            loop = timestamp => {
                requestAnimationFrame(loop);
                if (timestamp - lastTime < 1000 / FPS) {return; }
                world.doOneCycle();
                lastTime = Math.max(
                    lastTime + 1000 / FPS,
                    timestamp - 1000 / FPS
                );
            };

        // the page, not Morphic, decides how big the canvas is
        this.sizeCanvas(canvas);
        world = new WorldMorph(canvas, false);
        window.world = world; // Snap! expects this global
        this.world = world;
        // No configuration dictionary: any option makes the IDE start
        // with a forced new project, which would disable the #open:,
        // #present:, #run: and #cloud: URLs that work in snap.html.
        this.ide = new IDE_Morph();
        this.ide.openIn(world);
        // the page keeps its own title (with the project name, below)
        this.ide.config.preserveTitle = true;
        this.updateTitle();
        setInterval(() => this.updateTitle(), 1000);
        if (world.setAccessibleLabel) {
            world.setAccessibleLabel('Snap! blocks editor');
        }
        this.adoptSnapElements();
        this.scopeSnapKeys();
        new ResizeObserver(() => this.fitWorld()).observe($('blocks-pane'));
        this.fitWorld();
        requestAnimationFrame(loop);
    };

    app.updateTitle = function () {
        var name = this.ide.getProjectName(),
            title = (name ? name + ' - ' : '') + 'Snap! + Python';
        if (document.title !== title) {document.title = title; }
    };

    app.adoptSnapElements = function () {
        // Snap! appends its keyboard textarea and its accessibility overlay
        // to <body>; move them into the "Snap! blocks" landmark so that
        // assistive technology finds them where they belong. Both are
        // absolutely positioned in document coordinates and no ancestor is
        // a positioned element, so they stay where they are on screen.
        var pane = $('blocks-pane'),
            world = this.world;
        [world.keyboardHandler, world.a11yRoot].forEach(element => {
            if (element && element.parentNode === document.body) {
                pane.appendChild(element);
            }
        });
    };

    app.scopeSnapKeys = function () {
        // Snap!'s accessibility layer listens for keys on the whole
        // document, because in snap.html the world *is* the document. Here
        // it must only see keys that are typed inside the blocks pane -
        // otherwise Tab, Enter and Space pressed in the editor or on a
        // toolbar button would also operate the focused Snap! morph.
        var world = this.world,
            pane = $('blocks-pane'),
            original = world._a11yKeydownListener,
            scoped;
        if (!original) {return; }
        scoped = event => {
            if (pane.contains(event.target)) {
                original(event);
            }
        };
        document.removeEventListener('keydown', original, true);
        document.addEventListener('keydown', scoped, true);
        world._a11yKeydownListener = scoped;
    };

    app.sizeCanvas = function (canvas) {
        var pane = $('blocks-pane'),
            width = Math.max(1, pane.clientWidth),
            height = Math.max(1, pane.clientHeight);
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
        if (canvas.width !== width) {canvas.width = width; }
        if (canvas.height !== height) {canvas.height = height; }
        return new Point(width, height);
    };

    app.fitWorld = function () {
        // the non-"fillPage" counterpart of WorldMorph.prototype.fillPage
        var world = this.world,
            extent;
        if (!world || $('blocks-pane').clientWidth === 0) {return; }
        extent = this.sizeCanvas(world.worldCanvas).divideBy(ZOOM);
        if (world.extent().eq(extent)) {return; }
        world.setExtent(extent);
        world.children.forEach(child => {
            if (child.reactToWorldResize) {
                child.reactToWorldResize(world.bounds);
            }
        });
        if (world.updateAccessibilityRoot) {
            world.updateAccessibilityRoot();
        }
        if (world.resetKeyboardHandler) {
            world.resetKeyboardHandler(true);
        }
    };

    // --- views -------------------------------------------------------------

    app.setView = function (view, silent) {
        var ide = this.ide,
            radio;
        if (!['split', 'python', 'blocks'].includes(view)) {view = 'split'; }
        this.view = view;
        document.body.dataset.view = view;
        radio = document.querySelector(
            '#view-switch input[value="' + view + '"]'
        );
        if (radio) {radio.checked = true; }
        this.applySplit();
        if (ide) {
            // "Python only" keeps the stage: Snap!'s presentation mode
            if ((view === 'python') !== !!ide.isAppMode) {
                ide.toggleAppMode(view === 'python');
            }
        }
        this.fitWorld();
        if (!silent) {
            remember('view', view);
            this.setStatus({
                split: 'Blocks and Python side by side',
                python: 'Python only, with the stage',
                blocks: 'Blocks only'
            }[view]);
        }
        this.emit('view', view);
    };

    // --- splitters -----------------------------------------------------------

    app.splits = {main: 55, console: 62, stage: 38};

    app.applySplit = function () {
        var blocks = $('blocks-pane'),
            main = $('main-splitter'),
            editorPane = $('editor-pane'),
            consoleSplitter = $('console-splitter'),
            share = this.view === 'python' ? this.splits.stage :
                this.splits.main;
        blocks.style.flexBasis = this.view === 'blocks' ? '100%' : share + '%';
        main.setAttribute('aria-valuenow', Math.round(share));
        main.setAttribute('aria-valuetext', this.view === 'python' ?
            'Stage ' + Math.round(share) + ' percent' :
            'Blocks ' + Math.round(share) + ' percent');
        editorPane.style.flexBasis = this.splits.console + '%';
        consoleSplitter.setAttribute(
            'aria-valuenow',
            Math.round(this.splits.console)
        );
        consoleSplitter.setAttribute(
            'aria-valuetext',
            'Editor ' + Math.round(this.splits.console) + ' percent'
        );
    };

    app.setSplit = function (which, percent) {
        percent = Math.min(85, Math.max(15, percent));
        if (which === 'main' && this.view === 'python') {which = 'stage'; }
        this.splits[which] = percent;
        remember('splits', JSON.stringify(this.splits));
        this.applySplit();
        this.fitWorld();
    };

    app.initSplitter = function (element, which, horizontal) {
        var container = horizontal ? $('text-pane') : $('app-main'),
            percentAt = event => {
                var rect = container.getBoundingClientRect(),
                    value = horizontal ?
                        (event.clientY - rect.top) / rect.height :
                        (event.clientX - rect.left) / rect.width;
                value *= 100;
                // in the Python-only view the stage is on the right
                return !horizontal && this.view === 'python' ?
                    100 - value : value;
            },
            current = () => this.splits[
                which === 'main' && this.view === 'python' ? 'stage' : which
            ];
        element.addEventListener('pointerdown', event => {
            element.setPointerCapture(event.pointerId);
            event.preventDefault();
            element.focus();
        });
        element.addEventListener('pointermove', event => {
            if (element.hasPointerCapture(event.pointerId)) {
                this.setSplit(which, percentAt(event));
            }
        });
        element.addEventListener('keydown', event => {
            var step = event.shiftKey ? 10 : 2,
                flip = !horizontal && this.view === 'python' ? -1 : 1,
                delta = {
                    ArrowLeft: horizontal ? 0 : -step * flip,
                    ArrowRight: horizontal ? 0 : step * flip,
                    ArrowUp: horizontal ? -step : 0,
                    ArrowDown: horizontal ? step : 0
                }[event.key];
            if (delta) {
                this.setSplit(which, current() + delta);
            } else if (event.key === 'Home') {
                this.setSplit(which, 15);
            } else if (event.key === 'End') {
                this.setSplit(which, 85);
            } else {
                return;
            }
            event.preventDefault();
        });
    };

    // --- files -------------------------------------------------------------

    app.file = function (name) {
        return this.files.find(file => file.name === name) || null;
    };

    app.fileForSprite = function (spriteName) {
        return this.files.find(file => file.sprite === spriteName) || null;
    };

    app.uniqueName = function (wanted) {
        var dot = wanted.lastIndexOf('.'),
            stem = dot > 0 ? wanted.slice(0, dot) : wanted,
            ext = dot > 0 ? wanted.slice(dot) : '',
            name = wanted,
            count = 1;
        while (this.file(name)) {
            count += 1;
            name = stem + '_' + count + ext;
        }
        return name;
    };

    app.editorLanguage = function (name) {
        var language = SnapText.languageForFile(name);
        return language ? language.editorLanguage : 'plaintext';
    };

    app.addFile = function (name, text, options) {
        // options: {sprite, activate, quiet}
        var file = this.file(name);
        options = options || {};
        if (file) {
            file.text = text;
            if (options.sprite !== undefined) {file.sprite = options.sprite; }
            this.editor.setText(name, text);
        } else {
            file = {name: name, text: text, sprite: options.sprite || null};
            this.files.push(file);
            this.editor.openFile(name, text, this.editorLanguage(name));
        }
        this.renderTabs();
        if (options.activate || !this.active) {this.activate(name); }
        if (!options.quiet) {this.emit('files-changed'); }
        return file;
    };

    app.removeFile = function (name, quiet) {
        var index = this.files.findIndex(file => file.name === name),
            next;
        if (index < 0) {return; }
        this.files.splice(index, 1);
        this.editor.removeFile(name);
        if (this.active === name) {
            next = this.files[Math.min(index, this.files.length - 1)];
            this.active = null;
            if (next) {this.activate(next.name); }
        }
        this.renderTabs();
        if (!quiet) {this.emit('files-changed'); }
    };

    app.renameFile = function (oldName, newName, quiet) {
        var file = this.file(oldName);
        if (!file || !newName || newName === oldName) {return false; }
        if (this.file(newName)) {
            this.setStatus('A file named ' + newName + ' already exists');
            return false;
        }
        file.text = this.editor.getText(oldName);
        file.name = newName;
        this.editor.renameFile(
            oldName,
            newName,
            this.editorLanguage(newName)
        );
        if (this.active === oldName) {this.active = newName; }
        this.renderTabs();
        if (!quiet) {this.emit('files-changed'); }
        return true;
    };

    app.clearFiles = function () {
        this.files.slice().forEach(file => this.removeFile(file.name, true));
        this.active = null;
    };

    app.activate = function (name, options) {
        var file = this.file(name);
        if (!file) {return; }
        this.active = name;
        this.editor.activate(name);
        this.renderTabs();
        this.emit('activate', file, options || {});
    };

    app.activeFile = function () {
        return this.file(this.active);
    };

    app.filesObject = function () {
        var result = {};
        this.files.forEach(file => {
            result[file.name] = this.editor.getText(file.name);
        });
        return result;
    };

    app.renderTabs = function () {
        var list = $('file-tabs'),
            hadFocus = list.contains(document.activeElement);
        list.textContent = '';
        this.files.forEach(file => {
            var tab = document.createElement('button'),
                selected = file.name === this.active,
                badge;
            tab.type = 'button';
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', selected ? 'true' : 'false');
            tab.setAttribute('aria-controls', 'editor');
            tab.tabIndex = selected ? 0 : -1;
            tab.dataset.file = file.name;
            tab.textContent = file.name;
            if (file.sprite) {
                badge = document.createElement('span');
                badge.className = 'linked-badge';
                badge.textContent = 'blocks';
                badge.title = 'Linked to the blocks of ' + file.sprite;
                tab.appendChild(badge);
                tab.setAttribute(
                    'aria-label',
                    file.name + ', linked to the blocks of ' + file.sprite
                );
            }
            list.appendChild(tab);
            if (selected && hadFocus) {tab.focus(); }
        });
        $('editor').setAttribute(
            'aria-label',
            this.active ? 'Contents of ' + this.active : 'No file open'
        );
    };

    app.initTabs = function () {
        var list = $('file-tabs');
        list.addEventListener('click', event => {
            var tab = event.target.closest('[role="tab"]');
            if (tab) {this.activate(tab.dataset.file, {user: true}); }
        });
        list.addEventListener('keydown', event => {
            var tab = event.target.closest('[role="tab"]'),
                tabs = Array.from(list.querySelectorAll('[role="tab"]')),
                index = tabs.indexOf(tab),
                target = null,
                file;
            if (!tab) {return; }
            file = this.file(tab.dataset.file);
            if (event.key === 'ArrowRight') {
                target = tabs[(index + 1) % tabs.length];
            } else if (event.key === 'ArrowLeft') {
                target = tabs[(index - 1 + tabs.length) % tabs.length];
            } else if (event.key === 'Home') {
                target = tabs[0];
            } else if (event.key === 'End') {
                target = tabs[tabs.length - 1];
            } else if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                this.deleteFile(file);
                return;
            } else if (event.key === 'F2') {
                event.preventDefault();
                this.promptRename(file);
                return;
            }
            if (target) {
                event.preventDefault();
                this.activate(target.dataset.file, {user: true});
                list.querySelector('[aria-selected="true"]').focus();
            }
        });
    };

    app.deleteFile = function (file) {
        if (!file) {return; }
        if (file.sprite) {
            this.setStatus(
                file.name + ' belongs to the sprite ' + file.sprite +
                    ' and cannot be removed'
            );
            return;
        }
        if (window.confirm('Remove ' + file.name + ' from the project?')) {
            this.removeFile(file.name);
            this.setStatus('Removed ' + file.name);
            (document.querySelector('#file-tabs [aria-selected="true"]') ||
                $('new-file-button')).focus();
        }
    };

    app.promptRename = function (file) {
        var name;
        if (!file) {return; }
        if (file.sprite) {
            this.setStatus(
                file.name + ' is named after its sprite; rename the sprite ' +
                    'in Snap! instead'
            );
            return;
        }
        name = window.prompt('New name for ' + file.name, file.name);
        if (name && this.renameFile(file.name, name.trim())) {
            this.setStatus('Renamed to ' + name.trim());
        }
    };

    app.newFile = function () {
        var language = this.language,
            wanted = window.prompt(
                'Name of the new file',
                this.uniqueName('untitled' + language.extensions[0])
            ),
            name;
        if (!wanted) {return; }
        name = wanted.trim();
        if (!name.includes('.')) {name += language.extensions[0]; }
        name = this.uniqueName(name);
        this.addFile(name, language.starter || '', {activate: true});
        this.setStatus('Created ' + name);
        this.editor.focus();
    };

    app.openFiles = function (fileList) {
        // read local text files into the project
        var files = Array.from(fileList);
        return Promise.all(files.map(file =>
            file.text().then(text => ({name: file.name, text: text}))
        )).then(loaded => {
            this.importFiles(loaded);
        });
    };

    app.importFiles = function (loaded) {
        // [{name, text}]: a file whose name matches a linked sprite file
        // replaces that sprite's program, anything else is added
        var names = [];
        loaded.forEach(entry => {
            var existing = this.file(entry.name),
                text = entry.text.replace(/\r\n?/g, '\n');
            this.addFile(entry.name, text, {activate: true, quiet: true});
            if (existing && existing.sprite) {
                this.emit('text-changed', existing, text);
            }
            names.push(entry.name);
        });
        if (names.length) {
            this.emit('files-changed');
            this.setStatus('Opened ' + names.join(', '));
            this.editor.focus();
        }
    };

    app.downloadActive = function () {
        var file = this.activeFile(),
            link;
        if (!file) {return; }
        link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob(
            [this.editor.getText(file.name)],
            {type: 'text/x-python;charset=utf-8'}
        ));
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        this.setStatus('Downloaded ' + file.name);
    };

    // --- running -----------------------------------------------------------

    app.run = function () {
        var file = this.activeFile(),
            language = file && SnapText.languageForFile(file.name),
            options;
        if (!file) {
            this.setStatus('There is no file to run');
            return Promise.resolve(null);
        }
        if (!language || language !== this.language) {
            this.setStatus(file.name + ' is not a ' + this.language.name +
                ' file');
            return Promise.resolve(null);
        }
        options = {
            main: file.name,
            sprite: file.sprite || this.ide.currentSprite.name,
            // like the green flag: the programs of the other sprites take
            // part when a sprite's own file is run
            also: file.sprite ? this.files
                .filter(other => other.sprite && other !== file)
                .map(other => [other.name, other.sprite]) : []
        };
        this.files.forEach(each => this.editor.setMarkers(each.name, []));
        this.console.cancelInput();
        this.console.writeLine('Running ' + file.name, 'system');
        this.emit('run', options);
        return this.runtime.run(this.filesObject(), options).then(result => {
            if (!result || result.stopped) {return result; }
            if (result.error) {
                this.setStatus(this.describeError(result.error));
            } else {
                this.setStatus('Finished ' + file.name);
            }
            this.emit('finished', result);
            return result;
        });
    };

    app.describeError = function (error) {
        return error.name +
            (error.line ? ' on line ' + error.line : '') +
            (error.file && error.file !== this.active ?
                ' of ' + error.file : '') +
            ': ' + error.message;
    };

    app.stop = function () {
        var wasBusy = this.runtime.isBusy() || this.replBusy > 0;
        this.console.cancelInput();
        this.emit('stop');
        if (this.ide) {this.ide.stop(); }
        return this.runtime.stop().then(() => {
            if (wasBusy) {
                this.console.writeLine('Stopped', 'system');
            }
            this.setStatus('Stopped');
        });
    };

    app.showError = function (error) {
        // mark the line in the editor
        var file = error.file && this.file(error.file);
        if (file && error.line) {
            this.editor.setMarkers(file.name, [{
                line: error.line,
                column: error.name === 'SyntaxError' ||
                    error.name === 'IndentationError' ||
                    error.name === 'TabError' ? error.column : undefined,
                endLine: error.endLine,
                endColumn: error.endLine ? error.endColumn : undefined,
                message: error.name + ': ' + error.message
            }]);
        }
    };

    app.locate = function (fileName, line) {
        if (!this.file(fileName)) {return; }
        this.activate(fileName, {user: true});
        this.editor.revealLine(line);
        this.editor.focus();
    };

    app.onRuntimeState = function (state) {
        var busy = state === 'running' || state === 'listening' ||
            this.replBusy > 0;
        $('stop-button').disabled = !busy;
        $('run-button').disabled = state === 'failed';
        document.body.dataset.python = state;
        if (state === 'loading') {
            this.setStatus('Loading ' + this.language.name + '…');
        } else if (state === 'idle' && this.runtime.info && !this.announced) {
            this.announced = true;
            this.setStatus(
                this.language.name + ' ' + this.runtime.info.version +
                    ' is ready'
            );
        } else if (state === 'running') {
            this.setStatus('Running…');
        } else if (state === 'listening') {
            this.setStatus('Running — waiting for events. Stop to end.');
        } else if (state === 'failed') {
            this.setStatus(this.language.name + ' could not be loaded');
        }
    };

    // --- keyboard model ------------------------------------------------------

    app.panes = function () {
        var panes = [];
        if (this.view !== 'python') {
            panes.push({
                id: 'blocks-pane',
                focus: () => {
                    // Snap!'s own keyboard entry point
                    var handler = this.world.keyboardHandler;
                    (handler || $('blocks-pane')).focus();
                }
            });
        }
        if (this.view !== 'blocks') {
            panes.push({id: 'editor-pane', focus: () => this.editor.focus()});
            panes.push({id: 'console-pane', focus: () => this.console.focus()});
        }
        return panes;
    };

    app.cyclePane = function (backwards) {
        var panes = this.panes(),
            current = panes.findIndex(pane =>
                $(pane.id).contains(document.activeElement)
            ),
            next = current < 0 ? (backwards ? panes.length - 1 : 0) :
                (current + (backwards ? -1 : 1) + panes.length) % panes.length;
        panes[next].focus();
        this.setStatus({
            'blocks-pane': 'Snap! blocks',
            'editor-pane': 'Python editor',
            'console-pane': 'Console'
        }[panes[next].id]);
    };

    app.initKeyboard = function () {
        window.addEventListener('keydown', event => {
            var mod = event.ctrlKey || event.metaKey,
                inSnap = $('blocks-pane').contains(event.target);
            if (event.key === 'F6') {
                event.preventDefault();
                event.stopPropagation();
                this.cyclePane(event.shiftKey);
            } else if (mod && event.key === 'Enter' && !inSnap) {
                event.preventDefault();
                event.stopPropagation();
                this.run();
            } else if (mod && event.key === '.' && !inSnap) {
                event.preventDefault();
                event.stopPropagation();
                this.stop();
            }
        }, true);

        // skip links move focus, not just the scroll position
        document.querySelectorAll('.skip-links a').forEach(link =>
            link.addEventListener('click', event => {
                var pane = this.panes().find(each =>
                    '#' + each.id === link.getAttribute('href')
                );
                event.preventDefault();
                if (pane) {
                    pane.focus();
                } else {
                    this.setStatus('That pane is hidden in this view');
                }
            })
        );
    };

    // --- start-up ------------------------------------------------------------

    app.initControls = function () {
        var params = new URLSearchParams(location.search),
            saved;
        $('run-button').addEventListener('click', () => this.run());
        $('stop-button').addEventListener('click', () => this.stop());
        $('new-file-button').addEventListener('click', () => this.newFile());
        $('open-button').addEventListener('click', () =>
            $('open-input').click()
        );
        $('open-input').addEventListener('change', event => {
            this.openFiles(event.target.files);
            event.target.value = '';
        });
        $('download-button').addEventListener('click', () =>
            this.downloadActive()
        );
        $('help-button').addEventListener('click', () =>
            $('help-dialog').showModal()
        );
        $('clear-console-button').addEventListener('click', () => {
            this.console.clear();
            this.setStatus('Console cleared');
        });
        document.querySelectorAll('#view-switch input').forEach(radio =>
            radio.addEventListener('change', () => {
                if (radio.checked) {this.setView(radio.value); }
            })
        );
        this.initSplitter($('main-splitter'), 'main', false);
        this.initSplitter($('console-splitter'), 'console', true);
        this.initTabs();
        this.initKeyboard();

        try {
            saved = JSON.parse(recall('splits') || 'null');
            if (saved) {Object.assign(this.splits, saved); }
        } catch (err) { /* ignore a damaged preference */ }
        this.setView(
            params.get('view') || recall('view') || config.view,
            true
        );
    };

    app.start = function () {
        var language = SnapText.languages()[0];
        this.language = language;

        this.editor = new SnapPython.Editor($('editor'), {
            onChange: (name, text) => {
                var file = this.file(name);
                if (!file) {return; }
                file.text = text;
                if (this.editor.getMarkers(name).length) {
                    this.editor.setMarkers(name, []);
                }
                this.emit('text-changed', file, text);
            }
        });

        this.console = new SnapPython.Console({
            output: $('console-output'),
            form: $('console-form'),
            input: $('console-input'),
            prompt: $('console-prompt')
        }, {
            onLine: line => {
                // a line typed at the prompt can run for a long time too:
                // keep Stop available until it is done
                this.replBusy = (this.replBusy || 0) + 1;
                this.onRuntimeState(this.runtime.state);
                return this.runtime.repl(line).then(result => {
                    this.replBusy -= 1;
                    this.onRuntimeState(this.runtime.state);
                    this.console.setPrompt(
                        result && result.more ? '...' : '>>>'
                    );
                });
            },
            onLocate: (file, line) => this.locate(file, line),
            isProjectFile: name => !!this.file(name)
        });

        this.initControls();
        this.startSnap();
        this.setView(this.view, true);

        this.bridge = SnapPython.Bridge ? new SnapPython.Bridge(this) : null;
        this.runtime = language.createRuntime({
            api: SnapPython.mapping ? SnapPython.mapping.api() : null,
            onOutput: (kind, text) => this.console.write(text, kind),
            onState: state => this.onRuntimeState(state),
            onError: error => this.showError(error),
            onOps: ops => this.bridge && this.bridge.apply(ops),
            onSubscribe: (event, argument) =>
                this.bridge && this.bridge.subscribe(event, argument),
            onRequest: (kind, payload) => {
                if (kind === 'input') {
                    this.setStatus('The program is waiting for input');
                    return this.console.requestInput(payload.prompt);
                }
                if (this.bridge) {
                    return this.bridge.request(kind, payload);
                }
                throw new Error('unsupported request: ' + kind);
            }
        });
        this.onRuntimeState('loading');

        this.on('project-loaded', () => {
            // the program that was running belonged to the old project
            if (this.runtime.isBusy()) {this.runtime.stop(); }
            this.console.cancelInput();
        });
        this.project = SnapPython.Project ? new SnapPython.Project(this) : null;
        this.sync = SnapPython.Sync ? new SnapPython.Sync(this) : null;
        if (SnapPython.installBlocks) {SnapPython.installBlocks(this); }

        this.ready = Promise.all([
            this.editor.start().then(() => {
                this.editor.addAction('snap-python.run', 'Run Python',
                    ['CtrlCmd+Enter'], () => this.run());
                this.editor.addAction('snap-python.stop', 'Stop Python',
                    ['CtrlCmd+Period'], () => this.stop());
            }),
            this.runtime.start().catch(err => {
                this.console.writeLine(
                    this.language.name + ' could not be loaded: ' +
                        err.message,
                    'stderr'
                );
            })
        ]).then(() => {
            if (this.project) {this.project.start(); }
            if (this.sync) {this.sync.start(); }
            if (!this.files.length) {
                this.addFile(
                    'main' + language.extensions[0],
                    language.starter || '',
                    {activate: true}
                );
            }
            // Snap! takes the keyboard focus when it starts; give it back
            // so that Tab begins at the top of the page (skip links)
            if (document.activeElement === this.world.keyboardHandler) {
                // (focusing something first moves the browser's starting
                // point for Tab; blur() alone would leave it in Snap!)
                document.querySelector('.skip-links').focus();
                document.activeElement.blur();
            }
            document.body.dataset.ready = 'true';
            this.emit('ready');
        });
        return this.ready;
    };

    window.addEventListener('load', () => app.start());
}());
