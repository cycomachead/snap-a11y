/*

    library.js

    the Python blocks: code that has no block of its own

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
    Classes, imports, try / except, decorators, dictionaries ... Python has
    plenty that Snap! has no block for. Such code is kept, verbatim, in four
    custom blocks of the library libraries/python.xml (palette category
    "Python"):

        python <code>           a command: run the statements
        python value <code>     a reporter: the value of the expression
        print <values...>       write to the pane's console
        input <prompt>          ask, and report the answer

    In the text they are simply the code they hold (print(...) and
    input(...) are themselves). In Snap!'s evaluator they call the
    extension primitives defined here, which run the code with CPython:

        py_exec(code)   py_eval(code)   py_print(values)

    (input is made of blocks: ask, and report the answer.) The code sees
    the variables of the script it sits in: reading a name looks at the
    script's variables and the global ones first, assigning to a name that
    is one of them sets that Snap! variable. Anything else the code binds
    (import math, class Dog, x = {}) lives in Python's own namespace, where
    the next "python" block finds it.

    prerequisites:
    --------------
    needs blockmap.js, runtime.js, scheduler.js, bridge.js, extensions.js

*/

/*global SnapPython, SnapExtensions, CodePane, Process, List, Context,
SpriteMorph, XML_Element, isNil, localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var scheduler = SnapPython.scheduler,
        bridge = SnapPython.bridge,
        library;

    if (SnapPython.library) {return; } // loaded twice

    function esc(text) {
        return XML_Element.prototype.escape(String(text));
    }

    library = SnapPython.library = {
        category: 'Python',
        file: '../python.xml', // relative to libraries/python/
        // the blocks, by role: the spec the serializer knows them by
        specs: {
            exec: 'python %code',
            eval: 'python value %code',
            print: 'print %mult%s',
            input: 'input %s'
        },
        xml: null // the library file, once fetched
    };

    // recognizing the blocks /////////////////////////////////////////////

    library.roleOf = function (definition) {
        // answer 'exec' | 'eval' | 'print' | 'input' if the custom block
        // definition is one of the library's, else null
        var spec;
        if (!definition || !definition.isGlobal || !definition.blockSpec) {
            return null;
        }
        if (definition.pythonRole !== undefined) {
            return definition.pythonRole;
        }
        spec = definition.blockSpec();
        definition.pythonRole = Object.keys(this.specs).find(role =>
            this.specs[role] === spec) || null;
        if (definition.pythonRole && definition.category !== this.category &&
                !this.hasLibraryBody(definition, definition.pythonRole)) {
            definition.pythonRole = null; // somebody else's "print %s"
        }
        return definition.pythonRole;
    };

    library.hasLibraryBody = function (definition, role) {
        // is the block defined the way the library defines it? (A project
        // that lost its "Python" palette category on the way - saved by
        // something that does not keep categories - still has the blocks.)
        var top = definition.body ? definition.body.expression : null,
            call = top && top.selector === 'doReport' ?
                top.inputs()[0] : top,
            name;
        if (!top) {return false; }
        if (role === 'input') {
            return top.selector === 'doAsk';
        }
        if (!call || !/ApplyExtension$/.test(call.selector || '')) {
            return false;
        }
        name = call.inputs()[0];
        name = name && name.evaluate ? String(name.evaluate()) : '';
        return name.indexOf('py_' + role + '(') === 0;
    };

    library.isLibraryDefinition = function (definition) {
        return this.roleOf(definition) !== null;
    };

    library.isStatementOnly = function (block) {
        // "python <code>" may hold several statements: not a lambda body
        return this.roleOf(block.definition) === 'exec';
    };

    library.isPresent = function (ide) {
        return ide.stage.globalBlocks.some(definition =>
            this.roleOf(definition) === 'exec');
    };

    // writing the blocks (for parse.js) //////////////////////////////////

    library.block = function (role, inputs, markAttr, comment) {
        return '<custom-block s="' + esc(this.specs[role]) + '"' +
            (markAttr || '') + '>' + inputs.join('') + (comment || '') +
            '</custom-block>';
    };

    library.codeBlock = function (code, markAttr, comment) {
        return this.block('exec', ['<l>' + esc(code) + '</l>'], markAttr,
            comment);
    };

    library.valueBlock = function (code, markAttr) {
        return this.block('eval', ['<l>' + esc(code) + '</l>'], markAttr);
    };

    library.printBlock = function (inputsXML, markAttr, comment) {
        return this.block('print', [inputsXML], markAttr, comment);
    };

    library.inputBlock = function (promptXML, markAttr) {
        return this.block('input', [promptXML], markAttr);
    };

    // reading the blocks (for generate.js) ///////////////////////////////

    library.codeOf = function (block) {
        var slot = block.inputs()[0];
        if (slot && slot.contents && slot.contents().text !== undefined) {
            return String(slot.contents().text);
        }
        return null; // a reporter was dropped onto the code slot
    };

    library.statement = function (block, ctx, generator) {
        // write the lines of a "python <code>" command; answers true if it
        // did (generate.js then writes nothing else for the block)
        var code;
        if (this.roleOf(block.definition) !== 'exec') {return false; }
        code = this.codeOf(block);
        if (code === null) {return false; }
        (code === '' ? ['pass'] : code.split('\n')).forEach(line =>
            generator.line(ctx.indent, line));
        return true;
    };

    library.generate = function (block, ctx, generator) {
        // answer the code record for a library block written as an
        // expression / call, or null if the block is none of ours
        var tools = SnapPython.generatorTools,
            role = this.roleOf(block.definition),
            code,
            args;
        if (!role) {return null; }
        if (role === 'eval') {
            code = this.codeOf(block);
            if (code === null || /\n/.test(code)) {
                return null; // py_eval(<computed>) - a plain call
            }
            // the code is an expression of unknown shape: unless it is
            // plainly one operand (a name, a call, a literal in brackets)
            // it binds as loosely as anything can, and gets parentheses
            // wherever that matters
            return tools.withPrec(
                tools.code(code),
                this.isOperand(code) ? SnapPython.blockmap.prec.atom :
                    SnapPython.blockmap.prec.lambda
            );
        }
        if (role === 'exec') {
            code = this.codeOf(block);
            if (code === null || /\n/.test(code) ||
                    !this.isExpressionStatement(code)) {
                return null;
            }
            return tools.code(code);
        }
        args = generator.arguments(block, ctx);
        return tools.cat(role, '(', tools.joined(args, ', '), ')');
    };

    library.isOperand = function (code) {
        // is the expression a single operand: names, calls, subscripts,
        // literals - nothing that an operator next to it could tear apart?
        var depth = 0,
            quote = null,
            i, c;
        for (i = 0; i < code.length; i += 1) {
            c = code[i];
            if (quote) {
                if (c === '\\') {
                    i += 1;
                } else if (code.startsWith(quote, i)) {
                    i += quote.length - 1;
                    quote = null;
                }
            } else if (c === '"' || c === "'") {
                quote = code.startsWith(c + c + c, i) ? c + c + c : c;
                i += quote.length - 1;
            } else if ('([{'.includes(c)) {
                depth += 1;
            } else if (')]}'.includes(c)) {
                depth -= 1;
            } else if (depth === 0 && !/[\w.]/.test(c)) {
                return false;
            }
        }
        return depth === 0 && !quote &&
            !/^(lambda|not|await|yield)\b/.test(code);
    };

    library.isExpressionStatement = function (code) {
        // can this one-line statement stand inside a lambda? Only calls
        return /^[\w.]+\(.*\)$/.test(code.trim()) &&
            !/^(print|del|raise|return|import|from|assert|global)\b/
                .test(code.trim());
    };

    // loading the library ////////////////////////////////////////////////

    library.fetch = function () {
        if (this.xml) {return Promise.resolve(this.xml); }
        if (!this.fetching) {
            this.fetching = fetch(
                SnapPython.url(this.file) + '?v=' + SnapPython.version
            ).then(response => {
                if (!response.ok) {
                    throw new Error('cannot load the Python blocks library');
                }
                return response.text();
            }).then(text => {
                this.xml = text;
                return text;
            });
        }
        return this.fetching;
    };

    library.install = function (ide) {
        // add the Python blocks to the project, quietly, unless it has them
        var blocks;
        ide = ide || SnapPython.ide;
        if (!this.xml || !ide || this.isPresent(ide)) {return false; }
        blocks = ide.serializer.loadBlocks(this.xml, ide.stage);
        blocks.global.forEach(definition => {
            definition.receiver = ide.stage;
            ide.stage.globalBlocks.push(definition);
            ide.stage.replaceDoubleDefinitionsFor(definition);
        });
        if (blocks.data) {
            ide.globalVariables.merge(blocks.data);
        }
        ide.flushBlocksCache('variables');
        ide.flushPaletteCache();
        ide.createCategories();
        ide.refreshEmptyCategories();
        ide.createPaletteHandle();
        ide.categories.fixLayout();
        ide.fixLayout();
        return true;
    };

    library.ensure = function (ide) {
        // answer a promise that settles when the project has the blocks
        return this.fetch().then(() => this.install(ide));
    };

    // running code from a block //////////////////////////////////////////

    library.scopeFor = function (proc) {
        // what the code of a block may see of Snap!: the variables visible
        // from the script the block sits in - script variables, parameters
        // and global variables - under the identifiers they have in the
        // text. (The sprite's own variables are my.<name>, as everywhere.)
        var map = SnapPython.blockmap,
            ide = SnapPython.ide,
            globals = ide.globalVariables,
            caller = Symbol.for('caller'),
            holder = proc.context.variables.silentFind(caller),
            // the block's own definition body only knows its input; the
            // script that uses the block is where it was called from
            frame = holder && holder.vars[caller].value ?
                holder.vars[caller].value.variables :
                proc.context.variables,
            entries = new Map(),
            add = (id, where, name) => {
                if (!entries.has(id)) {
                    entries.set(id, {frame: where, name: name});
                }
            },
            names;
        while (frame) {
            if (frame === globals) {
                names = Object.keys(frame.vars).filter(name =>
                    !frame.vars[name].isHidden);
                map.uniqueIdentifiers(
                    names,
                    new Set(map.definitionNames(ide, null).values())
                ).forEach((id, name) => add(id, globals, name));
            } else if (!(frame.owner && frame.owner.variables === frame)) {
                Object.keys(frame.vars).forEach(name => add(
                    map.identifier(name, false, map.syntaxNames()),
                    frame,
                    name
                ));
            }
            frame = frame.parentFrame;
        }
        return {
            names: () => Array.from(entries.keys()),
            get: id => {
                var entry = entries.get(id);
                return bridge.toPython(entry.frame.vars[entry.name].value);
            },
            set: (id, value) => {
                var entry = entries.get(id);
                entry.frame.vars[entry.name].value = bridge.toSnap(value);
            },
            // a list that Python changed in place: the Snap! list - the
            // very one, wherever else it is held - gets the new items
            update: (id, value) => {
                var entry = entries.get(id),
                    variable = entry.frame.vars[entry.name],
                    items = bridge.toSnap(value);
                if (variable.value instanceof List && items instanceof List) {
                    variable.value.becomeArray();
                    variable.value.contents = items.itemsArray();
                    variable.value.changed();
                } else {
                    variable.value = items;
                }
            }
        };
    };

    library.start = function (proc, kind, code) {
        // start running code for a Snap! process; answers the state object
        // the primitive polls
        var state = {done: false, value: undefined, error: null},
            receiver = proc.blockReceiver(),
            begin = () => {
                var python = scheduler.python,
                    scope = this.scopeFor(proc);
                SnapPython.runtime.syncFiles();
                scheduler.spawn(
                    python.run_block,
                    [kind, String(code), scope, state],
                    receiver,
                    {onEnd: () => {state.done = true; }}
                );
            };
        SnapPython.runtime.load().then(() =>
            SnapPython.runtime.ensurePackages([String(code)])
        ).then(begin, err => {
            state.error = String(err && err.message || err);
            state.done = true;
        });
        return state;
    };

    function primitive(kind) {
        // a Snap! extension primitive that runs Python and waits for it
        return function (code, proc) {
            var state;
            if (!(proc instanceof Process)) {
                proc = code; // called without an input
                code = '';
            }
            state = proc.context.accumulator;
            if (!state) {
                proc.context.accumulator = library.start(proc, kind, code);
            } else if (state.done) {
                if (state.error) {
                    throw new Error(state.error);
                }
                return kind === 'eval' ? bridge.toSnap(state.value) : null;
            }
            proc.pushContext('doYield');
            proc.pushContext();
        };
    }

    SnapExtensions.primitives.set('py_exec(code)', primitive('exec'));
    SnapExtensions.primitives.set('py_eval(code)', primitive('eval'));

    SnapExtensions.primitives.set('py_print(values)', function (values, proc) {
        var parts = values instanceof List ? values.itemsArray() : [values],
            text = parts.map(each => library.printable(each)).join(' ');
        if (CodePane.pane.element) {
            SnapPython.runtime.flush();
            CodePane.pane.print(text + '\n', 'out');
        }
        return proc && null;
    });

    library.printable = function (value) {
        // a Snap! value the way Python's print() would show it
        if (isNil(value)) {return ''; }
        if (value === true) {return 'True'; }
        if (value === false) {return 'False'; }
        if (value instanceof List) {
            // (what was typed into a slot is a text for Snap!, also when
            // it is a number: 3 is shown as Python shows the number)
            return '[' + value.itemsArray().map(each =>
                (typeof each === 'string' && (each.trim() === '' ||
                        isNaN(+each)) ?
                    "'" + each.replace(/\\/g, '\\\\').replace(/'/g, "\\'") +
                        "'"
                    : this.printable(each))).join(', ') + ']';
        }
        if (value instanceof Context) {
            return '<function>';
        }
        if (value instanceof SpriteMorph) {
            return "Sprite('" + value.name + "')";
        }
        return String(value);
    };

    // a palette button to bring the pane back
    if (!SnapExtensions.buttons.palette.some(each =>
            each.category === library.category)) {
        SnapExtensions.buttons.palette.push({
            category: library.category,
            label: typeof localize === 'function' ?
                localize('Python code pane') : 'Python code pane',
            hint: 'show or hide this project as Python code',
            action: function () {
                SnapPython.toggle();
            },
            hideable: false
        });
    }
}());
