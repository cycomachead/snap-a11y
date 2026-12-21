/*

    init.js

    Python side by side with Snap! blocks - the extension's entry point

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


    how this gets loaded
    --------------------
    This is an ordinary Snap! extension (see docs/Extensions.md). It is
    loaded in one of three ways:

    1. a project or library contains the hidden global variable
       "__module__python__" holding this file's URL - Snap! then loads it
       by itself (IDE_Morph.prototype.autoLoadExtensions). The library
       "Python (side by side)" in the Libraries dialog is exactly that.
    2. python.html includes it with a <script> tag
    3. the src_load(url) extension primitive

    It loads the language-neutral code pane (libraries/codepane/) and the
    Python plug-in files next to it, in order, and then opens the pane.
    Nothing heavy is fetched here: the editor component and the Python
    runtime are loaded later, when they are first needed.

    what has to be installed
    ------------------------
    CPython for the browser (Pyodide), the editor (Monaco) and a few Python
    packages are not part of this repository, and they are not fetched
    from anybody else's server at run time either: they are installed, once,
    into libraries/python/vendor/ -

        cd libraries/python && npm ci

    (see package.json and tools/vendor.js there). Without them the pane
    still opens, with a plain text area, and says what is missing.

    configuration
    -------------
    Define window.SnapPythonConfig *before* this file runs to override any
    of the defaults in SnapPython.config below, e.g.

        window.SnapPythonConfig = {
            view: 'code',                           // start Python-only
            pyodideURL: '/static/pyodide/',         // the runtime, elsewhere
            monacoURL: '/static/monaco/vs'          // the editor, elsewhere
        };

*/

/*global SnapExtensions, IDE_Morph, Variable, world, SnapSerializer, Project*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var script = document.currentScript,
        src = script && script.src ? script.src : '',
        base = src ? src.slice(0, src.lastIndexOf('/') + 1) :
            'libraries/python/',
        SnapPython;

    if (window.SnapPython && window.SnapPython.isLoading !== undefined) {
        // loaded twice (script tag + autoload variable): make sure the pane
        // comes back for the project that asked for it
        window.SnapPython.ready.then(() => window.SnapPython.projectOpened());
        return;
    }

    SnapPython = window.SnapPython = {
        version: '0.4.0',
        moduleName: '__module__python__',
        moduleURL: 'libraries/python/init.js', // what projects refer to
        stateName: '__python__',
        base: base,
        isLoading: true,
        ide: null,
        config: Object.assign({
            // which view to open with: 'split' (blocks and code), 'code'
            // (code and stage only) or 'none' (load, but stay closed)
            view: 'split',

            // where the third-party components are: installed next to
            // this file by "npm ci" (the versions are pinned in
            // package.json). A deployment may keep them elsewhere on its
            // own server; nothing is ever fetched from a third party.
            pyodideURL: new URL('vendor/pyodide/',
                new URL(base, document.baseURI)).href,
            monacoURL: new URL('vendor/monaco/vs',
                new URL(base, document.baseURI)).href,
            manifestURL: new URL('vendor/manifest.json',
                new URL(base, document.baseURI)).href,
            installHint: 'npm ci (in libraries/python)',

            // 'monaco' | 'textarea'
            editor: 'monaco',

            // never suspend Python (as if the browser had no JSPI); for
            // testing the fallback
            forceBlocking: false
        }, window.SnapPythonConfig || {}),

        // files, in load order. Paths are relative to this file.
        files: [
            '../codepane/pane.css',
            '../codepane/dock.js',
            '../codepane/morphs.js',
            '../codepane/languages.js',
            '../codepane/editor.js',
            '../codepane/monaco.js',
            '../codepane/pane.js',
            '../codepane/project.js',
            'trust.js',
            'blockmap.js',
            'generate.js',
            'python.js',
            'highlight.js',
            'scheduler.js',
            'bridge.js',
            'runtime.js',
            'turtle.js',
            'library.js',
            'parse.js',
            'apply.js',
            'examples.js'
        ]
    };

    // what the language-neutral pane needs to know
    window.CodePane = window.CodePane || {};
    window.CodePane.config = Object.assign(window.CodePane.config || {}, {
        stateName: SnapPython.stateName,
        editor: SnapPython.config.editor,
        monacoURL: SnapPython.config.monacoURL
    });

    // loading ////////////////////////////////////////////////////////////

    SnapPython.url = function (path) {
        return new URL(path, new URL(this.base, document.baseURI)).href;
    };

    SnapPython.loadFile = function (path) {
        // answer a promise that resolves when the script / stylesheet is in
        var url = this.url(path),
            cacheBuster = '?v=' + this.version;
        return new Promise((resolve, reject) => {
            var node;
            if (/\.css$/.test(path)) {
                node = document.createElement('link');
                node.rel = 'stylesheet';
                node.href = url + cacheBuster;
            } else {
                node = document.createElement('script');
                node.async = false;
                node.src = url + cacheBuster;
            }
            node.onload = () => resolve(url);
            node.onerror = () => reject(new Error('cannot load ' + url));
            document.head.appendChild(node);
        });
    };

    SnapPython.loadFiles = function (paths) {
        return paths.reduce(
            (chain, path) => chain.then(() => this.loadFile(path)),
            Promise.resolve()
        );
    };

    SnapPython.whenIDE = function () {
        // answer a promise for the IDE once it is fully built (this file
        // may run before window.onload has created the world)
        return new Promise(resolve => {
            function look() {
                var ide = typeof world !== 'undefined' && world &&
                    world.children.find(m => m instanceof IDE_Morph);
                if (ide && ide.stage && ide.palette && ide.currentSprite) {
                    resolve(ide);
                } else {
                    window.setTimeout(look, 30);
                }
            }
            look();
        });
    };

    // the project ////////////////////////////////////////////////////////

    SnapPython.markProject = function (ide) {
        // make the current project a "Python" project: it carries the
        // autoload variable, so opening it anywhere brings this extension
        // (and thereby the pane) back
        var vars;
        ide = ide || this.ide;
        if (!ide || !ide.globalVariables) {return; }
        vars = ide.globalVariables.vars;
        if (!vars[this.moduleName]) {
            vars[this.moduleName] = new Variable(this.moduleURL, false, true);
        }
    };

    SnapPython.isMarked = function (ide) {
        ide = ide || this.ide;
        return !!(ide && ide.globalVariables &&
            ide.globalVariables.vars[this.moduleName]);
    };

    SnapPython.projectOpened = function () {
        // called when this file is requested again, i.e. a project or
        // library carrying the autoload variable was just opened
        if (!this.ide || !window.CodePane) {return; }
        if (!window.CodePane.pane.isOpen() && this.config.view !== 'none') {
            this.open();
        }
    };

    SnapPython.open = function (view) {
        var pane = window.CodePane.pane;
        window.CodePane.languages.setCurrent('python');
        window.CodePane.project.attach(this.ide);
        pane.open({ide: this.ide, view: view || this.config.view});
        this.markProject();
        return pane;
    };

    SnapPython.close = function () {
        window.CodePane.pane.close();
    };

    SnapPython.toggle = function () {
        if (window.CodePane.pane.isOpen()) {
            this.close();
        } else {
            this.open(this.config.view === 'none' ? 'split' : undefined);
        }
    };

    // whose project is it? ///////////////////////////////////////////////

    // Python is not confined the way blocks are: it can do whatever the
    // page can. So it matters where a project comes from. One that was
    // made here - the project Snap! starts with, a new one - is the
    // user's own, and its Python simply runs. One that was opened is not:
    // it asks before its Python runs for the first time (trust.js).
    //
    // What is kept here is which scenes are the user's own. It is kept
    // from the moment this file is in - a link can open a project before
    // the rest of the extension has been fetched - and it goes by where a
    // scene comes from, never by what is in it.

    SnapPython.trust = {
        own: new WeakSet(),     // the scenes whose Python may run
        arriving: null,         // which scenes of the project that is
                                // being opened are (true: all of them)
        written: null,          // {text, flags}: a project Snap! has just
                                // written out to read it back in
        reopening: null         // ... and has begun to read back in
    };

    (function () {
        var trust = SnapPython.trust,
            ide = typeof IDE_Morph === 'undefined' ? null :
                    IDE_Morph.prototype,
            inherited;

        function wrap(name, make) {
            if (typeof ide[name] === 'function') {
                ide[name] = make(ide[name]);
            }
        }

        if (!ide) {return; }

        // the scene Snap! starts with - if this file came with the page,
        // before there was an IDE to open anything
        if (typeof world === 'undefined' || !world) {
            wrap('init', original => function () {
                var result = original.apply(this, arguments);
                if (this.scene) {trust.own.add(this.scene); }
                return result;
            });
        }

        // a new project, a new scene
        wrap('newProject', original => function () {
            var before = trust.arriving;
            trust.arriving = true;
            try {
                return original.apply(this, arguments);
            } finally {
                trust.arriving = before;
            }
        });

        // every project that is opened passes through here; its scenes
        // are new objects, and not the user's own unless one of the two
        // callers that know better says so
        wrap('openProject', original => function (project) {
            var flags = trust.arriving;
            if (flags && project && project.scenes) {
                project.scenes.asArray().forEach((scene, index) => {
                    if (flags === true || flags[index]) {
                        trust.own.add(scene);
                    }
                });
            }
            return original.apply(this, arguments);
        });

        // Snap! itself writes the project out and reads it back in for a
        // new language, a new size of the blocks ... It is the same
        // project: the very text that was written, in the same turn.
        if (typeof SnapSerializer !== 'undefined' &&
                typeof Project !== 'undefined') {
            inherited = SnapSerializer.prototype.serialize;
            SnapSerializer.prototype.serialize = function (object) {
                var text = inherited.apply(this, arguments),
                    note;
                if (object instanceof Project && object.scenes) {
                    note = {
                        text: text,
                        flags: object.scenes.asArray().map(scene =>
                            trust.own.has(scene))
                    };
                    if (note.flags.some(flag => flag)) {
                        trust.written = note;
                        Promise.resolve().then(() => {
                            // (nothing is kept past this turn)
                            if (trust.written === note) {
                                trust.written = null;
                            }
                        });
                    }
                }
                return text;
            };
        }

        wrap('openProjectString', original => function (str) {
            if (trust.written && trust.written.text === str) {
                trust.reopening = trust.written;
            }
            return original.apply(this, arguments);
        });

        wrap('rawOpenProjectString', original => function (str) {
            var back = trust.reopening,
                before = trust.arriving;
            trust.reopening = null;
            trust.arriving = back && back.text === str ? back.flags : null;
            try {
                return original.apply(this, arguments);
            } finally {
                trust.arriving = before;
            }
        });

        // blocks, sprites and scripts that are imported come from
        // elsewhere, into the scene that is open: it asks again
        [
            'rawOpenBlocksString',
            'rawOpenSpritesString',
            'rawOpenScriptString',
            'rawOpenScriptsOnlyString'
        ].forEach(name => wrap(name, original => function () {
            if (this.scene) {trust.own.delete(this.scene); }
            return original.apply(this, arguments);
        }));
    }());

    // start //////////////////////////////////////////////////////////////

    // let Snap! know this extension is in, so the autoload variable does
    // not fetch it a second time
    if (typeof SnapExtensions !== 'undefined' &&
            SnapExtensions.scripts.indexOf(SnapPython.moduleURL) === -1) {
        SnapExtensions.scripts.push(SnapPython.moduleURL);
    }

    SnapPython.ready = SnapPython.loadFiles(SnapPython.files)
        .then(() => SnapPython.whenIDE())
        .then(ide => {
            SnapPython.ide = ide;
            SnapPython.isLoading = false;
            window.CodePane.project.attach(ide);
            if (SnapPython.config.view !== 'none') {
                SnapPython.open();
            }
            return SnapPython;
        });

    SnapPython.ready.catch(err => {
        SnapPython.isLoading = false;
        SnapPython.error = err;
        window.console.error('SnapPython failed to load', err);
        SnapPython.whenIDE().then(ide =>
            ide.showMessage('Python: ' + (err && err.message || err), 6));
    });
}());
