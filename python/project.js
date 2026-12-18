// Snap! + Python - text files as part of the Snap! project
//
// All text files of a project are kept, as JSON, in one hidden global
// variable. The variable is an ordinary part of the project, so *every*
// way Snap! stores a project carries the files along without knowing about
// them: Snap!Cloud, the browser's local storage, exported XML, #open: and
// #present: URLs. Stock Snap! round-trips the variable untouched.
// (Decision D8, docs/python/plans/00-overview-and-decisions.md.)
//
// For a file that is linked to a sprite the *text as the user wrote it* is
// stored together with the canonical text of the blocks at that time. When
// the project is opened again and the blocks still translate to the same
// canonical text, the user's own text - comments, formatting - is shown;
// otherwise the blocks win and the text is regenerated.
//
// This file also routes dropped / imported .py files to the editor instead
// of letting Snap! import them as a text variable.

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    var VARIABLE = '__python_files__',
        FORMAT = 1,
        SAVE_DELAY = 400;

    function Project(app) {
        this.app = app;
        this.timer = null;
        this.restoring = false;
        this.lastSaved = null;
    }

    Project.VARIABLE = VARIABLE;

    Project.prototype.start = function () {
        var app = this.app;
        app.on('files-changed', () => this.schedule());
        app.on('text-changed', () => this.schedule());
        app.on('blocks-updated', () => this.schedule());
        app.on('project-loaded', () => this.restore());
        this.catchDrops();
        this.restore();
        this.openFromURL();
    };

    Project.prototype.variables = function () {
        return this.app.ide.stage.globalVariables();
    };

    // --- saving ------------------------------------------------------------

    Project.prototype.schedule = function () {
        if (this.restoring) {return; }
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.save(), SAVE_DELAY);
    };

    Project.prototype.serialize = function () {
        var app = this.app;
        return JSON.stringify({
            format: FORMAT,
            language: app.language.id,
            active: app.active,
            files: app.files.map(file => ({
                name: file.name,
                text: app.editor.getText(file.name),
                sprite: file.sprite || null,
                canonical: file.sprite ? file.canonical || null : undefined
            }))
        });
    };

    Project.prototype.save = function () {
        // write the files into the project (not to disk - that is Snap!'s
        // own "Save")
        var ide = this.app.ide,
            vars = this.variables(),
            json = this.serialize(),
            hasContent = this.app.files.some(file => !file.sprite) ||
                this.app.files.some(file => file.sprite &&
                    this.app.editor.getText(file.name) !== file.canonical);
        clearTimeout(this.timer);
        this.timer = null;
        if (!vars.vars[VARIABLE]) {
            // nothing worth storing yet: every file is exactly what the
            // blocks generate, so do not add a variable to the project
            if (!hasContent) {return; }
            vars.addVar(VARIABLE, json);
            vars.vars[VARIABLE].isHidden = true;
        } else if (vars.vars[VARIABLE].value === json) {
            return;
        } else {
            vars.vars[VARIABLE].value = json;
            vars.vars[VARIABLE].isHidden = true;
        }
        if (this.lastSaved !== null && this.lastSaved !== json) {
            // the project now differs from what was last stored
            ide.scene.hasUnsavedEdits = true;
            ide.controlBar.updateLabel();
        }
        this.lastSaved = json;
    };

    Project.prototype.flush = function () {
        if (this.timer) {this.save(); }
    };

    // --- loading -----------------------------------------------------------

    Project.prototype.stored = function () {
        var variable = this.variables().vars[VARIABLE],
            data;
        if (!variable || typeof variable.value !== 'string') {return null; }
        try {
            data = JSON.parse(variable.value);
        } catch (err) {
            return null;
        }
        return data && Array.isArray(data.files) ? data : null;
    };

    Project.prototype.restore = function () {
        // called at start-up and whenever another project was opened
        var app = this.app,
            data = this.stored(),
            sprites;
        this.restoring = true;
        try {
            app.clearFiles();
            if (data) {
                sprites = app.ide.sprites.asArray().map(s => s.name)
                    .concat([app.ide.stage.name]);
                data.files.forEach(entry => {
                    var linked = entry.sprite && sprites.includes(entry.sprite),
                        file;
                    if (typeof entry.name !== 'string' ||
                            typeof entry.text !== 'string') {
                        return;
                    }
                    if (entry.sprite && !linked) {
                        return; // its sprite is gone
                    }
                    file = app.addFile(entry.name, entry.text, {
                        sprite: linked ? entry.sprite : null,
                        quiet: true
                    });
                    if (linked) {
                        file.canonical = entry.canonical || null;
                        file.declared = app.sync ?
                            app.sync.declaredIn(entry.text) : {};
                        file.emitted = Object.assign({}, file.declared);
                    }
                });
                this.lastSaved = this.variables().vars[VARIABLE].value;
            } else {
                this.lastSaved = null;
            }
            app.emit('files-restored');
            if (data && data.active && app.file(data.active) &&
                    !app.file(data.active).sprite) {
                app.activate(data.active);
            }
        } finally {
            this.restoring = false;
        }
    };

    // --- .py files from outside ---------------------------------------------

    Project.prototype.isTextFile = function (name) {
        return !!SnapText.languageForFile(name || '');
    };

    Project.prototype.catchDrops = function () {
        // Snap! handles files dropped anywhere on the page and would
        // import a .py file as a text variable; hand those to the editor
        var project = this,
            ide = this.app.ide,
            droppedText = ide.droppedText,
            droppedBinary = ide.droppedBinary;
        ide.droppedText = function (aString, name, fileType) {
            if (project.isTextFile(name) && !/^\s*</.test(aString)) {
                project.app.importFiles([{name: name, text: aString}]);
                return;
            }
            return droppedText.call(this, aString, name, fileType);
        };
        // ... and where the system does not report .py as a text type,
        // Snap! treats the file as binary
        ide.droppedBinary = function (anArrayBuffer, name) {
            if (project.isTextFile(name)) {
                project.app.importFiles([{
                    name: name,
                    text: new TextDecoder('utf-8').decode(anArrayBuffer)
                }]);
                return;
            }
            return droppedBinary.call(this, anArrayBuffer, name);
        };
    };

    Project.prototype.openFromURL = function () {
        // python.html?py=<url of a .py file>
        var url = new URLSearchParams(location.search).get('py'),
            name;
        if (!url) {return; }
        name = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop()) ||
            'main.py';
        fetch(url).then(response => {
            if (!response.ok) {throw new Error(response.statusText); }
            return response.text();
        }).then(
            text => this.app.importFiles([{name: name, text: text}]),
            err => this.app.setStatus('Could not open ' + url + ': ' +
                err.message)
        );
    };

    SnapPython.Project = Project;
}());
