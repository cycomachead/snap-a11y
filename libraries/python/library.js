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

        python <code> with <name> = <value> ...
                                a command: run the statements
        python value <code> with <name> = <value> ...
                                a reporter: the value of the expression
        print <values...>       write to the pane's console
        input <prompt>          ask on the stage, and report the answer

    In the text they are simply the code they hold (print(...) and
    input(...) are themselves). In Snap!'s evaluator they call the
    extension primitives defined here, which run the code with CPython:

        py_exec(code, with)   py_eval(code, with)   py_print(values)
        py_input(prompt)

    Questions. Python's input() and Snap!'s "ask" block are one thing
    (DECISIONS.md, D16): py_input puts the question up on the stage with
    Snap!'s own Process.prototype.doAsk and reports the answer - also for
    Python when it runs the text (bridge.js, host.ask). The one thing it
    adds: input() without a prompt still asks (an "ask" block without a
    question does not).

    Two environments. The code runs in Python's namespace. It does NOT
    see the variables of the script it sits in, and it cannot set one:
    Python's variables and Snap!'s are two sets (docs/python/DECISIONS.md,
    D15). What the code is to know is handed to it - the "with" inputs, a
    name and a value each, evaluated by Snap! - and what Snap! is to know
    of the outcome it reads back: set n to (python value <n>). Anything
    the code binds (import math, class Dog, x = {}) lives in Python's
    namespace, where the next "python" block finds it.

    parse.js writes the "with" inputs and the reading back for the
    variables a piece of kept code uses; generate.js leaves out exactly
    those. So the text stays the code, and the blocks show every crossing.

    prerequisites:
    --------------
    needs blockmap.js, runtime.js, scheduler.js, bridge.js, extensions.js

*/

/*global SnapPython, SnapExtensions, CodePane, Process, List, Context,
SpriteMorph, StageMorph, XML_Element, MultiArgMorph, InputSlotMorph, BlockMorph,
RingMorph, CommandSlotMorph, StagePrompterMorph, StagePickerMorph, isNil,
localize, detect*/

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
            exec: 'python %code %group%s%s',
            eval: 'python value %code %group%s%s',
            print: 'print %mult%s',
            input: 'input %s'
        },
        // the blocks of the first version had no inputs: their code ran
        // with the variables of the script around it (before D15). A
        // project saved with them keeps its blocks, see library.upgrade
        legacySpecs: {
            exec: 'python %code',
            eval: 'python value %code'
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
            this.specs[role] === spec || this.legacySpecs[role] === spec
        ) || null;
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
        if (role === 'input' && top.selector === 'doAsk') {
            return true; // made of blocks (ask, report the answer): before D16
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
            this.roleOf(definition) === 'exec' &&
                definition.blockSpec() === this.specs.exec);
    };

    // writing the blocks (for parse.js) //////////////////////////////////

    library.block = function (role, inputs, markAttr, comment) {
        return '<custom-block s="' + esc(this.specs[role]) + '"' +
            (markAttr || '') + '>' + inputs.join('') + (comment || '') +
            '</custom-block>';
    };

    library.withXML = function (pairs) {
        // the "with <name> = <value>" inputs: [[name, value XML], ...]
        return '<list>' + (pairs || []).map(pair =>
            '<l>' + esc(pair[0]) + '</l>' + pair[1]).join('') + '</list>';
    };

    library.codeBlock = function (code, markAttr, comment, pairs) {
        return this.block(
            'exec',
            ['<l>' + esc(code) + '</l>', this.withXML(pairs)],
            markAttr,
            comment
        );
    };

    library.valueBlock = function (code, markAttr, pairs) {
        return this.block(
            'eval',
            ['<l>' + esc(code) + '</l>', this.withXML(pairs)],
            markAttr
        );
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

    library.pairsOf = function (block) {
        // the "with" inputs of a python block: [{name, value}] - name is
        // the text of the name slot (null if a block sits there), value
        // the input morph. null if the slot is not what the library makes
        var multi = block.inputs()[1],
            slots,
            pairs = [],
            i,
            name;
        if (!multi) {return []; }
        if (!(multi instanceof MultiArgMorph)) {return null; }
        slots = multi.inputs();
        for (i = 0; i + 1 < slots.length; i += 2) {
            name = slots[i];
            pairs.push({
                name: name instanceof InputSlotMorph ?
                    String(name.contents().text).trim() : null,
                value: slots[i + 1]
            });
        }
        return pairs;
    };

    library.isPlainPair = function (pair, ctx, generator) {
        // Is this what parse.js hands a piece of code by itself: something
        // of Snap!'s under the very name it has in the text?
        var map = SnapPython.blockmap,
            value = pair.value,
            isEmpty = input => !!((input.isEmptySlot && input.isEmptySlot()) ||
                (input instanceof MultiArgMorph && !input.inputs().length) ||
                (input instanceof CommandSlotMorph && !input.nestedBlock()) ||
                (input instanceof RingMorph && !input.contents() &&
                    !input.inputNames().length)),
            body;
        if (pair.name === null) {return false; }
        if (value instanceof RingMorph) {
            // a function of the document - a custom block in a ring
            body = value.contents();
            return !value.inputNames().length && body instanceof BlockMorph &&
                !(body instanceof RingMorph) && !!body.isCustomBlock &&
                !map.isBootstrapped(body) && !this.roleOf(body.definition) &&
                !(body.nextBlock && body.nextBlock()) &&
                body.inputs().every(isEmpty) &&
                generator.callName(body) === pair.name;
        }
        if (value instanceof BlockMorph) {
            // a variable
            return map.selectorOf(value) === 'reportGetVar' &&
                generator.variable(value.blockSpec, ctx) === pair.name;
        }
        // the input of the ring around the block, passed on
        if (pair.name === '_' && ctx.implicit && isEmpty(value)) {
            ctx.implicit.used = true;
            return true;
        }
        return false;
    };

    library.plainPairs = function (block, ctx, generator) {
        // Are the "with" inputs only what parse.js writes by itself? Then
        // the text is just the code. Answers true / false.
        var pairs = this.pairsOf(block);
        return pairs !== null && pairs.every(pair =>
            this.isPlainPair(pair, ctx, generator));
    };

    library.isBare = function (block, ctx, generator) {
        // is the block a "python <code>" command that the text shows as
        // its code, and nothing else?
        return block.isCustomBlock &&
            this.roleOf(block.definition) === 'exec' &&
            this.codeOf(block) !== null &&
            this.plainPairs(block, ctx, generator);
    };

    library.mentions = function (code, id) {
        // does the code name the variable (id: n, or my.n)?
        var escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            .replace(/^my\\\./, 'my\\s*\\.\\s*');
        return new RegExp(
            '(?<![\\p{L}\\p{N}_.])' + escaped + '(?![\\p{L}\\p{N}_])',
            'u'
        ).test(String(code));
    };

    library.readBackOf = function (block, ctx, generator) {
        // "set n to (python value <n>)": Snap!'s variable is set to what
        // Python has under the same name - what parse.js puts after code
        // that assigns the variable. Answers the name the text has for
        // it, or null if the block is something else.
        var map = SnapPython.blockmap,
            inputs,
            value,
            code,
            pairs;
        if (map.selectorOf(block) !== 'doSetVar' ||
                (block.isCustomBlock && !map.isBootstrapped(block))) {
            return null;
        }
        inputs = block.inputs();
        value = inputs[1];
        if (!(inputs[0] instanceof InputSlotMorph) ||
                inputs[0].isEmptySlot() || !(value instanceof BlockMorph) ||
                !value.isCustomBlock ||
                this.roleOf(value.definition) !== 'eval') {
            return null;
        }
        code = this.codeOf(value);
        pairs = this.pairsOf(value);
        if (code === null || pairs === null || pairs.length) {return null; }
        code = code.trim();
        return generator.variable(inputs[0].evaluateOption(), ctx) === code ?
            code : null;
    };

    library.callForm = function (block, ctx, generator, role) {
        // python("code", n=x + 1) - a python block whose inputs are not
        // just the variables of the same names: written as the call it is
        var tools = SnapPython.generatorTools,
            code = this.codeOf(block),
            pairs = this.pairsOf(block),
            args,
            odd = [];
        if (code === null || pairs === null) {return null; }
        args = [tools.code(tools.stringLiteral(code))];
        pairs.forEach(pair => {
            var value = generator.argument(pair.value, ctx);
            if (pair.name !== null &&
                    /^[\p{L}_][\p{L}\p{N}_]*$/u.test(pair.name) &&
                    !SnapPython.blockmap.keywords.has(pair.name)) {
                args.push(tools.cat(pair.name, '=', value));
            } else {
                odd.push(tools.cat(
                    tools.stringLiteral(pair.name === null ? '' : pair.name),
                    ': ',
                    value
                ));
            }
        });
        if (odd.length) {
            args.push(tools.cat('**{', tools.joined(odd, ', '), '}'));
        }
        return tools.cat(
            role === 'eval' ? 'python_value' : 'python',
            '(',
            tools.joined(args, ', '),
            ')'
        );
    };

    library.statement = function (block, ctx, generator) {
        // write the lines of a "python <code>" command; answers true if it
        // did (generate.js then writes nothing else for the block)
        var code;
        if (this.roleOf(block.definition) !== 'exec') {return false; }
        code = this.codeOf(block);
        if (code === null || !this.plainPairs(block, ctx, generator)) {
            return false; // written as a call, see generate()
        }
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
        if ((role === 'eval' || role === 'exec') &&
                !this.plainPairs(block, ctx, generator)) {
            return this.callForm(block, ctx, generator, role);
        }
        if (role === 'eval') {
            code = this.codeOf(block);
            if (code === null || /\n/.test(code)) {
                return this.callForm(block, ctx, generator, role);
            }
            if (!this.pairsOf(block).length &&
                    generator.spells(code.trim(), ctx)) {
                // Python's variable of that name - which the text can
                // only tell from Snap!'s by saying so
                return this.callForm(block, ctx, generator, role);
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
            if (code === null) {
                return this.callForm(block, ctx, generator, role);
            }
            if (/\n/.test(code) || !this.isExpressionStatement(code)) {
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

    // projects saved by the first version (library.legacySpecs)

    library.legacyDefinition = function (ide, role) {
        var spec = this.legacySpecs[role];
        return spec ? ide.stage.globalBlocks.find(definition =>
            definition.blockSpec() === spec &&
                this.roleOf(definition) === role) || null : null;
    };

    library.modernize = function (ide) {
        // called when a project was opened: if its python blocks are the
        // ones without inputs, they get them - as soon as the library
        // file is here. Answers a promise (true if something changed)
        ide = ide || SnapPython.ide;
        if (!ide || !Object.keys(this.legacySpecs).some(role =>
                this.legacyDefinition(ide, role))) {
            return Promise.resolve(false);
        }
        return this.fetch().then(() => {
            var changed = this.install(ide);
            if (changed && ide.recordUnsavedChanges) {
                ide.recordUnsavedChanges(); // the text follows the blocks
            }
            return changed;
        });
    };

    library.upgrade = function (ide, old, fresh) {
        // the definition stays the same object and takes on what the
        // library says now; every block that uses it follows (the way
        // BlockEditorMorph.prototype.updateDefinition does it)
        old.spec = fresh.spec;
        old.declarations = fresh.declarations;
        old.body = fresh.body;
        old.comment = fresh.comment;
        old.category = fresh.category;
        old.type = fresh.type;
        delete old.pythonRole;
        ide.stage.allBlockInstances(old).reverse().forEach(block =>
            block.refresh());
    };

    library.install = function (ide) {
        // add the Python blocks to the project, quietly, unless it has them
        var blocks;
        ide = ide || SnapPython.ide;
        if (!this.xml || !ide || this.isPresent(ide)) {return false; }
        blocks = ide.serializer.loadBlocks(this.xml, ide.stage);
        blocks.global.forEach(definition => {
            var old = this.legacyDefinition(ide, this.roleOf(definition));
            if (old) {
                this.upgrade(ide, old, definition);
                return;
            }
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

    library.prelude = function (ide) {
        // the Python of the Global document that has no blocks (import,
        // class ...): the namespace that blocks run their code in has to
        // have run it. (Cached: asked for with every block that runs.)
        var variable, raw, extras;
        ide = ide || SnapPython.ide;
        variable = ide && SnapPython.store ?
            ide.globalVariables.vars[SnapPython.store.name()] : null;
        raw = variable ? variable.value : '';
        if (!this.preludeCache || this.preludeCache.raw !== raw) {
            extras = raw ? SnapPython.store.get(ide, 'extras', []) : [];
            this.preludeCache = {
                raw: raw,
                text: (extras instanceof Array ? extras : []).map(each =>
                    String(each.text || '')).join('\n\n')
            };
        }
        return this.preludeCache.text;
    };

    library.early = function (ide) {
        // The "python" blocks that green flag scripts begin with: in the
        // text they are what a document begins with - its imports. Python
        // has run those when a function of the document is called. Blocks
        // run when their script gets to them, and the scripts of a green
        // flag all start together: a script that uses a module may get
        // there before the script that imports it. So Python is handed
        // these pieces with every block it runs, and runs the ones that
        // do nothing but import before the block's own code (_snaprt.py:
        // ensure_namespace). Answers them as one text, cheap to compare.
        var pieces = [];
        ide = ide || SnapPython.ide;
        if (!ide || !ide.stage || !ide.sprites) {return '[]'; }
        [ide.stage].concat(ide.sprites.asArray()).forEach(target => {
            if (!target.scripts) {return; }
            target.scripts.children.forEach(top => {
                var block, code;
                if (!(top instanceof HatBlockMorph) ||
                        top.selector !== 'receiveGo') {
                    return;
                }
                block = top.nextBlock();
                while (block && block.isCustomBlock &&
                        this.roleOf(block.definition) === 'exec') {
                    code = this.codeOf(block);
                    if (code !== null && /\bimport\b/.test(code)) {
                        pieces.push(code);
                    }
                    block = block.nextBlock();
                }
            });
        });
        return JSON.stringify(pieces);
    };

    library.earlyCode = function (early) {
        // the same as text, for looking up the packages it needs
        try {
            return JSON.parse(early || '[]').join('\n');
        } catch (err) {
            return '';
        }
    };

    library.flatPairs = function (pairs) {
        // what the "with" inputs evaluate to, as name, value, name, value
        // ... Snap! hands a grouped variadic input over as a list of
        // groups - a list of two for every "name = value".
        var items = pairs instanceof List ? pairs.itemsArray() : [],
            flat = [];
        if (items.every(each => each instanceof List &&
                each.length() === 2 && !(each.at(1) instanceof List))) {
            items.forEach(each => flat.push(each.at(1), each.at(2)));
            return flat;
        }
        return items.slice();
    };

    library.start = function (proc, kind, code, pairs) {
        // start running code for a Snap! process; answers the state object
        // the primitive polls. `pairs` is the List the "with" inputs
        // evaluate to: name, value, name, value ... The code gets those
        // values under those names - and nothing else of Snap!'s.
        var state = {done: false, value: undefined, error: null,
                changed: null},
            receiver = proc.blockReceiver(),
            items = this.flatPairs(pairs),
            finish = handed => {
                // a list that the code changed in place (append, sort
                // ...): the Snap! list - the very one that was handed
                // over, wherever else it is held - gets the new items
                Array.from(state.changed || []).forEach(index => {
                    var list = items[index * 2 + 1],
                        fresh = bridge.toSnap(handed[index * 2 + 1]);
                    if (list instanceof List && fresh instanceof List) {
                        list.becomeArray();
                        list.contents = fresh.itemsArray();
                        list.changed();
                    }
                });
                state.changed = null;
            },
            early = this.early(),
            begin = () => {
                var python = scheduler.python,
                    made = [],
                    handed;
                if (proc.readyToTerminate) {
                    // the script was stopped while it waited - for
                    // Python to load, or for the user's answer
                    state.done = true;
                    return;
                }
                handed = items.map((each, i) => {
                    var value;
                    if (i % 2 === 0) {return String(each); }
                    value = bridge.toPython(each, true);
                    if (bridge.isPyProxy(value)) {made.push(value); }
                    return value;
                });
                SnapPython.runtime.syncFiles();
                scheduler.spawn(
                    python.run_block,
                    [
                        kind,
                        String(code),
                        // (Python takes the array apart, and Pyodide then
                        // disposes of the proxies in it: copies, so that
                        // ours are still there to look at afterwards)
                        handed.map(each => (bridge.isPyProxy(each) ?
                            each.copy() : each)),
                        state,
                        library.prelude(),
                        early
                    ],
                    receiver,
                    {onEnd: () => {
                        try {
                            finish(handed);
                        } finally {
                            state.done = true;
                            made.forEach(proxy => proxy.destroy());
                        }
                    }}
                );
            };
        // (a project that was opened asks before its Python runs: a
        // script that the user clicked is the user trying anew)
        SnapPython.trust.ensure(!!proc.isClicked).then(yes => {
            if (!yes) {throw new Error(SnapPython.trust.refusal()); }
            return SnapPython.runtime.load();
        }).then(() =>
            SnapPython.runtime.ensurePackages([
                String(code),
                library.prelude(),
                library.earlyCode(early)
                // (and what the project's own modules import: the code
                // may well be a call of one of their functions)
            ].concat(SnapPython.runtime.moduleSources()))
        ).then(begin, err => {
            state.error = String(err && err.message || err);
            state.done = true;
        });
        return state;
    };

    library.readName = function (code, pairs, receiver) {
        // "python value <n>" with nothing handed over, n a mere name: the
        // value of Python's variable, at once. This is how what Python
        // code assigned is read back - set n to (python value <n>) right
        // after the code - and nothing may come in between. Answers
        // undefined if this is not the case (or Python is not there yet).
        var python = scheduler.python,
            name = String(code).trim(),
            state = {value: undefined, error: null},
            result;
        if (!python || !python.read_name || (pairs instanceof List &&
                pairs.length() > 0) ||
                !/^(my\.)?[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
            return undefined;
        }
        scheduler.override.push(receiver);
        try {
            if (!python.read_name(name, this.prelude(), state)) {
                return undefined; // the long way, which sees to the rest
            }
        } finally {
            scheduler.override.pop();
        }
        if (state.error) {
            throw new Error(state.error);
        }
        result = bridge.toSnap(state.value);
        if (bridge.isPyProxy(state.value) && result !== state.value) {
            state.value.destroy();
        }
        return result;
    };

    function primitive(kind) {
        // a Snap! extension primitive that runs Python and waits for it
        return function (code, pairs, proc) {
            var state, value;
            if (pairs instanceof Process) {
                proc = pairs; // called with the code only
                pairs = null;
            } else if (code instanceof Process) {
                proc = code; // called without an input
                code = '';
                pairs = null;
            }
            state = proc.context.accumulator;
            if (!state) {
                if (kind === 'eval' && SnapPython.trust.isTrusted()) {
                    value = library.readName(
                        code,
                        pairs,
                        proc.blockReceiver()
                    );
                    if (value !== undefined) {return value; }
                }
                proc.context.accumulator = library.start(
                    proc,
                    kind,
                    code,
                    pairs
                );
            } else if (state.done) {
                if (state.error) {
                    throw new Error(state.error);
                }
                return kind === 'eval' ? bridge.toSnap(state.value) : null;
            }
            library.wait(proc);
        };
    }

    library.wait = function (proc) {
        // Wait for something that is not Snap!'s to compute: look again
        // in the next frame. Snap! fills what is left of a frame with
        // more steps of the scripts that do not animate anything
        // ("quicksteps") - a script that polls would be stepped
        // thousands of times, for all of the frame's 17 ms, and those
        // are the very milliseconds Python needs to get the work done
        // that the script is waiting for. A script that waits like this
        // counts as animated: one step per frame.
        proc.isAnimated = true;
        proc.pushContext('doYield');
        proc.pushContext();
    };

    SnapExtensions.primitives.set('py_exec(code, with)', primitive('exec'));
    SnapExtensions.primitives.set('py_eval(code, with)', primitive('eval'));
    // (what the blocks of the first version call, see library.upgrade)
    SnapExtensions.primitives.set('py_exec(code)', primitive('exec'));
    SnapExtensions.primitives.set('py_eval(code)', primitive('eval'));

    // input(): ask on the stage //////////////////////////////////////////

    library.askPlain = function (proc, stage) {
        // a question without words: the answer field alone, at the bottom
        // of the stage. (Snap!'s "ask" does not ask at all then; Python's
        // input() does.) Process.prototype.doAsk, without the bubble.
        var active, prompter, world, focus;
        stage.keysPressed = {};
        if (proc.readyToTerminate) {return undefined; }
        if (!proc.prompter) {
            active = detect(stage.children, morph =>
                morph instanceof StagePrompterMorph ||
                    morph instanceof StagePickerMorph);
            if (!active) {
                world = stage.world();
                focus = world ? world.focusedMorph : null;
                prompter = new StagePrompterMorph(null);
                if (stage.scale < 1) {
                    prompter.setWidth(stage.width() - 10);
                } else {
                    prompter.setWidth(stage.dimensions.x - 20);
                }
                prompter.fixLayout();
                prompter.setCenter(stage.center());
                prompter.setBottom(stage.bottom() - prompter.border);
                stage.add(prompter);
                proc.prompter = prompter;
                prompter.inputField.edit();
                stage.changed();
                if (typeof stage.a11yAskOpened === 'function') {
                    // the fork's stage (stage-accessibility.js) treats
                    // this like any question that doAsk puts up: the
                    // field's place among the things on the stage, its
                    // name ("Answer"), and where the keyboard goes back
                    // to once the answer is in
                    stage.a11yAskOpened(prompter, '', focus);
                }
            }
        } else if (proc.prompter.isDone) {
            stage.lastAnswer = proc.prompter.answer;
            proc.prompter.destroy();
            proc.prompter = null;
            return null;
        }
        library.wait(proc);
        return undefined;
    };

    SnapExtensions.primitives.set('py_input(prompt)', function (prompt, proc) {
        // Python's input(prompt): ask, wait for the answer, report it
        var stage, question, done;
        if (prompt instanceof Process) {
            proc = prompt; // called without an input
            prompt = '';
        }
        question = isNil(prompt) ? '' :
            (prompt instanceof List ? prompt : String(prompt));
        stage = proc.homeContext.receiver.parentThatIsA(StageMorph) ||
            SnapPython.ide.stage;
        if (question === '') {
            done = bridge.putUp(proc, '', () =>
                library.askPlain(proc, stage)) === null;
        } else {
            done = proc.doAsk(question) === null;
        }
        if (done) {
            return isNil(stage.lastAnswer) ? '' : stage.lastAnswer;
        }
        return undefined; // (waiting: the block is evaluated again)
    });

    SnapExtensions.primitives.set('py_print(values)', function (values, proc) {
        var parts = values instanceof List ? values.itemsArray() : [values],
            text = parts.map(each => library.printable(each)).join(' ');
        if (CodePane.pane.built) {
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
