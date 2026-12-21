/*

    languages.js

    a registry of text languages that can be shown side by side with blocks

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
    The code pane itself knows nothing about Python. It talks to whichever
    language is current through the interface below, so that other text
    languages (JavaScript, Lua, Ruby, ...) can be plugged in later.

        CodePane.languages.register({
            id: 'python',               // unique key
            name: 'Python',             // shown to the user
            fileExtensions: ['.py'],    // for opening / exporting files
            editorLanguage: 'python',   // syntax-colouring id of the editor

            // all of the following are optional -----------------------------

            // blocks -> text. `target` is a sprite, the stage, or null for
            // the project's global scope. Answers {text, map} where map is a
            // list of {from, to, block} character ranges (may be empty)
            generate: function (target, ide) {...},

            // text -> blocks. Answers a promise for
            // {ok, errors: [{line, column, endLine, endColumn, message}],
            //  apply: function () {...}}; apply() changes the blocks
            parse: function (text, target, ide) {...},

            // running. Answers a promise that settles when the run ends
            run: function (ide) {...},
            stop: function (ide) {...},
            isRunning: function () {...},

            // interactive console: run what was entered at the prompt.
            // Answers a promise for {incomplete: true} if the statement
            // needs more lines (nothing is run then), else for {} once it
            // has run. echo() - to be called just before anything is run
            // or reported - shows the input in the log; output goes to
            // CodePane.pane.print(). (The input line is this interactive
            // mode and nothing else: a program that asks its user for
            // something does not get to use it.)
            evaluate: function (source, ide, echo) {...},
            prompt: '>>> ',
            continuationPrompt: '... ',
            promptLabel: 'Python prompt (interactive mode)', // optional:
            consoleTitle: 'Console - interactive Python',    // their names

            // called once when the pane is first shown with this language,
            // e.g. to start loading a runtime in the background
            activate: function (ide) {...}
        });

    A language that only implements `generate` gives a read-only code view;
    one without `run` has no run / stop buttons, and so on - the pane adapts
    to what is there.

*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        languages;

    if (CodePane.languages) {return; } // loaded twice

    languages = CodePane.languages = {
        all: new Map(),
        currentId: null,
        listeners: []
    };

    languages.register = function (language) {
        if (!language || !language.id || !language.name) {
            throw new Error('a language needs an id and a name');
        }
        language.fileExtensions = language.fileExtensions || [];
        this.all.set(language.id, language);
        if (!this.currentId) {
            this.currentId = language.id;
        }
        this.changed('register', language);
        return language;
    };

    languages.unregister = function (id) {
        var language = this.all.get(id);
        this.all.delete(id);
        if (this.currentId === id) {
            this.currentId = this.all.size ?
                this.all.keys().next().value : null;
        }
        this.changed('unregister', language);
    };

    languages.get = function (id) {
        return this.all.get(id) || null;
    };

    languages.list = function () {
        return Array.from(this.all.values());
    };

    languages.current = function () {
        return this.currentId ? this.all.get(this.currentId) || null : null;
    };

    languages.setCurrent = function (id) {
        if (!this.all.has(id)) {
            throw new Error('unknown language: ' + id);
        }
        if (this.currentId === id) {return; }
        this.currentId = id;
        this.changed('current', this.current());
    };

    languages.forFileName = function (name) {
        // answer the language that claims the file's extension, or null
        var lower = String(name || '').toLowerCase();
        return this.list().find(language =>
            language.fileExtensions.some(ext => lower.endsWith(ext))
        ) || null;
    };

    languages.supports = function (feature, language) {
        // answer true if the (current) language implements the feature
        language = language || this.current();
        return !!language && typeof language[feature] === 'function';
    };

    languages.onChange = function (callback) {
        this.listeners.push(callback);
    };

    languages.changed = function (what, language) {
        this.listeners.forEach(callback => callback(what, language));
    };
}());
