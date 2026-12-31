/*

    parse.js

    Python text -> Snap! blocks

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
    The inverse of generate.js. The text is parsed by CPython itself
    (py/_snapparse.py, in Pyodide), which hands over the syntax tree as
    JSON; this file turns the tree into a *plan*:

        {scripts:     [{xml, kind, name, text, range, marks}]
         definitions: [{name, spec, blockSpec, type, category, inputs, xml,
                        comment, text, isNew}]
         variables:   [{name, value}]         globals to declare (and set)
         spriteVariables: [name]
         comments:    [text]                  free-floating comments
         extras:      [text]}                 Global: text without blocks

    in Snap!'s own script XML, which apply.js loads with the stock
    SnapSerializer. Whatever has a block becomes that block - the cases
    mirror generate.js one to one, see docs/python/DECISIONS.md (D7).
    Whatever has none becomes a "Python code" block that holds the source
    text (library.js), so nothing is ever lost.

    A construct is only turned into blocks if the blocks mean the same
    thing. A loop with `break` in it, a function that yields, a `try` that
    returns: those stay Python as a whole.

    prerequisites:
    --------------
    needs blockmap.js, runtime.js, xml.js

*/

/*global SnapPython, XML_Element, SpriteMorph, StageMorph, isString*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var map = SnapPython.blockmap;

    if (SnapPython.Parser) {return; } // loaded twice

    // XML helpers ////////////////////////////////////////////////////////

    function esc(text) {
        return XML_Element.prototype.escape(String(text));
    }

    function L(text) {
        return '<l>' + esc(text) + '</l>';
    }

    function OPTION(text) {
        return '<l><option>' + esc(text) + '</option></l>';
    }

    function BOOL(value) {
        return '<l><bool>' + (value ? 'true' : 'false') + '</bool></l>';
    }

    function LIST(items) {
        return '<list>' + items.join('') + '</list>';
    }

    function SCRIPT(blocks) {
        return '<script>' + blocks.join('') + '</script>';
    }

    var EMPTY = '<l></l>';

    function B(selector, children, node, comment) {
        // a primitive block. `node` (optional) is the syntax tree node it
        // stands for: its range in the text travels along as an attribute,
        // which apply.js uses to tie the loaded block morph to its text
        return '<block s="' + selector + '"' + mark(node) + '>' +
            (children || []).join('') + (comment || '') + '</block>';
    }

    function mark(node) {
        if (!node || node.s === undefined) {return ''; }
        return ' py="' + node.s + ',' + node.e + '"';
    }

    function VAR(name, node) {
        return '<block var="' + esc(name) + '"' + mark(node) + '/>';
    }

    function isBlock(xml) {
        // is the XML a block (rather than what sits in an empty slot)?
        return /^<(block|custom-block)\b/.test(xml);
    }

    function COMMENT(text) {
        return '<comment w="140" collapsed="false">' + esc(text) +
            '</comment>';
    }

    // what cannot be expressed in blocks /////////////////////////////////

    function Escape(level) {
        // thrown while converting: the construct around here has to stay
        // Python as a whole. level: 'loop' | 'function'
        this.level = level;
    }

    var RAW_STATEMENTS = new Set([
        'Import', 'ImportFrom', 'ClassDef', 'Try', 'TryStar', 'Raise',
        'Assert', 'Match', 'AsyncFunctionDef', 'AsyncFor', 'AsyncWith',
        'TypeAlias'
    ]);

    function walk(node, visit, stopAt) {
        // visit every node below (and including) `node`; do not descend
        // into node types listed in stopAt (but do visit them)
        var descend;
        if (node instanceof Array) {
            node.forEach(each => walk(each, visit, stopAt));
            return;
        }
        if (!node || typeof node !== 'object' || !node.t) {return; }
        descend = visit(node);
        if (descend === false || (stopAt && stopAt.has(node.t))) {return; }
        Object.keys(node).forEach(key => {
            var value = node[key];
            if (value && typeof value === 'object') {
                walk(value, visit, stopAt);
            }
        });
    }

    var FUNCTIONS = new Set(['FunctionDef', 'AsyncFunctionDef', 'Lambda',
            'ClassDef']),
        LOOPS = new Set(['For', 'While', 'AsyncFor']);

    function isEmptyText(node) {
        // the literal ""
        return !!node && node.t === 'Constant' && node.k === 'str' &&
            node.v === '';
    }

    function hasOwn(nodes, types) {
        // does the code contain one of the node types, not counting nested
        // functions / classes?
        var found = false;
        walk(nodes, node => {
            if (types.has(node.t)) {found = true; }
            return !found;
        }, FUNCTIONS);
        return found;
    }

    function hasLoopExit(body) {
        // break / continue that belongs to the loop whose body this is
        var found = false,
            look = nodes => walk(nodes, node => {
                if (node.t === 'Break' || node.t === 'Continue') {
                    found = true;
                }
                if (LOOPS.has(node.t)) {
                    // its body has its own break; its else does not
                    look(node.orelse || []);
                    return false;
                }
                return !found && !FUNCTIONS.has(node.t);
            });
        look(body);
        return found;
    }

    // scopes /////////////////////////////////////////////////////////////

    function Scope(parent, kind) {
        // the variables a script has for itself. The scope of a top-level
        // function has no parent; that of a lambda or a nested def has the
        // function around it. The module scope ('module') is the main
        // script's: there only loop variables are the script's own,
        // everything assigned is a global variable.
        this.parent = parent || null;
        this.kind = kind || 'function'; // 'module' | 'function' | 'lambda'
        this.locals = new Map();    // Python id -> Snap! name
        this.params = new Set();    // ids that are parameters
        this.upvars = new Set();    // ids a loop block declares
        this.globals = new Set();   // ids declared "global"
        this.nonlocals = new Set(); // ids declared "nonlocal"
        this.rings = new Map();     // _ringN -> xml, waiting to be used
        this.folded = new Set();    // helper functions that became rings
    }

    Scope.prototype.find = function (id) {
        // the scope in which the identifier is a script variable, a
        // parameter or a loop variable - or null: then it is global
        var scope = this;
        while (scope) {
            if (scope.globals.has(id)) {return null; }
            if (scope.locals.has(id) && !scope.nonlocals.has(id)) {
                return scope;
            }
            scope = scope.parent;
        }
        return null;
    };

    Scope.prototype.ringFor = function (id) {
        // the scope holding the ring that a helper function was folded into
        var scope = this;
        while (scope) {
            if (scope.rings.has(id)) {return scope; }
            scope = scope.parent;
        }
        return null;
    };

    // Parser /////////////////////////////////////////////////////////////

    function Parser(ide, target, source, tree, comments) {
        this.ide = ide;
        this.target = target || null;
        this.source = source;
        this.tree = tree;
        this.comments = (comments || []).slice();
        // what a first attempt found out, see run()
        this.rawDefs = new Set();     // functions that have to stay Python
        this.pythonNames = new Set(); // names that only Python knows
        this.crossings = new Map();   // kept code -> the names it uses
        this.lineStarts = null;
        this.collectLocalNames();
    }

    Parser.prototype.collectLocalNames = function () {
        // The names of script variables and parameters in use, so that
        // "b_c" finds its way back to "b c": those of the script or block
        // a function stands for (found by the function's name), and, for
        // functions that are new, those of the whole document.
        var ide = this.ide,
            target = this.target,
            all = new Set(),
            add = names => names.forEach(name => all.add(name));
        this.ownNames = new Map(); // function name -> [Snap! names]
        this.mainNames = [];
        if (target && target.scripts) {
            SnapPython.generate(target, ide).items.forEach(item => {
                var names;
                if (item.kind !== 'script') {return; }
                names = map.templateNames(item.block);
                add(names);
                if (item.name) {
                    this.ownNames.set(item.name, names);
                } else {
                    this.mainNames = names;
                }
            });
        }
        map.definitionNames(ide, target).forEach((name, definition) => {
            var names = definition.inputNames().concat(
                definition.variableNames || [],
                map.templateNames(definition.body ?
                    definition.body.expression : null)
            );
            add(names);
            this.ownNames.set(name, names);
        });
        this.localCandidates = Array.from(all);
    };

    Parser.prototype.localName = function (id, scope) {
        // the Snap! name of a variable that the script has for itself
        var own = null,
            name;
        while (scope && !own) {
            own = scope.candidates;
            scope = scope.parent;
        }
        if (own) {
            name = this.ownName(id, own);
            if (name !== null) {return name; }
        }
        return map.snapName(id, this.localCandidates);
    };

    Parser.prototype.ownName = function (id, own) {
        // the name, among those a function already uses, that an
        // identifier stands for - or null. generate.js adds an underscore
        // to a name that would clash with a function the script calls.
        var name = map.snapName(id, own),
            bare = id.replace(/_$/, '');
        if (name !== id || own.includes(id)) {return name; }
        if (bare !== id) {
            name = own.find(each => each === bare ||
                map.identifier(each, false, new Set()) === bare);
            if (name !== undefined) {return name; }
        }
        return null;
    };

    Parser.prototype.lineOf = function (offset) {
        // the (1-based) line an offset of the text is in
        var low = 0, high, middle;
        if (!this.lineStarts) {
            this.lineStarts = [0];
            this.source.replace(/\n/g, (all, at) => {
                this.lineStarts.push(at + 1);
                return all;
            });
        }
        high = this.lineStarts.length - 1;
        while (low < high) {
            middle = Math.ceil((low + high) / 2);
            if (this.lineStarts[middle] <= offset) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        return low + 1;
    };

    Parser.prototype.reset = function () {
        this.usedComments = new Set();
        this.plan = {
            elements: [],        // scripts and comments, in text order
            definitions: [],
            variables: [],
            spriteVariables: [],
            notes: {},           // Global: variable -> {note, order, gap}
            extras: [],          // Global: text without blocks
            usesLibrary: false
        };
        this.globalReads = new Set();
        this.lastExtra = null;
        this.retry = false;
        this.collectNames();
    };

    Parser.prototype.collectNames = function () {
        // what the identifiers of the text may refer to
        var ide = this.ide,
            target = this.target,
            vars = ide.globalVariables.vars;

        this.globalNames = Object.keys(vars).filter(name =>
            !vars[name].isHidden);
        this.globalIds = map.uniqueIdentifiers(
            this.globalNames,
            new Set(map.definitionNames(ide, null).values())
        );
        this.globalById = new Map();
        this.globalIds.forEach((id, name) => this.globalById.set(id, name));
        this.newGlobals = new Map(); // Snap! name -> initial value / undefined

        this.spriteNames = target && target.variables ?
            Object.keys(target.variables.vars) : [];
        // variables the sprite sees without their being its own or
        // global: those it inherits
        this.inheritedById = new Map();
        if (target && target.variables && target.variables.allNames) {
            target.variables.allNames().forEach(name => {
                if (typeof name === 'string' &&
                        !this.spriteNames.includes(name) &&
                        !this.globalNames.includes(name) &&
                        !(vars[name] && vars[name].isHidden)) {
                    this.inheritedById.set(map.identifier(name), name);
                }
            });
        }

        // functions: the custom blocks that exist ...
        this.definitions = new Map(); // Python name -> record
        map.definitionNames(ide, target).forEach((name, definition) =>
            this.definitions.set(name, this.recordFor(definition, name)));

    };

    Parser.prototype.recordFor = function (definition, name) {
        return {
            name: name,
            definition: definition,
            spec: definition.spec,
            blockSpec: definition.blockSpec(),
            type: definition.type,
            isGlobal: definition.isGlobal,
            inputs: definition.inputNames().map(input => ({
                name: input,
                spec: definition.typeOf(input)
            }))
        };
    };

    Parser.prototype.text = function (node) {
        return this.source.slice(node.s, node.e);
    };

    // comments ///////////////////////////////////////////////////////////

    Parser.prototype.commentsFor = function (node, previousEnd, peek) {
        // the comments that go with a statement, as the text of a block
        // comment: the comment lines right above it, and what follows it
        // on its own line(s) - for an if, a loop or a def: on the line(s)
        // of its header. With `peek` the comments are not taken, only
        // looked for.
        var found = [],
            first = node.decorator_list && node.decorator_list.length ?
                node.decorator_list[0] : null,
            line = (first ? this.lineOf(first.s) : node.line) - 1,
            body = node.body instanceof Array && node.body.length ?
                node.body[0] : null,
            lastLine = body && body.line ?
                Math.max(node.line, body.line - 1) : node.endLine,
            i, comment;
        for (i = this.comments.length - 1; i >= 0; i -= 1) {
            comment = this.comments[i];
            if (this.usedComments.has(comment)) {continue; }
            if (comment.own && comment.line === line &&
                    comment.line > (previousEnd || 0)) {
                found.unshift(comment);
                line -= 1;
            }
        }
        this.comments.forEach(each => {
            if (!this.usedComments.has(each) && each.s >= node.s &&
                    each.line <= lastLine && (!each.own || !body) &&
                    !found.includes(each)) {
                found.push(each);
            }
        });
        if (!peek) {
            found.forEach(each => this.usedComments.add(each));
        }
        return found.length ? found.map(each => each.text).join('\n') : null;
    };

    Parser.prototype.claimComments = function (node) {
        // comments inside something that is kept as source text anyway
        this.comments.forEach(each => {
            if (each.s >= node.s && each.e <= node.e) {
                this.usedComments.add(each);
            }
        });
    };

    // the document ///////////////////////////////////////////////////////

    Parser.prototype.run = function () {
        // Some things are only known once everything has been looked at: a
        // function that cannot be a custom block after all (so calls of it
        // are not block calls either), a name that no variable stands
        // behind (so it is Python's). Then the text is converted again,
        // knowing better.
        var attempt;
        for (attempt = 0; attempt < 8; attempt += 1) {
            this.convert();
            if (!this.retry) {break; }
        }
        return this.plan;
    };

    Parser.prototype.convert = function () {
        var body = this.tree.body,
            main = [],
            previousEnd = 0;

        this.reset();
        this.module = new Scope(null, 'module');
        this.module.candidates = this.mainNames;
        this.module.pythonTyped = new Set();
        // of several functions of the same name, the last one counts
        this.lastDef = new Map();
        body.forEach(node => {
            if (node.t === 'FunctionDef') {
                this.lastDef.set(node.name, node);
            }
        });
        // first pass: the custom blocks the text defines, so that calls -
        // recursive ones, and ones further up - can refer to them
        body.forEach(node => {
            if (node.t === 'FunctionDef' &&
                    this.kindOfFunction(node) === 'definition') {
                this.planDefinition(node);
            }
        });
        this.forgetMissingDefinitions();
        this.module.pythonTyped = this.pythonTyped(body);
        // second pass
        body.forEach((node, index) => {
            var comment = this.commentsFor(node, previousEnd),
                kind = node.t === 'FunctionDef' ? this.kindOfFunction(node) :
                    'statement';
            previousEnd = node.endLine;
            if (kind === 'definition') {
                this.definition(node, comment);
            } else if (kind === 'script') {
                this.script(node, comment);
            } else if (!this.target) {
                this.globalStatement(node, comment, index);
            } else {
                main.push({
                    node: node,
                    comment: comment,
                    index: index,
                    isRaw: kind === 'raw'
                });
            }
        });
        if (main.length) {
            this.mainScript(main);
        }
        this.freeComments();
        this.plan.elements.sort((a, b) => a.start - b.start);
        this.newGlobals.forEach((value, name) =>
            this.plan.variables.push({name: name, value: value}));
        // names that were read as variables, but are none
        this.globalReads.forEach(id => {
            if (!this.globalById.has(id)) {
                this.pythonNames.add(id);
                this.retry = true;
            }
        });
    };

    Parser.prototype.forgetMissingDefinitions = function () {
        // a custom block of this document that the text no longer defines
        // is about to go: calls of it are no block calls
        var library = SnapPython.library;
        Array.from(this.definitions.keys()).forEach(name => {
            var record = this.definitions.get(name),
                definition = record.definition;
            if (record.planned || record.isGlobal !== !this.target) {
                return;
            }
            if (definition && ((definition.isBootstrapped &&
                    definition.isBootstrapped()) ||
                    (library && library.isLibraryDefinition(definition)))) {
                return;
            }
            this.definitions.delete(name);
        });
    };

    Parser.prototype.freeComments = function () {
        // comments that belong to no statement: notes of their own
        var group = null;
        this.comments.forEach(each => {
            if (this.usedComments.has(each)) {
                group = null;
                return;
            }
            if (group && each.own && group.own &&
                    each.line === group.lastLine + 1) {
                group.text += '\n' + each.text;
                group.lastLine = each.line;
                return;
            }
            group = {
                kind: 'comment',
                text: each.text,
                start: each.s,
                gap: this.gapBefore(
                    this.source.lastIndexOf('\n', each.s - 1) + 1
                ),
                own: each.own,
                lastLine: each.line
            };
            this.plan.elements.push(group);
        });
        if (!this.target) {
            // the global scope has no scripting area to put them in
            this.plan.elements.forEach(element => this.plan.extras.push({
                start: element.start,
                gap: element.gap,
                text: element.text.split('\n').map(line =>
                    (line ? '# ' + line : '#')).join('\n')
            }));
            this.plan.elements = [];
            this.plan.extras.sort((a, b) => a.start - b.start);
        }
    };

    // decorators /////////////////////////////////////////////////////////

    Parser.prototype.decoratorOf = function (node) {
        // answer {name, args} if the function has exactly one decorator and
        // it is one of ours, null if it has none, undefined otherwise
        var decorators = node.decorator_list || [],
            decorator, name, args;
        if (!decorators.length) {return null; }
        if (decorators.length > 1) {return undefined; }
        decorator = decorators[0];
        if (decorator.t === 'Name') {
            name = decorator.id;
            args = [];
        } else if (decorator.t === 'Call' && decorator.func.t === 'Name' &&
                !decorator.keywords.length) {
            name = decorator.func.id;
            args = decorator.args;
        } else {
            return undefined;
        }
        if (name === map.scriptDecorator || name === 'when_hat' ||
                name === map.customHatDecorator ||
                Object.keys(map.hats).some(key => map.hats[key] === name)) {
            return {name: name, args: args, node: decorator};
        }
        return undefined;
    };

    Parser.prototype.hasSimpleParameters = function (node) {
        var args = node.args;
        return !args.vararg && !args.kwarg && !args.kwonlyargs.length &&
            !args.posonlyargs.length && !args.defaults.length;
    };

    Parser.prototype.kindOfFunction = function (node) {
        // what a function at the top level of the document becomes:
        //   'definition'  a custom block
        //   'script'      a script of the sprite (it has one of our
        //                 decorators)
        //   'helper'      a ring of the main script (see generate.js)
        //   'raw'         it stays Python
        var decorator;
        if (this.rawDefs.has(node.name) ||
                !this.hasSimpleParameters(node) ||
                hasOwn(node.body, new Set(['Yield', 'YieldFrom', 'Await']))) {
            return 'raw';
        }
        decorator = this.decoratorOf(node);
        if (decorator === undefined) {return 'raw'; }
        if (decorator === null) {
            if (this.target && /^_ring\d+$/.test(node.name)) {
                return 'helper';
            }
            return this.lastDef.get(node.name) === node ? 'definition' :
                'raw';
        }
        return this.target ? 'script' : 'raw';
    };

    // custom block definitions ///////////////////////////////////////////

    Parser.prototype.slotSpecFor = function (annotation, existing) {
        // a type hint as the slot type of a custom block input. Several
        // slot types are written as the same hint ("str" is a text slot,
        // a multi-line one, a code one): if the block's slot already is of
        // a type the hint stands for, it stays what it is.
        var hint = annotation && annotation.t === 'Name' ? annotation.id : '',
            known = {
                float: '%n',
                int: '%n',
                str: '%txt',
                bool: '%b',
                list: '%l'
            };
        if (existing && SnapPython.Generator.prototype.annotationFor(
                existing
            ) === (hint === 'int' ? 'float' : hint)) {
            return existing;
        }
        return Object.prototype.hasOwnProperty.call(known, hint) ?
            known[hint] : '%s';
    };

    Parser.prototype.planDefinition = function (node) {
        // work out the custom block a "def" stands for, before any body is
        // converted (so calls - also recursive ones - can refer to it)
        var existing = this.definitions.get(node.name),
            params = node.args.args,
            returnsValue = false,
            inputs, type, spec, words;

        walk(node.body, each => {
            if (each.t === 'Return' && each.value &&
                    !(each.value.t === 'Constant' && each.value.k === 'none')) {
                returnsValue = true;
            }
        }, FUNCTIONS);
        if (existing && existing.definition &&
                (this.target ? !existing.isGlobal : existing.isGlobal)) {
            // the same block as before: it keeps its label. Its inputs are
            // renamed; ones that are new go to the end of the label, ones
            // that are gone leave it.
            inputs = params.map((param, i) => {
                var old = existing.inputs[i];
                return {
                    id: param.arg,
                    name: (old ? this.ownName(param.arg, [old.name]) : null)
                        || map.snapName(param.arg, this.localCandidates),
                    spec: this.slotSpecFor(param.annotation,
                        old ? old.spec : null)
                };
            });
            words = map.definitionParts(existing.spec).filter(part =>
                part.input === undefined || part.input < inputs.length);
            spec = words.map(part => (part.input === undefined ? part.word :
                "%'" + inputs[part.input].name + "'")).concat(
                inputs.slice(existing.inputs.length).map(input =>
                    "%'" + input.name + "'")
            ).join(' ');
        } else {
            existing = null;
            inputs = params.map(param => ({
                id: param.arg,
                name: map.snapName(param.arg, this.localCandidates),
                spec: this.slotSpecFor(param.annotation)
            }));
            spec = [this.labelFor(node.name)].concat(inputs.map(input =>
                "%'" + input.name + "'")).join(' ');
        }
        if (node.returns && node.returns.t === 'Name' &&
                node.returns.id === 'bool') {
            type = 'predicate';
        } else if (returnsValue) {
            type = 'reporter';
        } else {
            // a custom hat block has no other way to say so in the text
            type = existing && existing.type === 'hat' ? 'hat' : 'command';
        }
        this.definitions.set(node.name, {
            name: node.name,
            definition: existing ? existing.definition : null,
            spec: spec,
            blockSpec: map.blockSpecFor(spec, name => {
                var input = inputs.find(each => each.name === name);
                return input ? input.spec : '%s';
            }),
            type: type,
            isGlobal: !this.target,
            inputs: inputs,
            planned: true
        });
    };

    Parser.prototype.labelFor = function (name) {
        // the label of a new custom block: the words of the function's
        // name ("draw_square" -> "draw square"), so that the name is what
        // generate.js makes of the label again
        var stripped = name.replace(/_$/, ''),
            base = stripped !== name && map.reserved().has(stripped) ?
                stripped : name;
        return base.replace(/(?<=[^_])_+(?=[^_])/g, ' ');
    };

    Parser.prototype.definition = function (node, comment) {
        var record = this.definitions.get(node.name),
            scope = new Scope(null),
            ctx = {scope: scope, kind: record.type},
            chunk = this.chunk(node),
            blocks;
        scope.candidates = this.ownNames.get(node.name) || null;
        record.inputs.forEach(input => {
            scope.locals.set(input.id, input.name);
            scope.params.add(input.id);
        });
        try {
            blocks = this.functionBody(node, ctx);
        } catch (err) {
            if (!(err instanceof Escape)) {throw err; }
            // the function cannot be a custom block after all: start over,
            // so that nothing refers to it as one
            this.rawDefs.add(node.name);
            this.retry = true;
            return;
        }
        this.plan.definitions.push({
            name: node.name,
            spec: record.spec,
            blockSpec: record.blockSpec,
            type: record.type,
            isGlobal: record.isGlobal,
            existing: record.definition,
            inputs: record.inputs,
            xml: SCRIPT(blocks),
            comment: comment,
            text: chunk.text,
            start: chunk.start,
            gap: chunk.gap
        });
    };

    Parser.prototype.chunk = function (node) {
        // the text of a top-level item, with the comment lines right above
        // it: {text, start}
        var start = node.s,
            first = node.decorator_list && node.decorator_list.length ?
                node.decorator_list[0] : null,
            lineStart,
            previous;
        if (first && first.s < start) {
            start = first.s - 1; // the "@"
        }
        // walk back over comment-only lines directly above
        lineStart = this.source.lastIndexOf('\n', start - 1) + 1;
        while (lineStart > 0) {
            previous = this.source.lastIndexOf('\n', lineStart - 2) + 1;
            if (!/^\s*#/.test(this.source.slice(previous, lineStart - 1))) {
                break;
            }
            lineStart = previous;
        }
        return {
            text: this.source.slice(lineStart, this.endOf(node)),
            start: lineStart,
            gap: this.gapBefore(lineStart)
        };
    };

    Parser.prototype.gapBefore = function (lineStart) {
        // how many empty lines are right above the line that starts here
        var above = /(?:[ \t]*\n)*$/.exec(this.source.slice(0, lineStart))[0],
            count = (above.match(/\n/g) || []).length;
        // (the line break that ends the line before is not an empty line)
        return above.length < lineStart ? Math.max(count - 1, 0) : count;
    };

    Parser.prototype.endOf = function (node) {
        // where the text of a statement ends: a comment after it on its
        // last line is part of it
        var rest = /^[ \t]*#[^\n]*/.exec(this.source.slice(node.e));
        return node.e + (rest ? rest[0].length : 0);
    };

    // scripts ////////////////////////////////////////////////////////////

    Parser.prototype.script = function (node, comment) {
        var decorator = this.decoratorOf(node),
            scope = new Scope(null),
            ctx = {scope: scope, kind: 'script'},
            chunk = this.chunk(node),
            params,
            hat,
            blocks,
            lone,
            note;
        scope.candidates = this.ownNames.get(node.name) || null;
        params = node.args.args.map(param => {
            var name = this.localName(param.arg, scope);
            scope.locals.set(param.arg, name);
            scope.params.add(param.arg);
            return name;
        });
        try {
            hat = this.hat(decorator, params, node, ctx, comment);
            blocks = this.functionBody(node, ctx);
        } catch (err) {
            if (!(err instanceof Escape)) {throw err; }
            this.rawDefs.add(node.name);
            this.retry = true;
            return;
        }
        // a lone "return <expr>" under @script is a reporter lying around
        // (unless the value is a mere literal: then it is a "report" block)
        if (hat === null && blocks.length === 1 && node.body.filter(each =>
                !(each.t === 'FunctionDef' && scope.folded.has(each.name))
            ).every(each => each.t === 'Return' && each.value)) {
            lone = /^<block s="doReport"[^>]*>([\s\S]*?)((?:<comment [^>]*>[^<]*<\/comment>)?)<\/block>$/
                .exec(blocks[0]);
            if (lone && isBlock(lone[1])) {
                // its comment, if any, is the reporter's
                note = lone[2];
                lone = lone[1];
                blocks = [note && !/\/>$/.test(lone) ? lone.replace(
                    /(<\/(?:custom-)?block>)$/,
                    match => note + match
                ) : lone];
            }
        }
        this.plan.elements.push({
            kind: hat === null ? 'script' : 'hat',
            xml: (hat || '') + blocks.join(''),
            name: node.name,
            text: chunk.text,
            start: chunk.start,
            gap: chunk.gap,
            segments: [{
                start: chunk.start,
                length: chunk.text.length,
                at: 0,
                gap: chunk.gap
            }]
        });
    };

    Parser.prototype.hat = function (decorator, params, node, ctx, comment) {
        // the hat block of a decorated function, null for @script
        var name = decorator.name,
            args = decorator.args,
            selector = Object.keys(map.hats).find(key =>
                map.hats[key] === name),
            upvars = LIST(params.map(L)),
            note = comment ? COMMENT(comment) : '',
            first = args[0],
            text;

        function fail() {
            throw new Escape('function');
        }
        function literal(arg) {
            if (arg && arg.t === 'Constant' && arg.k === 'str') {
                return arg.v;
            }
            return fail();
        }
        if (name === map.scriptDecorator) {
            if (args.length || params.length) {fail(); }
            return null;
        }
        if (name === map.customHatDecorator) {
            return '<custom-block s="' + esc(literal(first)) + '"' +
                mark(decorator.node) + '>' +
                args.slice(1).map(arg => this.argument(arg, null, ctx))
                    .join('') + note + '</custom-block>';
        }
        if (name === 'when_hat') {
            selector = literal(first);
            return B(selector, args.slice(1).map((arg, i) =>
                this.argument(arg, map.slotsOf(selector)[i], ctx)),
                decorator.node, note);
        }
        switch (selector) {
        case 'receiveGo':
        case 'receiveOnClone':
            if (args.length || params.length) {fail(); }
            return B(selector, [], decorator.node, note);
        case 'receiveKey':
            return B(selector, [
                OPTION(args.length ? literal(first) : 'any key'),
                upvars
            ], decorator.node, note);
        case 'receiveInteraction':
            if (params.length) {fail(); }
            return B(selector, [OPTION(args.length ? literal(first) :
                'clicked')], decorator.node, note);
        case 'receiveMessage':
            text = args.length ? literal(first) : 'any message';
            return B(selector, [
                text === 'green flag' ? OPTION('__shout__go__') :
                    (text === 'any message' ? OPTION(text) : L(text)),
                upvars
            ], decorator.node, note);
        case 'receiveCondition':
        case 'receiveConditionEvent':
            if (params.length || args.length !== 1) {fail(); }
            return B(selector, [
                this.argument(
                    first.t === 'Lambda' && !first.args.args.length ?
                        first.body : fail(),
                    {kind: 'boolean'},
                    ctx
                )
            ], decorator.node, note);
        default:
            return B(selector, args.map((arg, i) =>
                this.argument(arg, map.slotsOf(selector)[i], ctx)
            ).concat(params.length ? [upvars] : []), decorator.node, note);
        }
    };

    Parser.prototype.mainScript = function (items) {
        // the statements at the top level of a sprite's document: what the
        // program does when it starts - a green flag script. Whatever has
        // no block (import, class, a function that has to stay Python)
        // sits in it as Python code, in its place.
        var ctx = {scope: this.module, kind: 'main'},
            blocks = [],
            text = '',
            segments = [],
            previous = null;
        items.forEach(item => {
            var node = item.node,
                chunk = this.chunk(node),
                last = segments[segments.length - 1];
            (item.isRaw ? this.rawBlock(node, item.comment, ctx) :
                this.statement(node, ctx, item.comment)
            ).forEach(xml => blocks.push(xml));
            if (previous && item.index === previous.index + 1) {
                // next to each other in the text: keep what is in between
                last.length = this.endOf(node) - last.start;
                text = text.slice(0, last.at) +
                    this.source.slice(last.start, this.endOf(node));
            } else {
                if (text) {text += '\n\n'; }
                segments.push({
                    start: chunk.start,
                    length: chunk.text.length,
                    at: text.length,
                    gap: chunk.gap
                });
                text += chunk.text;
            }
            previous = item;
        });
        this.plan.elements.push({
            kind: 'main',
            xml: B('receiveGo', []) + blocks.join(''),
            name: null,
            text: text,
            start: segments[0].start,
            gap: segments[0].gap,
            segments: segments
        });
    };

    Parser.prototype.globalStatement = function (node, comment, index) {
        // the Global document: "name = value" declares a global variable;
        // anything else has no block and stays text
        var target = node.t === 'Assign' && node.targets.length === 1 ?
                node.targets[0] : null,
            value = target && target.t === 'Name' ?
                this.literalValue(node.value) : undefined,
            chunk = this.chunk(node),
            last = this.lastExtra,
            lines,
            name;
        if (value !== undefined) {
            name = this.globalName(target.id, true);
            this.newGlobals.delete(name);
            lines = comment ? comment.split('\n') : [];
            if (lines.includes('(value not shown)')) {
                // what generate.js writes for a value that has no literal
                // (a sprite, a costume, a very long list): it stays
                value = undefined;
                lines = lines.filter(line => line !== '(value not shown)');
            }
            this.plan.variables.push({
                name: name,
                value: value,
                declared: true
            });
            this.plan.notes[name] = {
                note: lines.join('\n'),
                order: chunk.start,
                gap: chunk.gap
            };
            return;
        }
        this.claimComments({s: chunk.start, e: this.endOf(node)});
        if (last && last.index === index - 1) {
            // next to each other in the text: one piece
            last.index = index;
            last.text = this.source.slice(last.start, this.endOf(node));
            return;
        }
        this.lastExtra = {
            start: chunk.start,
            text: chunk.text,
            gap: chunk.gap,
            index: index
        };
        this.plan.extras.push(this.lastExtra);
    };

    Parser.prototype.literalValue = function (node) {
        // a constant expression as a plain JavaScript value (lists as
        // arrays), or undefined if it is not constant
        var items, i, item;
        if (node.t === 'Constant') {
            if (node.k === 'int' || node.k === 'float') {
                return typeof node.v === 'number' ? node.v : this.text(node);
            }
            if (node.k === 'str' || node.k === 'bool') {return node.v; }
            if (node.k === 'none') {return ''; }
            return undefined;
        }
        if (node.t === 'UnaryOp' && node.op === 'USub' &&
                node.operand.t === 'Constant' &&
                typeof node.operand.v === 'number') {
            return -node.operand.v;
        }
        if (node.t === 'List' || node.t === 'Tuple') {
            items = [];
            for (i = 0; i < node.elts.length; i += 1) {
                item = this.literalValue(node.elts[i]);
                if (item === undefined) {return undefined; }
                items.push(item);
            }
            return items;
        }
        return undefined;
    };

    // function bodies ////////////////////////////////////////////////////

    Parser.prototype.localsOf = function (body, scope) {
        // Python's rule: a name assigned anywhere in a function is local to
        // it, unless declared global / nonlocal. Answers the ids in order
        // of first appearance: {all, assigned} - a name that is only ever
        // the variable of a loop is in `all` alone.
        var all = [],
            assigned = [],
            add = (id, list) => {
                if (!all.includes(id)) {all.push(id); }
                if (list && !list.includes(id)) {list.push(id); }
            },
            targets = (node, list) => {
                if (!node) {return; }
                if (node.t === 'Name') {
                    add(node.id, list);
                } else if (node.t === 'Tuple' || node.t === 'List') {
                    node.elts.forEach(each => targets(each, list));
                } else if (node.t === 'Starred') {
                    targets(node.value, list);
                }
            },
            isLocal = id => !scope.globals.has(id) && !scope.nonlocals.has(id);
        walk(body, node => {
            switch (node.t) {
            case 'Global':
                node.names.forEach(id => scope.globals.add(id));
                break;
            case 'Nonlocal':
                node.names.forEach(id => scope.nonlocals.add(id));
                break;
            case 'Assign':
                node.targets.forEach(each => targets(each, assigned));
                break;
            case 'AugAssign':
            case 'AnnAssign':
            case 'NamedExpr':
                targets(node.target, assigned);
                break;
            case 'For':
            case 'AsyncFor':
                // a loop block declares its own variable - if the loop
                // becomes a block (see functionBody)
                targets(node.target, node.target.t === 'Name' ? null :
                    assigned);
                break;
            case 'With':
            case 'AsyncWith':
                node.items.forEach(item =>
                    targets(item.optional_vars, assigned));
                break;
            // (what "import" binds - a module, something of it - is left
            // to Python's own namespace, and so is the name of a caught
            // exception, which is gone after its handler)
            case 'FunctionDef':
            case 'AsyncFunctionDef':
            case 'ClassDef':
                add(node.name, assigned);
                return false;
            case 'Lambda':
            case 'ListComp':
            case 'SetComp':
            case 'DictComp':
            case 'GeneratorExp':
                return false; // scopes of their own
            default:
                break;
            }
            return true;
        });
        return {
            all: all.filter(isLocal),
            assigned: assigned.filter(isLocal)
        };
    };

    Parser.prototype.isPythonValue = function (node) {
        // will the value of the expression be something only Python
        // knows - a dictionary, a set, an object of some class, whatever
        // an unknown function answers? (Going by how it is written.)
        var func;
        switch (node.t) {
        case 'Dict':
        case 'Set':
        case 'Tuple':
        case 'DictComp':
        case 'SetComp':
        case 'GeneratorExp':
            return true;
        case 'Constant':
            return !['none', 'bool', 'int', 'float', 'str'].includes(node.k);
        case 'Call':
            func = node.func;
            if (func.t === 'Attribute') {
                return !(func.value.t === 'Name' && func.value.id === 'my') &&
                    !['upper', 'lower'].includes(func.attr);
            }
            if (func.t !== 'Name') {return false; }
            return !this.definitions.has(func.id) &&
                !map.calls().has(func.id) &&
                !Object.prototype.hasOwnProperty.call(this.callForms,
                    func.id);
        default:
            return false;
        }
    };

    Parser.prototype.pythonTyped = function (body) {
        // the names that are assigned such a value somewhere in the code
        // (not counting functions inside it). Blocks that work on lists
        // and texts are not for them: l[i] is "item i + 1 of l" for a
        // list, but something else for a dictionary.
        var names = new Set();
        walk(body, node => {
            var target;
            if (FUNCTIONS.has(node.t)) {return false; }
            if (node.t === 'Assign' && node.targets.length === 1) {
                target = node.targets[0];
            } else if (node.t === 'AnnAssign' || node.t === 'NamedExpr') {
                target = node.target;
            }
            if (target && target.t === 'Name' && node.value &&
                    this.isPythonValue(node.value)) {
                names.add(target.id);
            }
            return true;
        });
        return names;
    };

    Parser.prototype.isPythonObject = function (node, ctx) {
        // is the expression a variable that holds something only Python
        // knows?
        var scope = ctx.scope,
            id = node.id;
        if (node.t !== 'Name') {return false; }
        while (scope) {
            if (scope.pythonTyped && scope.pythonTyped.has(id)) {
                return true;
            }
            if (scope.locals.has(id) || scope.globals.has(id)) {break; }
            scope = scope.parent;
        }
        // a global variable of this document
        return !ctx.scope.find(id) && this.module.pythonTyped.has(id);
    };

    Parser.prototype.functionBody = function (node, ctx) {
        // answer the blocks of a function's body, with "script variables"
        // in front for the locals that need declaring
        var scope = ctx.scope,
            locals = this.localsOf(node.body, scope),
            blocks = [],
            declare;
        scope.pythonTyped = this.pythonTyped(node.body);
        locals.all.forEach(id => {
            if (!scope.locals.has(id)) {
                scope.locals.set(id, this.localName(id, scope));
            }
        });
        this.statements(node.body, ctx).forEach(xml => blocks.push(xml));
        // parameters are there already, the variable of a loop is declared
        // by the loop block (unless the loop stayed Python), helper
        // functions that were folded into a block are gone
        declare = locals.all.filter(id =>
            !scope.params.has(id) && !scope.folded.has(id) &&
                (locals.assigned.includes(id) || !scope.upvars.has(id)));
        if (declare.length) {
            blocks.unshift(B('doDeclareVariables', [
                LIST(declare.map(id => L(scope.locals.get(id))))
            ]));
        }
        return blocks;
    };

    // statements /////////////////////////////////////////////////////////

    Parser.prototype.statements = function (body, ctx) {
        var blocks = [],
            previousEnd = 0,
            pendingComment = null;
        body.forEach((node, i) => {
            var comment = this.commentsFor(node, i === 0 ? 0 : previousEnd),
                made;
            previousEnd = node.endLine;
            if (pendingComment) {
                comment = comment ? pendingComment + '\n' + comment :
                    pendingComment;
                pendingComment = null;
            }
            made = this.statement(node, ctx, comment);
            if (!made.length && comment) {
                pendingComment = comment; // goes to the next block
            }
            made.forEach(xml => blocks.push(xml));
        });
        return blocks;
    };

    Parser.prototype.body = function (nodes, ctx) {
        // the script of a C-shaped slot
        return SCRIPT(this.statements(nodes || [], ctx));
    };

    Parser.prototype.statement = function (node, ctx, comment) {
        // answer the blocks (XML) a statement becomes - usually one
        var handler = this.statementForms[node.t],
            note = comment ? COMMENT(comment) : '',
            result;
        if (RAW_STATEMENTS.has(node.t) || !handler) {
            return this.rawBlock(node, comment, ctx);
        }
        result = handler.call(this, node, ctx, note);
        if (result === null) {
            return this.rawBlock(node, comment, ctx);
        }
        return result;
    };

    Parser.prototype.rawBlock = function (node, comment, ctx) {
        // "python <code>": the statement, verbatim - with what it uses of
        // Snap!'s handed to it, and followed by the blocks that read back
        // what it assigns (see "what crosses" below). Answers the blocks.
        var code = this.text(node),
            first = node.decorator_list && node.decorator_list.length ?
                node.decorator_list[0] : null,
            library = SnapPython.library,
            indent,
            crossing;
        if (ctx.kind !== 'main') {
            // code that leaves the function or loop it is in cannot be
            // run from a block: the construct around it stays Python
            if (hasOwn(node, new Set(['Return', 'Yield', 'YieldFrom',
                    'Await'])) && !FUNCTIONS.has(node.t)) {
                throw new Escape('function');
            }
        }
        if (ctx.inLoop && !LOOPS.has(node.t) && hasLoopExit([node])) {
            throw new Escape('loop');
        }
        if (first) {
            code = this.source.slice(first.s - 1, node.e);
        }
        // continuation lines carry the statement's own indentation
        indent = ' '.repeat(node.col || 0);
        code = code.split('\n').map((line, i) =>
            (i > 0 && line.startsWith(indent) ?
                line.slice(indent.length) : line)).join('\n');
        this.claimComments(node);
        this.plan.usesLibrary = true;
        crossing = this.crossing(code, 'exec', ctx);
        return [library.codeBlock(
            code,
            mark(node),
            comment ? COMMENT(comment) : '',
            crossing.pairs
        )].concat(crossing.backs.map(back => B('doSetVar', [
            L(back.name),
            library.valueBlock(back.id, '', [])
        ])));
    };

    // what crosses ///////////////////////////////////////////////////////

    // Python's variables and Snap!'s are two sets (DECISIONS.md, D15): the
    // code in a "python" block runs in Python's namespace and sees nothing
    // of the script it sits in. So what it uses of Snap!'s is handed to it
    // - python <code> with n = (n) - and what it assigns to a variable of
    // Snap!'s is read back - set n to (python value <n>). Both are plain
    // to see in the blocks; generate.js leaves them out of the text again,
    // which is just the code.

    Parser.prototype.namesOf = function (code, mode) {
        // what a piece of code does with names that are not its own (see
        // py/_snapparse.py): {reads, later, writes, my_reads, my_writes}
        var key = mode + '\n' + code,
            found = this.crossings.get(key),
            parser = SnapPython.runtime ? SnapPython.runtime.parser : null;
        if (found === undefined) {
            try {
                found = parser ? JSON.parse(
                    parser.crossing_json(code, mode)
                ) : null;
            } catch (err) {
                found = null;
            }
            found = found || {reads: [], later: [], writes: [],
                my_reads: [], my_writes: []};
            this.crossings.set(key, found);
        }
        return found;
    };

    Parser.prototype.snapValue = function (id, ctx, isLater) {
        // What Snap! has under a name that Python code uses: {xml, name} -
        // the block that reports it and, for a variable, its name - or
        // null if the name is Python's own. `isLater`: the name is only
        // looked up when a function of the code is called. By then the
        // block is long done: a variable of the script around it and a
        // custom block can be given along for good, anything else is
        // looked up in Python at that time.
        var scope = ctx.scope.find(id),
            record,
            name;
        if (id === '_' && ctx.implicit && !scope) {
            return {xml: EMPTY, name: null}; // the ring's own input
        }
        if (scope) {
            name = scope.locals.get(id);
            return {xml: VAR(name), name: name};
        }
        if (ctx.scope.ringFor(id)) {return null; }
        if (!isLater) {
            if (this.globalById.has(id)) {
                name = this.globalById.get(id);
                return {xml: VAR(name), name: name};
            }
            if (this.inheritedById.has(id)) {
                name = this.inheritedById.get(id);
                return {xml: VAR(name), name: name};
            }
        }
        record = this.ownDefinition(id);
        if (record) {
            // a function of the document that is a custom block: a ring
            // around the block, which Python can call
            return {
                xml: this.ringAround(this.customBlock(record,
                    record.inputs.map(input =>
                        this.emptyFor(map.slot(input.spec)))), record.type),
                name: null
            };
        }
        if (isLater || this.pythonNames.has(id) || this.isPythonName(id)) {
            return null;
        }
        // a variable, if something in the text assigns to it (else run()
        // finds out, and has another go)
        name = this.globalName(id);
        return {xml: VAR(name), name: name};
    };

    Parser.prototype.ownDefinition = function (id) {
        // the custom block a name stands for - the user's, not one of the
        // Python library's (python, print ...), which Python has itself
        var record = this.definitions.get(id),
            library = SnapPython.library;
        return record && !(record.definition && library &&
            library.isLibraryDefinition(record.definition)) ? record : null;
    };

    Parser.prototype.isPythonName = function (id) {
        // a name that Python has without anybody assigning to it: a
        // builtin, a function of the snap API
        return this.isBuiltinName(id) || map.calls().has(id) ||
            Object.prototype.hasOwnProperty.call(this.callForms, id) ||
            Parser.pythonGiven().has(id);
    };

    Parser.pythonGiven = function () {
        // (asked of Python itself, once)
        var parser = SnapPython.runtime ? SnapPython.runtime.parser : null;
        if (!Parser.givenNames) {
            try {
                Parser.givenNames = new Set(JSON.parse(parser.given_names()));
            } catch (err) {
                return new Set();
            }
        }
        return Parser.givenNames;
    };

    Parser.prototype.crossing = function (code, mode, ctx) {
        // for a piece of code that stays Python: {pairs, backs}
        //   pairs  [[name, xml]]  the "with" inputs: what Snap! hands it
        //   backs  [{id, name}]   the variables of Snap!'s to set to what
        //                         Python has under `id` afterwards
        var names = this.namesOf(code, mode),
            pairs = [],
            backs = [],
            has = id => pairs.some(pair => pair[0] === id),
            hand = (id, isLater) => {
                var value;
                if (id === 'my' || has(id)) {return; }
                value = this.snapValue(id, ctx, isLater);
                if (value) {
                    pairs.push([id, value.xml]);
                }
            },
            mine = attr => this.assignable({
                t: 'Attribute',
                value: {t: 'Name', id: 'my'},
                attr: attr
            }, ctx);
        names.reads.forEach(id => hand(id, false));
        names.later.forEach(id => hand(id, true));
        if (mode === 'exec') {
            names.writes.forEach(id => {
                // (handed over as well: should the code not get to
                // assigning it, what is read back is what it was)
                var value = this.pythonNames.has(id) ? null :
                        this.snapValue(id, ctx, false);
                if (value && value.name !== null) {
                    if (!has(id)) {pairs.push([id, value.xml]); }
                    backs.push({id: id, name: value.name});
                }
            });
        }
        if (this.target && !ctx.scope.find('my')) {
            names.my_reads.forEach(attr => {
                pairs.push(['my.' + attr, VAR(mine(attr))]);
            });
            if (mode === 'exec') {
                names.my_writes.forEach(attr => {
                    var name = mine(attr);
                    if (!has('my.' + attr)) {
                        pairs.push(['my.' + attr, VAR(name)]);
                    }
                    backs.push({id: 'my.' + attr, name: name});
                });
            }
        }
        return {pairs: pairs, backs: backs};
    };

    Parser.prototype.askFor = function (node, ctx, note) {
        // input(q) with a question, as the value that is assigned: the
        // "ask" block for it (its answer is what gets assigned), else null
        var first = node.args ? node.args[0] : null;
        if (node.t !== 'Call' || node.func.t !== 'Name' ||
                node.func.id !== 'input' || node.keywords.length ||
                node.args.length !== 1 || first.t === 'Starred' ||
                isEmptyText(first) || ctx.scope.find('input') ||
                this.definitions.has('input')) {
            return null;
        }
        return B('doAsk', [this.argument(first, null, ctx)], node, note);
    };

    Parser.prototype.loop = function (node, ctx, build) {
        // convert a loop; if its body has to leave it in a way blocks
        // cannot (break, continue), keep the whole loop as Python
        var inner = Object.assign({}, ctx, {inLoop: true});
        if ((node.orelse && node.orelse.length) || hasLoopExit(node.body)) {
            return null;
        }
        try {
            return build.call(this, inner);
        } catch (err) {
            if (err instanceof Escape && err.level === 'loop') {
                return null;
            }
            throw err;
        }
    };

    // each handler answers a list of block XML, or null for "keep as code"
    Parser.prototype.statementForms = {
        Pass: function () {
            return [];
        },

        Global: function () {
            return []; // taken care of by the scope analysis
        },

        Nonlocal: function () {
            return [];
        },

        Expr: function (node, ctx, note) {
            var value = node.value,
                xml;
            if (value.t === 'Constant' && value.k === 'str') {
                return null; // a docstring / bare string
            }
            if (value.t !== 'Call') {
                return null;
            }
            xml = this.call(value, ctx, true, note, node);
            return xml === null ? null : [xml];
        },

        Assign: function (node, ctx, note) {
            var target = node.targets[0],
                name,
                asked;
            if (node.targets.length !== 1) {return null; }
            if (target.t === 'Subscript') {
                return this.subscriptAssign(target, node.value, ctx, note,
                    node);
            }
            name = this.assignable(target, ctx);
            if (name === null) {return null; }
            asked = this.askFor(node.value, ctx, note);
            if (asked) {
                // v = input(q): ask, then set v to the answer
                return [asked, B('doSetVar', [
                    L(name),
                    B('getLastAnswer', [])
                ], node)];
            }
            return [B('doSetVar', [
                L(name),
                this.argument(node.value, null, ctx)
            ], node, note)];
        },

        AugAssign: function (node, ctx, note) {
            var name = this.assignable(node.target, ctx),
                getter, value, selector;
            if (name === null) {return null; }
            if (node.op === 'Add') {
                return [B('doChangeVar', [
                    L(name),
                    this.argument(node.value, {kind: 'number'}, ctx)
                ], node, note)];
            }
            if (node.op === 'Sub') {
                return [B('doChangeVar', [
                    L(name),
                    this.negated(node.value, ctx)
                ], node, note)];
            }
            // x *= 2  ->  set x to x * 2
            selector = {
                Mult: 'reportVariadicProduct',
                Div: 'reportQuotient',
                Mod: 'reportModulus',
                Pow: 'reportPower'
            }[node.op];
            if (!selector) {return null; }
            getter = VAR(name);
            value = this.argument(node.value, {kind: 'number'}, ctx);
            return [B('doSetVar', [
                L(name),
                selector === 'reportVariadicProduct' ?
                    B(selector, [LIST([getter, value])]) :
                    B(selector, [getter, value])
            ], node, note)];
        },

        Return: function (node, ctx, note) {
            if (ctx.kind === 'main') {return null; }
            if (!node.value && ctx.kind === 'script') {
                // leaving a script that is not a custom block
                return [B('doStopThis', [OPTION('this script')], node,
                    note)];
            }
            return [B('doReport', [
                node.value ? this.argument(node.value, null, ctx) : EMPTY
            ], node, note)];
        },

        If: function (node, ctx, note) {
            var branches = [],
                current = node,
                isChain = false;
            // "elif" is an If in the else part that starts in the same
            // column; "else: if" is indented
            while (current.orelse.length === 1 &&
                    current.orelse[0].t === 'If' &&
                    current.orelse[0].col === node.col) {
                isChain = true;
                current = current.orelse[0];
                branches.push(this.argument(current.test, {kind: 'boolean'},
                    ctx));
                branches.push(this.body(current.body, ctx));
            }
            if (isChain) {
                if (current.orelse.length) {
                    branches.push(BOOL(true));
                    branches.push(this.body(current.orelse, ctx));
                }
                return [B('doIf', [
                    this.argument(node.test, {kind: 'boolean'}, ctx),
                    this.body(node.body, ctx),
                    LIST(branches)
                ], node, note)];
            }
            if (node.orelse.length) {
                return [B('doIfElse', [
                    this.argument(node.test, {kind: 'boolean'}, ctx),
                    this.body(node.body, ctx),
                    this.body(node.orelse, ctx)
                ], node, note)];
            }
            return [B('doIf', [
                this.argument(node.test, {kind: 'boolean'}, ctx),
                this.body(node.body, ctx),
                LIST([])
            ], node, note)];
        },

        While: function (node, ctx, note) {
            var test = node.test,
                xml = this.loop(node, ctx, inner => {
                    if (test.t === 'Constant' && test.v === true) {
                        return B('doForever', [this.body(node.body, inner)],
                            node, note);
                    }
                    return B('doUntil', [
                        test.t === 'UnaryOp' && test.op === 'Not' ?
                            this.argument(test.operand, {kind: 'boolean'},
                                ctx) :
                            B('reportNot', [this.argument(test,
                                {kind: 'boolean'}, ctx)]),
                        this.body(node.body, inner)
                    ], node, note);
                });
            return xml === null ? null : [xml];
        },

        For: function (node, ctx, note) {
            var target = node.target,
                iter = node.iter,
                isRange = iter.t === 'Call' && iter.func.t === 'Name' &&
                    iter.func.id === 'range' && !iter.keywords.length &&
                    !iter.args.some(arg => arg.t === 'Starred') &&
                    !ctx.scope.find('range'),
                xml;
            if (target.t !== 'Name') {return null; }
            if (!isRange && this.isPythonObject(iter, ctx)) {
                return null; // whatever it is, Python knows how to loop it
            }
            xml = this.loop(node, ctx, inner => {
                var name;
                if (isRange && iter.args.length === 1 && target.id === '_') {
                    ctx.scope.upvars.add('_'); // nothing to declare
                    return B('doRepeat', [
                        this.argument(iter.args[0], {kind: 'number'}, ctx),
                        this.body(node.body, inner)
                    ], node, note);
                }
                name = this.loopVariable(target.id, ctx);
                if (isRange && iter.args.length <= 2) {
                    return B('doFor', [
                        L(name),
                        iter.args.length === 2 ?
                            this.argument(iter.args[0], {kind: 'number'},
                                ctx) : L(0),
                        this.minusOne(iter.args[iter.args.length - 1], ctx),
                        this.body(node.body, inner)
                    ], node, note);
                }
                return B('doForEach', [
                    L(name),
                    this.argument(iter, {kind: 'list'}, ctx),
                    this.body(node.body, inner)
                ], node, note);
            });
            return xml === null ? null : [xml];
        },

        With: function (node, ctx, note) {
            var item = node.items.length === 1 ? node.items[0] : null,
                call = item && !item.optional_vars ? item.context_expr : null;
            if (call && call.t === 'Call' && call.func.t === 'Name' &&
                    call.func.id === 'warp' && !call.args.length &&
                    !call.keywords.length) {
                return [B('doWarp', [this.body(node.body, ctx)], node, note)];
            }
            return null;
        },

        Delete: function (node, ctx, note) {
            var target = node.targets.length === 1 ? node.targets[0] : null,
                index;
            if (!target || target.t !== 'Subscript' ||
                    this.isPythonObject(target.value, ctx)) {
                return null;
            }
            index = this.index(target.slice, ctx);
            if (index === null) {return null; }
            return [B('doDeleteFromList', [
                index,
                this.argument(target.value, {kind: 'list'}, ctx)
            ], node, note)];
        },

        FunctionDef: function (node, ctx, note) {
            // a function inside a function: a ring in a script variable -
            // or, for the helpers generate.js writes, the ring itself
            var ring, name;
            if (!this.hasSimpleParameters(node) ||
                    (node.decorator_list || []).length ||
                    hasOwn(node.body, new Set(['Yield', 'YieldFrom',
                        'Await']))) {
                return null;
            }
            try {
                ring = this.ringFromFunction(node, ctx);
            } catch (err) {
                if (err instanceof Escape && err.level === 'function') {
                    return null; // it stays a Python function
                }
                throw err;
            }
            if (/^_ring\d+$/.test(node.name)) {
                ctx.scope.rings.set(node.name, ring);
                ctx.scope.folded.add(node.name);
                return [];
            }
            if (ctx.scope.kind === 'module') {return null; }
            name = this.assignable({t: 'Name', id: node.name}, ctx);
            return [B('doSetVar', [L(name), ring], node, note)];
        }
    };

    Parser.prototype.assignable = function (target, ctx) {
        // the Snap! name of an assignment target: a variable, or my.<name>;
        // null if it is something else
        var scope, name;
        if (target.t === 'Attribute' && target.value.t === 'Name' &&
                target.value.id === 'my' && !ctx.scope.find('my')) {
            name = map.snapName(target.attr, this.spriteNames);
            if (!this.spriteNames.includes(name) &&
                    !this.plan.spriteVariables.includes(name)) {
                this.plan.spriteVariables.push(name);
            }
            return name;
        }
        if (target.t !== 'Name') {return null; }
        scope = ctx.scope.find(target.id);
        if (scope) {
            return scope.locals.get(target.id);
        }
        // assigning makes the variable, as it does in Python
        return this.globalName(target.id, true);
    };

    Parser.prototype.globalName = function (id, declare) {
        // the global variable an identifier stands for. Assigning to a name
        // the project does not have declares it; merely reading one is
        // remembered - if nothing declares it, it is no variable (run())
        var name = this.globalById.get(id);
        if (name !== undefined) {return name; }
        name = map.snapName(id, this.globalNames);
        if (this.globalNames.includes(name)) {
            this.globalById.set(id, name);
        } else if (declare) {
            this.globalById.set(id, name);
            this.newGlobals.set(name, undefined);
        } else {
            this.globalReads.add(id);
        }
        return name;
    };

    Parser.prototype.loopVariable = function (id, ctx) {
        // the variable a loop block makes for its counter / its item
        var scope = ctx.scope,
            name = scope.locals.get(id) || this.localName(id, scope);
        scope.locals.set(id, name);
        scope.upvars.add(id);
        return name;
    };

    Parser.prototype.subscriptAssign = function (target, value, ctx, note,
        node) {
        // l[i] = x  ->  replace item i + 1 of l with x
        var index = this.isPythonObject(target.value, ctx) ? null :
                this.index(target.slice, ctx);
        if (index === null) {return null; }
        return [B('doReplaceInList', [
            index,
            this.argument(target.value, {kind: 'list'}, ctx),
            this.argument(value, null, ctx)
        ], node, note)];
    };

    Parser.prototype.numberText = function (node) {
        // a number the way it goes into a slot: as written, if Snap! reads
        // that the same way (1.50 stays 1.50), else its value (1_000, 0x1f)
        var text = this.text(node);
        return /^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(text) ? text :
            String(node.v);
    };

    Parser.prototype.isNumber = function (node) {
        return node.t === 'Constant' && (node.k === 'int' ||
            node.k === 'float') && typeof node.v === 'number';
    };

    Parser.prototype.index = function (slice, ctx) {
        // a 0-based Python index as a 1-based Snap! index (XML), or null
        var value;
        if (slice.t === 'Slice' || slice.t === 'JoinedStr' ||
                slice.t === 'Tuple' || (slice.t === 'Constant' &&
                    slice.k !== 'int')) {
            return null; // a key of a dictionary, not an index of a list
        }
        if (slice.t === 'Constant' && typeof slice.v === 'number') {
            return slice.v < 0 ? null : L(slice.v + 1);
        }
        if (slice.t === 'UnaryOp' && slice.op === 'USub' &&
                slice.operand.t === 'Constant' && slice.operand.v === 1) {
            return OPTION('last');
        }
        if (slice.t === 'UnaryOp' && slice.op === 'USub') {
            return null; // other indices from the end have no block
        }
        // i - 1  ->  i
        if (slice.t === 'BinOp' && slice.op === 'Sub' &&
                slice.right.t === 'Constant' && slice.right.v === 1) {
            return this.argument(slice.left, {kind: 'number'}, ctx);
        }
        value = this.argument(slice, {kind: 'number'}, ctx);
        return B('reportVariadicSum', [LIST([value, L(1)])]);
    };

    Parser.prototype.minusOne = function (node, ctx) {
        // range() stops before its end, Snap! counts up to and including it
        if (node.t === 'Constant' && node.k === 'int' &&
                typeof node.v === 'number') {
            return L(node.v - 1);
        }
        if (node.t === 'BinOp' && node.op === 'Add' &&
                node.right.t === 'Constant' && node.right.v === 1) {
            return this.argument(node.left, {kind: 'number'}, ctx);
        }
        return B('reportDifference', [
            this.argument(node, {kind: 'number'}, ctx),
            L(1)
        ]);
    };

    Parser.prototype.negated = function (node, ctx) {
        if (this.isNumber(node)) {
            return L(-node.v);
        }
        return B('reportMonadic', [
            OPTION('neg'),
            this.argument(node, {kind: 'number'}, ctx)
        ]);
    };

    // rings //////////////////////////////////////////////////////////////

    Parser.prototype.ringScope = function (params, ctx) {
        // the scope of a lambda / nested function. A single parameter
        // called "_" is Snap!'s implicit parameter: no formal parameter,
        // and "_" is an empty slot.
        var scope = new Scope(ctx.scope, 'lambda'),
            implicit = params.length === 1 && params[0].arg === '_',
            names = [];
        if (!implicit) {
            params.forEach(param => {
                var name = this.localName(param.arg, scope);
                scope.locals.set(param.arg, name);
                scope.params.add(param.arg);
                names.push(name);
            });
        }
        return {
            ctx: {scope: scope, kind: 'ring', implicit: implicit},
            names: names
        };
    };

    Parser.prototype.lambda = function (node, slot, ctx) {
        var inner, body, params, command = null, wantsValue;
        if (!this.hasSimpleParameters(node)) {return null; }
        inner = this.ringScope(node.args.args, ctx);
        params = LIST(inner.names.map(L));
        body = node.body;
        if (body.t === 'Constant' && body.k === 'none') {
            // lambda: None  -  an empty ring
            return B(this.ringSelector(slot, 'reifyReporter'),
                ['<script></script>', params], node);
        }
        // does the slot the ring sits in expect a reporter?
        wantsValue = !!(slot && slot.kind === 'ring' && slot.ring &&
            slot.ring !== 'reifyScript');
        if (body.t === 'Call') {
            // a command as the body: a command ring - unless the call can
            // also be read as a reporter and that is what is wanted
            command = this.call(body, inner.ctx, true, '', body, true);
            if (!this.lastCallWasCommand) {
                command = null;
            }
            if (command && wantsValue &&
                    this.call(body, inner.ctx, false, '', body) !== null) {
                command = null;
            }
        }
        if (command) {
            return B('reifyScript', [SCRIPT([command]), params], node);
        }
        return this.ringOf(this.expression(body, inner.ctx), params,
            this.ringSelector(slot, 'reifyReporter'), node);
    };

    Parser.prototype.ringOf = function (value, params, selector, node) {
        // a ring that reports the value. A ring holds blocks: if the
        // value is a mere literal, it takes a "report" block to say it.
        if (!isBlock(value)) {
            if (/^<l><bool>/.test(value)) {
                value = B('reportBoolean', [value]);
            } else {
                return B('reifyScript', [
                    SCRIPT([B('doReport', [value])]),
                    params
                ], node);
            }
        }
        return B(selector, ['<autolambda>' + value + '</autolambda>', params],
            node);
    };

    Parser.prototype.ringSelector = function (slot, fallback) {
        return slot && slot.kind === 'ring' && slot.ring ? slot.ring :
            fallback;
    };

    Parser.prototype.ringFromFunction = function (node, ctx) {
        // a nested "def" as a ring
        var inner = this.ringScope(node.args.args, ctx),
            blocks;
        inner.ctx.kind = 'ring-script';
        inner.ctx.scope.kind = 'function';
        // (a lambda is a reporter ring; a def that returns a value is a
        // command ring with a "report" block - as generate.js writes them)
        blocks = this.functionBody(node, inner.ctx);
        return B('reifyScript', [SCRIPT(blocks), LIST(inner.names.map(L))],
            node);
    };

    // arguments //////////////////////////////////////////////////////////

    Parser.prototype.argument = function (node, slot, ctx) {
        // the XML for an expression sitting in a slot of the given kind
        var kind = slot ? slot.kind : 'any',
            text;
        if (node.t === 'Constant') {
            switch (node.k) {
            case 'str':
                if (map.isOption(slot, node.v)) {
                    return OPTION(node.v);
                }
                if (kind === 'option') {
                    // a read-only slot holds an option or, picked from its
                    // menu, a name (of a sprite, a costume ...)
                    return L(node.v);
                }
                return L(node.v);
            case 'int':
            case 'float':
                return L(this.numberText(node));
            case 'bool':
                return kind === 'boolean' ? BOOL(node.v) :
                    B('reportBoolean', [BOOL(node.v)], node);
            case 'none':
                return kind === 'boolean' || kind === 'list' ? '<l/>' :
                    EMPTY;
            default:
                return this.rawExpression(node, ctx);
            }
        }
        if (node.t === 'UnaryOp' && node.op === 'USub' &&
                this.isNumber(node.operand)) {
            return L('-' + this.numberText(node.operand));
        }
        if (node.t === 'Name' && node.id === '_' && ctx.implicit &&
                !ctx.scope.find('_')) {
            return kind === 'boolean' || kind === 'list' ? '<l/>' : EMPTY;
        }
        if (kind === 'color' && node.t === 'Call' && node.func.t === 'Name' &&
                (node.func.id === 'rgb' || node.func.id === 'rgba') &&
                node.args.every(arg => this.isNumber(arg))) {
            text = node.args.map(arg => arg.v);
            if (text.length === 3) {text.push(1); }
            return '<color>' + text.join(',') + '</color>';
        }
        if (kind === 'upvar' || kind === 'variable') {
            if (node.t === 'Constant' && node.k === 'str') {
                return L(node.v);
            }
        }
        if (node.t === 'Lambda') {
            return this.lambda(node, slot, ctx) ||
                this.rawExpression(node, ctx);
        }
        return this.expression(node, ctx, slot);
    };

    Parser.prototype.arguments = function (args, slots, ctx) {
        // call arguments -> the inputs of a block, slot by slot. The
        // trailing arguments fill a variadic slot at the end.
        var result = [],
            last = slots.length - 1,
            i, slot, rest, inner;
        for (i = 0; i < slots.length; i += 1) {
            slot = slots[i];
            if (slot.kind === 'multi' && i === last) {
                rest = args.slice(i);
                if (rest.length === 1 && rest[0].t === 'Starred') {
                    // f(*items): the inputs come as one list
                    result.push(this.expression(rest[0].value, ctx));
                } else if (rest.some(arg => arg.t === 'Starred')) {
                    return null;
                } else {
                    result.push(LIST(rest.map((arg, j) =>
                        this.argument(arg, this.subSlot(slot, j), ctx))));
                }
            } else if (slot.kind === 'multi') {
                // a variadic slot in the middle is written as a list
                if (args[i] && args[i].t === 'List' &&
                        !args[i].elts.some(arg => arg.t === 'Starred')) {
                    inner = args[i].elts;
                    result.push(LIST(inner.map((arg, j) =>
                        this.argument(arg, this.subSlot(slot, j), ctx))));
                } else if (args[i]) {
                    result.push(this.expression(args[i], ctx));
                } else {
                    result.push(LIST([]));
                }
            } else if (i < args.length) {
                if (args[i].t === 'Starred') {return null; }
                result.push(this.argument(args[i], slot, ctx));
            } else {
                result.push(this.emptyFor(slot));
            }
        }
        if (args.length > slots.length &&
                !(slots.length && slots[last].kind === 'multi')) {
            return null; // more arguments than the block has slots
        }
        return result;
    };

    Parser.prototype.subSlot = function (slot, index) {
        // the kind of the index-th input of a variadic slot
        if (slot.slots instanceof Array) {
            return map.slot(slot.slots[index % slot.slots.length]);
        }
        return isString(slot.slots) ? map.slot(slot.slots) : null;
    };

    Parser.prototype.emptyFor = function (slot) {
        switch (slot.kind) {
        case 'boolean':
        case 'list':
        case 'object':
            return '<l/>';
        case 'cslot':
            return '<script></script>';
        case 'ring':
            return B(slot.ring || 'reifyReporter',
                ['<script></script>', LIST([])]);
        case 'multi':
            return LIST([]);
        default:
            return EMPTY;
        }
    };

    // expressions ////////////////////////////////////////////////////////

    Parser.prototype.rawExpression = function (node, ctx) {
        // "python value <code>": the expression, verbatim - with what it
        // uses of Snap!'s handed to it (see "what crosses")
        var code = node.u || this.text(node);
        this.claimComments(node);
        this.plan.usesLibrary = true;
        return SnapPython.library.valueBlock(
            code,
            mark(node),
            this.crossing(code, 'eval', ctx).pairs
        );
    };

    Parser.prototype.expression = function (node, ctx, slot) {
        var handler = this.expressionForms[node.t],
            xml = handler ? handler.call(this, node, ctx, slot) : null;
        return xml === null || xml === undefined ?
            this.rawExpression(node, ctx) : xml;
    };

    Parser.prototype.flatten = function (node, op) {
        // a + b + c is ((a + b) + c): the operands, left to right
        if (node.t === 'BinOp' && node.op === op) {
            return this.flatten(node.left, op).concat([node.right]);
        }
        return [node];
    };

    Parser.prototype.number = function (node, ctx) {
        return this.argument(node, {kind: 'number'}, ctx);
    };

    Parser.prototype.asList = function (node, ctx) {
        return this.argument(node, {kind: 'list'}, ctx);
    };

    Parser.prototype.unwrapStr = function (node) {
        // str(x) -> x (Snap!'s text blocks convert by themselves)
        if (node.t === 'Call' && node.func.t === 'Name' &&
                node.func.id === 'str' && node.args.length === 1 &&
                !node.keywords.length) {
            return node.args[0];
        }
        return node;
    };

    Parser.prototype.isTextual = function (node) {
        return (node.t === 'Constant' && node.k === 'str') ||
            node.t === 'JoinedStr' ||
            (node.t === 'Call' && node.func.t === 'Name' &&
                ['str', 'join', 'letter', 'chr', 'input'].includes(
                    node.func.id)) ||
            (node.t === 'Call' && node.func.t === 'Attribute' &&
                ['lower', 'upper'].includes(node.func.attr));
    };

    var COMPARE = {
        Eq: 'reportVariadicEquals',
        NotEq: 'reportVariadicNotEquals',
        Lt: 'reportVariadicLessThan',
        LtE: 'reportVariadicLessThanOrEquals',
        Gt: 'reportVariadicGreaterThan',
        GtE: 'reportVariadicGreaterThanOrEquals',
        Is: 'reportVariadicIsIdentical'
    };

    // each handler answers the XML of a reporter block, or null / nothing
    // for "keep as code"
    Parser.prototype.expressionForms = {
        Constant: function (node, ctx, slot) {
            return this.argument(node, slot, ctx);
        },

        Name: function (node, ctx) {
            var id = node.id,
                scope = ctx.scope.find(id),
                holder = ctx.scope.ringFor(id),
                ring, record, variants, variant;
            if (id === '_' && ctx.implicit && !scope) {
                return EMPTY;
            }
            if (holder) {
                // a helper function written for a ring of several blocks:
                // the ring goes back to where its name stands
                ring = holder.rings.get(id);
                holder.rings.delete(id);
                return ring;
            }
            if (scope) {
                return VAR(scope.locals.get(id), node);
            }
            if (this.globalById.has(id)) {
                return VAR(this.globalById.get(id), node);
            }
            if (this.inheritedById.has(id)) {
                return VAR(this.inheritedById.get(id), node);
            }
            // a function mentioned by name is that function as a value: a
            // ring around its block, inputs left empty
            record = this.definitions.get(id);
            if (record) {
                return this.ringAround(this.customBlock(record,
                    record.inputs.map(input =>
                        this.emptyFor(map.slot(input.spec))), node),
                    record.type, node);
            }
            if (this.pythonNames.has(id) || this.isBuiltinName(id)) {
                return null;
            }
            variants = map.calls().get(id) || [];
            variant = variants.find(each => each.type !== 'command') ||
                variants[0];
            if (variant) {
                return this.ringAround(
                    B(variant.selector, map.slotsOf(variant.selector).map(
                        each => this.emptyFor(each)
                    )),
                    variant.type,
                    node
                );
            }
            // a variable, if something in the text assigns to it
            return VAR(this.globalName(id), node);
        },

        Attribute: function (node, ctx) {
            if (node.value.t === 'Name' && node.value.id === 'my' &&
                    !ctx.scope.find('my')) {
                return VAR(this.assignable(node, ctx), node);
            }
            return null;
        },

        UnaryOp: function (node, ctx) {
            if (node.op === 'Not') {
                return B('reportNot', [
                    this.argument(node.operand, {kind: 'boolean'}, ctx)
                ], node);
            }
            if (node.op === 'USub') {
                if (this.isNumber(node.operand)) {
                    return L('-' + this.numberText(node.operand));
                }
                return B('reportMonadic', [
                    OPTION('neg'),
                    this.number(node.operand, ctx)
                ], node);
            }
            if (node.op === 'UAdd') {
                return this.expression(node.operand, ctx);
            }
            return null;
        },

        BinOp: function (node, ctx) {
            var parts;
            switch (node.op) {
            case 'Add':
                parts = this.flatten(node, 'Add');
                if (parts.some(each => this.isTextual(each))) {
                    // + on texts joins them
                    return B('reportJoinWords', [LIST(parts.map(each =>
                        this.argument(this.unwrapStr(each), {kind: 'text'},
                            ctx)))], node);
                }
                // (+ on lists is not turned into "append": in Snap! the
                // sum of two lists adds their items, and that is what the
                // sum block of a project means)
                return B('reportVariadicSum', [
                    LIST(parts.map(each => this.number(each, ctx)))
                ], node);
            case 'Mult':
                parts = this.flatten(node, 'Mult');
                return B('reportVariadicProduct', [
                    LIST(parts.map(each => this.number(each, ctx)))
                ], node);
            case 'Sub':
                return B('reportDifference', [
                    this.number(node.left, ctx),
                    this.number(node.right, ctx)
                ], node);
            case 'Div':
                return B('reportQuotient', [
                    this.number(node.left, ctx),
                    this.number(node.right, ctx)
                ], node);
            case 'Mod':
                return B('reportModulus', [
                    this.number(node.left, ctx),
                    this.number(node.right, ctx)
                ], node);
            case 'Pow':
                return B('reportPower', [
                    this.number(node.left, ctx),
                    this.number(node.right, ctx)
                ], node);
            case 'FloorDiv':
                return B('reportMonadic', [
                    OPTION('floor'),
                    B('reportQuotient', [
                        this.number(node.left, ctx),
                        this.number(node.right, ctx)
                    ])
                ], node);
            default:
                return null;
            }
        },

        BoolOp: function (node, ctx) {
            return B(node.op === 'And' ? 'reportVariadicAnd' :
                'reportVariadicOr', [
                LIST(node.values.map(each =>
                    this.argument(each, {kind: 'boolean'}, ctx)))
            ], node);
        },

        Compare: function (node, ctx) {
            var ops = node.ops,
                operands = [node.left].concat(node.comparators),
                pairs;
            if (ops.length === 1 && (ops[0] === 'In' || ops[0] === 'NotIn')) {
                if (this.isPythonObject(operands[1], ctx)) {return null; }
                pairs = B('reportListContainsItem', [
                    this.asList(operands[1], ctx),
                    this.argument(operands[0], null, ctx)
                ], node);
                return ops[0] === 'In' ? pairs : B('reportNot', [pairs]);
            }
            if (ops.length === 1 && ops[0] === 'IsNot') {
                return B('reportNot', [B('reportVariadicIsIdentical', [
                    LIST(operands.map(each => this.argument(each, null, ctx)))
                ])], node);
            }
            if (!ops.every(op => COMPARE[op])) {
                return null;
            }
            if (ops.every(op => op === ops[0])) {
                // a < b < c: one variadic block
                return B(COMPARE[ops[0]], [
                    LIST(operands.map(each => this.argument(each, null, ctx)))
                ], node);
            }
            // a < b <= c: both comparisons, joined by "and"
            return B('reportVariadicAnd', [LIST(ops.map((op, i) =>
                B(COMPARE[op], [LIST([
                    this.argument(operands[i], null, ctx),
                    this.argument(operands[i + 1], null, ctx)
                ])])
            ))], node);
        },

        IfExp: function (node, ctx) {
            return B('reportIfElse', [
                this.argument(node.test, {kind: 'boolean'}, ctx),
                this.argument(node.body, null, ctx),
                this.argument(node.orelse, null, ctx)
            ], node);
        },

        Lambda: function (node, ctx, slot) {
            return this.lambda(node, slot, ctx);
        },

        Call: function (node, ctx) {
            return this.call(node, ctx, false, '', node);
        },

        JoinedStr: function (node, ctx) {
            // f"score: {score}"  ->  join
            var parts = [],
                i, value;
            for (i = 0; i < node.values.length; i += 1) {
                value = node.values[i];
                if (value.t === 'Constant' && value.k === 'str') {
                    parts.push(L(value.v));
                } else if (value.t === 'FormattedValue' &&
                        value.conversion === -1 && !value.format_spec) {
                    parts.push(this.argument(value.value, null, ctx));
                } else {
                    return null; // {x!r}, {x:.2f}
                }
            }
            return B('reportJoinWords', [LIST(parts)], node);
        },

        List: function (node, ctx) {
            var elts = node.elts,
                starred = elts.filter(each => each.t === 'Starred').length;
            if (!starred) {
                return B('reportNewList', [LIST(elts.map(each =>
                    this.argument(each, null, ctx)))], node);
            }
            if (starred === elts.length) {
                return B('reportConcatenatedLists', [LIST(elts.map(each =>
                    this.asList(each.value, ctx)))], node);
            }
            if (elts.length === 2 && elts[1].t === 'Starred') {
                return B('reportCONS', [
                    this.argument(elts[0], null, ctx),
                    this.asList(elts[1].value, ctx)
                ], node);
            }
            return null;
        },

        Subscript: function (node, ctx) {
            var slice = node.slice,
                index;
            if (this.isPythonObject(node.value, ctx)) {
                return null;
            }
            if (slice.t === 'Slice') {
                // l[1:]  ->  all but first of l
                if (slice.lower && slice.lower.t === 'Constant' &&
                        slice.lower.v === 1 && !slice.upper && !slice.step) {
                    return B('reportCDR', [this.asList(node.value, ctx)],
                        node);
                }
                return null;
            }
            index = this.index(slice, ctx);
            if (index === null) {return null; }
            return B('reportListItem', [
                index,
                this.asList(node.value, ctx)
            ], node);
        },

        ListComp: function (node, ctx) {
            var gen = node.generators.length === 1 ? node.generators[0] :
                    null,
                inner, source, mapped, kept, elementIsVariable;
            if (!gen || gen.is_async || gen.target.t !== 'Name' ||
                    gen.ifs.length > 1 ||
                    this.isPythonObject(gen.iter, ctx)) {
                return null;
            }
            source = this.asList(gen.iter, ctx);
            elementIsVariable = node.elt.t === 'Name' &&
                node.elt.id === gen.target.id;
            if (gen.ifs.length) {
                inner = this.ringScope([{arg: gen.target.id}], ctx);
                kept = B('reportKeep', [
                    this.ringOf(
                        this.argument(gen.ifs[0], {kind: 'boolean'},
                            inner.ctx),
                        LIST(inner.names.map(L)),
                        'reifyPredicate',
                        null
                    ),
                    source
                ], elementIsVariable ? node : null);
                if (elementIsVariable) {
                    return kept;
                }
                source = kept;
            }
            inner = this.ringScope([{arg: gen.target.id}], ctx);
            mapped = B('reportMap', [
                this.ringOf(
                    this.expression(node.elt, inner.ctx),
                    LIST(inner.names.map(L)),
                    'reifyReporter',
                    null
                ),
                source
            ], node);
            return mapped;
        }
    };

    Parser.prototype.isBuiltinName = function (id) {
        return map.builtins.has(id) || ['len', 'range', 'print', 'input',
            'str', 'int', 'float', 'bool', 'list', 'dict', 'set', 'tuple',
            'sorted', 'reversed', 'enumerate', 'zip', 'open', 'type',
            'isinstance', 'repr', 'format', 'divmod', 'pow', 'hash', 'id',
            'iter', 'next', 'getattr', 'setattr', 'hasattr', 'vars', 'dir',
            'globals', 'locals', 'exit', 'quit', 'help', 'object', 'super',
            'callable', 'bytes', 'bytearray', 'complex', 'frozenset', 'slice',
            'staticmethod', 'classmethod', 'property', 'Exception'
        ].includes(id);
    };

    Parser.prototype.ringAround = function (blockXML, type, node) {
        if (type === 'command') {
            return B('reifyScript', [SCRIPT([blockXML]), LIST([])], node);
        }
        return B(type === 'predicate' ? 'reifyPredicate' : 'reifyReporter', [
            '<autolambda>' + blockXML + '</autolambda>',
            LIST([])
        ], node);
    };

    // calls //////////////////////////////////////////////////////////////

    Parser.prototype.customBlock = function (record, inputs, node, note) {
        return '<custom-block s="' + esc(record.blockSpec) + '"' +
            (record.isGlobal ? '' : ' scope="local"') + mark(node) + '>' +
            inputs.join('') + (note || '') + '</custom-block>';
    };

    Parser.prototype.call = function (node, ctx, asStatement, note, marked,
        forRing) {
        // a call -> the block it stands for (XML), or null for "keep as
        // code". Sets this.lastCallWasCommand.
        var func = node.func,
            args = node.args,
            xml;
        this.lastCallWasCommand = false;
        if (func.t === 'Name' && (func.id === 'python' ||
                func.id === 'python_value') && !ctx.scope.find(func.id) &&
                !this.ownDefinition(func.id)) {
            xml = this.pythonCall(node, ctx, asStatement, note, marked);
            if (xml !== undefined) {return xml; }
        }
        if (node.keywords.length) {
            return null;
        }
        if (func.t === 'Attribute') {
            return this.methodCall(node, ctx, asStatement, note, marked);
        }
        if (func.t !== 'Name') {
            // (lambda x: x + 1)(3), f()(x) ...: call whatever it is
            return this.ringCall(this.expression(func, ctx), args, ctx,
                asStatement, note, marked);
        }
        // a variable holding a function
        if (this.isVariable(func.id, ctx)) {
            return this.ringCall(this.expression(func, ctx), args, ctx,
                asStatement, note, marked);
        }
        xml = this.specialCall(func.id, node, ctx, asStatement, note, marked);
        if (xml !== undefined) {
            return xml;
        }
        xml = this.definedCall(func.id, node, ctx, asStatement, note, marked,
            forRing);
        if (xml !== undefined) {
            return xml;
        }
        return this.primitiveCall(func.id, node, ctx, asStatement, note,
            marked);
    };

    Parser.prototype.pythonCall = function (node, ctx, asStatement, note,
        marked) {
        // python("code", n=x + 1) / python_value("code", n=...): a
        // "python" block that is handed exactly what the call says - the
        // way generate.js writes a block whose "with" inputs are not just
        // the variables its code names. Answers undefined for "not that".
        var library = SnapPython.library,
            isValue = node.func.id === 'python_value',
            first = node.args[0],
            pairs = [],
            isPlain = node.args.length === 1 && first.t === 'Constant' &&
                first.k === 'str' && isValue !== !!asStatement;
        if (!isPlain) {return undefined; }
        isPlain = node.keywords.every(keyword => {
            var value = keyword.value;
            if (keyword.arg !== null && keyword.arg !== undefined) {
                pairs.push([keyword.arg, this.argument(value, null, ctx)]);
                return true;
            }
            // **{"a name": value}: names that are no identifiers
            if (value.t !== 'Dict' || value.keys.some(key => !key ||
                    key.t !== 'Constant' || key.k !== 'str')) {
                return false;
            }
            value.keys.forEach((key, i) => pairs.push([
                key.v,
                this.argument(value.values[i], null, ctx)
            ]));
            return true;
        });
        if (!isPlain) {return undefined; }
        this.plan.usesLibrary = true;
        this.lastCallWasCommand = !isValue;
        return isValue ? library.valueBlock(first.v, mark(marked), pairs) :
            library.codeBlock(first.v, mark(marked), note, pairs);
    };

    Parser.prototype.isVariable = function (id, ctx) {
        // does the name stand for a variable here (rather than a function
        // of the document or of the snap API)?
        if (ctx.scope.find(id) || ctx.scope.ringFor(id)) {return true; }
        if (this.definitions.has(id)) {return false; }
        return this.globalById.has(id);
    };

    Parser.prototype.ringCall = function (ring, args, ctx, asStatement, note,
        marked) {
        var inputs = args.length === 1 && args[0].t === 'Starred' ?
                this.expression(args[0].value, ctx) :
                (args.some(arg => arg.t === 'Starred') ? null :
                    LIST(args.map(arg => this.argument(arg, null, ctx))));
        if (inputs === null) {return null; }
        this.lastCallWasCommand = !!asStatement;
        return B(asStatement ? 'doRun' : 'evaluate', [ring, inputs], marked,
            note);
    };

    Parser.prototype.definedCall = function (id, node, ctx, asStatement, note,
        marked, forRing) {
        // a call of a custom block
        var record = this.definitions.get(id),
            isCommand,
            slots,
            inputs;
        if (!record) {return undefined; }
        isCommand = record.type === 'command';
        if (isCommand !== !!asStatement && !forRing) {
            return null; // a command where a value is needed, or vice versa
        }
        slots = record.inputs.map(input => map.slot(input.spec));
        inputs = this.arguments(node.args, slots, ctx);
        if (inputs === null || node.args.length < slots.length -
                (slots.length && slots[slots.length - 1].kind === 'multi' ?
                    1 : 0)) {
            return null;
        }
        this.lastCallWasCommand = isCommand;
        return this.customBlock(record, inputs, marked, note);
    };

    Parser.prototype.primitiveCall = function (id, node, ctx, asStatement,
        note, marked) {
        // a call of the snap API: the primitive block of that name
        var args = node.args,
            count = args.length,
            selector,
            info,
            slots,
            inputs;
        if (args.some(arg => arg.t === 'Starred')) {
            // the starred argument stands for a variadic slot: match any
            // block of that name that has one
            selector = (map.calls().get(id) || []).filter(each =>
                each.max === Infinity && args.length - 1 >= each.min &&
                    (each.type === 'command') === !!asStatement
            ).map(each => each.selector)[0];
        } else {
            selector = map.selectorFor(id, count, asStatement);
        }
        if (!selector) {return null; }
        info = map.info(selector);
        if ((info.type === 'command') !== !!asStatement) {
            // "extension(...)" exists as both; anything else is a mismatch
            if (!(asStatement && map.selectorFor(id, count, false))) {
                return null;
            }
            return null;
        }
        slots = map.slotsOf(selector);
        inputs = this.arguments(args, slots, ctx);
        if (inputs === null) {return null; }
        this.lastCallWasCommand = info.type === 'command';
        return B(selector, inputs, marked, note);
    };

    Parser.prototype.methodCall = function (node, ctx, asStatement, note,
        marked) {
        // l.append(x), s.upper() ...
        var func = node.func,
            args = node.args,
            object = func.value,
            list = () => this.asList(object, ctx),
            text = () => this.argument(this.unwrapStr(object),
                {kind: 'text'}, ctx),
            index;
        if (args.some(arg => arg.t === 'Starred') ||
                this.isPythonObject(object, ctx)) {
            return null;
        }
        if (asStatement) {
            this.lastCallWasCommand = true;
            switch (func.attr) {
            case 'append':
                if (args.length !== 1) {return null; }
                return B('doAddToList', [
                    this.argument(args[0], null, ctx),
                    list()
                ], marked, note);
            case 'insert':
                if (args.length !== 2) {return null; }
                index = this.index(args[0], ctx);
                if (index === null) {return null; }
                return B('doInsertInList', [
                    this.argument(args[1], null, ctx),
                    index,
                    list()
                ], marked, note);
            case 'pop':
                if (args.length) {return null; }
                return B('doDeleteFromList', [OPTION('last'), list()],
                    marked, note);
            case 'clear':
                if (args.length) {return null; }
                return B('doDeleteFromList', [OPTION('all'), list()],
                    marked, note);
            default:
                this.lastCallWasCommand = false;
                return null;
            }
        }
        switch (func.attr) {
        case 'lower':
        case 'upper':
            if (args.length) {return null; }
            return B('reportTextAttribute', [
                OPTION(func.attr + ' case'),
                text()
            ], marked);
        case 'append':
            // inside a lambda: a command ring's body
            if (args.length !== 1) {return null; }
            this.lastCallWasCommand = true;
            return B('doAddToList', [
                this.argument(args[0], null, ctx),
                list()
            ], marked, note);
        default:
            return null;
        }
    };

    Parser.prototype.specialCall = function (id, node, ctx, asStatement, note,
        marked) {
        // calls that are written as Python builtins or as helpers of the
        // snap API, but are special blocks. Answers undefined for "not one
        // of these".
        var args = node.args,
            count = args.length,
            first = args[0],
            starred = args.some(arg => arg.t === 'Starred'),
            form = this.callForms[id];
        if (!form || ctx.scope.find(id) || this.definitions.has(id)) {
            return undefined; // the name is the user's own here
        }
        return form.call(this, {
            node: node,
            args: args,
            count: count,
            first: first,
            starred: starred,
            ctx: ctx,
            asStatement: asStatement,
            note: note,
            marked: marked
        });
    };

    function variadic(selector) {
        // min(a, b) / min(items): a variadic block, or its "input list" form
        return function (call) {
            if (call.asStatement || !call.count) {return null; }
            if (call.count === 1 && !call.starred) {
                return B(selector, [this.expression(call.first, call.ctx)],
                    call.marked);
            }
            if (call.starred) {return null; }
            return B(selector, [LIST(call.args.map(arg =>
                this.number(arg, call.ctx)))], call.marked);
        };
    }

    function listForm(selector, slotKind) {
        // sum(items), all(items) ...: the operands as one list
        return function (call) {
            if (call.asStatement || call.count !== 1 || call.starred) {
                return null;
            }
            // sum([a]) was written for a block with a single operand
            if (call.first.t === 'List' && call.first.elts.length < 2 &&
                    !call.first.elts.some(each => each.t === 'Starred')) {
                return B(selector, [LIST(call.first.elts.map(each =>
                    this.argument(each, {kind: slotKind}, call.ctx)))],
                    call.marked);
            }
            return B(selector, [this.expression(call.first, call.ctx)],
                call.marked);
        };
    }

    function monadic(option) {
        return function (call) {
            if (call.asStatement || call.count !== 1 || call.starred) {
                return null;
            }
            return B('reportMonadic', [
                OPTION(option),
                this.number(call.first, call.ctx)
            ], call.marked);
        };
    }

    Parser.prototype.callForms = {
        print: function (call) {
            if (!call.asStatement) {return null; }
            if (call.starred && call.count > 1) {return null; }
            this.plan.usesLibrary = true;
            this.lastCallWasCommand = true;
            return SnapPython.library.printBlock(
                call.starred ? this.expression(call.first.value, call.ctx) :
                    LIST(call.args.map(arg =>
                        this.argument(arg, null, call.ctx))),
                mark(call.marked),
                call.note
            );
        },

        input: function (call) {
            // input(q) is the "ask" block (DECISIONS.md, D16). As a
            // statement it is that block. Where its value is used it is
            // the reporter of the library that asks and reports the
            // answer - except in  v = input(q) , which the assignment
            // turns into the usual two blocks (see askFor).
            if (call.count > 1 || call.starred) {
                return null;
            }
            if (call.asStatement) {
                if (!call.count || isEmptyText(call.first)) {
                    // no question: "ask" would not ask, input() does -
                    // kept as Python, which asks whoever runs it
                    return null;
                }
                this.lastCallWasCommand = true;
                return B('doAsk', [
                    this.argument(call.first, null, call.ctx)
                ], call.marked, call.note);
            }
            this.plan.usesLibrary = true;
            return SnapPython.library.inputBlock(
                call.count ? this.argument(call.first, null, call.ctx) : EMPTY,
                mark(call.marked)
            );
        },

        len: function (call) {
            var inner;
            if (call.asStatement || call.count !== 1 || call.starred ||
                    this.isPythonObject(call.first, call.ctx)) {
                return null;
            }
            inner = this.unwrapStr(call.first);
            if (inner !== call.first || this.isTextual(call.first)) {
                return B('reportTextAttribute', [
                    OPTION('length'),
                    this.argument(inner, {kind: 'text'}, call.ctx)
                ], call.marked);
            }
            return B('reportListAttribute', [
                OPTION('length'),
                this.asList(call.first, call.ctx)
            ], call.marked);
        },

        str: function (call) {
            // str(x): x as a text - join with a single part
            if (call.asStatement || call.count !== 1 || call.starred) {
                return null;
            }
            return B('reportJoinWords', [
                LIST([this.argument(call.first, null, call.ctx)])
            ], call.marked);
        },

        round: function (call) {
            if (call.asStatement || call.count !== 1 || call.starred) {
                return null;
            }
            return B('reportRound', [this.number(call.first, call.ctx)],
                call.marked);
        },

        ord: function (call) {
            if (call.asStatement || call.count !== 1 || call.starred) {
                return null;
            }
            return B('reportUnicode', [
                this.argument(call.first, {kind: 'text'}, call.ctx)
            ], call.marked);
        },

        chr: function (call) {
            if (call.asStatement || call.count !== 1 || call.starred) {
                return null;
            }
            return B('reportUnicodeAsLetter', [
                this.number(call.first, call.ctx)
            ], call.marked);
        },

        range: function (call) {
            // as a value: the numbers themselves
            if (call.asStatement || call.count < 1 || call.count > 2 ||
                    call.starred) {
                return null;
            }
            return B('reportNumbers', [
                call.count === 2 ? this.number(call.args[0], call.ctx) : L(0),
                this.minusOne(call.args[call.count - 1], call.ctx)
            ], call.marked);
        },

        list: function (call) {
            var inner = call.first,
                name = inner && inner.t === 'Call' && inner.func.t === 'Name' &&
                    !inner.keywords.length ? inner.func.id : null,
                selector;
            if (call.asStatement || call.count > 1 || call.starred) {
                return null;
            }
            if (!call.count) {
                return B('reportNewList', [LIST([])], call.marked);
            }
            if (name === 'range' && !call.ctx.scope.find('range')) {
                // list(range(1, 11))  ->  numbers from 1 to 10
                return this.callForms.range.call(this, Object.assign({}, call,
                    {args: inner.args, count: inner.args.length,
                        first: inner.args[0],
                        starred: inner.args.some(a => a.t === 'Starred')}));
            }
            if ((name === 'map' || name === 'filter') &&
                    inner.args.length === 2 &&
                    !inner.args.some(a => a.t === 'Starred')) {
                // list(map(f, items))  ->  map f over items
                selector = name === 'map' ? 'reportMap' : 'reportKeep';
                return B(selector, [
                    this.argument(inner.args[0],
                        map.slotsOf(selector)[0], call.ctx),
                    this.asList(inner.args[1], call.ctx)
                ], call.marked);
            }
            // list(items): a list with its items given as one list
            return B('reportNewList', [this.expression(inner, call.ctx)],
                call.marked);
        },

        abs: monadic('abs'),
        sqrt: monadic('sqrt'),
        sin: monadic('sin'),
        cos: monadic('cos'),
        tan: monadic('tan'),
        asin: monadic('asin'),
        acos: monadic('acos'),
        atan: monadic('atan'),
        ln: monadic('ln'),
        log10: monadic('log'),
        log2: monadic('lg'),
        exp: monadic('e^'),
        sign: monadic('sign'),
        ceiling: monadic('ceiling'),
        floor: monadic('floor'),
        identity: monadic('id'),

        min: variadic('reportVariadicMin'),
        max: variadic('reportVariadicMax'),
        sum: listForm('reportVariadicSum', 'number'),
        product: listForm('reportVariadicProduct', 'number'),
        all: listForm('reportVariadicAnd', 'boolean'),
        any: listForm('reportVariadicOr', 'boolean'),
        all_equal: listForm('reportVariadicEquals', 'any'),
        neighbors_differ: listForm('reportVariadicNotEquals', 'any'),
        all_less: listForm('reportVariadicLessThan', 'any'),
        all_less_or_equal: listForm('reportVariadicLessThanOrEquals', 'any'),
        all_greater: listForm('reportVariadicGreaterThan', 'any'),
        all_greater_or_equal: listForm('reportVariadicGreaterThanOrEquals',
            'any'),
        all_identical: listForm('reportVariadicIsIdentical', 'any'),

        join: function (call) {
            if (call.asStatement) {return null; }
            if (call.starred) {
                if (call.count !== 1) {return null; }
                return B('reportJoinWords', [
                    this.expression(call.first.value, call.ctx)
                ], call.marked);
            }
            return B('reportJoinWords', [LIST(call.args.map(arg =>
                this.argument(arg, {kind: 'text'}, call.ctx)))], call.marked);
        },

        wait_until: function (call) {
            var first = call.first;
            if (!call.asStatement || call.count !== 1 || !first ||
                    first.t !== 'Lambda' || first.args.args.length) {
                return null;
            }
            this.lastCallWasCommand = true;
            return B('doWaitUntil', [
                this.argument(first.body, {kind: 'boolean'}, call.ctx)
            ], call.marked, call.note);
        },

        run: function (call) {
            if (!call.asStatement || !call.count || call.first.t === 'Starred') {
                return null;
            }
            return this.ringCall(
                this.argument(call.first, {kind: 'ring', ring: 'reifyScript'},
                    call.ctx),
                call.args.slice(1), call.ctx, true, call.note, call.marked
            );
        },

        call: function (call) {
            if (call.asStatement || !call.count ||
                    call.first.t === 'Starred') {
                return null;
            }
            return this.ringCall(
                this.argument(call.first,
                    {kind: 'ring', ring: 'reifyReporter'}, call.ctx),
                call.args.slice(1), call.ctx, false, call.note, call.marked
            );
        }
    };

    // entry points ///////////////////////////////////////////////////////

    SnapPython.Parser = Parser;
    SnapPython.parserTools = {esc: esc, L: L, OPTION: OPTION, LIST: LIST,
        SCRIPT: SCRIPT, B: B, COMMENT: COMMENT, walk: walk, Scope: Scope};

    SnapPython.parseText = function (text) {
        // answer a promise for what CPython makes of the text:
        // {ok, tree, comments} or {ok: false, error}
        return SnapPython.runtime.load().then(runtime => {
            if (!runtime.parser) {
                runtime.parser = runtime.pyodide.pyimport('_snapparse');
            }
            return JSON.parse(runtime.parser.parse(text));
        });
    };

    SnapPython.plan = function (text, target, ide) {
        // answer a promise for {ok, errors, plan}
        ide = ide || SnapPython.ide;
        return SnapPython.parseText(text).then(parsed => {
            var parser;
            if (!parsed.ok) {
                return {
                    ok: false,
                    errors: [{
                        line: parsed.error.line,
                        column: parsed.error.column,
                        endLine: parsed.error.endLine,
                        endColumn: parsed.error.endColumn >
                            parsed.error.column ? parsed.error.endColumn :
                            undefined,
                        message: parsed.error.message,
                        severity: 'error'
                    }],
                    status: parsed.error.message
                };
            }
            parser = new Parser(ide, target, text, parsed.tree,
                parsed.comments);
            return {ok: true, errors: [], plan: parser.run()};
        });
    };
}());
