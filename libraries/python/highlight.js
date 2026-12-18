/*

    highlight.js

    show which text belongs to which block, both ways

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
    The generator and the parser both produce a source map: for every
    block, the range of text that stands for it. This file uses it

    text -> block   moving the editor's cursor outlines the innermost block
                    that the text under the cursor stands for, and scrolls
                    the scripting area to it

    block -> text   pointing at a block, or moving Snap!'s keyboard focus
                    onto it (the accessible scripting area, keyboard entry),
                    highlights its text in the editor

    The outline is a BlockHighlightMorph of its own colour. It is never put
    on a block that already has a highlight (a running script's glow), and
    only outlines made here are removed here.

    prerequisites:
    --------------
    needs python.js, generate.js, libraries/codepane/*

*/

/*global SnapPython, CodePane, BlockMorph, ScriptsMorph, IDE_Morph, Color,
ScriptFocusMorph*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var highlight;

    if (SnapPython.highlight) {return; } // loaded twice

    highlight = SnapPython.highlight = {
        color: new Color(40, 150, 255),
        border: 3,
        outlined: null,     // the block currently outlined by us
        shown: null,        // the block whose text is highlighted
        isEnabled: true
    };

    highlight.mapFor = function (id) {
        // the source map of a document - if it still describes the text
        var pane = CodePane.pane,
            doc = pane.document(id),
            state = CodePane.project.states.get(id);
        if (!doc || !state || !state.map || state.mapText !== doc.text) {
            return null;
        }
        return state.map;
    };

    // text -> block //////////////////////////////////////////////////////

    highlight.blockAt = function (id, offset) {
        var marks = this.mapFor(id),
            best = null;
        (marks || []).forEach(mark => {
            if (offset >= mark.from && offset <= mark.to &&
                    (!best || mark.to - mark.from < best.to - best.from)) {
                best = mark;
            }
        });
        return best ? best.block : null;
    };

    highlight.outline = function (block) {
        var outline;
        if (this.outlined === block) {return; }
        this.removeOutline();
        if (!block || !block.world || !block.world() ||
                block.getHighlight()) {
            return; // not on screen, or busy glowing
        }
        outline = block.outline(this.color, this.border);
        outline.isCodePaneOutline = true;
        block.addBack(outline);
        block.fullChanged();
        this.outlined = block;
        if (block.parentThatIsA(ScriptsMorph)) {
            block.scrollIntoView();
        }
    };

    highlight.removeOutline = function () {
        var block = this.outlined,
            current;
        this.outlined = null;
        if (!block) {return; }
        current = block.getHighlight();
        if (current && current.isCodePaneOutline) {
            block.fullChanged();
            block.removeChild(current);
        }
    };

    highlight.fromCursor = function (doc, position) {
        if (!this.isEnabled || !doc) {return; }
        this.outline(this.blockAt(doc.id, position.offset));
    };

    // block -> text //////////////////////////////////////////////////////

    highlight.rangeOf = function (id, block) {
        var marks = this.mapFor(id),
            best = null;
        (marks || []).forEach(mark => {
            if (mark.block === block &&
                    (!best || mark.to - mark.from > best.to - best.from)) {
                best = mark;
            }
        });
        return best ? {from: best.from, to: best.to} : null;
    };

    highlight.fromBlock = function (block) {
        // highlight the text of the block (null: of nothing) in the editor,
        // if the document on show is the one the block belongs to
        var pane = CodePane.pane,
            target,
            range = null;
        if (!this.isEnabled || !pane.isOpen() || !pane.editor) {return; }
        if (block === this.shown) {return; }
        this.shown = block || null;
        if (block && !block.isTemplate) {
            target = block.scriptTarget ? block.scriptTarget(true) : null;
            if (target && CodePane.project.idFor(target) === pane.activeId) {
                range = this.rangeOf(pane.activeId, block);
            }
        }
        pane.editor.highlight(range);
        return range;
    };

    highlight.clear = function () {
        this.removeOutline();
        this.shown = null;
        if (CodePane.pane.editor) {
            CodePane.pane.editor.highlight(null);
        }
    };

    // wiring /////////////////////////////////////////////////////////////

    CodePane.pane.on('cursor', (doc, position) =>
        highlight.fromCursor(doc, position));
    CodePane.pane.on('activate', () => highlight.clear());
    CodePane.pane.on('close', () => highlight.clear());

    // the pointer: every block the pointer enters or leaves asks for a
    // fresh look at what is under it, once per event round
    highlight.pointerMoved = function () {
        if (this.pointerTimer || !CodePane.pane.isOpen()) {return; }
        this.pointerTimer = window.setTimeout(() => {
            var world = SnapPython.ide ? SnapPython.ide.world() : null,
                morph,
                block = null;
            this.pointerTimer = null;
            if (!world) {return; }
            morph = world.hand.morphAtPointer();
            if (morph && !world.hand.children.length) {
                block = morph instanceof BlockMorph ? morph :
                    morph.parentThatIsA(BlockMorph);
            }
            this.fromBlock(block);
        }, 0);
    };

    if (!BlockMorph.prototype.mouseEnter && !BlockMorph.prototype.mouseLeave) {
        BlockMorph.prototype.mouseEnter = function () {
            highlight.pointerMoved();
        };
        BlockMorph.prototype.mouseLeave = function () {
            highlight.pointerMoved();
        };
    }

    // the keyboard: Snap!'s accessible scripting area ...
    (function () {
        var original = IDE_Morph.prototype.scriptsSetCurrent;
        if (!original) {return; }
        IDE_Morph.prototype.scriptsSetCurrent = function (item) {
            var result = original.apply(this, arguments);
            if (SnapPython.ide === this) {
                highlight.fromBlock(item instanceof BlockMorph ? item : null);
            }
            return result;
        };
    }());

    // ... and its keyboard entry mode
    (function () {
        var original = typeof ScriptFocusMorph === 'undefined' ? null :
                ScriptFocusMorph.prototype.fixLayout;
        if (!original) {return; }
        ScriptFocusMorph.prototype.fixLayout = function () {
            var result = original.apply(this, arguments),
                element = this.element;
            if (CodePane.pane.isOpen() && element) {
                highlight.fromBlock(
                    element instanceof BlockMorph ? element :
                        (element.parentThatIsA ?
                            element.parentThatIsA(BlockMorph) : null)
                );
            }
            return result;
        };
    }());
}());
