/*

    apply.js

    make the blocks say what the Python text says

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
        SnapPython.parse(text, target, ide)
            -> Promise({ok, errors, status, apply(), map})

    is what the code pane calls when the text of a document has changed
    (it is the language's `parse`, see libraries/codepane/languages.js).
    parse.js turns the text into a plan; apply() here carries it out.

    The rule that keeps this safe for projects made of blocks: **a function
    whose text is what its blocks generate is left alone.** Typing in one
    function rebuilds that script, or that custom block, and nothing else -
    the other scripts keep their block morphs, their places and whatever
    process is running on them.

    * variables the text assigns to are declared
    * custom block definitions are updated in place - header first, then
      the body, loaded with the stock SnapSerializer - and every instance
      anywhere in the project is refreshed, as the block editor does it.
      Definitions the text no longer has are removed.
    * changed and new scripts are built from the plan's XML and put where
      their predecessor was, or below the function before them in the text
    * comments that belong to no statement become notes in the scripting
      area

    SnapPython.chunks remembers, for every script and definition made from
    text, that text and what the blocks looked like. generate.js consults
    it: as long as the blocks of a function have not changed, the function
    is written back exactly as it was typed - name, comments, layout and
    all ("text that stays yours").

    SnapPython.store keeps what belongs to the project but has no block
    (Python code in the Global document, notes on global variables) in the
    hidden global variable "__python__", as JSON - so it is saved, loaded
    and shared with the project like any other variable.

    prerequisites:
    --------------
    needs parse.js, library.js, generate.js, store.js

*/

/*global SnapPython, Scene, Point, BlockMorph, CommentMorph, Context,
MultiArgMorph, ArgLabelMorph, List, CodePane, SnapSerializer,
CustomBlockDefinition, XML_Element, isSnapObject*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    if (SnapPython.Applier) {return; } // loaded twice

    // the project's own Python state //////////////////////////////////////

    // (libraries/codepane/project.js: one hidden global variable, JSON)
    SnapPython.store = CodePane.project.store;

    // text that stays yours ///////////////////////////////////////////////

    // script (its top block) or definition ->
    //     {text, name, kind, xml, header, signature, marks}
    SnapPython.chunks = new WeakMap();

    SnapPython.signature = function (subject) {
        // what a script (its top block) or a custom block definition looks
        // like right now, as text: if this is still the same, the blocks
        // have not been edited. Positions are not part of it.
        var serializer = this.signer || (this.signer = new SnapSerializer()),
            body;
        if (subject instanceof CommentMorph) {
            return subject.text();
        }
        if (subject instanceof BlockMorph) {
            return serializer.serialize(subject);
        }
        body = subject.body ? subject.body.expression : null;
        return [
            subject.spec,
            subject.type,
            subject.comment ? subject.comment.text() : '',
            Array.from(subject.declarations.entries()).map(entry =>
                entry[0] + ':' + entry[1][0]).join(','),
            (subject.variableNames || []).join(','),
            body ? serializer.serialize(body) : ''
        ].join('\u0001');
    };

    SnapPython.keptChunk = function (subject) {
        // answer the registry entry of a script / definition if its blocks
        // are still what its text said, else null
        var entry = this.chunks.get(subject);
        return entry && entry.signature === this.signature(subject) ?
            entry : null;
    };

    function strip(xml) {
        // the plan's XML without the text ranges it carries along
        return xml.replace(/ py="\d+,\d+"/g, '');
    }

    function esc(text) {
        return XML_Element.prototype.escape(String(text));
    }

    function family(type) {
        // the shapes a custom block can change between without its
        // instances having to be other morphs
        return type === 'command' || type === 'hat' ? type : 'reporter';
    }

    // Applier ////////////////////////////////////////////////////////////

    function Applier(plan, target, ide, source, options) {
        this.plan = plan;
        this.target = target || null;
        this.ide = ide;
        this.source = source;
        // {rebuild: true} builds everything from the text, also what the
        // blocks already say (for testing the translation both ways)
        this.rebuild = !!(options && options.rebuild);
        // {adopt: true} changes nothing: it only ties the pieces of the
        // text to the scripts and definitions that are exactly their
        // blocks (a project was opened whose text was typed last time)
        this.adoptOnly = !!(options && options.adopt);
        this.adopted = 0;
        this.marks = [];
        this.retyped = [];        // specs of blocks that changed shape
        this.changedPalette = false;
    }

    Applier.prototype.gap = 20;   // between scripts, in pixels
    Applier.prototype.margin = 20;

    Applier.prototype.run = function () {
        var ide = this.ide,
            serializer = ide.serializer;
        if (this.adoptOnly) {
            return this.adoptAll();
        }
        // what the blocks say now, piece by piece - to tell which pieces
        // of the text are news
        this.current = SnapPython.generate(this.target, ide);
        if (this.plan.usesLibrary && SnapPython.library.install(ide)) {
            this.changedPalette = true;
        }
        this.variables();
        // the serializer resolves custom blocks through its current scene
        serializer.scene = new Scene(ide.stage);
        try {
            this.definitions();
            if (this.target) {
                this.elements();
            } else {
                this.globals();
            }
        } finally {
            serializer.scene = new Scene();
            serializer.objects = {};
        }
        if (this.changedPalette) {
            ide.flushBlocksCache('variables');
            ide.flushPaletteCache();
            ide.refreshPalette();
            if (ide.refreshEmptyCategories) {
                ide.refreshEmptyCategories();
            }
        }
        return this.marks;
    };

    Applier.prototype.adoptAll = function () {
        // For every piece of the text: if a script or a definition of the
        // project is exactly what that text would become, the two belong
        // together from now on - the text is written back as it is, its
        // function keeps its name, top-level statements stay top-level.
        // Nothing is built into the project; what does not match is left
        // to say what its blocks say.
        var ide = this.ide,
            serializer = ide.serializer,
            owner = this.target || ide.stage,
            list = this.target ? owner.customBlocks : ide.stage.globalBlocks,
            sign = top => (top ? SnapPython.signature(top) : ''),
            used = new Set(),
            morphs;
        serializer.scene = new Scene(ide.stage);
        try {
            this.plan.definitions.forEach(planned => {
                var definition = planned.existing,
                    body, top;
                if (!definition || !list.includes(definition) ||
                        definition.spec !== planned.spec ||
                        definition.type !== planned.type ||
                        (definition.comment ? definition.comment.text() :
                            '') !== (planned.comment || '') ||
                        planned.inputs.some(input =>
                            definition.typeOf(input.name) !== input.spec)) {
                    return;
                }
                top = serializer.loadScript(
                    serializer.parse(planned.xml),
                    owner
                );
                body = definition.body ? definition.body.expression : null;
                if (sign(top) === sign(body)) {
                    SnapPython.chunks.set(definition, this.entryFor(
                        planned,
                        definition,
                        strip(planned.xml),
                        this.headerOf(planned)
                    ));
                    this.adopted += 1;
                }
            });
            if (this.target) {
                morphs = this.target.scripts.children.filter(morph =>
                    morph instanceof BlockMorph ||
                        (morph instanceof CommentMorph && !morph.block));
                this.plan.elements.forEach(element => {
                    var wanted, found;
                    if (element.kind === 'comment') {
                        found = morphs.find(morph => !used.has(morph) &&
                            morph instanceof CommentMorph &&
                            morph.text().split('\n').map(line =>
                                line.trimEnd()).join('\n') === element.text);
                    } else {
                        wanted = sign(this.build(element, this.target));
                        found = morphs.find(morph => !used.has(morph) &&
                            morph instanceof BlockMorph &&
                            sign(morph) === wanted);
                    }
                    if (found) {
                        used.add(found);
                        this.adopt(found, element, element.kind ===
                            'comment' ? null : strip(element.xml));
                        this.adopted += 1;
                    }
                });
            }
        } finally {
            serializer.scene = new Scene();
            serializer.objects = {};
        }
        return this.marks;
    };

    Applier.prototype.currentText = function (item) {
        return this.current.text.slice(item.from, item.to);
    };

    // variables //////////////////////////////////////////////////////////

    Applier.prototype.toSnapValue = function (value) {
        if (value instanceof Array) {
            return new List(value.map(each => this.toSnapValue(each)));
        }
        return value === undefined || value === null ? 0 : value;
    };

    Applier.prototype.sameValue = function (snapValue, planned) {
        var items;
        if (planned instanceof Array) {
            if (!(snapValue instanceof List)) {return false; }
            items = snapValue.itemsArray();
            return items.length === planned.length && items.every(
                (item, i) => this.sameValue(item, planned[i])
            );
        }
        if (snapValue instanceof List) {return false; }
        if (typeof planned === 'boolean' || typeof snapValue === 'boolean') {
            return planned === snapValue;
        }
        // Snap! does not tell 5 from "5"
        return String(snapValue) === String(planned);
    };

    Applier.prototype.variables = function () {
        var ide = this.ide,
            globals = ide.globalVariables,
            vars = globals.vars,
            declared = new Set();
        this.plan.variables.forEach(variable => {
            var exists = Object.prototype.hasOwnProperty.call(
                vars,
                variable.name
            );
            if (variable.declared) {
                declared.add(variable.name);
            }
            if (!exists) {
                globals.addVar(
                    variable.name,
                    this.toSnapValue(variable.value)
                );
                this.changedPalette = true;
            } else if (variable.declared && variable.value !== undefined &&
                    !this.sameValue(vars[variable.name].value,
                        variable.value)) {
                // the Global document says what the variable is right now
                vars[variable.name].value = this.toSnapValue(variable.value);
            }
        });
        if (!this.target) {
            // the Global document lists the global variables: one that is
            // no longer in it has been deleted
            Object.keys(vars).forEach(name => {
                if (!vars[name].isHidden && !declared.has(name) &&
                        !this.plan.variables.some(each =>
                            each.name === name)) {
                    if (ide.stage.deleteVariableWatcher) {
                        ide.stage.deleteVariableWatcher(name, true);
                    }
                    globals.deleteVar(name);
                    this.changedPalette = true;
                }
            });
        }
        this.plan.spriteVariables.forEach(name => {
            if (!Object.prototype.hasOwnProperty.call(
                    this.target.variables.vars,
                    name
                )) {
                this.target.variables.addVar(name, 0);
                this.changedPalette = true;
            }
        });
    };

    Applier.prototype.globals = function () {
        // what the Global document holds besides variables and blocks,
        // and where in it everything stands
        var notes = {};
        SnapPython.store.set(this.ide, 'extras', this.plan.extras.map(
            each => ({text: each.text, order: each.start, gap: each.gap})
        ));
        Object.keys(this.plan.notes).forEach(name => {
            var note = this.plan.notes[name];
            notes[name] = note.note ? note :
                {order: note.order, gap: note.gap};
        });
        SnapPython.store.set(this.ide, 'vars', notes);
    };

    // custom block definitions ///////////////////////////////////////////

    Applier.prototype.isOwnDefinition = function (definition) {
        // definitions the document does not show, and so must not touch
        return (definition.isBootstrapped && definition.isBootstrapped()) ||
            SnapPython.library.isLibraryDefinition(definition);
    };

    Applier.prototype.headerOf = function (planned) {
        return [planned.spec, planned.type].concat(
            planned.inputs.map(input => input.spec)
        ).join('\u0001');
    };

    Applier.prototype.usesRetyped = function (subject) {
        // does the script / definition call a block that changed shape?
        var xml;
        if (!this.retyped.length) {return false; }
        xml = SnapPython.signature(subject);
        return this.retyped.some(spec =>
            xml.indexOf('<custom-block s="' + esc(spec) + '"') > -1);
    };

    Applier.prototype.definitions = function () {
        var ide = this.ide,
            owner = this.target || ide.stage,
            list = this.target ? owner.customBlocks : ide.stage.globalBlocks,
            wanted = new Set(),
            fresh = [],
            texts = new Map(); // definition -> what its blocks generate

        this.current.items.forEach(item => {
            if (item.kind === 'definition') {
                texts.set(item.definition, this.currentText(item));
            }
        });
        // which blocks change shape (command <-> reporter)? Whatever calls
        // them has to be built anew, too.
        this.plan.definitions.forEach(planned => {
            var existing = planned.existing;
            if (existing && list.includes(existing) &&
                    family(existing.type) !== family(planned.type)) {
                this.retyped.push(existing.blockSpec());
            }
        });
        // 1. headers: every definition exists, under its final label,
        //    before any body is built - they call each other
        this.plan.definitions.forEach(planned => {
            var definition = planned.existing &&
                    list.includes(planned.existing) ? planned.existing : null,
                xml = strip(planned.xml),
                header = this.headerOf(planned),
                entry;
            if (definition) {
                entry = SnapPython.keptChunk(definition);
                if (!this.rebuild && !this.usesRetyped(definition) && (entry ?
                        entry.xml === xml && entry.header === header :
                        texts.get(definition) === planned.text)) {
                    // its blocks already say this
                    SnapPython.chunks.set(definition, this.entryFor(
                        planned,
                        definition,
                        xml,
                        header
                    ));
                    wanted.add(definition);
                    return;
                }
                fresh.push({
                    planned: planned,
                    definition: definition,
                    oldSpec: definition.blockSpec(),
                    xml: xml,
                    header: header
                });
                this.updateHeader(definition, planned);
            } else {
                definition = this.newDefinition(planned, owner);
                list.push(definition);
                fresh.push({
                    planned: planned,
                    definition: definition,
                    oldSpec: null,
                    xml: xml,
                    header: header
                });
            }
            wanted.add(definition);
        });
        // 2. what the text no longer defines is gone
        list.slice().forEach(definition => {
            if (!wanted.has(definition) &&
                    !this.isOwnDefinition(definition)) {
                list.splice(list.indexOf(definition), 1);
                this.changedPalette = true;
            }
        });
        // 3. bodies
        fresh.forEach(each => this.loadBody(each, owner));
        // 4. every instance, anywhere, follows
        fresh.forEach(each => {
            this.refreshInstances(each.definition, each.oldSpec, owner);
            SnapPython.chunks.set(each.definition, this.entryFor(
                each.planned,
                each.definition,
                each.xml,
                each.header
            ));
        });
        if (fresh.length) {
            this.changedPalette = true;
        }
    };

    Applier.prototype.entryFor = function (planned, subject, xml, header) {
        // what to remember of a piece of text that now is these blocks:
        // the text itself, what it means (to tell when that changes), what
        // the blocks look like (to tell when they change), and where in
        // the document it stands
        return {
            kind: planned.kind || 'definition',
            text: planned.text,
            name: planned.name,
            xml: xml,
            header: header,
            signature: SnapPython.signature(subject),
            order: planned.start,
            gap: planned.gap,
            segments: (planned.segments || []).map(segment => ({
                at: segment.at,
                length: segment.length,
                order: segment.start,
                gap: segment.gap
            })),
            marks: []
        };
    };

    Applier.prototype.declarationFor = function (spec, old) {
        // the declaration of a custom block input, see byob.js:
        // [type, default, options, isReadOnly, isIrreplaceable, separator,
        //  collapse, expand, initialSlots, minSlots, maxSlots]
        var declaration = old ? old.slice() : [
            spec, spec === '%b' ? null : '', undefined, false, false,
            undefined, undefined, undefined, 0, 0, 0
        ];
        if (declaration[0] !== spec) {
            declaration[0] = spec;
            declaration[1] = spec === '%b' ? null : '';
        }
        return declaration;
    };

    Applier.prototype.updateHeader = function (definition, planned) {
        // like BlockEditorMorph.updateDefinition: the definition stays the
        // object it is, so its instances stay its instances
        var oldNames = definition.inputNames(),
            oldDeclarations = definition.declarations,
            declarations = new Map();
        planned.inputs.forEach((input, i) => declarations.set(
            input.name,
            this.declarationFor(input.spec,
                oldDeclarations.get(oldNames[i]))
        ));
        definition.spec = planned.spec;
        definition.declarations = declarations;
        definition.type = planned.type;
        // variables of the block itself have no way into the text; there
        // they are script variables
        definition.variableNames = [];
        definition.cachedIsRecursive = null;
        definition.cachedTranslation = null;
    };

    Applier.prototype.newDefinition = function (planned, owner) {
        var definition = new CustomBlockDefinition(planned.spec, owner);
        definition.isGlobal = !this.target;
        definition.type = planned.type;
        definition.category = 'other';
        planned.inputs.forEach(input => definition.declarations.set(
            input.name,
            this.declarationFor(input.spec, null)
        ));
        return definition;
    };

    Applier.prototype.loadBody = function (fresh, owner) {
        var serializer = this.ide.serializer,
            definition = fresh.definition,
            planned = fresh.planned,
            top = serializer.loadScript(serializer.parse(planned.xml), owner),
            comment;
        definition.body = top ?
            new Context(null, top, null, owner) : null;
        if (definition.body) {
            definition.body.inputs = definition.inputNames();
        }
        if (planned.comment) {
            if (!definition.comment ||
                    definition.comment.text() !== planned.comment) {
                comment = new CommentMorph(planned.comment);
                comment.block = true; // serialize in short form
                definition.comment = comment;
            }
        } else {
            definition.comment = null;
        }
        if (definition.body) {
            definition.body.comment = definition.comment ?
                definition.comment.text() : undefined;
        }
        definition.cachedIsRecursive = null;
    };

    Applier.prototype.everyBlock = function (visit) {
        // visit every block morph of the project: scripts, definitions
        var stage = this.ide.stage,
            objects = stage.children.filter(morph => isSnapObject(morph))
                .concat([stage]),
            walk = top => {
                if (top instanceof BlockMorph) {
                    top.allChildren().forEach(morph => {
                        if (morph instanceof BlockMorph) {visit(morph); }
                    });
                }
            },
            definitions = stage.globalBlocks.slice();
        objects.forEach(object => {
            object.scripts.children.forEach(walk);
            object.customBlocks.forEach(each => definitions.push(each));
        });
        definitions.forEach(definition => {
            if (definition.body) {walk(definition.body.expression); }
            (definition.scripts || []).forEach(walk);
        });
    };

    Applier.prototype.refreshInstances = function (definition, oldSpec,
        owner) {
        var spec = definition.blockSpec(),
            stale = [];
        if (definition.isGlobal) {
            // instances of this definition, and instances left behind by a
            // definition of the same label that was deleted (cut and
            // pasted back, say): they are this block's again
            this.everyBlock(block => {
                if (block.isCustomBlock && block.isGlobal &&
                        (block.definition === definition ||
                            (block.semanticSpec === spec &&
                                !this.ide.stage.globalBlocks.includes(
                                    block.definition
                                )))) {
                    stale.push(block);
                }
            });
            stale.reverse().forEach(block => {
                block.definition = definition;
                block.refresh();
            });
        } else if (oldSpec !== null) {
            owner.allDependentInvocationsOf(oldSpec).reverse().forEach(
                block => block.refresh(definition)
            );
        }
    };

    // scripts and notes //////////////////////////////////////////////////

    Applier.prototype.elements = function () {
        var ide = this.ide,
            sprite = this.target,
            scripts = sprite.scripts,
            planned = this.plan.elements,
            existing = [],          // {morph, text} top blocks and notes
            results = [],
            spare;

        this.current.items.forEach(item => {
            var whole;
            if (item.kind === 'script') {
                whole = existing.find(each => each.morph === item.block);
                if (whole) {
                    // the next run of top-level statements
                    whole.text += '\n\n' + this.currentText(item);
                } else {
                    existing.push({morph: item.block,
                        text: this.currentText(item)});
                }
            } else if (item.kind === 'comment') {
                // (the text does not keep blanks at the end of a line)
                existing.push({
                    morph: item.comment,
                    text: item.comment.text().split('\n').map(line =>
                        line.trimEnd()).join('\n')
                });
            }
        });
        // blocks the generator shows nothing of (an empty main script)
        scripts.children.forEach(morph => {
            if ((morph instanceof BlockMorph ||
                    (morph instanceof CommentMorph && !morph.block)) &&
                    !existing.some(each => each.morph === morph)) {
                existing.push({morph: morph, text: null});
            }
        });

        // 1. what is unchanged stays - the very morphs
        planned.forEach((element, i) => {
            var xml = element.kind === 'comment' ? null : strip(element.xml),
                found = existing.find(each => {
                    var morph = each.morph,
                        entry;
                    if (each.used || this.rebuild) {return false; }
                    if (element.kind === 'comment') {
                        return morph instanceof CommentMorph &&
                            each.text === element.text;
                    }
                    if (!(morph instanceof BlockMorph) ||
                            this.usesRetyped(morph)) {
                        return false;
                    }
                    entry = SnapPython.keptChunk(morph);
                    return entry ? entry.xml === xml :
                        each.text === element.text;
                });
            if (found) {
                found.used = true;
                results[i] = found.morph;
                this.adopt(found.morph, element, xml);
            }
        });
        // 2. the others are built, and take the place of what goes away
        //    (in order) or go below the function before them
        spare = existing.filter(each => !each.used).map(each => each.morph);
        planned.forEach((element, i) => {
            var morph, old;
            if (results[i]) {return; }
            morph = element.kind === 'comment' ?
                new CommentMorph(element.text) : this.build(element, sprite);
            if (!morph) {return; }
            old = spare.find(each =>
                (each instanceof CommentMorph) ===
                    (morph instanceof CommentMorph));
            if (old) {
                spare.splice(spare.indexOf(old), 1);
                morph.setPosition(old.position());
                morph.oldHeight = old.stackHeight ? old.stackHeight() :
                    old.height();
                this.remove(old);
            } else {
                morph.needsPlace = true;
            }
            scripts.add(morph);
            if (morph instanceof BlockMorph) {
                morph.fixBlockColor(null, true);
                morph.allComments().forEach(comment =>
                    comment.align(morph));
            }
            this.adopt(morph, element, element.kind === 'comment' ? null :
                strip(element.xml));
            results[i] = morph;
        });
        // 3. what the text no longer has
        spare.forEach(morph => this.remove(morph));
        // 4. everything in its place
        this.layout(results.filter(morph => !!morph), scripts);
        scripts.adjustBounds();
        scripts.changed();
        if (ide.currentSprite === sprite && scripts.parent &&
                scripts.parent.adjustScrollBars) {
            scripts.parent.adjustScrollBars();
        }
    };

    Applier.prototype.build = function (element, sprite) {
        var serializer = this.ide.serializer;
        return serializer.loadScript(
            serializer.parse('<script>' + element.xml + '</script>'),
            sprite
        ) || null;
    };

    Applier.prototype.remove = function (morph) {
        if (morph instanceof BlockMorph) {
            this.ide.stage.threads.stopAllForBlock(morph);
            morph.allComments().forEach(comment => comment.destroy());
        }
        morph.destroy();
    };

    Applier.prototype.adopt = function (morph, element, xml) {
        // tie a script (or a note) to the text it now stands for
        var entry = this.entryFor(element, morph, xml);
        SnapPython.chunks.set(morph, entry);
        if (morph instanceof BlockMorph) {
            morph.pyName = element.name || null;
            morph.pyMain = element.kind === 'main';
            this.pair(element, morph, entry);
        }
    };

    Applier.prototype.layout = function (morphs, scripts) {
        // morphs: the scripts and notes in the order of the text. Those
        // that were there stay where they are. A newcomer goes below the
        // one before it; a script that grew keeps its place. Either way,
        // what is further down moves down to make room - by the same
        // amount, so the arrangement stays what it was.
        var gap = this.gap,
            all = () => scripts.children.filter(morph =>
                morph instanceof BlockMorph ||
                    (morph instanceof CommentMorph && !morph.block)),
            height = morph => (morph.stackHeight ? morph.stackHeight() :
                morph.height()),
            makeRoom = (morph, below, room) => all().forEach(other => {
                if (other !== morph && !other.needsPlace &&
                        other.top() >= below - 1) {
                    this.move(other, new Point(0, room));
                }
            });
        morphs.forEach((morph, i) => {
            var before = morphs[i - 1],
                x, y, grown;
            if (morph.oldHeight !== undefined) {
                // it took the place of a script that was not as tall
                grown = height(morph) - morph.oldHeight;
                if (grown > 0) {
                    makeRoom(morph, morph.top() + morph.oldHeight, grown);
                }
                delete morph.oldHeight;
            }
            if (!morph.needsPlace) {return; }
            delete morph.needsPlace;
            x = before ? before.left() : scripts.left() + this.margin;
            y = before ? before.top() + height(before) + gap :
                scripts.top() + this.margin;
            makeRoom(morph, y, height(morph) + gap);
            morph.setPosition(new Point(x, y));
            if (morph instanceof BlockMorph) {
                morph.allComments().forEach(comment => comment.align(morph));
            }
        });
    };

    Applier.prototype.move = function (morph, delta) {
        morph.moveBy(delta);
        if (morph instanceof BlockMorph) {
            morph.allComments().forEach(comment => comment.align(morph));
        }
    };

    // which block is which text //////////////////////////////////////////

    Applier.prototype.pair = function (element, block, entry) {
        // The plan's XML carries the range of text each block was made
        // from (py="from,to"); the blocks were loaded from that XML, so
        // walking both in step tells which morph is which text.
        var model = this.ide.serializer.parse(
                '<script>' + element.xml + '</script>'
            ),
            found = [],
            relative = offset => {
                var segment = element.segments.find(each =>
                    offset >= each.start &&
                        offset <= each.start + each.length);
                return segment ? segment.at + offset - segment.start : null;
            };
        try {
            this.pairScript(model.children, block, found);
        } catch (err) {
            found = []; // no highlighting for this one, then
        }
        found.forEach(mark => {
            var from = relative(mark.from),
                to = relative(mark.to);
            this.marks.push(mark);
            if (from !== null && to !== null) {
                // also relative to the function's own text: that is how
                // generate.js writes it back
                entry.marks.push({block: mark.block, from: from, to: to});
            }
        });
    };

    Applier.prototype.pairScript = function (nodes, first, marks) {
        var block = first;
        nodes.forEach(node => {
            if (!block || (node.tag !== 'block' &&
                    node.tag !== 'custom-block')) {
                return;
            }
            this.pairBlock(node, block, marks);
            block = block.nextBlock ? block.nextBlock() : null;
        });
    };

    Applier.prototype.pairBlock = function (node, block, marks) {
        var range = node.attributes.py,
            inputs,
            index = 0;
        if (range) {
            range = range.split(',');
            marks.push({block: block, from: +range[0], to: +range[1]});
        }
        if (!block.inputs) {return; }
        inputs = block.inputs();
        node.children.forEach(child => {
            var input = inputs[index];
            if (child.tag === 'comment' || child.tag === 'variables' ||
                    child.tag === 'receiver') {
                return;
            }
            index += 1;
            if (input) {
                this.pairInput(child, input, marks);
            }
        });
    };

    Applier.prototype.pairInput = function (node, input, marks) {
        var nested;
        if (node.tag === 'block' || node.tag === 'custom-block') {
            if (input instanceof ArgLabelMorph) {
                input = input.argMorph();
            }
            if (input instanceof BlockMorph) {
                this.pairBlock(node, input, marks);
            }
        } else if (node.tag === 'list' && input instanceof MultiArgMorph) {
            input.inputs().forEach((each, i) => {
                if (node.children[i]) {
                    this.pairInput(node.children[i], each, marks);
                }
            });
        } else if (node.tag === 'script' || node.tag === 'autolambda') {
            nested = input.nestedBlock ? input.nestedBlock() : null;
            if (nested instanceof BlockMorph) {
                if (node.tag === 'script') {
                    this.pairScript(node.children, nested, marks);
                } else if (node.children[0]) {
                    this.pairBlock(node.children[0], nested, marks);
                }
            }
        }
    };

    // entry points ///////////////////////////////////////////////////////

    SnapPython.Applier = Applier;

    SnapPython.apply = function (plan, target, ide, source, options) {
        return new Applier(plan, target, ide || SnapPython.ide, source,
            options).run();
    };

    SnapPython.parse = function (text, target, ide) {
        // the language's `parse`: a promise for {ok, errors, status,
        // apply(), map}
        ide = ide || SnapPython.ide;
        return SnapPython.library.fetch()
            .then(() => SnapPython.plan(text, target, ide))
            .then(result => {
                if (result.ok) {
                    result.apply = function (options) {
                        result.map = SnapPython.apply(result.plan, target,
                            ide, text, options);
                    };
                }
                return result;
            });
    };

    SnapPython.adopt = function (text, target, ide) {
        // answer a promise for {ok, adopted, total}: how many pieces of
        // the text found the blocks they are
        ide = ide || SnapPython.ide;
        return SnapPython.library.fetch()
            .then(() => SnapPython.plan(text, target, ide))
            .then(result => {
                var applier;
                if (!result.ok) {
                    return {ok: false, adopted: 0, total: 0};
                }
                applier = new Applier(result.plan, target, ide, text,
                    {adopt: true});
                applier.run();
                return {
                    ok: true,
                    adopted: applier.adopted,
                    total: result.plan.definitions.length +
                        result.plan.elements.length
                };
            });
    };

    Object.assign(SnapPython.language, {
        parse: function (text, target, ide) {
            return SnapPython.parse(text, target, ide);
        },
        adopt: function (text, target, ide) {
            return SnapPython.adopt(text, target, ide);
        },
        isReady: function () {
            // can text be read without fetching Python first?
            return !!SnapPython.runtime.pyodide;
        }
    });
}());
