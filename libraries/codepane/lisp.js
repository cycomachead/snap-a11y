/*

    lisp.js

    Snap!'s own Lisp notation as a language of the code pane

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
    An example - and a test - of what it takes to bring another language
    to the code pane (docs/python/EXTENSION-API.md): this whole file.

    Snap! can write any script in a Lisp-like notation and read it back
    (docs/Syntax.md: block.toLisp(), Process.parseCode / assemble). Here
    that notation is registered with CodePane.languages, and the pane does
    the rest: documents per sprite, live text next to the blocks, typing
    that becomes blocks, a console, Run and Stop.

        ((receiveGo)
            (forever (move 10) (bounce)))

    One top-level form is one script. Snap!'s reader is forgiving (it has
    no error messages to give), so the only error reported here is
    parentheses that do not match.

    It is not loaded by default. To try it:

        SnapPython.loadFile('../codepane/lisp.js')

    prerequisites:
    --------------
    needs languages.js, pane.js, project.js

*/

/*global CodePane, Process, Context, BlockMorph, CommentMorph, Point,
invoke*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var lisp;

    if (CodePane.languages.get && CodePane.languages.get('lisp')) {return; }

    lisp = {
        id: 'lisp',
        name: 'Snap! Lisp',
        fileExtensions: ['.lisp'],
        editorLanguage: 'scheme',
        hasGlobalScope: false, // scripts only: no document for the project
        prompt: '> ',
        continuationPrompt: '  '
    };

    // blocks -> text /////////////////////////////////////////////////////

    lisp.scriptsOf = function (target) {
        return target.scripts.sortedElements().filter(morph =>
            morph instanceof BlockMorph);
    };

    lisp.generate = function (target) {
        var text = '',
            map = [],
            items = [];
        if (!target) {return {text: '', map: [], items: []}; }
        this.scriptsOf(target).forEach(top => {
            var code = top.toLisp(),
                from;
            if (text) {text += '\n'; }
            from = text.length;
            text += code + '\n';
            map.push({block: top, from: from, to: from + code.length});
            items.push({kind: 'script', block: top, from: from,
                to: from + code.length});
        });
        return {text: text, map: map, items: items};
    };

    // text -> blocks /////////////////////////////////////////////////////

    lisp.forms = function (text) {
        // split the text into its top-level forms; answers
        // {forms: [text], error: {line, message} | null}
        var forms = [],
            depth = 0,
            start = -1,
            inString = false,
            line = 1,
            i, c;
        for (i = 0; i < text.length; i += 1) {
            c = text[i];
            if (c === '\n') {line += 1; }
            if (inString) {
                if (c === '\\') {
                    i += 1;
                } else if (c === '"') {
                    inString = false;
                }
            } else if (c === '"') {
                inString = true;
            } else if (c === '(') {
                if (depth === 0) {start = i; }
                depth += 1;
            } else if (c === ')') {
                depth -= 1;
                if (depth < 0) {
                    return {forms: forms, error: {line: line,
                        message: 'a ) without its ('}};
                }
                if (depth === 0) {
                    forms.push(text.slice(start, i + 1));
                }
            }
        }
        if (depth > 0 || inString) {
            return {forms: forms, error: {line: line, message: inString ?
                'a text is not closed' : 'a ( is not closed'}};
        }
        return {forms: forms, error: null};
    };

    lisp.blockFor = function (form, target) {
        // one form -> the top block of a script, or null
        var process = new Process(),
            result;
        process.receiver = target;
        process.context = new Context(null, null, null, target);
        process.homeContext = process.context;
        result = process.assemble(process.parseCode(form));
        return result instanceof Context &&
            result.expression instanceof BlockMorph ? result.expression :
                null;
    };

    lisp.parse = function (text, target) {
        var read = this.forms(text),
            blocks = [],
            errors = [];
        if (read.error) {
            errors.push(read.error);
        } else if (target) {
            read.forms.forEach(form => {
                var block;
                try {
                    block = this.blockFor(form, target);
                } catch (err) {
                    block = null;
                }
                if (block) {
                    blocks.push(block);
                } else {
                    errors.push({
                        line: text.slice(0, text.indexOf(form))
                            .split('\n').length,
                        message: 'this is not a script'
                    });
                }
            });
        }
        if (errors.length) {
            return Promise.resolve({
                ok: false,
                errors: errors.map(error => Object.assign(
                    {column: 1, severity: 'error'},
                    error
                )),
                status: errors[0].message
            });
        }
        return Promise.resolve({
            ok: true,
            errors: [],
            apply: () => this.apply(blocks, target)
        });
    };

    lisp.apply = function (blocks, target) {
        // scripts that say the same stay; the others are replaced in
        // place, new ones go below, the rest goes
        var scripts = target.scripts,
            old = this.scriptsOf(target),
            keep = new Set(),
            bottom = old.reduce((y, top) =>
                Math.max(y, top.fullBounds().bottom()), scripts.top());
        blocks.forEach((block, i) => {
            var code = block.toLisp(),
                same = old.find(top => !keep.has(top) &&
                    top.toLisp() === code),
                place;
            if (same) {
                keep.add(same);
                return;
            }
            place = old.find((top, j) => j >= i && !keep.has(top) &&
                !blocks.some(other => other.toLisp() === top.toLisp()));
            if (place) {
                block.setPosition(place.position());
                keep.add(place);
                place.destroy();
            } else {
                block.setPosition(new Point(scripts.left() + 20,
                    bottom + 20));
                bottom = block.position().y + block.stackHeight();
            }
            scripts.add(block);
            block.fixBlockColor(null, true);
            keep.add(block);
        });
        this.scriptsOf(target).forEach(top => {
            if (!keep.has(top)) {
                top.destroy();
            }
        });
        scripts.children.forEach(morph => {
            if (morph instanceof CommentMorph && morph.block) {
                morph.align(morph.block);
            }
        });
        scripts.adjustBounds();
        scripts.changed();
    };

    // running ////////////////////////////////////////////////////////////

    lisp.run = function (ide) {
        // the blocks are the program: the green flag
        ide.runScripts();
        return Promise.resolve(true);
    };

    lisp.stop = function (ide) {
        ide.stopAllScripts();
        return Promise.resolve();
    };

    lisp.isRunning = function () {
        return false;
    };

    lisp.evaluate = function (source, ide, echo) {
        // the console: evaluate one form on the current sprite
        var pane = CodePane.pane,
            read = this.forms(source),
            target = CodePane.project.targetFor(pane.activeId) ||
                ide.currentSprite,
            block, value;
        if (read.error && /not closed/.test(read.error.message)) {
            return Promise.resolve({incomplete: true});
        }
        echo();
        try {
            if (read.error || read.forms.length !== 1) {
                throw new Error(read.error ? read.error.message :
                    'one form at a time');
            }
            block = this.blockFor(read.forms[0], target);
            if (!block) {
                throw new Error('this is not a script');
            }
            value = invoke(block, null, target, 5000,
                'this takes too long for the console');
            if (value !== undefined && value !== null && value !== '') {
                pane.println(String(value), 'result');
            }
        } catch (err) {
            pane.println(String(err && err.message || err), 'err');
        }
        return Promise.resolve({});
    };

    CodePane.languages.register(lisp);
    CodePane.lisp = lisp;
}());
