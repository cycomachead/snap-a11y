/*

    trust.js

    Python that comes with a project asks before it runs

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


    Blocks are confined: a Snap! project cannot reach beyond the page's
    stage, and Snap! only lets a project use JavaScript once the user has
    switched "JavaScript extensions" on. Python is not confined - "import
    js" is the page itself - so a project must not be able to bring Python
    along and have it run just like that: opened from a file, from the
    cloud, or by a link that somebody sent.

    The rule: the Python of a project runs if the project is the user's
    own - it was made in this page (init.js keeps track of that) or it is
    one of the examples that come with the extension. Any other project
    asks, once, the first time its Python is about to run - whichever way:
    a block, the green flag, the Run button, the prompt of the console.
    "Yes" makes the project the user's own. After a "No" nothing of it
    runs, and nothing asks again until the user tries once more.

    Blocks, sprites and scripts that are imported into a project make it
    ask again. A Python file that the user opens in the pane does not: it
    is Python for everyone to see, and it does not run until they run it.

    Wherever JavaScript may run - the user has switched Snap!'s "JavaScript
    extensions" on - Python may, too.

        SnapPython.trust.isTrusted()    may Python run, without asking?
        SnapPython.trust.ensure(anew)   a promise for true or false; asks
        SnapPython.trust.allow(ide)     the open project is the user's own
        SnapPython.trust.revoke(ide)    ... is not

    prerequisites:
    --------------
    needs init.js

*/

/*global SnapPython, CodePane, DialogBoxMorph, IDE_Morph, Process, world,
localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var trust = SnapPython.trust;

    if (trust.ensure) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    trust.refused = new WeakSet();  // the scenes the user said "No" for
    trust.asking = null;            // {scene, promise} while the dialog is up
    trust.dialog = null;            // the dialog, while it is up
    trust.patience = 700;           // ms before a "Yes" counts

    trust.ide = function () {
        // (Snap!'s scripts can call the extension's blocks before the
        // extension has found the IDE: look for it)
        return SnapPython.ide || (typeof world !== 'undefined' && world ?
            world.children.find(morph => morph instanceof IDE_Morph) :
            null) || null;
    };

    trust.scene = function () {
        var ide = this.ide();
        return ide && ide.scene ? ide.scene : null;
    };

    trust.isTrusted = function () {
        // May the Python of the project that is open run, without
        // asking? (Not if it cannot be told which project that is.)
        var scene = this.scene();
        return (!!scene && this.own.has(scene)) ||
            (typeof Process !== 'undefined' && !!Process.prototype.enableJS);
    };

    trust.allow = function (ide) {
        // the project that is open - all of its scenes - is the user's own
        ide = ide || this.ide();
        if (!ide || !ide.scenes) {return; }
        ide.scenes.asArray().forEach(scene => {
            this.own.add(scene);
            this.refused.delete(scene);
        });
    };

    trust.revoke = function (ide) {
        ide = ide || this.ide();
        if (!ide || !ide.scenes) {return; }
        ide.scenes.asArray().forEach(scene => this.own.delete(scene));
    };

    trust.again = function () {
        // the user is trying anew: an earlier "No" does not stand
        var scene = this.scene();
        if (scene) {this.refused.delete(scene); }
    };

    trust.question = function () {
        return tr('This project comes with Python code.') + '\n\n' +
            tr('Python is not confined the way blocks are: it can do ' +
                'everything this page can.') + '\n\n' +
            tr('Let it run only if you trust where the project comes from.');
    };

    trust.refusal = function () {
        return tr('Python was not allowed to run in this project');
    };

    trust.ask = function () {
        // one of Snap!'s dialogs, Yes or No; answers a promise for true
        // or false (false, too, if the dialog goes away any other way)
        var ide = this.ide(),
            world = ide ? ide.world() : null;
        return new Promise(resolve => {
            var dialog,
                answered = false,
                answer = yes => {
                    if (!answered) {
                        answered = true;
                        resolve(yes);
                    }
                };
            if (!world) {return resolve(false); }
            dialog = new DialogBoxMorph(null, () => answer(true));
            dialog.key = 'python-trust';
            // A "Yes" counts only once the question has been there long
            // enough to be seen. A click or an Enter that was on its way
            // to something else must not answer it - and a project can
            // make one come: a game on the stage that is played with
            // quick clicks, and then needs Python.
            dialog.acceptFrom = Date.now() + this.patience;
            dialog.accept = function () {
                if (Date.now() < this.acceptFrom) {return; }
                DialogBoxMorph.prototype.accept.call(this);
            };
            dialog.destroy = function () {
                DialogBoxMorph.prototype.destroy.call(this);
                answer(false);
            };
            dialog.askYesNo(tr('Run Python?'), this.question(), world);
            this.dialog = dialog;
        });
    };

    trust.ensure = function (anew) {
        // May the Python of the project that is open run? Answers a
        // promise for true or false. Asks if need be - once, however
        // many scripts are waiting for the answer; and not again after a
        // "No", unless the user is trying anew (the green flag, Run, the
        // prompt, a click on a script).
        var scene = this.scene(),
            pane = window.CodePane ? window.CodePane.pane : null;
        if (this.isTrusted()) {return Promise.resolve(true); }
        if (!scene) {return Promise.resolve(false); }
        if (this.asking && this.asking.scene === scene) {
            return this.asking.promise;
        }
        if (anew) {this.refused.delete(scene); }
        if (this.refused.has(scene)) {return Promise.resolve(false); }
        this.asking = {scene: scene};
        this.asking.promise = this.ask().then(yes => {
            var ide = this.ide();
            this.asking = null;
            this.dialog = null;
            if (yes) {
                this.own.add(scene);
                if (ide && ide.scenes.asArray().includes(scene)) {
                    this.allow(ide); // the project, with all its scenes
                }
            } else {
                this.refused.add(scene);
                if (pane && pane.built) {
                    pane.setStatus(this.refusal(), 'info');
                    pane.announce(this.refusal(), true);
                }
            }
            // (it is the project that is open *now* whose Python is
            // about to run)
            return yes && this.isTrusted();
        });
        return this.asking.promise;
    };
}());
