/*

    runtime.js

    loading CPython (Pyodide) and running the project's Python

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
        SnapPython.runtime.load()     fetch and start Pyodide (once)
        SnapPython.runtime.run()      run the project's Python
        SnapPython.runtime.stop()     stop it
        SnapPython.runtime.state      idle | loading | running | listening

    A run compiles every document first (a SyntaxError anywhere stops right
    there), then executes them in order - Global, Stage, the sprites - in
    one namespace, then starts the green flag handlers. After the last
    script has ended the program stays "listening" while it has event
    handlers; Stop ends it.

    Pyodide itself is not part of this repository: it is installed into
    libraries/python/vendor/ by "npm ci" there (see tools/vendor.js) and
    loaded from SnapPython.config.pyodideURL - that folder - the first
    time Python is needed. Python packages that were installed with it
    (NumPy, pandas ...) are loaded from the same folder when the code
    imports them. Nothing comes from another server.

    prerequisites:
    --------------
    needs scheduler.js, bridge.js, blockmap.js, libraries/codepane/*

*/

/*global SnapPython, CodePane, SpriteMorph, localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var scheduler = SnapPython.scheduler,
        bridge = SnapPython.bridge,
        map = SnapPython.blockmap,
        runtime;

    if (SnapPython.runtime) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    runtime = SnapPython.runtime = {
        state: 'idle',
        loading: null,      // the promise of load()
        pyodide: null,
        python: null,       // _snaprt
        snap: null,         // the snap module
        libraryDir: '/snaplib',
        pythonFiles: [
            '_snaprt.py', 'snap.py', '_snapparse.py', 'turtle.py',
            'snap_backend.py'
        ],
        output: [],         // [text, stream] waiting to be shown
        fileNames: new Map(), // "Sprite.py" -> document id
        runCount: 0,
        lastError: null
    };

    // loading ////////////////////////////////////////////////////////////

    runtime.load = function () {
        // answer a promise for the runtime once Python is up
        var base = SnapPython.config.pyodideURL;
        if (this.loading) {return this.loading; }
        if (!/\/$/.test(base)) {base += '/'; }
        base = new URL(base, document.baseURI).href;
        this.setState('loading');
        this.status(tr('Loading Python…'), 'busy');
        this.loading = import(base + 'pyodide.mjs')
            .catch(() => {
                // (not there: say how it gets there, not what failed)
                throw new Error(
                    tr('Python is not installed on this site') + ' (' +
                        base + '). ' + tr('It is installed with') + ': ' +
                        SnapPython.config.installHint
                );
            })
            .then(module => module.loadPyodide({indexURL: base}))
            .then(pyodide => {
                this.pyodide = pyodide;
                return this.readManifest();
            })
            .then(() => {
                var pyodide = this.pyodide;
                scheduler.pyodide = pyodide;
                return Promise.all(this.pythonFiles.map(name =>
                    fetch(SnapPython.url('py/' + name) + '?v=' +
                        SnapPython.version).then(response => {
                        if (!response.ok) {
                            throw new Error('cannot load py/' + name);
                        }
                        return response.text();
                    }).then(text => [name, text])
                ));
            })
            .then(files => {
                this.install(files);
                // text that came back with the project can be read now
                window.setTimeout(() =>
                    CodePane.project.adoptPending(true), 0);
                this.setState('idle');
                this.status(
                    'Python ' + this.pythonVersion + ' ' + tr('is ready'),
                    'ok'
                );
                return this;
            });
        this.loading.catch(err => {
            var message = tr('Python could not be loaded') + ': ' +
                    (err && err.message || err);
            this.loading = null; // allow another attempt
            this.setState('idle');
            this.status(message, 'error');
            if (CodePane.pane.built) {
                CodePane.pane.println(message, 'err');
            }
        });
        return this.loading;
    };

    // Python packages ////////////////////////////////////////////////////

    runtime.readManifest = function () {
        // what "npm ci" installed next to Pyodide (vendor/manifest.json).
        // A deployment that keeps the files elsewhere may not have one:
        // then nothing is known, and nothing is checked.
        var url = SnapPython.config.manifestURL;
        this.installed = null;
        if (!url) {return Promise.resolve(); }
        return fetch(url).then(response =>
            (response.ok ? response.json() : null)
        ).then(manifest => {
            this.manifest = manifest;
            if (manifest && manifest.packages) {
                this.installed = new Set(
                    manifest.packages.map(each => each.name)
                );
            }
        }).catch(() => null);
    };

    runtime.packagesFor = function (sources) {
        // the packages of the Pyodide distribution that the code imports
        // and that are not loaded yet: {wanted: [names], missing: [names]}
        // - missing are those that were not installed on this site
        var pyodide = this.pyodide,
            lock = pyodide.lockfile || {packages: {}},
            byImport = this.byImport,
            wanted = new Set(),
            missing = new Set(),
            visit = name => {
                var entry = lock.packages[name];
                if (!entry || wanted.has(name) ||
                        pyodide.loadedPackages[name]) {
                    return;
                }
                wanted.add(name);
                if (this.installed && !this.installed.has(name)) {
                    missing.add(name);
                }
                (entry.depends || []).forEach(visit);
            };
        if (!byImport) {
            byImport = this.byImport = new Map();
            Object.keys(lock.packages).forEach(name =>
                (lock.packages[name].imports || []).forEach(module =>
                    byImport.set(module, name)));
        }
        sources.forEach(source => {
            this.importsOf(String(source || '')).forEach(module => {
                if (byImport.has(module)) {
                    visit(byImport.get(module));
                }
            });
        });
        return {wanted: Array.from(wanted), missing: Array.from(missing)};
    };

    runtime.importsOf = function (source) {
        // the modules a piece of code imports. Python reads the code to
        // tell; the answer is kept, for this is asked about the same
        // texts again and again - every block that runs Python asks
        // about its own code, the Global document and the project's
        // modules.
        var cache = this.importCache || (this.importCache = new Map()),
            names,
            list;
        if (cache.has(source)) {return cache.get(source); }
        names = this.python.imports_of(source);
        list = names.toJs();
        names.destroy();
        if (cache.size > 500) {cache.clear(); }
        cache.set(source, list);
        return list;
    };

    runtime.moduleSources = function () {
        // the Python among the project's files
        return (CodePane.project.files || [])
            .filter(file => /\.py$/.test(file.name))
            .map(file => file.text);
    };

    runtime.ensurePackages = function (sources) {
        // answer a promise that settles when the packages the code imports
        // are loaded - from the folder Pyodide itself came from
        var found = this.packagesFor(sources),
            pane = CodePane.pane,
            before,
            loading,
            names;
        if (found.missing.length) {
            names = found.missing.map(name => '"' + name + '"').join(', ');
            return Promise.reject(new Error(
                found.missing[0] + ' ' +
                    tr('is not installed on this site') + '. ' +
                    tr('To install it, add') + ' ' + names + ' ' +
                    tr('to "snapPython.packages" in ' +
                        'libraries/python/package.json and run') + ' ' +
                    SnapPython.config.installHint
            ));
        }
        if (!found.wanted.length) {
            return Promise.resolve([]);
        }
        loading = tr('Loading') + ' ' + found.wanted.join(', ') + '…';
        before = [pane.statusText, pane.statusKind];
        this.status(loading, 'busy');
        return this.pyodide.loadPackage(found.wanted, {
            messageCallback: () => null,
            errorCallback: text => window.console.error('SnapPython', text)
        }).then(() => {
            // (a program that Python runs says "Running…" next; blocks
            // that Snap! runs say nothing - the line is as it was)
            if (pane.statusText === loading) {
                this.status(before[0] || '', before[1]);
            }
            return found.wanted;
        });
    };

    runtime.sources = function (docs) {
        // all the Python there is to run: the documents and the modules
        // among the project's files
        return docs.map(doc => doc.source).concat(this.moduleSources());
    };

    runtime.install = function (files) {
        // put our Python files where Python finds them and start them up
        var pyodide = this.pyodide,
            FS = pyodide.FS;
        FS.mkdirTree(this.libraryDir);
        files.forEach(pair =>
            FS.writeFile(this.libraryDir + '/' + pair[0], pair[1]));
        pyodide.runPython(
            'import sys\n' +
            'if "' + this.libraryDir + '" not in sys.path:\n' +
            '    sys.path.insert(0, "' + this.libraryDir + '")\n'
        );
        this.python = pyodide.pyimport('_snaprt');
        this.snap = pyodide.pyimport('snap');
        scheduler.python = this.python;
        scheduler.snap = this.snap;
        this.python.install(scheduler);
        this.snap._install_primitives(pyodide.toPy(this.primitiveTable()));
        pyodide.setInterruptBuffer(scheduler.interruptBuffer);
        this.pythonVersion = pyodide.runPython(
            'import sys; ".".join(map(str, sys.version_info[:3]))'
        );
    };

    runtime.primitiveTable = function () {
        // {python name: [[selector, touches the stage?, min, max, spec]]}
        // for every primitive block that is written as a call - the Python
        // side turns each entry into a function (snap._install_primitives)
        var table = {},
            pure = new Set(['operators', 'lists']);
        map.calls().forEach((variants, name) => {
            table[name] = variants.map(each => {
                var info = SpriteMorph.prototype.blocks[each.selector];
                return [
                    each.selector,
                    !pure.has(info.category),
                    each.min,
                    each.max === Infinity ? 1000 : each.max,
                    info.spec
                ];
            }).sort((a, b) =>
                // a reporter can stand in for its command twin, not the
                // other way round
                (a[0].indexOf('report') === 0 ? 0 : 1) -
                    (b[0].indexOf('report') === 0 ? 0 : 1));
        });
        return table;
    };

    // state and messages /////////////////////////////////////////////////

    runtime.setState = function (state) {
        if (this.state === state) {return; }
        this.state = state;
        if (CodePane.pane.setRunState) {
            CodePane.pane.setRunState(state);
        }
    };

    runtime.isActive = function () {
        return this.state === 'running' || this.state === 'listening';
    };

    runtime.status = function (text, kind) {
        if (CodePane.pane.built) {
            CodePane.pane.setStatus(text, kind);
        }
    };

    runtime.restoreStatus = function () {
        // what the status line says while a program goes about its work
        // (after something else was shown there for a while)
        if (this.lastError) {return; }
        if (this.state === 'running') {
            this.status(tr('Running…'), 'busy');
        } else if (this.state === 'listening') {
            this.status(tr('Waiting for events — Stop ends the program'),
                'info');
        }
    };

    // output /////////////////////////////////////////////////////////////

    scheduler.write = function (text, stream) {
        runtime.output.push([text, stream]);
        if (runtime.output.length > 2000) {
            runtime.flush();
        }
    };

    runtime.flush = function () {
        var pane = CodePane.pane,
            output = this.output,
            text = '',
            stream = null;
        if (!output.length) {return; }
        this.output = [];
        if (!pane.built) {return; }
        output.forEach(pair => {
            if (pair[1] !== stream && text) {
                pane.print(text, stream);
                text = '';
            }
            stream = pair[1];
            text += pair[0];
        });
        if (text) {
            pane.print(text, stream);
        }
    };

    scheduler.on('frame', () => {
        runtime.flush();
        if (runtime.isActive()) {
            if (runtime.hasConditions) {
                runtime.snap._poll_conditions();
            }
        }
        // what Python's watched variables are now (also after the program
        // has ended: the console may change them)
        bridge.updateWatchers();
    });

    // errors /////////////////////////////////////////////////////////////

    scheduler.failed = function (
        threadId,
        text,
        summary,
        fileName,
        line,
        column,
        endLine,
        endColumn
    ) {
        runtime.report({
            text: text,
            summary: summary,
            fileName: fileName,
            line: line,
            column: column,
            endLine: endLine,
            endColumn: endColumn
        });
    };

    scheduler.on('error', error => runtime.report(error));

    runtime.report = function (error) {
        // show an error: the traceback in the console, a marker in the
        // text, the message in the status line and to screen readers
        var pane = CodePane.pane,
            id = error.fileName ? this.fileNames.get(error.fileName) : null;
        this.lastError = error;
        this.flush();
        if (!pane.built) {return; }
        pane.println(error.text.replace(/\n$/, ''), 'err');
        if (id && pane.document(id)) {
            pane.setMarkers(id, [{
                line: error.line,
                column: error.column || 1,
                endLine: error.endLine || error.line,
                endColumn: error.endColumn > error.column ?
                    error.endColumn : undefined,
                message: error.summary,
                severity: 'error'
            }]);
            if (pane.activeId !== id) {
                pane.activate(id, true);
            }
            if (pane.editor && !pane.editor.hasFocus()) {
                pane.editor.setCursor(error.line, error.column || 1);
            }
        }
        pane.setStatus(error.summary, 'error');
        pane.announce(
            error.summary + (id ? ', ' + tr('line') + ' ' + error.line : ''),
            true
        );
    };

    runtime.clearMarkers = function () {
        var pane = CodePane.pane;
        pane.documents.forEach(doc => {
            if (doc.markers && doc.markers.length) {
                pane.setMarkers(doc.id, []);
            }
        });
    };

    // the files of the project ///////////////////////////////////////////

    runtime.syncFiles = function () {
        // put the project's files where Python finds them (see
        // _snaprt.sync_files) - if they have changed since the last time
        var project = CodePane.project,
            files = project.files || [];
        if (!this.python || (this.filesSynced === project.filesVersion &&
                this.filesFor === project.ide)) {
            return;
        }
        this.filesSynced = project.filesVersion;
        this.filesFor = project.ide;
        this.python.sync_files(this.pyodide.toPy(
            files.map(file => [file.name, file.text])
        ));
    };

    runtime.collectFiles = function () {
        // after a run: files the program wrote or changed are files of
        // the project
        var project = CodePane.project,
            found, list, changed = false;
        if (!this.python || !project.ide) {return; }
        found = this.python.read_files();
        list = found.toJs();
        found.destroy();
        list.forEach(pair => {
            var file = project.file(pair[0]);
            if (!file) {
                project.files.push({name: pair[0], text: pair[1]});
                changed = true;
            } else if (file.text !== pair[1]) {
                file.text = pair[1];
                changed = true;
            }
        });
        if (changed) {
            project.saveFiles();
            // (what is in Pyodide's folder is what the project has)
            this.filesSynced = project.filesVersion;
            project.changed();
            if (project.isActive()) {
                project.refresh(false);
            }
        }
    };

    // running ////////////////////////////////////////////////////////////

    runtime.fileNameFor = function (doc, used) {
        // "Sprite.py" - what tracebacks call a document
        var base = String(doc.title).replace(/[\\/:*?"<>|\n]/g, '_') ||
                'document',
            name = /\.py$/.test(base) ? base : base + '.py',
            count = 1;
        while (used.has(name)) {
            count += 1;
            name = base + '_' + count + '.py';
        }
        used.add(name);
        return name;
    };

    runtime.documents = function () {
        // the documents to run, in order: [{id, fileName, source, receiver}]
        var project = CodePane.project,
            ide = SnapPython.ide,
            used = new Set(),
            result = [];
        this.fileNames = new Map();
        CodePane.pane.documents.forEach(doc => {
            var target = project.targetFor(doc.id),
                fileName;
            if (target === undefined) {
                // a file of the project: not run, but imported - an error
                // in it is marked in its tab
                if (doc.isFile) {
                    this.fileNames.set('/project/' + doc.title, doc.id);
                }
                return;
            }
            fileName = this.fileNameFor(doc, used);
            this.fileNames.set(fileName, doc.id);
            result.push({
                id: doc.id,
                fileName: fileName,
                source: doc.text || '',
                receiver: target || ide.stage
            });
        });
        return result;
    };

    runtime.run = function () {
        // run the project's Python; answers a promise that settles when
        // the program has been started (not when it has ended) - for
        // false if it has not been. A project that was opened asks
        // first (trust.js).
        return SnapPython.trust.ensure(true).then(yes =>
            (yes ? this.runNow() : false));
    };

    runtime.runNow = function () {
        var count;
        this.runCount += 1;
        count = this.runCount;
        return this.load()
            .then(() => CodePane.project.flush())
            .then(() => this.stop(true))
            .then(() => {
                var docs, errors, first;
                if (count !== this.runCount) {return false; } // superseded
                this.isConsoleOnly = false;
                docs = this.documents();
                this.clearMarkers();
                this.lastError = null;
                this.syncFiles();
                errors = this.python.compile_documents(
                    docs.map(doc => [doc.fileName, doc.source])
                ).toJs();
                if (errors.length) {
                    first = errors[0];
                    this.report({
                        text: first[0],
                        summary: first[0].trim().split('\n').pop(),
                        fileName: first[1],
                        line: first[2],
                        column: first[3],
                        endLine: first[4],
                        endColumn: first[5]
                    });
                    return false;
                }
                return this.ensurePackages(this.sources(docs)).then(() => {
                    if (count !== this.runCount) {return false; }
                    this.start(docs, count);
                    return true;
                }, err => {
                    this.report({
                        text: String(err && err.message || err),
                        summary: String(err && err.message || err)
                    });
                    return false;
                });
            });
    };

    runtime.start = function (docs, count) {
        // a clean slate on both sides, like the green flag - and go
        SnapPython.ide.stage.threads.stopAll();
        SnapPython.ide.stage.removeAllClones();
        scheduler.reset();
        this.python.new_namespace();
        // (the Global document is among those about to run - as a whole)
        this.python.has_run(SnapPython.library.prelude());
        bridge.removeWatchers();
        bridge.goLive(true);
        scheduler.keepPumping = true;
        this.hasConditions = false;
        this.setState('running');
        this.status(tr('Running…'), 'busy');
        CodePane.pane.announce(tr('Running'), false);
        scheduler.spawn(
            this.python.run_documents,
            [docs.map(doc => [doc.fileName, doc.source, doc.receiver])],
            SnapPython.ide.stage,
            {onEnd: () => this.mainEnded(count)}
        );
    };

    runtime.mainEnded = function (count) {
        // the documents have been executed: everything is defined, so the
        // program "starts" - fire the green flag
        if (count !== this.runCount || !this.isActive()) {return; }
        try {
            this.hasConditions = this.handlerKinds().some(kind =>
                kind.indexOf('condition') === 0);
            bridge.fire('flag');
        } catch (err) {
            this.report({
                text: String(err && err.message || err),
                summary: tr('the program could not be started')
            });
        }
        this.settle();
    };

    runtime.handlerKinds = function () {
        var handlers = this.python.handlers(),
            kinds = [],
            i, handler;
        for (i = 0; i < handlers.length; i += 1) {
            handler = handlers.get(i);
            kinds.push(handler.get('kind'));
            handler.destroy();
        }
        handlers.destroy();
        return kinds;
    };

    runtime.settle = function () {
        // nothing is running any more: keep listening for events if the
        // program has handlers, else it is over
        var kinds;
        if (!this.isActive() || scheduler.threads.size) {return; }
        this.flush();
        kinds = this.handlerKinds().filter(kind => kind !== 'flag');
        if (kinds.length) {
            this.setState('listening');
            if (!this.lastError) {
                this.status(tr('Waiting for events — Stop ends the program'),
                    'info');
            }
        } else {
            // (what was entered at the console ends without ceremony)
            this.finish(this.lastError || this.isConsoleOnly ? null :
                tr('Finished'));
            this.isConsoleOnly = false;
        }
    };

    scheduler.on('idle', () => {
        // (new threads may be spawned in the same turn: look a bit later)
        window.setTimeout(() => runtime.settle(), 0);
    });

    runtime.finish = function (message) {
        bridge.goLive(false);
        scheduler.keepPumping = false;
        this.setState('idle');
        this.flush();
        bridge.updateWatchers(); // what the variables ended up as
        try {
            this.collectFiles();
        } catch (err) {
            window.console.error('SnapPython files', err);
        }
        if (message) {
            this.status(message, 'ok');
            CodePane.pane.announce(message, false);
        }
    };

    runtime.stop = function (quietly) {
        // stop the program; answers a promise that settles when every
        // thread has ended
        var threads = Array.from(scheduler.threads.values()),
            wasActive = this.isActive();
        if (!this.python) {
            return Promise.resolve();
        }
        this.runCount += quietly ? 0 : 1;
        scheduler.stopAll();
        bridge.stopProcesses();
        this.python.forget_handlers();
        this.hasConditions = false;
        if (!quietly) {
            // as Snap!'s stop sign does: clones (and extra turtles) go
            SnapPython.ide.stage.removeAllClones();
        }
        if (wasActive) {
            this.finish(quietly ? null : tr('Stopped'));
        }
        return Promise.race([
            Promise.all(threads.map(thread => thread.finished)),
            // a thread that refuses to end is parked, not waited for
            new Promise(resolve => window.setTimeout(resolve, 400))
        ]).then(() => {
            if (scheduler.threads.size) {
                scheduler.reset();
            }
            this.flush();
        });
    };

    // the interactive console ////////////////////////////////////////////

    runtime.evaluate = function (source, echo) {
        // run what was entered at the console's prompt - in the namespace
        // of the program (made on first use), on the sprite whose document
        // is showing. Answers a promise for {incomplete: true} if the
        // statement needs more lines, else for {} when it has run.
        // (What the project defines runs along with what is entered: a
        // project that was opened asks first, trust.js.)
        return SnapPython.trust.ensure(true).then(yes => (yes ?
            this.evaluateNow(source, echo) :
            {error: SnapPython.trust.refusal()}));
    };

    runtime.evaluateNow = function (source, echo) {
        var pane = CodePane.pane;
        return this.load().then(() => {
            var check = this.python.console_check(source),
                answer = check.toJs(),
                target;
            check.destroy();
            if (answer[0] === 'incomplete') {
                return {incomplete: true};
            }
            if (echo) {echo(); }
            if (answer[0] === 'error') {
                pane.println(answer[1].replace(/\n$/, ''), 'err');
                this.status(answer[2], 'error');
                pane.announce(answer[2], true);
                return {error: answer[2]};
            }
            this.syncFiles();
            return this.ensurePackages([
                source,
                SnapPython.library.prelude()
            ].concat(this.moduleSources())).then(() => {
                if (!this.isActive()) {
                    // not part of a running program: a little run of its
                    // own
                    this.lastError = null;
                    this.isConsoleOnly = true;
                    this.python.ensure_namespace();
                    bridge.goLive(true);
                    scheduler.keepPumping = true;
                    this.setState('running');
                }
                target = CodePane.project.targetFor(pane.activeId);
                return new Promise(resolve => scheduler.spawn(
                    this.python.console_run,
                    [source, answer[1], SnapPython.library.prelude()],
                    target || SnapPython.ide.currentSprite,
                    {
                        onEnd: () => {
                            bridge.updateWatchers();
                            this.flush();
                            if (this.isConsoleOnly && !this.lastError) {
                                this.status(tr('Ready'), 'ok');
                            }
                            resolve({});
                        }
                    }
                ));
            }, err => {
                var message = String(err && err.message || err);
                pane.println(message, 'err');
                this.status(message, 'error');
                pane.announce(message, true);
                return {error: message};
            });
        });
    };

    // input() ////////////////////////////////////////////////////////////

    // input() is Snap!'s "ask": the question is put up on the stage
    // (bridge.js, host.ask). Only where Python cannot be suspended - a
    // browser without stack switching - the browser's own dialog asks.

    scheduler.promptBlocking = function (prompt) {
        var answer;
        runtime.flush();
        answer = window.prompt(String(prompt || ''));
        if (answer !== null && CodePane.pane.built) {
            // question and answer, as they would stand in a terminal
            CodePane.pane.print(String(prompt || ''), 'out');
            CodePane.pane.print(answer + '\n', 'in');
        }
        return answer === null ? undefined : answer;
    };

    scheduler.endProgram = function () {
        // exit() / sys.exit() in the user's code
        window.setTimeout(() => runtime.stop(true).then(() =>
            runtime.status(tr('Finished'), 'ok')), 0);
    };

    // the language ///////////////////////////////////////////////////////

    Object.assign(SnapPython.language, {
        run: function () {
            return runtime.run();
        },
        stop: function () {
            return runtime.stop();
        },
        isRunning: function () {
            return runtime.isActive();
        },
        evaluate: function (source, ide, echo) {
            return runtime.evaluate(source, echo);
        },
        activate: function () {
            // start fetching Python in the background as soon as the pane
            // is used, so the first Run does not have to wait for it
            if (SnapPython.config.preload !== false) {
                window.setTimeout(() => runtime.load().catch(() => null), 300);
            }
        }
    });
}());
