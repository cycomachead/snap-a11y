/*

    examples.js

    The example projects that come with the Python extension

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


    Every example is an ordinary Snap! project file in examples/, built
    from the readable sources in examples/src/ by a script that types
    them into the pane (tests/tools/examples-build.js, "npm run
    examples:build" in tests/): the blocks in a file are what the pane
    makes of the text. examples/index.json lists them.

        SnapPython.examples.load()      a promise for the list
        SnapPython.examples.list()      [{id, name, hint}], once loaded
        SnapPython.examples.open(id)    a promise: true once it is open

    An example is opened by its id, and only by an id that the list has:
    nothing that is typed or linked decides where a project comes from.
    python.html?example=<id> opens one when the page loads.

    prerequisites:
    --------------
    needs init.js and ../codepane/pane.js

*/

/*global SnapPython, CodePane, localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var examples;

    if (SnapPython.examples) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    examples = SnapPython.examples = {
        index: [],          // [{id, name, hint, file}]
        loaded: null        // the promise for the index
    };

    examples.url = function (file) {
        return SnapPython.url('examples/' + file) + '?v=' + SnapPython.version;
    };

    examples.load = function () {
        // answer a promise for the list (an empty one if there is none)
        if (!this.loaded) {
            this.loaded = fetch(this.url('index.json')).then(response =>
                (response.ok ? response.json() : [])
            ).then(list => {
                this.index = (list instanceof Array ? list : []).filter(
                    each => each && /^[a-z0-9-]+$/.test(each.id || '') &&
                        each.file === each.id + '.xml' &&
                        typeof each.name === 'string'
                );
                return this.list();
            }).catch(() => this.list());
        }
        return this.loaded;
    };

    examples.list = function () {
        return this.index.map(each => ({
            id: each.id,
            name: each.name,
            hint: each.hint || null
        }));
    };

    examples.open = function (id) {
        // Open the example in place of the current project - after
        // Snap!'s own question if that one has changes that are not
        // saved. Answers a promise for true once it is open (it stays
        // pending if the user keeps the project), false if it cannot be.
        var ide = SnapPython.ide;
        return this.load().then(() => {
            var entry = this.index.find(each => each.id === id);
            if (!entry || !ide) {
                throw new Error(tr('There is no such example') + ': ' + id);
            }
            return fetch(this.url(entry.file)).then(response => {
                if (!response.ok) {
                    throw new Error(tr('The example could not be loaded') +
                        ': ' + entry.name);
                }
                return response.text();
            });
        }).then(xml => new Promise(resolve => {
            ide.backup(() => ide.openProjectString(xml, () => {
                this.opened(ide, id);
                resolve(true);
            }));
        })).catch(err => {
            var message = String(err && err.message || err);
            CodePane.pane.setStatus(message, 'error');
            CodePane.pane.announce(message, true);
            return false;
        });
    };

    examples.opened = function (ide, id) {
        // The examples are files of this site, like the extension
        // itself: their Python does not ask before it runs (trust.js).
        this.current = id;
        if (SnapPython.trust) {
            SnapPython.trust.allow(ide);
        }
    };

    // the language tells the pane (its File menu lists them)

    SnapPython.language.examples = () => examples.list();
    SnapPython.language.openExample = id => examples.open(id);

    examples.load().then(() => {
        // python.html?example=<id>
        var wanted = SnapPython.config.example;
        if (wanted) {
            SnapPython.ready.then(() => examples.open(wanted));
        }
    });
}());
