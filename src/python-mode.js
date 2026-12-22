/*

    python-mode.js

    Snap! ⇄ Python: the Snap!-side part of the Python mode prototype

    written by the Snap! a11y contributors

    This file is part of Snap!.

    Snap! is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as
    published by the Free Software Foundation, either version 3 of
    the License, or (at your option) any later version.

    overview
    --------
    The Python mode itself is a separate page, python.html (see
    docs/python/). This file is the small, additive part that lives inside
    Snap! and is loaded by both snap.html and python.html:

    * Python files travel inside the normal project XML: a <python> element
      per scene (written by wrapping Scene.prototype.toXML, read by wrapping
      SnapSerializer.prototype.loadScene - the same technique the Execution
      Log extension uses). Plain Snap! ignores the element, the Snap!Cloud
      stores it like any other part of the project.
    * "Python mode..." in the project (file) menu hands the current project
      over to python.html (and python.html hands it back).
    * Extension primitives, so block programs and libraries can use Python:
          py_exec(code)          run Python code (command)
          py_eval(expression)    evaluate a Python expression (reporter)
          py_ready()             has the Python runtime started? (predicate)
          py_files()             names of the project's Python files
          py_file(name)          the text of a Python file
      They run in the same CPython runtime (Pyodide, in a Web Worker) as the
      Python mode's Run button; on snap.html it is started on first use.

    Nothing in Snap!'s own sources is changed by this file.

*/

/*global modules, Scene, SnapSerializer, IDE_Morph, MenuMorph, SnapExtensions,
List, XML_Element, localize, isNil, Process, localStorage, window,
location, detect*/

/*jshint esversion: 11*/

modules.pythonMode = '2026-December-18';

var SnapPython = {
    version: '0.1.0',
    handoffKey: 'snap-python-handoff',
    // the page decides where the Python mode lives relative to Snap!
    pageURL: 'python.html',
    workerBase: 'python/worker/',
    runtimeProvider: null, // python.html installs its runtime here
    _runtime: null,
    // remember now: Snap! rewrites the URL hash while it starts up
    pendingHandOff: typeof location !== 'undefined' &&
        location.hash === '#python-handoff'
};

// Python files in scenes /////////////////////////////////////////////////

// each scene may carry Python files: [{name, text, sprite, hash}]
// - sprite: the name of the sprite (or stage) whose module this is, if any
// - hash: fingerprint of that sprite's scripts when the text was saved, so
//   the text can be discarded when the blocks were edited elsewhere

Scene.prototype.pythonFiles = null;

SnapPython.filesOf = function (scene) {
    return scene.pythonFiles || [];
};

SnapPython.setFiles = function (scene, files) {
    scene.pythonFiles = files && files.length ? files : null;
};

SnapPython.filesToXML = function (files) {
    var esc = txt => XML_Element.prototype.escape(String(txt));
    return '<python version="1">' + files.map(file =>
        '<file name="' + esc(file.name) + '"' +
            (file.sprite ? ' sprite="' + esc(file.sprite) + '"' : '') +
            (file.hash ? ' hash="' + esc(file.hash) + '"' : '') +
            '>' + esc(file.text || '') + '</file>'
    ).join('') + '</python>';
};

SnapPython.filesFromXML = function (element) {
    return element.childrenNamed('file').map(file => ({
        name: file.attributes.name,
        sprite: file.attributes.sprite || null,
        hash: file.attributes.hash || null,
        text: file.contents || ''
    }));
};

(function () {
    var origLoadScene = SnapSerializer.prototype.loadScene,
        origSceneToXML = Scene.prototype.toXML;

    SnapSerializer.prototype.loadScene = function (xmlNode) {
        var scene = origLoadScene.apply(this, arguments),
            python = xmlNode.childNamed('python');
        if (python) {
            SnapPython.setFiles(scene, SnapPython.filesFromXML(python));
        }
        return scene;
    };

    Scene.prototype.toXML = function (serializer) {
        var xml = origSceneToXML.call(this, serializer),
            files = SnapPython.filesOf(this),
            idx;
        if (files.length) {
            idx = xml.lastIndexOf('</scene>');
            if (idx > -1) {
                xml = xml.slice(0, idx) + SnapPython.filesToXML(files) +
                    xml.slice(idx);
            }
        }
        return xml;
    };
}());

// handing projects between snap.html and python.html /////////////////////

SnapPython.handOff = function (ide, url) {
    // store the current project for the other page and go there.
    // (localStorage, not sessionStorage: python.html is cross-origin
    // isolated, and switching browsing-context groups may not carry
    // sessionStorage along. The entry is removed as soon as it is read.)
    try {
        localStorage.setItem(SnapPython.handoffKey, ide.getProjectXML());
    } catch (err) {
        ide.inform('Python mode', 'Could not hand the project over:\n' + err);
        return;
    }
    window.noExitWarning = true;
    location.href = url + '#python-handoff';
};

SnapPython.takeHandOff = function (ide) {
    // answer true if a handed-over project was opened
    var xml;
    if (!SnapPython.pendingHandOff) {return false; }
    SnapPython.pendingHandOff = false;
    xml = localStorage.getItem(SnapPython.handoffKey);
    localStorage.removeItem(SnapPython.handoffKey);
    if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', location.pathname);
    }
    if (!xml) {return false; }
    ide.rawOpenProjectString(xml);
    return true;
};

(function () {
    var origOpenIn = IDE_Morph.prototype.openIn,
        origProjectMenu = IDE_Morph.prototype.projectMenu;

    IDE_Morph.prototype.openIn = function (world) {
        var result = origOpenIn.apply(this, arguments),
            tries = 0,
            check = () => {
                // wait until the IDE has finished its own startup (which
                // may open a new project) before opening the handed-over one
                if (this.onNextStep || !this.palette ||
                        window.SNAP_COI_PENDING) {
                    if ((tries += 1) < 200) {
                        setTimeout(check, 25);
                    }
                    return;
                }
                SnapPython.takeHandOff(this);
            };
        if (SnapPython.pendingHandOff) {
            setTimeout(check, 0);
        }
        return result;
    };

    // Snap! builds and pops up the project menu in one go and offers no hook
    // for extensions to add items (see docs/python/EXTENDING.md, proposed
    // API "project menu items"), so we add ours just before it pops up
    IDE_Morph.prototype.projectMenu = function () {
        var ide = this,
            origPopup = MenuMorph.prototype.popup;
        if (ide.config.noPythonMode) {
            return origProjectMenu.apply(this, arguments);
        }
        MenuMorph.prototype.popup = function () {
            MenuMorph.prototype.popup = origPopup;
            if (this.target === ide) {
                this.addLine();
                if (SnapPython.isPythonPage) {
                    this.addItem(
                        localize('Back to Snap!') + '...',
                        () => SnapPython.handOff(ide, 'snap.html'),
                        'continue with this project in the\n' +
                            'regular Snap! editor'
                    );
                } else {
                    this.addItem(
                        localize('Python mode') + '...',
                        () => SnapPython.handOff(ide, SnapPython.pageURL),
                        'edit this project as blocks and Python\n' +
                            'side by side (prototype)'
                    );
                }
            }
            return origPopup.apply(this, arguments);
        };
        try {
            return origProjectMenu.apply(this, arguments);
        } finally {
            MenuMorph.prototype.popup = origPopup;
        }
    };
}());

// the Python runtime for extension primitives //////////////////////////////

SnapPython.runtime = function () {
    // answer a promise for the RuntimeClient (python/js/runtime-client.js)
    if (SnapPython.runtimeProvider) {
        return Promise.resolve(SnapPython.runtimeProvider());
    }
    if (!SnapPython._runtime) {
        SnapPython._runtime = import('../python/js/runtime-client.js').then(
            module => {
                var client = new module.RuntimeClient({
                    workerURL: SnapPython.workerBase + 'runtime-worker.js'
                });
                client.onOutput = (text) => console.log(text);
                return client.start().then(() => client);
            }
        );
    }
    return SnapPython._runtime;
};

SnapPython.toSnap = function (value) {
    if (Array.isArray(value)) {
        return new List(value.map(SnapPython.toSnap));
    }
    if (isNil(value)) {return ''; }
    return value;
};

SnapPython.await = function (proc, makePromise) {
    // the "accumulator" pattern for asynchronous extension primitives: start
    // the job once, then yield until it has settled
    var context = proc.context;
    if (!context.accumulator) {
        context.accumulator = {done: false};
        makePromise().then(
            value => {
                context.accumulator.value = value;
                context.accumulator.done = true;
            },
            error => {
                context.accumulator.error = error;
                context.accumulator.done = true;
            }
        );
    }
    if (context.accumulator.done) {
        if (context.accumulator.error) {
            throw new Error(String(context.accumulator.error.message ||
                context.accumulator.error));
        }
        return {value: context.accumulator.value};
    }
    proc.pushContext('doYield');
    proc.pushContext();
    return null;
};

SnapExtensions.primitives.set(
    'py_exec(code)',
    function (code, proc) {
        var result = SnapPython.await(proc, () =>
            SnapPython.runtime().then(rt => rt.evaluate(String(code), 'exec'))
        );
        return result ? undefined : undefined;
    }
);

SnapExtensions.primitives.set(
    'py_eval(expression)',
    function (expression, proc) {
        var result = SnapPython.await(proc, () =>
            SnapPython.runtime().then(rt =>
                rt.evaluate(String(expression), 'eval'))
        );
        return result ? SnapPython.toSnap(result.value) : undefined;
    }
);

SnapExtensions.primitives.set(
    'py_ready()',
    function () {
        return !!(SnapPython.runtimeProvider || SnapPython._runtime);
    }
);

SnapExtensions.primitives.set(
    'py_files()',
    function () {
        var ide = this.parentThatIsA(IDE_Morph);
        return new List(ide ?
            SnapPython.filesOf(ide.scene).map(file => file.name) : []);
    }
);

SnapExtensions.primitives.set(
    'py_file(name)',
    function (name) {
        var ide = this.parentThatIsA(IDE_Morph),
            file = ide ? detect(
                SnapPython.filesOf(ide.scene),
                each => each.name === name
            ) : null;
        return file ? file.text : '';
    }
);
