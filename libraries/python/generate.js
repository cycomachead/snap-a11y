/*

    generate.js

    Snap! blocks -> Python text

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
        SnapPython.generate(target, ide)  ->  {text, map, items}

    target is a sprite, the stage, or null for the project's global scope.

        text    the Python source
        map     [{from, to, block}] - for every block the range of text it
                produced (character offsets; a line break is one character)
        items   [{kind, from, to, block | definition | name}] - the
                top-level pieces: 'script', 'definition', 'variable',
                'comment'

    The mapping itself is described in docs/python/DECISIONS.md (D7) and in
    the manual; the names of plain calls come from blockmap.js.

    How it works: expressions are built bottom-up as little records
    {text, prec, marks} - the text, its Python operator precedence (so that
    parentheses are added exactly where needed) and the blocks inside it
    with their offsets. Statements become lines. Everything a statement
    needs to define first (a command ring of several blocks becomes a nested
    def) is written just before that statement.

    prerequisites:
    --------------
    needs blockmap.js, blocks.js, objects.js, byob.js, lists.js

*/

/*global SnapPython, BlockMorph, CommandBlockMorph, ReporterBlockMorph,
HatBlockMorph, RingMorph, CommentMorph, InputSlotMorph, BooleanSlotMorph,
ColorSlotMorph, TemplateSlotMorph, MultiArgMorph, ArgLabelMorph,
CommandSlotMorph, CSlotMorph, ArgMorph, List, StageMorph, isNil, isString*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var map = SnapPython.blockmap,
        P = map.prec,
        INDENT = '    ';

    if (SnapPython.Generator) {return; } // loaded twice

    // code records ///////////////////////////////////////////////////////

    function code(text, prec, marks) {
        return {text: text, prec: prec || P.atom, marks: marks || []};
    }

    function cat() {
        // concatenate strings and code records, answer a code record of
        // atom precedence (the caller sets the precedence it means)
        var text = '',
            marks = [],
            i, part;
        for (i = 0; i < arguments.length; i += 1) {
            part = arguments[i];
            if (isString(part)) {
                text += part;
            } else if (part) {
                part.marks.forEach(mark => marks.push({
                    block: mark.block,
                    from: mark.from + text.length,
                    to: mark.to + text.length
                }));
                text += part.text;
            }
        }
        return code(text, P.atom, marks);
    }

    function joined(parts, separator) {
        var args = [];
        parts.forEach((part, i) => {
            if (i > 0) {args.push(separator); }
            args.push(part);
        });
        return cat.apply(null, args);
    }

    function withPrec(record, prec) {
        record.prec = prec;
        return record;
    }

    function atLeast(record, prec) {
        // parenthesize the record if it binds less tightly than needed
        return record.prec < prec ? cat('(', record, ')') : record;
    }

    function marked(record, block) {
        if (block) {
            record.marks.push({block: block, from: 0, to: record.text.length});
        }
        return record;
    }

    // literals ///////////////////////////////////////////////////////////

    function stringLiteral(value) {
        var text = String(value),
            out = '"',
            i, c, n;
        for (i = 0; i < text.length; i += 1) {
            c = text[i];
            n = text.charCodeAt(i);
            if (c === '\\') {
                out += '\\\\';
            } else if (c === '"') {
                out += '\\"';
            } else if (c === '\n') {
                out += '\\n';
            } else if (c === '\r') {
                out += '\\r';
            } else if (c === '\t') {
                out += '\\t';
            } else if (n < 32 || n === 127) {
                out += '\\x' + ('0' + n.toString(16)).slice(-2);
            } else if (n === 0x2028 || n === 0x2029) {
                out += '\\u' + n.toString(16);
            } else {
                out += c;
            }
        }
        return out + '"';
    }

    function numberLiteral(text) {
        // answer the Python literal for a text that Snap! would read as a
        // number, or null if it is not one
        var trimmed = String(text).trim(),
            n;
        if (trimmed === '') {return null; }
        // already a valid Python literal: keep what the user wrote
        if (/^-?(0|[1-9]\d*)(\.\d*)?([eE][-+]?\d+)?$/.test(trimmed) ||
                /^-?\.\d+([eE][-+]?\d+)?$/.test(trimmed)) {
            return trimmed;
        }
        n = +trimmed;
        if (isNaN(n) || !isFinite(n) || /[^0-9a-fA-FxXoObB.eE+-]/.test(trimmed)) {
            return null;
        }
        return String(n); // e.g. "007" -> 7, "0x10" -> 16
    }

    function valueLiteral(value, budget) {
        // a Python literal for a Snap! value, or null if there is none
        // short enough (used for the initial values of global variables)
        var items, parts, i, part;
        budget = budget === undefined ? 400 : budget;
        if (isNil(value)) {return '0'; }
        if (typeof value === 'boolean') {return value ? 'True' : 'False'; }
        if (typeof value === 'number') {
            return isFinite(value) ? String(value) : null;
        }
        if (isString(value)) {
            if (value.length > budget) {return null; }
            return numberLiteral(value) || stringLiteral(value);
        }
        if (value instanceof List) {
            items = value.itemsArray();
            parts = [];
            for (i = 0; i < items.length; i += 1) {
                part = valueLiteral(items[i], budget - parts.join(', ').length);
                if (part === null) {return null; }
                parts.push(part);
                if (parts.join(', ').length > budget) {return null; }
            }
            return '[' + parts.join(', ') + ']';
        }
        return null;
    }

    // scopes /////////////////////////////////////////////////////////////

    function Scope(parent, avoid) {
        this.parent = parent || null;
        this.locals = new Map();   // Snap! name -> Python name
        this.taken = new Set();    // Python names used by this function
        this.globals = new Set();  // Python names needing "global"
        this.nonlocals = new Set();
        this.counter = 0;          // for generated helper names
        // identifiers a local must not take: Python's own, plus the
        // functions this very script calls (a parameter may be called
        // "size" unless the script also asks for the sprite's size())
        this.avoid = avoid || (parent ? parent.avoid : map.syntaxNames());
    }

    Scope.prototype.declare = function (name) {
        // make the Snap! name a local of this function
        var id, base, count = 1;
        if (this.locals.has(name)) {return this.locals.get(name); }
        base = id = map.identifier(name, false, this.avoid);
        while (this.taken.has(id)) {
            count += 1;
            id = base + '_' + count;
        }
        this.taken.add(id);
        this.locals.set(name, id);
        return id;
    };

    Scope.prototype.find = function (name) {
        // answer {scope, id} of the innermost function that has the Snap!
        // name as a local, or null
        var scope = this;
        while (scope) {
            if (scope.locals.has(name)) {
                return {scope: scope, id: scope.locals.get(name)};
            }
            scope = scope.parent;
        }
        return null;
    };

    Scope.prototype.helperName = function (stem) {
        // a fresh local name for a generated nested function
        var root = this,
            id;
        while (root.parent) {root = root.parent; }
        do {
            root.counter += 1;
            id = stem + root.counter;
        } while (this.isTaken(id));
        this.taken.add(id);
        return id;
    };

    Scope.prototype.isTaken = function (id) {
        var scope = this;
        while (scope) {
            if (scope.taken.has(id)) {return true; }
            scope = scope.parent;
        }
        return false;
    };

    // Generator //////////////////////////////////////////////////////////

    function Generator(ide, target, options) {
        this.ide = ide;
        this.target = target || null;
        // canonical: what the blocks say by themselves - nothing of what
        // was typed (wording, names, order, top-level statements). The
        // same blocks always give the same canonical text: it is their
        // fingerprint.
        this.canonical = !!(options && options.canonical);
        this.lines = [];    // {text, marks}
        this.spans = [];    // statement marks {block, first, last} (lines)
        this.items = [];
        this.chunks = [];   // text written as it was typed, see keep()
        this.definitionNames = map.definitionNames(ide, this.target);
        this.functionNames = new Set(this.definitionNames.values());
        this.problems = [];
    }

    Generator.prototype.run = function () {
        if (this.target) {
            this.spriteDocument();
        } else {
            this.globalDocument();
        }
        return this.result();
    };

    // output /////////////////////////////////////////////////////////////

    Generator.prototype.line = function (indent, record) {
        var prefix = INDENT.repeat(indent),
            text = isString(record) ? record : record.text,
            marks = isString(record) ? [] : record.marks;
        this.lines.push({
            text: text === '' ? '' : prefix + text,
            marks: marks.map(mark => ({
                block: mark.block,
                from: mark.from + prefix.length,
                to: mark.to + prefix.length
            }))
        });
        return this.lines.length - 1;
    };

    Generator.prototype.blank = function (count) {
        // make sure the text so far ends with `count` empty lines
        var have = 0,
            i = this.lines.length - 1;
        if (!this.lines.length) {return; }
        while (i >= 0 && this.lines[i].text === '') {
            have += 1;
            i -= 1;
        }
        for (i = have; i < count; i += 1) {
            this.lines.push({text: '', marks: []});
        }
    };

    Generator.prototype.span = function (block, fromLine) {
        // remember that the statement block produced the lines from
        // fromLine up to the last line written so far
        if (!block || this.lines.length <= fromLine) {return; }
        this.spans.push({
            block: block,
            first: this.lines[fromLine],
            last: this.lines[this.lines.length - 1]
        });
    };

    Generator.prototype.item = function (kind, fromLine, properties, subject) {
        // remember a top-level piece of the document: the lines from
        // fromLine up to the last one written so far. `subject` (optional)
        // is the script / definition / note it stands for: if it came
        // from text, that text's place in the document is known.
        var gap = 0,
            i = fromLine - 1,
            entry = subject && SnapPython.chunks && !this.canonical ?
                SnapPython.chunks.get(subject) : null,
            item;
        if (this.lines.length <= fromLine) {return null; }
        while (i >= 0 && this.lines[i].text === '') {
            gap += 1;
            i -= 1;
        }
        item = Object.assign({
            kind: kind,
            first: this.lines[fromLine],
            last: this.lines[this.lines.length - 1],
            defaultGap: gap
        }, properties || {});
        if (entry && entry.order !== undefined) {
            item.order = entry.order;
            item.gap = entry.gap;
        }
        this.items.push(item);
        return item;
    };

    Generator.prototype.arrange = function () {
        // Put the pieces of the document where they were in the text they
        // came from, with the empty lines they had above them. A piece
        // made of blocks alone goes after the piece it follows by default
        // (custom blocks first, then the scripts from top to bottom).
        var index = new Map(),
            previous = -Infinity,
            pieces,
            lines = [];
        if (!this.items.some(item => item.order !== undefined)) {
            return; // nothing came from text: the default layout
        }
        this.lines.forEach((line, i) => index.set(line, i));
        pieces = this.items.map((item, i) => {
            if (item.order !== undefined) {
                previous = item.order;
            }
            return {item: item, key: previous, sequence: i};
        }).sort((a, b) => a.key - b.key || a.sequence - b.sequence);
        pieces.forEach((piece, i) => {
            var item = piece.item,
                // (no empty lines at the very top, whatever stood there)
                gap = i === 0 ? 0 :
                        (item.gap !== undefined ? item.gap : item.defaultGap),
                k;
            for (k = 0; k < gap; k += 1) {
                lines.push({text: '', marks: []});
            }
            for (k = index.get(item.first); k <= index.get(item.last);
                    k += 1) {
                lines.push(this.lines[k]);
            }
        });
        this.lines = lines;
    };

    Generator.prototype.result = function () {
        var starts = new Map(),
            offset = 0,
            marks = [],
            text;
        this.arrange();
        // no trailing empty lines, one final line break
        while (this.lines.length &&
                this.lines[this.lines.length - 1].text === '') {
            this.lines.pop();
        }
        this.lines.forEach(line => {
            starts.set(line, offset);
            offset += line.text.length + 1;
        });
        text = this.lines.map(line => line.text).join('\n') +
            (this.lines.length ? '\n' : '');
        this.lines.forEach(line => line.marks.forEach(mark =>
            marks.push({
                block: mark.block,
                from: starts.get(line) + mark.from,
                to: starts.get(line) + mark.to
            })
        ));
        this.chunks.forEach(chunk => {
            if (!starts.has(chunk.first)) {return; }
            chunk.marks.forEach(mark => marks.push({
                block: mark.block,
                from: starts.get(chunk.first) + mark.from,
                to: starts.get(chunk.first) + mark.to
            }));
        });
        this.spans.forEach(span => {
            if (!starts.has(span.first) || !starts.has(span.last)) {
                return;
            }
            marks.push({
                block: span.block,
                from: starts.get(span.first) + (span.first.text.length -
                    span.first.text.trimStart().length),
                to: starts.get(span.last) + span.last.text.length
            });
        });
        return {
            text: text,
            map: marks,
            items: this.items.filter(item =>
                starts.has(item.first) && starts.has(item.last)
            ).map(item => Object.assign({}, item, {
                from: starts.get(item.first),
                to: starts.get(item.last) + item.last.text.length
            })).sort((a, b) => a.from - b.from),
            problems: this.problems
        };
    };

    // documents //////////////////////////////////////////////////////////

    Generator.prototype.isOwnDefinition = function (definition) {
        // custom blocks that are part of this extension's own library, or
        // primitives turned into custom blocks, are not the user's code
        return (definition.isBootstrapped && definition.isBootstrapped()) ||
            (SnapPython.library &&
                SnapPython.library.isLibraryDefinition(definition));
    };

    Generator.prototype.verbatim = function (text) {
        // write text as it is; answers the number of its first line
        var from = this.lines.length;
        String(text).split('\n').forEach(line =>
            this.lines.push({text: line, marks: []}));
        return from;
    };

    Generator.prototype.keep = function (subject, kind, properties) {
        // "text that stays yours": a script or a definition that was made
        // from text is written back exactly as it was typed, for as long
        // as its blocks are what that text said (apply.js keeps track).
        // Answers true if it was.
        var entry = SnapPython.keptChunk && !this.canonical ?
                SnapPython.keptChunk(subject) : null,
            from;
        if (!entry) {return false; }
        if (entry.name) {
            this.functionNames.add(entry.name);
        }
        if (entry.segments && entry.segments.length > 1) {
            // the statements at the top level, where functions stood
            // between them: each run of them is a piece of its own
            entry.segments.forEach((segment, i) => {
                var item;
                this.blank(this.lines.length ? 2 : 0);
                from = this.verbatim(entry.text.slice(segment.at,
                    segment.at + segment.length));
                this.chunks.push({
                    first: this.lines[from],
                    marks: (entry.marks || []).filter(mark =>
                        mark.from >= segment.at &&
                            mark.to <= segment.at + segment.length
                    ).map(mark => ({
                        block: mark.block,
                        from: mark.from - segment.at,
                        to: mark.to - segment.at
                    }))
                });
                item = this.item(kind, from, Object.assign(
                    {part: i, parts: entry.segments.length},
                    properties
                ));
                item.order = segment.order;
                item.gap = segment.gap;
            });
            return true;
        }
        this.blank(this.lines.length ? 2 : 0);
        from = this.verbatim(entry.text);
        this.chunks.push({first: this.lines[from], marks: entry.marks || []});
        this.item(kind, from, properties, subject);
        return true;
    };

    Generator.prototype.globalDocument = function () {
        var ide = this.ide,
            vars = ide.globalVariables.vars,
            names = Object.keys(vars).filter(name => !vars[name].isHidden),
            ids = map.uniqueIdentifiers(names, this.functionNames),
            store = SnapPython.store,
            extras = store ? store.get(ide, 'extras', []) : [],
            notes = store ? store.get(ide, 'vars', {}) : {};

        // Python that has no block (import, class ...), kept as text
        extras.forEach(extra => {
            var from, item;
            this.blank(this.lines.length ? 1 : 0);
            from = this.verbatim(extra.text);
            item = this.item('code', from);
            if (!this.canonical) {
                item.order = extra.order;
                item.gap = extra.gap;
            }
        });
        if (extras.length && names.length) {
            this.blank(1);
        }
        names.forEach(name => {
            var literal = valueLiteral(vars[name].value),
                note = Object.prototype.hasOwnProperty.call(notes, name) ?
                    notes[name] : null,
                from = this.lines.length,
                item;
            if (note && note.note) {
                this.commentText(note.note, 0);
            }
            this.line(0, ids.get(name) + ' = ' +
                (literal === null ? '0  # (value not shown)' : literal));
            item = this.item('variable', from, {name: name});
            if (note && note.order !== undefined && !this.canonical) {
                item.order = note.order;
                item.gap = note.gap;
            }
        });
        ide.stage.globalBlocks.forEach(definition => {
            if (!this.isOwnDefinition(definition)) {
                this.definition(definition);
            }
        });
    };

    Generator.prototype.spriteDocument = function () {
        var sprite = this.target;
        (sprite.customBlocks || []).forEach(definition =>
            this.definition(definition));
        sprite.scripts.sortedElements().forEach(element => {
            var from;
            if (element instanceof CommentMorph) {
                this.blank(this.lines.length ? 2 : 0);
                from = this.lines.length;
                this.comment(element, 0);
                this.item('comment', from, {comment: element}, element);
            } else if (element instanceof BlockMorph) {
                this.script(element);
            }
        });
    };

    Generator.prototype.comment = function (comment, indent) {
        this.commentText(comment && comment.text ? comment.text() : '',
            indent);
    };

    Generator.prototype.commentText = function (text, indent) {
        String(text).split('\n').forEach(each =>
            this.line(indent, each.trim() ? '# ' + each.trimEnd() : '#'));
    };

    // functions //////////////////////////////////////////////////////////

    Generator.prototype.uniqueFunctionName = function (wanted) {
        var id = wanted,
            count = 1;
        while (this.functionNames.has(id) || map.reserved().has(id)) {
            count += 1;
            id = wanted + '_' + count;
        }
        this.functionNames.add(id);
        return id;
    };

    Generator.prototype.avoidFor = function (first) {
        // the identifiers the locals of a script must stay clear of
        var names = new Set(map.syntaxNames()),
            visit = element => {
                if (element instanceof BlockMorph) {
                    if (map.selectorOf(element) !== 'reportGetVar') {
                        names.add(this.callName(element));
                    }
                    element.inputs().forEach(visit);
                    if (element.nextBlock && element.nextBlock()) {
                        visit(element.nextBlock());
                    }
                } else if (element instanceof MultiArgMorph ||
                        element instanceof ArgLabelMorph) {
                    element.inputs().forEach(visit);
                } else if (element instanceof CommandSlotMorph &&
                        element.nestedBlock()) {
                    visit(element.nestedBlock());
                }
            };
        if (first) {visit(first); }
        // other functions of the document are called by name, too
        this.functionNames.forEach(each => names.add(each));
        return names;
    };

    Generator.prototype.script = function (top) {
        // a script of the scripting area -> a decorated function
        var scope = new Scope(null, this.avoidFor(top)),
            isHat = top instanceof HatBlockMorph,
            selector = map.selectorOf(top),
            body = isHat ? top.nextBlock() : top,
            params = [],
            decorator,
            name,
            from;

        if (this.keep(top, 'script', {block: top})) {
            return;
        }
        if (top.pyMain && !this.canonical && selector === 'receiveGo' &&
                this.canBeMain(top)) {
            this.mainScript(top, scope);
            return;
        }
        this.blank(this.lines.length ? 2 : 0);
        from = this.lines.length;
        if (isHat) {
            if (top.comment) {
                this.comment(top.comment, 0);
            }
            decorator = this.hat(top, selector, scope, params);
            name = this.uniqueFunctionName(
                (!this.canonical && top.pyName) ||
                    this.hatFunctionName(top, selector)
            );
        } else {
            decorator = code(map.scriptDecorator);
            this.scriptCount = (this.scriptCount || 0) + 1;
            name = this.uniqueFunctionName(
                (!this.canonical && top.pyName) ||
                    'script_' + this.scriptCount
            );
        }
        this.line(0, cat('@', decorator));
        this.functionBody(
            'def ' + name + '(' + params.join(', ') + '):',
            body,
            scope,
            0,
            // a lone reporter is a script that reports its value
            body instanceof ReporterBlockMorph
        );
        if (isHat) {
            this.span(top, from);
        }
        this.item('script', from, {block: top, name: name}, top);
    };

    Generator.prototype.canBeMain = function (top) {
        // can the script be written as statements at the top level of the
        // document? Not if it needs what only a function has: variables
        // of its own, "report".
        var ok = true,
            visit = element => {
                var selector;
                if (!ok || element instanceof RingMorph) {return; }
                if (element instanceof BlockMorph) {
                    selector = map.selectorOf(element);
                    if (selector === 'doDeclareVariables' ||
                            selector === 'doReport') {
                        ok = false;
                        return;
                    }
                    element.inputs().forEach(visit);
                    if (element.nextBlock && element.nextBlock()) {
                        visit(element.nextBlock());
                    }
                } else if (element instanceof MultiArgMorph ||
                        element instanceof ArgLabelMorph) {
                    element.inputs().forEach(visit);
                } else if (element instanceof CommandSlotMorph &&
                        element.nestedBlock()) {
                    visit(element.nestedBlock());
                }
            };
        if (top.nextBlock()) {
            visit(top.nextBlock());
        }
        return ok;
    };

    Generator.prototype.mainScript = function (top, scope) {
        // the script that came from the statements at the top level of the
        // document (parse.js marks it) is written as those again
        var ctx = this.context(scope, 0),
            first = top.nextBlock(),
            from,
            item,
            entry;
        this.blank(this.lines.length ? 2 : 0);
        from = this.lines.length;
        if (top.comment) {
            this.comment(top.comment, 0);
        }
        if (first) {
            this.collectLocals(first, scope);
            this.statements(first, ctx);
        }
        // (written anew, the statements stand together - where the last
        // of them were, which is after everything they may refer to)
        this.span(top, from);
        item = this.item('script', from, {block: top, name: null});
        entry = SnapPython.chunks ? SnapPython.chunks.get(top) : null;
        if (item && entry && entry.segments && entry.segments.length) {
            item.order = entry.segments[entry.segments.length - 1].order;
            item.gap = entry.segments[entry.segments.length - 1].gap;
        }
    };

    Generator.prototype.hatFunctionName = function (hat, selector) {
        // a readable default name: on_flag, on_key_space, on_receive_go ...
        var stem = map.hatFunctionNames[selector] || 'on_event',
            first = hat.inputs()[0],
            detail = '';
        if (first instanceof InputSlotMorph && !first.isEmptySlot()) {
            detail = first.evaluateOption ? first.evaluateOption() : '';
            if (isString(detail) && detail && detail.indexOf('any') !== 0 &&
                    detail !== '__shout__go__') {
                detail = map.identifier(detail, true);
                if (detail && detail !== '_' && detail.length < 24) {
                    return stem + '_' + detail;
                }
            }
        }
        return stem;
    };

    Generator.prototype.hat = function (hat, selector, scope, params) {
        // answer the decorator for a hat block; upvars the hat publishes
        // (the key that was pressed, the data of a message) become
        // parameters of the function
        var ctx = this.context(scope, 0),
            name = map.hats[selector],
            args = [],
            inputs = hat.inputs();

        if (hat.isCustomBlock && !map.isBootstrapped(hat)) {
            // a custom hat block: @when_custom("its spec", inputs...)
            args.push(code(stringLiteral(hat.blockSpec || hat.semanticSpec)));
            inputs.forEach(input => args.push(this.argument(input, ctx)));
            return marked(
                cat(map.customHatDecorator, '(', joined(args, ', '), ')'),
                hat
            );
        }
        if (!name) {
            name = 'when_hat';
            args.push(code(stringLiteral(selector)));
        }
        inputs.forEach(input => {
            if (input instanceof MultiArgMorph &&
                    input.inputs().every(each =>
                        each instanceof TemplateSlotMorph)) {
                // upvar(s): parameters, not decorator arguments
                input.inputs().forEach(each =>
                    params.push(scope.declare(each.contents())));
            } else if (input instanceof TemplateSlotMorph) {
                params.push(scope.declare(input.contents()));
            } else if (selector === 'receiveCondition' ||
                    selector === 'receiveConditionEvent') {
                // evaluated again and again: a function
                args.push(this.lambdaOf(input, ctx));
            } else if (selector === 'receiveGo') {
                return;
            } else {
                args.push(this.argument(input, ctx));
            }
        });
        if (selector === 'receiveMessage' && args.length &&
                args[0].text === '"__shout__go__"') {
            // "when I receive <green flag>"
            args[0] = code('"green flag"');
        }
        return marked(
            args.length || name === 'when_hat' ?
                cat(name, '(', joined(args, ', '), ')') : code(name),
            hat
        );
    };

    Generator.prototype.lambdaOf = function (input, ctx) {
        // a zero-argument function evaluating the input
        var inner = this.context(new Scope(ctx.scope), ctx.indent),
            body = this.argument(input, inner);
        return withPrec(cat('lambda: ', atLeast(body, P.ternary)), P.lambda);
    };

    Generator.prototype.definition = function (definition) {
        // a custom block definition -> def
        var scope = new Scope(null, this.avoidFor(
                definition.body ? definition.body.expression : null
            )),
            name = this.definitionNames.get(definition) ||
                this.uniqueFunctionName(
                    map.identifier(map.definitionWords(definition) || 'block')
                ),
            params,
            annotation = '',
            body = definition.body ? definition.body.expression : null,
            from;

        if (this.keep(definition, 'definition', {definition: definition,
                name: name})) {
            return;
        }
        this.blank(this.lines.length ? 2 : 0);
        from = this.lines.length;
        if (definition.comment) {
            this.comment(definition.comment, 0);
        }
        params = definition.inputNames().map(input => {
            var id = scope.declare(input),
                type = this.annotationFor(definition.typeOf(input));
            return id + (type ? ': ' + type : '');
        });
        if (definition.type === 'predicate') {
            annotation = ' -> bool';
        }
        (definition.variableNames || []).forEach(each => scope.declare(each));
        this.functionBody(
            'def ' + name + '(' + params.join(', ') + ')' + annotation + ':',
            body,
            scope,
            0,
            false,
            definition.variableNames || []
        );
        this.item('definition', from, {definition: definition, name: name},
            definition);
    };

    Generator.prototype.annotationFor = function (slotSpec) {
        // the declared type of a custom block input as a type hint
        switch (slotSpec) {
        case '%n':
            return 'float';
        case '%txt':
        case '%mlt':
        case '%code':
            return 'str';
        case '%b':
        case '%boolUE':
            return 'bool';
        case '%l':
            return 'list';
        default:
            return '';
        }
    };

    Generator.prototype.context = function (scope, indent, implicit) {
        return {scope: scope, indent: indent, implicit: implicit || null};
    };

    Generator.prototype.functionBody = function (
        header,
        first,
        scope,
        indent,
        isLoneReporter,
        initialize
    ) {
        // write "def ...:" and the body; `first` is the first block (or a
        // lone reporter, or null)
        var ctx = this.context(scope, indent + 1),
            headerLine = this.line(indent, header),
            declarationsAt,
            before,
            value,
            names;

        declarationsAt = this.lines.length;
        (initialize || []).forEach(name =>
            this.line(indent + 1, scope.locals.get(name) + ' = 0'));
        before = this.lines.length;
        if (first) {
            this.collectLocals(first, scope);
        }
        if (isLoneReporter) {
            if (first.comment) {
                this.comment(first.comment, indent + 1);
            }
            this.nestedComments(first).forEach(each =>
                this.comment(each, indent + 1));
            value = this.expression(first, ctx);
            this.line(indent + 1, cat('return ', value));
        } else if (first) {
            this.statements(first, ctx);
        }
        if (this.lines.length === before && !(initialize || []).length) {
            this.line(indent + 1, 'pass');
        }
        // "global" / "nonlocal" go first; they are only known now
        names = Array.from(scope.nonlocals).sort();
        if (names.length) {
            this.insertLine(declarationsAt, indent + 1,
                'nonlocal ' + names.join(', '));
        }
        names = Array.from(scope.globals).sort();
        if (names.length) {
            this.insertLine(declarationsAt, indent + 1,
                'global ' + names.join(', '));
        }
        return headerLine;
    };

    Generator.prototype.insertLine = function (index, indent, text) {
        // (spans and items hold on to their lines, not to line numbers)
        this.lines.splice(index, 0, {
            text: INDENT.repeat(indent) + text,
            marks: []
        });
    };

    Generator.prototype.collectLocals = function (first, scope) {
        // declare the variables a script makes for itself: "script
        // variables", loop counters and other upvars - anywhere in the
        // script, but not inside rings (those are functions of their own)
        var visit = element => {
            var selector;
            if (element instanceof RingMorph) {return; }
            if (element instanceof TemplateSlotMorph) {
                scope.declare(element.contents());
                return;
            }
            if (element instanceof BlockMorph) {
                selector = map.selectorOf(element);
                if (selector === 'reportGetVar') {return; }
                element.inputs().forEach(visit);
                if (element.nextBlock && element.nextBlock()) {
                    visit(element.nextBlock());
                }
                return;
            }
            if (element instanceof MultiArgMorph ||
                    element instanceof ArgLabelMorph) {
                element.inputs().forEach(visit);
                return;
            }
            if (element instanceof CommandSlotMorph) {
                if (element.nestedBlock()) {
                    visit(element.nestedBlock());
                }
            }
        };
        visit(first);
    };

    // variables //////////////////////////////////////////////////////////

    Generator.prototype.variable = function (name, ctx, isAssigned) {
        // answer the Python spelling of a Snap! variable in this context
        var found = ctx.scope.find(name),
            id;
        if (found) {
            if (isAssigned && found.scope !== ctx.scope) {
                ctx.scope.nonlocals.add(found.id);
            }
            return found.id;
        }
        if (map.isSpriteVariable(name, this.target)) {
            return 'my.' + map.identifier(name);
        }
        id = this.globalName(name);
        if (isAssigned) {
            ctx.scope.globals.add(id);
        }
        return id;
    };

    Generator.prototype.globalName = function (name) {
        // global variables are named in the order the project lists them,
        // the same way in every document
        var vars, names;
        if (!this.globalIds) {
            vars = this.ide.globalVariables.vars;
            names = Object.keys(vars).filter(each => !vars[each].isHidden);
            this.globalIds = map.uniqueIdentifiers(
                names,
                new Set(map.definitionNames(this.ide, null).values())
            );
        }
        return this.globalIds.get(name) || map.identifier(name);
    };

    // statements /////////////////////////////////////////////////////////

    Generator.prototype.statements = function (first, ctx) {
        var library = SnapPython.library,
            block = first,
            code = null, // Python code whose outcome may be read back next
            back;
        while (block) {
            back = code === null ? null :
                library.readBackOf(block, ctx, this);
            if (back !== null && library.mentions(code, back)) {
                // "set n to (python value <n>)" right after Python code
                // that names n: the way what the code assigns gets to
                // Snap!'s variable (parse.js puts it there). In the text
                // the assignment is in the code itself.
                this.variable(block.inputs()[0].evaluateOption(), ctx, true);
            } else if (this.askAndSet(block, ctx)) {
                // (two blocks, one line: the "set" is done as well)
                block = block.nextBlock();
                code = null;
            } else {
                this.statement(block, ctx);
                code = library && library.isBare(block, ctx, this) ?
                    library.codeOf(block) : null;
            }
            block = block.nextBlock ? block.nextBlock() : null;
        }
    };

    Generator.prototype.isPrimitive = function (block, selector) {
        // is the block that primitive - and not a custom block which only
        // has its name?
        return block instanceof BlockMorph &&
            map.selectorOf(block) === selector &&
            !(block.isCustomBlock && !map.isBootstrapped(block));
    };

    Generator.prototype.askAndSet = function (block, ctx) {
        // "ask <q> and wait" directly followed by "set v to (answer)" is
        // what Python writes as  v = input(q)  - the usual two blocks, the
        // usual one line (DECISIONS.md, D16). Writes the line and answers
        // true if the block and its next one are that.
        var next = block.nextBlock ? block.nextBlock() : null,
            from = this.lines.length,
            question,
            inputs,
            target;
        if (!next || !this.isPrimitive(block, 'doAsk') ||
                !this.isPrimitive(next, 'doSetVar') || next.comment) {
            return false;
        }
        question = block.inputs()[0];
        inputs = next.inputs();
        if ((question instanceof InputSlotMorph && question.isEmptySlot()) ||
                !(inputs[0] instanceof InputSlotMorph) ||
                inputs[0].isEmptySlot() ||
                !(this.isPrimitive(inputs[1], 'getLastAnswer') ||
                    this.isPrimitive(inputs[1], 'reportLastAnswer')) ||
                inputs[1].comment) {
            return false;
        }
        if (block.comment) {
            this.comment(block.comment, ctx.indent);
        }
        this.nestedComments(block).forEach(each =>
            this.comment(each, ctx.indent));
        target = this.variable(inputs[0].evaluateOption(), ctx, true);
        this.line(ctx.indent, cat(
            target,
            ' = ',
            marked(cat('input(', this.argument(question, ctx), ')'), block)
        ));
        this.span(next, from);
        return true;
    };

    Generator.prototype.spells = function (text, ctx) {
        // is the text what a variable of Snap!'s is called here?
        var scope = ctx.scope,
            own = /^my\.(.+)$/.exec(text),
            vars;
        if (own) {
            vars = this.target && this.target.variables ?
                this.target.variables.vars : {};
            return Object.keys(vars).some(name =>
                map.identifier(name) === own[1]);
        }
        while (scope) {
            if (Array.from(scope.locals.values()).includes(text)) {
                return true;
            }
            scope = scope.parent;
        }
        this.globalName('');
        return Array.from(this.globalIds.values()).includes(text);
    };

    Generator.prototype.body = function (slot, ctx) {
        // the script inside a C-shaped slot, one level deeper
        var inner = this.context(ctx.scope, ctx.indent + 1, ctx.implicit),
            nested = slot && slot.nestedBlock ? slot.nestedBlock() : null,
            before = this.lines.length;
        if (nested instanceof ReporterBlockMorph) {
            // a reporter dropped into a C-slot (auto-ring)
            this.line(inner.indent, this.expression(nested, inner));
        } else if (nested) {
            this.statements(nested, inner);
        }
        if (this.lines.length === before) {
            this.line(inner.indent, 'pass');
        }
    };

    Generator.prototype.nestedComments = function (block) {
        // the comments on the reporters inside a statement: in the text
        // they go above it, together with its own (scripts in C-shaped
        // slots and in rings are statements themselves)
        var found = [],
            visit = (element, isTop) => {
                var nested;
                if (element instanceof BlockMorph) {
                    if (!isTop && element.comment) {
                        found.push(element.comment);
                    }
                    element.inputs().forEach(input => visit(input, false));
                } else if (element instanceof MultiArgMorph ||
                        element instanceof ArgLabelMorph) {
                    element.inputs().forEach(input => visit(input, false));
                } else if (element && element.nestedBlock) {
                    nested = element.nestedBlock();
                    if (nested instanceof ReporterBlockMorph) {
                        visit(nested, false);
                    }
                }
            };
        visit(block, true);
        return found;
    };

    Generator.prototype.statement = function (block, ctx) {
        var from = this.lines.length,
            selector = map.selectorOf(block),
            handler = this.statementForms[selector],
            record;
        if (block.comment) {
            this.comment(block.comment, ctx.indent);
        }
        this.nestedComments(block).forEach(each =>
            this.comment(each, ctx.indent));
        if (SnapPython.library &&
                SnapPython.library.statement(block, ctx, this)) {
            // a "python" block: the lines are the code it holds
            this.span(block, from);
            return;
        }
        if (block instanceof ReporterBlockMorph) {
            // a reporter where a command is expected
            this.line(ctx.indent, this.expression(block, ctx));
        } else if (handler && !(block.isCustomBlock &&
                !map.isBootstrapped(block))) {
            if (handler.call(this, block, ctx) === false) {
                record = this.call(block, ctx);
                this.line(ctx.indent, record);
            }
        } else {
            record = this.call(block, ctx);
            this.line(ctx.indent, record);
        }
        this.span(block, from);
    };

    // each handler writes the lines of one command block. Answering
    // `false` means "not one of my cases, write the plain call instead".
    Generator.prototype.statementForms = {
        doAsk: function (block, ctx) {
            // "ask ... and wait" is Python's input(): one thing, asked on
            // the stage whoever runs it (D16). answer() has what was
            // entered. (Without a question the block asks nothing - that
            // is not input(), and is written by the block's own name.)
            var question = block.inputs()[0];
            if (question instanceof InputSlotMorph && question.isEmptySlot()) {
                return false;
            }
            this.line(ctx.indent, cat(
                'input(',
                this.argument(question, ctx),
                ')'
            ));
        },

        doSetVar: function (block, ctx) {
            var inputs = block.inputs(),
                target,
                value;
            if (!(inputs[0] instanceof InputSlotMorph) ||
                    inputs[0].isEmptySlot()) {
                return false; // the variable's name is computed
            }
            target = this.variable(inputs[0].evaluateOption(), ctx, true);
            if (inputs[1] instanceof RingMorph && ctx.indent > 0 &&
                    target.indexOf('.') < 0) {
                // a function of several statements is written as a def
                // of that name (at the top level a def is a custom block)
                value = this.ring(inputs[1], ctx, target);
                if (value.text === target) {return; }
            } else {
                value = this.argument(inputs[1], ctx);
            }
            this.line(ctx.indent, cat(target, ' = ', value));
        },

        doChangeVar: function (block, ctx) {
            var inputs = block.inputs(),
                name,
                delta,
                value;
            if (!(inputs[0] instanceof InputSlotMorph) ||
                    inputs[0].isEmptySlot()) {
                return false;
            }
            name = this.variable(inputs[0].evaluateOption(), ctx, true);
            delta = inputs[1];
            if (delta instanceof BlockMorph &&
                    map.selectorOf(delta) === 'reportMonadic' &&
                    !delta.isCustomBlock &&
                    this.optionOf(delta.inputs()[0]) === 'neg') {
                // change by (neg x)  ->  -= x
                this.line(ctx.indent, cat(name, ' -= ', marked(atLeast(
                    this.argument(delta.inputs()[1], ctx),
                    P.ternary
                ), delta)));
                return;
            }
            value = this.argument(delta, ctx);
            if (delta instanceof InputSlotMorph &&
                    /^-\d/.test(value.text)) {
                this.line(ctx.indent, name + ' -= ' + value.text.slice(1));
                return;
            }
            this.line(ctx.indent, cat(name, ' += ',
                atLeast(value, P.ternary)));
        },

        doDeclareVariables: function (block, ctx) {
            // Python needs no declaration, but a variable that is declared
            // and never set would not exist: give it Snap!'s initial value
            var names = block.inputs()[0].inputs().map(each =>
                    each.contents()),
                assigned = this.assignedIn(block.topBlock());
            // (Python code in a block that mentions the variable is taken
            // to see to it itself: "for n in ...", "with ... as f")
            names.filter(name => !assigned.has(name) &&
                !this.assignedCache.words.has(this.variable(name, ctx))
            ).forEach(name =>
                this.line(ctx.indent, this.variable(name, ctx) + ' = 0'));
        },

        doIf: function (block, ctx) {
            var inputs = block.inputs(),
                branches = inputs[2] ? inputs[2].inputs() : [],
                conditions = [],
                i;
            // all conditions first: anything they need defined must not
            // end up between "if" and "elif"
            conditions.push(this.condition(inputs[0], ctx));
            for (i = 0; i + 1 < branches.length; i += 2) {
                conditions.push(
                    i + 2 >= branches.length && this.isTrueSlot(branches[i]) ?
                        null : this.condition(branches[i], ctx)
                );
            }
            this.line(ctx.indent, cat('if ', conditions[0], ':'));
            this.body(inputs[1], ctx);
            for (i = 0; i + 1 < branches.length; i += 2) {
                if (conditions[i / 2 + 1] === null) {
                    this.line(ctx.indent, 'else:');
                } else {
                    this.line(ctx.indent,
                        cat('elif ', conditions[i / 2 + 1], ':'));
                }
                this.body(branches[i + 1], ctx);
            }
        },

        doIfElse: function (block, ctx) {
            var inputs = block.inputs();
            this.line(ctx.indent,
                cat('if ', this.condition(inputs[0], ctx), ':'));
            this.body(inputs[1], ctx);
            this.line(ctx.indent, 'else:');
            this.body(inputs[2], ctx);
        },

        doRepeat: function (block, ctx) {
            var inputs = block.inputs();
            this.line(ctx.indent, cat(
                'for _ in range(',
                this.argument(inputs[0], ctx),
                '):'
            ));
            this.body(inputs[1], ctx);
        },

        doForever: function (block, ctx) {
            this.line(ctx.indent, 'while True:');
            this.body(block.inputs()[0], ctx);
        },

        doUntil: function (block, ctx) {
            var inputs = block.inputs(),
                condition = inputs[0],
                test;
            if (condition instanceof BlockMorph && !condition.isCustomBlock &&
                    map.selectorOf(condition) === 'reportNot') {
                // repeat until not c  ->  while c
                test = marked(atLeast(this.argument(
                    condition.inputs()[0],
                    ctx
                ), P.ternary), condition);
                this.line(ctx.indent, cat('while ', test, ':'));
            } else {
                test = this.condition(condition, ctx);
                this.line(ctx.indent,
                    cat('while not ', atLeast(test, P.not), ':'));
            }
            this.body(inputs[1], ctx);
        },

        doFor: function (block, ctx) {
            var inputs = block.inputs(),
                name = this.variable(inputs[0].contents(), ctx),
                start = this.argument(inputs[1], ctx),
                end = this.plusOne(inputs[2], ctx);
            this.line(ctx.indent, inputs[1] instanceof InputSlotMorph &&
                    start.text === '0' ?
                cat('for ', name, ' in range(', end, '):') :
                cat('for ', name, ' in range(', start, ', ', end, '):'));
            this.body(inputs[3], ctx);
        },

        doForEach: function (block, ctx) {
            var inputs = block.inputs(),
                name = this.variable(inputs[0].contents(), ctx),
                list = this.argument(inputs[1], ctx);
            this.line(ctx.indent, cat(
                'for ', name, ' in ', atLeast(list, P.or), ':'
            ));
            this.body(inputs[2], ctx);
        },

        doWaitUntil: function (block, ctx) {
            this.line(ctx.indent, cat(
                'wait_until(',
                this.lambdaOf(block.inputs()[0], ctx),
                ')'
            ));
        },

        doWarp: function (block, ctx) {
            this.line(ctx.indent, 'with warp():');
            this.body(block.inputs()[0], ctx);
        },

        doReport: function (block, ctx) {
            var value = this.argument(block.inputs()[0], ctx);
            this.line(ctx.indent, cat('return ', value));
        },

        doRun: function (block, ctx) {
            var inputs = block.inputs(),
                callee = inputs[0];
            if (callee instanceof RingMorph || !(callee instanceof BlockMorph)) {
                return false; // run(lambda: ..., args)
            }
            this.line(ctx.indent, this.directCall(callee, inputs[1], ctx));
        },

        doAddToList: function (block, ctx) {
            var inputs = block.inputs();
            this.line(ctx.indent, cat(
                atLeast(this.argument(inputs[1], ctx), P.atom),
                '.append(',
                this.argument(inputs[0], ctx),
                ')'
            ));
        },

        doDeleteFromList: function (block, ctx) {
            var inputs = block.inputs(),
                list = () => atLeast(this.argument(inputs[1], ctx), P.atom),
                option = this.optionOf(inputs[0]),
                index;
            if (option === 'last') {
                this.line(ctx.indent, cat(list(), '.pop()'));
            } else if (option === 'all') {
                this.line(ctx.indent, cat(list(), '.clear()'));
            } else {
                index = this.index(inputs[0], ctx);
                if (!index) {return false; }
                this.line(ctx.indent, cat('del ', list(), '[', index, ']'));
            }
        },

        doInsertInList: function (block, ctx) {
            var inputs = block.inputs(),
                index = this.index(inputs[1], ctx);
            if (!index) {return false; }
            this.line(ctx.indent, cat(
                atLeast(this.argument(inputs[2], ctx), P.atom),
                '.insert(',
                index,
                ', ',
                this.argument(inputs[0], ctx),
                ')'
            ));
        },

        doReplaceInList: function (block, ctx) {
            var inputs = block.inputs(),
                index = this.optionOf(inputs[0]) === 'last' ? code('-1') :
                    this.index(inputs[0], ctx);
            if (!index) {return false; }
            this.line(ctx.indent, cat(
                atLeast(this.argument(inputs[1], ctx), P.atom),
                '[',
                index,
                '] = ',
                atLeast(this.argument(inputs[2], ctx), P.ternary)
            ));
        }
    };

    Generator.prototype.assignedIn = function (top) {
        // the names a script sets or changes somewhere (cached per script)
        var names = new Set(),
            words = new Set(),
            library = SnapPython.library,
            visit;
        if (this.assignedCache && this.assignedCache.top === top) {
            return this.assignedCache.names;
        }
        visit = element => {
            var selector, slot, code;
            if (element instanceof BlockMorph) {
                selector = map.selectorOf(element);
                if (library && element.isCustomBlock &&
                        library.roleOf(element.definition)) {
                    code = library.codeOf(element);
                    (code ? code.match(/[\p{L}_][\p{L}\p{N}_]*/gu) || [] : [])
                        .forEach(word => words.add(word));
                }
                if (selector === 'doSetVar' || selector === 'doChangeVar') {
                    slot = element.inputs()[0];
                    if (slot instanceof InputSlotMorph) {
                        names.add(slot.evaluateOption());
                    }
                } else if (selector === 'doFor' || selector === 'doForEach') {
                    names.add(element.inputs()[0].contents());
                }
                element.inputs().forEach(visit);
                if (element.nextBlock && element.nextBlock()) {
                    visit(element.nextBlock());
                }
            } else if (element instanceof MultiArgMorph ||
                    element instanceof ArgLabelMorph) {
                element.inputs().forEach(visit);
            } else if (element instanceof CommandSlotMorph &&
                    element.nestedBlock()) {
                visit(element.nestedBlock());
            }
        };
        visit(top);
        this.assignedCache = {top: top, names: names, words: words};
        return names;
    };

    Generator.prototype.isTrueSlot = function (slot) {
        return slot instanceof BooleanSlotMorph && slot.value === true;
    };

    Generator.prototype.condition = function (slot, ctx) {
        return atLeast(this.argument(slot, ctx), P.ternary);
    };

    Generator.prototype.optionOf = function (slot) {
        // the selected option of a slot ("last", "all", ...) or null
        if (slot instanceof InputSlotMorph && slot.constant) {
            return slot.constant instanceof Array ?
                slot.constant[0] : slot.constant;
        }
        return null;
    };

    Generator.prototype.plusOne = function (slot, ctx) {
        // Snap! counts up to and including the end value, range() stops
        // before it
        var literal, parts;
        if (slot instanceof InputSlotMorph && !slot.isEmptySlot() &&
                !slot.constant) {
            literal = numberLiteral(slot.contents().text);
            if (literal !== null && /^-?\d+$/.test(literal)) {
                return marked(code(String(+literal + 1)), null);
            }
        }
        if (slot instanceof BlockMorph && !slot.isCustomBlock &&
                map.selectorOf(slot) === 'reportDifference') {
            // up to n - 1  ->  range(n)
            parts = slot.inputs();
            if (parts[1] instanceof InputSlotMorph && !parts[1].constant &&
                    parts[1].contents().text.trim() === '1') {
                return marked(this.argument(parts[0], ctx), slot);
            }
        }
        return withPrec(
            cat(atLeast(this.argument(slot, ctx), P.add), ' + 1'),
            P.add
        );
    };

    Generator.prototype.index = function (slot, ctx) {
        // a 1-based Snap! index as a 0-based Python index, or null if the
        // slot holds an option that has no index ("random", ...)
        var literal, inner, parts, last;
        if (slot instanceof InputSlotMorph) {
            if (slot.constant) {return null; }
            if (slot.isEmptySlot()) {
                if (ctx.implicit) {
                    ctx.implicit.used = true;
                    return withPrec(cat('_ - 1'), P.add);
                }
                return null;
            }
            literal = numberLiteral(slot.contents().text);
            if (literal !== null && /^-?\d+$/.test(literal) && +literal >= 1) {
                return code(String(+literal - 1));
            }
            return null;
        }
        if (!(slot instanceof BlockMorph)) {return null; }
        // i + 1  ->  i
        if (map.selectorOf(slot) === 'reportVariadicSum' &&
                slot.inputs()[0] instanceof MultiArgMorph) {
            parts = slot.inputs()[0].inputs();
            last = parts[parts.length - 1];
            if (parts.length === 2 && last instanceof InputSlotMorph &&
                    !last.constant && last.contents().text.trim() === '1') {
                inner = this.argument(parts[0], ctx);
                return marked(inner, slot);
            }
        }
        inner = this.expression(slot, ctx);
        return withPrec(cat(atLeast(inner, P.add), ' - 1'), P.add);
    };

    // calls //////////////////////////////////////////////////////////////

    Generator.prototype.callName = function (block) {
        var definition;
        if (block.isCustomBlock && !map.isBootstrapped(block)) {
            definition = map.definitionOf(block, this.target);
            return (definition && this.definitionNames.get(definition)) ||
                map.identifier(
                    (definition ? map.definitionWords(definition) :
                        // its definition is gone: the label is all there is
                        String(block.semanticSpec || '').split(' ')
                            .filter(word => word[0] !== '%').join(' ')) ||
                                'block'
                );
        }
        return map.pyName(map.selectorOf(block));
    };

    Generator.prototype.call = function (block, ctx) {
        // the plain form: name(arguments)
        var special = SnapPython.library &&
                SnapPython.library.generate(block, ctx, this);
        if (special) {
            return marked(special, block);
        }
        return marked(
            cat(this.callName(block), '(',
                joined(this.arguments(block, ctx), ', '), ')'),
            block
        );
    };

    Generator.prototype.slotsFor = function (block) {
        // what kind of slot each input position of the block is
        var definition;
        if (block.isCustomBlock && !map.isBootstrapped(block)) {
            definition = map.definitionOf(block, this.target);
            if (!definition) {
                return block.inputs().map(() => map.slot('%s'));
            }
            return definition.inputNames().map(name =>
                map.slot(definition.typeOf(name)));
        }
        return map.slotsOf(map.selectorOf(block));
    };

    Generator.prototype.isVariadic = function (input, slot) {
        // a variadic slot - or whatever was dropped onto its arrows to
        // supply all the inputs as one list ("input list:")
        return input instanceof MultiArgMorph ||
            input instanceof ArgLabelMorph ||
            !!(slot && slot.kind === 'multi' && input instanceof BlockMorph);
    };

    Generator.prototype.spread = function (input, ctx) {
        // a variadic slot as trailing call arguments: a, b, c  or  *items
        if (input instanceof MultiArgMorph) {
            return input.inputs().map(each => this.argument(each, ctx));
        }
        return [cat('*', atLeast(this.argument(
            input instanceof ArgLabelMorph ? input.argMorph() : input,
            ctx
        ), P.or))];
    };

    Generator.prototype.arguments = function (block, ctx) {
        // the inputs of a block as call arguments. A variadic slot at the
        // end is spread out, one elsewhere is a list.
        var inputs = block.inputs(),
            slots = this.slotsFor(block),
            result = [];
        inputs.forEach((input, i) => {
            if (this.isVariadic(input, slots[i])) {
                if (i === inputs.length - 1) {
                    this.spread(input, ctx).forEach(each => result.push(each));
                } else {
                    result.push(this.argument(input, ctx));
                }
            } else {
                result.push(this.argument(input, ctx));
            }
        });
        return result; // (a lambda needs no parentheses as an argument)
    };

    Generator.prototype.directCall = function (callee, args, ctx) {
        // calling a function held in a variable (or computed): f(a, b)
        return cat(
            atLeast(this.expression(callee, ctx), P.atom),
            '(',
            joined(args ? this.spread(args, ctx) : [], ', '),
            ')'
        );
    };

    // slots //////////////////////////////////////////////////////////////

    Generator.prototype.empty = function (kind, ctx) {
        // an empty slot: the implicit parameter inside a ring that has no
        // formal parameters, else the neutral value of its kind
        if (ctx.implicit) {
            ctx.implicit.used = true;
            return code('_');
        }
        switch (kind) {
        case 'number':
            return code('0');
        case 'boolean':
            return code('False');
        case 'list':
            return code('[]');
        case 'none':
            return code('None');
        default:
            return code('""');
        }
    };

    Generator.prototype.argument = function (input, ctx) {
        // answer the code for whatever sits in an input slot
        var text, literal, clr;
        if (input instanceof BlockMorph) {
            return this.expression(input, ctx);
        }
        if (input instanceof ArgLabelMorph) {
            return this.argument(input.argMorph(), ctx);
        }
        if (input instanceof MultiArgMorph) {
            return cat('[', joined(input.inputs().map(each =>
                this.argument(each, ctx)), ', '), ']');
        }
        if (input instanceof BooleanSlotMorph) {
            if (input.isEmptySlot()) {return this.empty('boolean', ctx); }
            return code(input.value ? 'True' : 'False');
        }
        if (input instanceof ColorSlotMorph) {
            clr = input.color;
            return code(
                clr.a === 1 || clr.a === undefined ?
                    'rgb(' + [clr.r, clr.g, clr.b].map(Math.round).join(', ') +
                        ')'
                    : 'rgba(' + [clr.r, clr.g, clr.b].map(Math.round)
                        .join(', ') + ', ' + clr.a + ')'
            );
        }
        if (input instanceof TemplateSlotMorph) {
            return code(stringLiteral(input.contents()));
        }
        if (input instanceof InputSlotMorph) {
            if (input.selectedBlock) {
                return code(stringLiteral(input.selectedBlock.blockSpec || ''));
            }
            if (input.symbol) {
                // a picture in the slot, e.g. the green flag as a message
                text = input.evaluate();
                return code(stringLiteral(text instanceof Array ? text[0] : text));
            }
            if (input.constant) {
                // an option picked from the slot's menu
                return code(stringLiteral(this.optionOf(input)));
            }
            if (input.isEmptySlot()) {
                return this.empty(input.isNumeric ? 'number' : 'text', ctx);
            }
            text = input.contents().text;
            if (!input.isTextual || input.isNumeric) {
                literal = numberLiteral(text);
                if (literal !== null) {
                    return code(literal, literal[0] === '-' ? P.unary : P.atom);
                }
            }
            return code(stringLiteral(text));
        }
        if (input instanceof CommandSlotMorph) {
            // a script as a value: C-shaped slots of custom blocks
            return this.scriptValue(
                input.nestedBlock(),
                [],
                ctx,
                input,
                input.nestedBlock() instanceof ReporterBlockMorph
            );
        }
        if (input instanceof ArgMorph) {
            // typed empty slots: list, object, ...
            return this.empty(input.type === 'list' ? 'list' : 'none', ctx);
        }
        return code('None');
    };

    // rings //////////////////////////////////////////////////////////////

    Generator.prototype.ring = function (ring, ctx, wantedName) {
        // wantedName (optional): the name to define the function under,
        // should it take a def
        var names = ring.inputNames(),
            body = ring.contents();
        // (a reporter ring can hold a script, too - one that reports: that
        // is a function of several statements like any command ring)
        return this.scriptValue(
            body,
            names,
            ctx,
            ring,
            body instanceof ReporterBlockMorph,
            wantedName
        );
    };

    Generator.prototype.isSimpleCommand = function (block) {
        // can this command stand as the body of a lambda? A single block
        // that is written as a call
        var selector;
        if (!block || (block.nextBlock && block.nextBlock()) || block.comment) {
            return false;
        }
        selector = map.selectorOf(block);
        if (block.isCustomBlock && !map.isBootstrapped(block)) {
            return !(SnapPython.library &&
                SnapPython.library.isStatementOnly(block));
        }
        if (selector === 'doRun') {
            return true;
        }
        if (selector === 'doAddToList') {
            return true; // l.append(x) is an expression
        }
        return !Object.prototype.hasOwnProperty.call(
            this.statementForms,
            selector
        ) && !block.inputs().some(each => each instanceof CSlotMorph);
    };

    Generator.prototype.scriptValue = function (
        body,
        paramNames,
        ctx,
        owner,
        isReporter,
        wantedName
    ) {
        // a ring: lambda if its body is one expression, else a nested def
        // written before the current statement
        var scope = new Scope(ctx.scope),
            implicit = paramNames.length ? null : {used: false},
            inner = this.context(scope, ctx.indent, implicit),
            params = paramNames.map(each => scope.declare(each)),
            value,
            name,
            header,
            from;

        if (!body) {
            return marked(withPrec(
                cat('lambda', params.length ? ' ' + params.join(', ') : '',
                    ': None'),
                P.lambda
            ), owner);
        }
        if (isReporter || this.isSimpleCommand(body)) {
            if (body instanceof ReporterBlockMorph) {
                value = this.expression(body, inner);
            } else if (map.selectorOf(body) === 'doRun' &&
                    !(body.isCustomBlock && !map.isBootstrapped(body)) &&
                    body.inputs()[0] instanceof BlockMorph &&
                    !(body.inputs()[0] instanceof RingMorph)) {
                value = marked(this.directCall(
                    body.inputs()[0],
                    body.inputs()[1],
                    inner
                ), body);
            } else if (map.selectorOf(body) === 'doAddToList' &&
                    !(body.isCustomBlock && !map.isBootstrapped(body))) {
                value = marked(cat(
                    atLeast(this.argument(body.inputs()[1], inner), P.atom),
                    '.append(',
                    this.argument(body.inputs()[0], inner),
                    ')'
                ), body);
            } else {
                value = this.call(body, inner);
            }
            if (implicit && implicit.used) {
                params = ['_'];
            }
            return marked(withPrec(
                cat('lambda', params.length ? ' ' + params.join(', ') : '',
                    ': ', atLeast(value, P.ternary)),
                P.lambda
            ), owner);
        }
        // several commands: a nested function, defined right here
        name = wantedName || ctx.scope.helperName('_ring');
        from = this.lines.length;
        // implicit parameters only exist for one-expression rings; a script
        // with empty slots gets a parameter all the same
        if (implicit && this.hasEmptySlot(body)) {
            params = ['_'];
            scope.taken.add('_');
        }
        header = 'def ' + name + '(' + params.join(', ') + '):';
        this.functionBodyAt(header, body, scope, ctx.indent, inner);
        this.span(owner, from);
        return code(name);
    };

    Generator.prototype.functionBodyAt = function (
        header,
        first,
        scope,
        indent,
        inner
    ) {
        // like functionBody, for a nested function that keeps the implicit
        // parameter context of its ring
        var ctx = this.context(scope, indent + 1, inner.implicit),
            declarationsAt,
            before,
            names;
        this.line(indent, header);
        declarationsAt = this.lines.length;
        before = this.lines.length;
        this.collectLocals(first, scope);
        this.statements(first, ctx);
        if (this.lines.length === before) {
            this.line(indent + 1, 'pass');
        }
        names = Array.from(scope.nonlocals).sort();
        if (names.length) {
            this.insertLine(declarationsAt, indent + 1,
                'nonlocal ' + names.join(', '));
        }
        names = Array.from(scope.globals).sort();
        if (names.length) {
            this.insertLine(declarationsAt, indent + 1,
                'global ' + names.join(', '));
        }
    };

    Generator.prototype.hasEmptySlot = function (first) {
        // does the script contain an empty input slot (outside inner rings)?
        var found = false,
            visit = element => {
                if (found || element instanceof RingMorph) {return; }
                if (element instanceof BlockMorph) {
                    element.inputs().forEach(visit);
                    if (element.nextBlock && element.nextBlock()) {
                        visit(element.nextBlock());
                    }
                } else if (element instanceof MultiArgMorph ||
                        element instanceof ArgLabelMorph) {
                    element.inputs().forEach(visit);
                } else if (element instanceof CommandSlotMorph) {
                    if (element.nestedBlock()) {visit(element.nestedBlock()); }
                } else if (element instanceof TemplateSlotMorph) {
                    return;
                } else if (element && element.isEmptySlot &&
                        element.isEmptySlot()) {
                    found = true;
                }
            };
        visit(first);
        return found;
    };

    // expressions ////////////////////////////////////////////////////////

    Generator.prototype.expression = function (block, ctx) {
        var selector = map.selectorOf(block),
            handler = this.expressionForms[selector],
            result = null;
        if (block instanceof RingMorph) {
            return this.ring(block, ctx);
        }
        if (handler && !(block.isCustomBlock && !map.isBootstrapped(block))) {
            result = handler.call(this, block, ctx);
        }
        if (!result) {
            return this.call(block, ctx); // marks the block itself
        }
        return marked(result, block);
    };

    Generator.prototype.infix = function (
        block,
        ctx,
        operator,
        prec,
        firstMin,
        restMin,
        listName
    ) {
        // a variadic infix reporter: a + b + c, a < b < c, a and b ...
        var slot = block.inputs()[0],
            parts;
        if (!(slot instanceof MultiArgMorph)) {
            // "input list:" - all operands come as one list
            return cat(listName, '(', this.argument(slot, ctx), ')');
        }
        parts = slot.inputs();
        if (parts.length < 2) {
            return cat(listName, '([', joined(parts.map(each =>
                this.argument(each, ctx)), ', '), '])');
        }
        return withPrec(joined(parts.map((each, i) =>
            atLeast(this.argument(each, ctx), i === 0 ? firstMin : restMin)
        ), ' ' + operator + ' '), prec);
    };

    Generator.prototype.binary = function (
        block,
        ctx,
        operator,
        prec,
        leftMin,
        rightMin
    ) {
        var inputs = block.inputs();
        return withPrec(cat(
            atLeast(this.argument(inputs[0], ctx), leftMin),
            ' ' + operator + ' ',
            atLeast(this.argument(inputs[1], ctx), rightMin)
        ), prec);
    };

    Generator.prototype.isText = function (input) {
        // is the input certainly a text (so str() around it is noise)?
        var selector;
        if (input instanceof InputSlotMorph) {
            return !input.constant && !input.isEmptySlot() &&
                (input.isTextual || numberLiteral(input.contents().text) ===
                    null);
        }
        if (input instanceof BlockMorph) {
            selector = map.selectorOf(input);
            return selector === 'reportJoinWords' ||
                selector === 'reportLetter' ||
                selector === 'reportUnicodeAsLetter' ||
                (selector === 'reportTextAttribute' &&
                    ['lower case', 'upper case'].includes(
                        this.optionOf(input.inputs()[0])
                    ));
        }
        return false;
    };

    Generator.prototype.asText = function (input, ctx) {
        // the input as something that certainly is a str in Python
        var record = this.argument(input, ctx);
        return this.isText(input) ? atLeast(record, P.atom) :
            cat('str(', record, ')');
    };

    Generator.prototype.fString = function (parts, ctx) {
        // join -> f"...{x}..." where that reads back as the same blocks:
        // literal texts and computed parts must alternate, no empty texts
        var out = 'f"',
            marks = [],
            previousWasLiteral = false,
            anyComputed = false,
            i, part, text, record, inner;
        for (i = 0; i < parts.length; i += 1) {
            part = parts[i];
            if (part instanceof InputSlotMorph) {
                if (part.constant || part.isEmptySlot() || previousWasLiteral) {
                    return null;
                }
                text = part.contents().text;
                if (/[{}\\"\n\r]/.test(text) ||
                        (!part.isTextual && numberLiteral(text) !== null)) {
                    return null; // would not read back as this text
                }
                out += text;
                previousWasLiteral = true;
            } else if (part instanceof BlockMorph) {
                record = this.argument(part, ctx);
                if (/["\\{}]|\n/.test(record.text) ||
                        record.prec <= P.lambda) {
                    return null; // keep f-strings simple
                }
                inner = atLeast(record, P.ternary);
                inner.marks.forEach(mark => marks.push({
                    block: mark.block,
                    from: mark.from + out.length + 1,
                    to: mark.to + out.length + 1
                }));
                out += '{' + inner.text + '}';
                previousWasLiteral = false;
                anyComputed = true;
            } else {
                return null;
            }
        }
        return anyComputed ? code(out + '"', P.atom, marks) : null;
    };

    Generator.prototype.comprehension = function (block, ctx) {
        // map / keep with a ring written out -> a list comprehension
        var selector = map.selectorOf(block),
            isKeep = selector === 'reportKeep',
            inputs = block.inputs(),
            ring = inputs[isKeep ? 0 : 0],
            list = inputs[1],
            filter = null,
            names, scope, implicit, inner, variable, element, test, source;

        if (!(ring instanceof RingMorph) || !ring.contents() ||
                !(ring.contents() instanceof ReporterBlockMorph)) {
            return null;
        }
        names = ring.inputNames();
        if (names.length > 1) {return null; }

        // map over keep with the same parameter -> one comprehension
        if (!isKeep && list instanceof BlockMorph &&
                map.selectorOf(list) === 'reportKeep' &&
                !(list.isCustomBlock && !map.isBootstrapped(list)) &&
                list.inputs()[0] instanceof RingMorph &&
                list.inputs()[0].contents() instanceof ReporterBlockMorph &&
                list.inputs()[0].inputNames().join('\n') === names.join('\n')
        ) {
            filter = list.inputs()[0];
            list = list.inputs()[1];
        }

        scope = new Scope(ctx.scope);
        implicit = names.length ? null : {used: false};
        inner = this.context(scope, ctx.indent, implicit);
        variable = names.length ? scope.declare(names[0]) : '_';
        element = this.expression(ring.contents(), inner);
        if (filter) {
            test = marked(this.expression(filter.contents(), inner), filter);
        }
        source = this.argument(list, ctx);
        if (filter) {
            marked(source, null);
        }
        if (isKeep) {
            return cat(
                '[', variable, ' for ', variable, ' in ',
                atLeast(source, P.or), ' if ',
                marked(atLeast(element, P.or), ring), ']'
            );
        }
        return cat(
            '[', marked(atLeast(element, P.ternary), ring),
            ' for ', variable, ' in ', atLeast(source, P.or),
            filter ? cat(' if ', atLeast(test, P.or)) : '',
            ']'
        );
    };

    // each handler answers the code record of a reporter block, or null
    // for "not one of my cases, write the plain call instead"
    Generator.prototype.expressionForms = {
        reportGetVar: function (block, ctx) {
            return code(this.variable(block.blockSpec, ctx));
        },

        reportVariadicSum: function (block, ctx) {
            return this.infix(block, ctx, '+', P.add, P.add, P.add + 1, 'sum');
        },

        reportVariadicProduct: function (block, ctx) {
            return this.infix(block, ctx, '*', P.mul, P.mul, P.mul + 1,
                'product');
        },

        reportDifference: function (block, ctx) {
            return this.binary(block, ctx, '-', P.add, P.add, P.add + 1);
        },

        reportQuotient: function (block, ctx) {
            return this.binary(block, ctx, '/', P.mul, P.mul, P.mul + 1);
        },

        reportModulus: function (block, ctx) {
            return this.binary(block, ctx, '%', P.mul, P.mul, P.mul + 1);
        },

        reportPower: function (block, ctx) {
            // ** binds tighter than a unary minus on its left and is
            // right-associative
            return this.binary(block, ctx, '**', P.power, P.power + 1,
                P.unary);
        },

        reportVariadicEquals: function (block, ctx) {
            return this.infix(block, ctx, '==', P.compare, P.compare + 1,
                P.compare + 1, 'all_equal');
        },

        reportVariadicNotEquals: function (block, ctx) {
            return this.infix(block, ctx, '!=', P.compare, P.compare + 1,
                P.compare + 1, 'neighbors_differ');
        },

        reportVariadicLessThan: function (block, ctx) {
            return this.infix(block, ctx, '<', P.compare, P.compare + 1,
                P.compare + 1, 'all_less');
        },

        reportVariadicLessThanOrEquals: function (block, ctx) {
            return this.infix(block, ctx, '<=', P.compare, P.compare + 1,
                P.compare + 1, 'all_less_or_equal');
        },

        reportVariadicGreaterThan: function (block, ctx) {
            return this.infix(block, ctx, '>', P.compare, P.compare + 1,
                P.compare + 1, 'all_greater');
        },

        reportVariadicGreaterThanOrEquals: function (block, ctx) {
            return this.infix(block, ctx, '>=', P.compare, P.compare + 1,
                P.compare + 1, 'all_greater_or_equal');
        },

        reportVariadicIsIdentical: function (block, ctx) {
            return this.infix(block, ctx, 'is', P.compare, P.compare + 1,
                P.compare + 1, 'all_identical');
        },

        reportVariadicAnd: function (block, ctx) {
            return this.infix(block, ctx, 'and', P.and, P.and + 1, P.and + 1,
                'all');
        },

        reportVariadicOr: function (block, ctx) {
            return this.infix(block, ctx, 'or', P.or, P.or + 1, P.or + 1,
                'any');
        },

        reportVariadicMin: function (block, ctx) {
            var slot = block.inputs()[0];
            if (!(slot instanceof MultiArgMorph)) { // min of a list
                return cat('min(', this.argument(slot, ctx), ')');
            }
            return cat('min(', joined(this.spread(slot, ctx), ', '), ')');
        },

        reportVariadicMax: function (block, ctx) {
            var slot = block.inputs()[0];
            if (!(slot instanceof MultiArgMorph)) {
                return cat('max(', this.argument(slot, ctx), ')');
            }
            return cat('max(', joined(this.spread(slot, ctx), ', '), ')');
        },

        reportNot: function (block, ctx) {
            var inner = block.inputs()[0],
                selector = inner instanceof BlockMorph &&
                    !inner.isCustomBlock ? map.selectorOf(inner) : null,
                parts;
            if (selector === 'reportListContainsItem') {
                parts = inner.inputs();
                return marked(withPrec(cat(
                    atLeast(this.argument(parts[1], ctx), P.compare + 1),
                    ' not in ',
                    atLeast(this.argument(parts[0], ctx), P.compare + 1)
                ), P.compare), inner);
            }
            if (selector === 'reportVariadicIsIdentical' &&
                    inner.inputs()[0] instanceof MultiArgMorph &&
                    inner.inputs()[0].inputs().length === 2) {
                parts = inner.inputs()[0].inputs();
                return marked(withPrec(cat(
                    atLeast(this.argument(parts[0], ctx), P.compare + 1),
                    ' is not ',
                    atLeast(this.argument(parts[1], ctx), P.compare + 1)
                ), P.compare), inner);
            }
            return withPrec(cat(
                'not ',
                atLeast(this.argument(inner, ctx), P.not)
            ), P.not);
        },

        reportBoolean: function (block) {
            var slot = block.inputs()[0];
            if (slot instanceof BooleanSlotMorph && slot.value !== null) {
                return code(slot.value ? 'True' : 'False');
            }
            return null;
        },

        reportFalse: function () {
            return code('False');
        },

        reportIfElse: function (block, ctx) {
            var inputs = block.inputs();
            return withPrec(cat(
                atLeast(this.argument(inputs[1], ctx), P.or),
                ' if ',
                atLeast(this.argument(inputs[0], ctx), P.or),
                ' else ',
                atLeast(this.argument(inputs[2], ctx), P.ternary)
            ), P.ternary);
        },

        reportRound: function (block, ctx) {
            return cat('round(', this.argument(block.inputs()[0], ctx), ')');
        },

        reportMonadic: function (block, ctx) {
            var inputs = block.inputs(),
                form = map.monadic[this.optionOf(inputs[0])],
                value;
            if (!form) {return null; }
            value = this.argument(inputs[1], ctx);
            if (form instanceof Array) {
                // prefix syntax: -x, 10 ** x
                return form[0] === '-' ?
                    withPrec(cat('-', atLeast(value, P.unary)), P.unary)
                    : withPrec(cat(form[0], atLeast(value, P.unary)), P.power);
            }
            return cat(form, '(', value, ')');
        },

        reportJoinWords: function (block, ctx) {
            var slot = block.inputs()[0],
                pretty;
            if (slot instanceof MultiArgMorph) {
                pretty = this.fString(slot.inputs(), ctx);
                if (pretty) {return pretty; }
            }
            return null; // join(a, b) / join(*parts)
        },

        reportStringSize: function (block, ctx) {
            return cat('len(', this.asText(block.inputs()[0], ctx), ')');
        },

        reportTextAttribute: function (block, ctx) {
            var inputs = block.inputs();
            switch (this.optionOf(inputs[0])) {
            case 'length':
                return cat('len(', this.asText(inputs[1], ctx), ')');
            case 'lower case':
                return cat(this.asText(inputs[1], ctx), '.lower()');
            case 'upper case':
                return cat(this.asText(inputs[1], ctx), '.upper()');
            default:
                return null;
            }
        },

        reportUnicode: function (block, ctx) {
            return cat('ord(', this.argument(block.inputs()[0], ctx), ')');
        },

        reportUnicodeAsLetter: function (block, ctx) {
            return cat('chr(', this.argument(block.inputs()[0], ctx), ')');
        },

        reportNewList: function (block, ctx) {
            var slot = block.inputs()[0];
            if (!(slot instanceof MultiArgMorph)) {
                // "list" with its items given as one list: a copy
                return cat('list(', this.argument(slot, ctx), ')');
            }
            return this.argument(slot, ctx);
        },

        reportCONS: function (block, ctx) {
            var inputs = block.inputs();
            return cat(
                '[',
                atLeast(this.argument(inputs[0], ctx), P.ternary),
                ', *',
                atLeast(this.argument(inputs[1], ctx), P.or),
                ']'
            );
        },

        reportCDR: function (block, ctx) {
            return cat(
                atLeast(this.argument(block.inputs()[0], ctx), P.atom),
                '[1:]'
            );
        },

        reportListItem: function (block, ctx) {
            var inputs = block.inputs(),
                index = this.optionOf(inputs[0]) === 'last' ? code('-1') :
                    this.index(inputs[0], ctx);
            if (!index) {return null; }
            return cat(
                atLeast(this.argument(inputs[1], ctx), P.atom),
                '[',
                index,
                ']'
            );
        },

        reportListLength: function (block, ctx) {
            return cat('len(', this.argument(block.inputs()[0], ctx), ')');
        },

        reportListAttribute: function (block, ctx) {
            var inputs = block.inputs();
            if (this.optionOf(inputs[0]) !== 'length') {return null; }
            return cat('len(', this.argument(inputs[1], ctx), ')');
        },

        reportListContainsItem: function (block, ctx) {
            var inputs = block.inputs();
            return withPrec(cat(
                atLeast(this.argument(inputs[1], ctx), P.compare + 1),
                ' in ',
                atLeast(this.argument(inputs[0], ctx), P.compare + 1)
            ), P.compare);
        },

        reportNumbers: function (block, ctx) {
            var inputs = block.inputs();
            return cat(
                'list(range(',
                this.argument(inputs[0], ctx),
                ', ',
                this.plusOne(inputs[1], ctx),
                '))'
            );
        },

        reportConcatenatedLists: function (block, ctx) {
            var slot = block.inputs()[0];
            if (!(slot instanceof MultiArgMorph) || !slot.inputs().length) {
                return null;
            }
            return cat('[', joined(slot.inputs().map(each =>
                cat('*', atLeast(this.argument(each, ctx), P.or))
            ), ', '), ']');
        },

        reportMap: function (block, ctx) {
            var inputs = block.inputs();
            if (inputs[0] instanceof RingMorph) {
                return this.comprehension(block, ctx);
            }
            if (inputs[0] instanceof BlockMorph) {
                // a function that is held in a variable (or computed)
                return cat('list(map(', this.argument(inputs[0], ctx), ', ',
                    atLeast(this.argument(inputs[1], ctx), P.ternary), '))');
            }
            return null;
        },

        reportKeep: function (block, ctx) {
            var inputs = block.inputs();
            if (inputs[0] instanceof RingMorph) {
                return this.comprehension(block, ctx);
            }
            if (inputs[0] instanceof BlockMorph) {
                return cat('list(filter(', this.argument(inputs[0], ctx), ', ',
                    atLeast(this.argument(inputs[1], ctx), P.ternary), '))');
            }
            return null;
        },

        evaluate: function (block, ctx) {
            var inputs = block.inputs(),
                callee = inputs[0];
            if (callee instanceof RingMorph || !(callee instanceof BlockMorph)) {
                return null; // call(lambda ..., args)
            }
            return this.directCall(callee, inputs[1], ctx);
        }
    };

    // entry point ////////////////////////////////////////////////////////

    SnapPython.Generator = Generator;
    SnapPython.generatorTools = {
        code: code,
        cat: cat,
        joined: joined,
        atLeast: atLeast,
        withPrec: withPrec,
        marked: marked,
        stringLiteral: stringLiteral,
        numberLiteral: numberLiteral,
        valueLiteral: valueLiteral,
        Scope: Scope
    };

    SnapPython.generate = function (target, ide, options) {
        return new Generator(ide || SnapPython.ide, target, options).run();
    };

    SnapPython.blockAt = function (generated, offset) {
        // answer the innermost block whose text contains the offset
        var best = null;
        (generated.map || []).forEach(mark => {
            if (offset >= mark.from && offset <= mark.to &&
                    (!best || mark.to - mark.from < best.to - best.from)) {
                best = mark;
            }
        });
        return best;
    };

    SnapPython.rangeOf = function (generated, block) {
        // answer the widest range of text the block produced
        var best = null;
        (generated.map || []).forEach(mark => {
            if (mark.block === block &&
                    (!best || mark.to - mark.from > best.to - best.from)) {
                best = mark;
            }
        });
        return best;
    };
}());
