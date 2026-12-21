/*

    dock.js

    dock a Morphic pane next to the Snap! IDE, inside the same world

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
    The world goes on filling the whole browser window, as Snap! made it.
    This module puts a second morph next to the IDE - to its right or below
    it - and gives the IDE the rest of the world. A handle on the pane's
    inner edge (morphs.js) can be dragged or moved with the arrow keys.

        CodePane.dock.open(aMorph, {side: 'right', size: 480});
        CodePane.dock.resize(600);
        CodePane.dock.setSide('bottom');
        CodePane.dock.maximize(true);   // the pane takes all but a strip
        CodePane.dock.close();

    Sizes are in the world's own units (pixels divided by the world's
    magnification).

    Everything here is additive and inert while nothing is docked:

    * IDE_Morph.prototype.setExtent is wrapped. With a pane docked, an IDE
      that is told to fill the world (which it tells itself in a number of
      places) fills the part the pane leaves; without one the original runs
      unchanged. So is IDE_Morph.prototype.fixLayout, to keep the IDE's
      zoom buttons - which are a morph of the world's - out of the pane.
    * WorldMorph.prototype.handleA11yKeydown (accessibility.js, if present)
      is wrapped so that keys typed into native text - the editor and the
      console, which sit in "holes" of the pane (morphs.js) - are left to
      that text. Without this, Tab / Enter / Space / arrow keys typed into
      the editor would be claimed by whichever morph last had the
      accessibility focus. The one key the wrap looks at is Tab, when the
      text does not want it: it then moves on to the next stop of the
      world's Tab ring.

    prerequisites:
    --------------
    needs morphic.js and gui.js

*/

/*global WorldMorph, IDE_Morph, MorphicPreferences, Point, Rectangle*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        originalA11yKeydown = WorldMorph.prototype.handleA11yKeydown,
        originalSetExtent = typeof IDE_Morph === 'undefined' ? null :
            IDE_Morph.prototype.setExtent,
        originalFixLayout = typeof IDE_Morph === 'undefined' ? null :
            IDE_Morph.prototype.fixLayout,
        dock;

    if (CodePane.dock) {return; } // loaded twice

    dock = CodePane.dock = {
        world: null,        // the WorldMorph the pane lives in
        ide: null,          // the IDE_Morph sharing it
        morph: null,        // the docked morph
        side: 'right',      // 'right' | 'bottom'
        size: 480,          // the pane's size along the split axis
        isOpen: false,
        isMaximized: false, // the pane takes everything but `stripSize`
        squeeze: 0,         // what the pane has given up of its size for
                            // the IDE to keep its smallest
        minSize: 240,       // smallest pane
        minWorld: 320,      // smallest rest for the IDE
        stripSize: 0.38,    // share of the world left to the IDE when the
                            // pane is maximized
        share: 0.45,        // the pane's share of the world when it changes
                            // sides, and when its handle is double-clicked
        splitterSize: 8,    // the handle on the pane's inner edge
        step: 16,           // arrow-key resize step
        bigStep: 64,        // with shift
        lastTabBackwards: false,
        onLayout: null,     // optional callback(dock) after every layout
        onResize: null      // optional callback(dock) after a user resize
    };

    // geometry ///////////////////////////////////////////////////////////

    dock.axisLength = function () {
        var world = this.world;
        if (!world) {return 0; }
        return this.side === 'bottom' ? world.height() : world.width();
    };

    dock.limits = function () {
        // answer the smallest and largest pane size the world allows
        var total = this.axisLength() - this.splitterSize,
            minWorld = Math.min(this.minWorld, Math.floor(total / 2)),
            max = Math.max(0, total - minWorld),
            min = Math.min(this.minSize, max);
        return {min: min, max: max, total: total};
    };

    dock.effectiveSize = function () {
        // the size the pane has: the size it was given, as far as the
        // world allows, less what it has had to give up to the IDE
        var lim = this.limits(),
            wanted = this.isMaximized ?
                Math.round(lim.total * (1 - this.stripSize)) :
                Math.round(this.size);
        return Math.max(
            lim.min,
            Math.min(lim.max, wanted) - (this.squeeze || 0)
        );
    };

    dock.rects = function () {
        // answer the rectangles of the IDE and of the pane, in world
        // coordinates. The handle is the leading edge of the pane.
        var world = this.world,
            left = world.left(),
            top = world.top(),
            right = world.right(),
            bottom = world.bottom(),
            size = this.effectiveSize() + this.splitterSize,
            edge;
        if (this.side === 'bottom') {
            edge = Math.max(top, bottom - size);
            return {
                ide: new Rectangle(left, top, right, edge),
                pane: new Rectangle(left, edge, right, bottom)
            };
        }
        edge = Math.max(left, right - size);
        return {
            ide: new Rectangle(left, top, edge, bottom),
            pane: new Rectangle(edge, top, right, bottom)
        };
    };

    dock.ideExtent = function (point) {
        // what is left of an extent the IDE asks for
        var free = this.rects().ide;
        return new Point(
            Math.min(point.x, free.width()),
            Math.min(point.y, free.height())
        );
    };

    dock.layout = function () {
        // let the IDE fill what the pane leaves, and place the pane
        var world = this.world,
            ide = this.ide,
            morph = this.morph,
            rects,
            over;
        if (!this.isOpen || !world || !morph) {return; }
        this.squeeze = 0;
        rects = this.rects();
        if (ide) {
            ide.setPosition(rects.ide.origin);
            ide.setExtent(world.extent()); // (clamped, see below)
            // The IDE is never smaller than its control bar, palette and
            // stage need. Where that is more than the pane leaves, the
            // pane gives way - as far as its own smallest size. (Beyond
            // that the IDE reaches under the pane.)
            over = this.side === 'bottom' ?
                    ide.height() - rects.ide.height() :
                    ide.width() - rects.ide.width();
            if (over > 0) {
                this.squeeze = Math.max(0, Math.min(
                    Math.ceil(over),
                    this.effectiveSize() - this.limits().min
                ));
                rects = this.rects();
                // (the IDE has put its zoom buttons where the pane was
                // going to begin before it gave way)
                this.tidy(true);
            }
        }
        morph.setPosition(rects.pane.origin);
        if (morph.extent().eq(rects.pane.extent())) {
            morph.fixLayout(); // (the side may have changed)
            morph.rerender();
        } else {
            morph.setExtent(rects.pane.extent());
        }
        if (this.onLayout) {
            this.onLayout(this);
        }
    };

    // opening and closing ////////////////////////////////////////////////

    dock.open = function (morph, options) {
        var world, children;
        options = options || {};
        if (this.isOpen && this.morph !== morph) {
            this.close();
        }
        world = this.world = options.world || window.world;
        if (!world) {
            throw new Error('CodePane.dock: no world to dock to');
        }
        this.ide = options.ide ||
            world.children.find(each => each instanceof IDE_Morph) || null;
        this.morph = morph;
        if (options.side) {this.side = options.side; }
        if (options.size) {this.size = options.size; }
        if ('maximized' in options) {this.isMaximized = !!options.maximized; }
        this.isOpen = true;
        // in front of the IDE, behind everything else that is open (a
        // dialog that was there before the pane stays on top of it)
        world.add(morph);
        children = world.children;
        children.splice(children.indexOf(morph), 1);
        children.splice(
            this.ide ? children.indexOf(this.ide) + 1 : 0,
            0,
            morph
        );
        this.layout();
        morph.fullChanged();
        return this;
    };

    dock.close = function () {
        var world = this.world,
            ide = this.ide,
            morph = this.morph;
        if (!this.isOpen) {return; }
        this.isOpen = false;
        if (morph) {
            this.release(morph);
            morph.destroy(); // (takes it out of the world, nothing more)
            morph.parent = null;
        }
        this.morph = null;
        if (ide && world) {
            ide.setExtent(world.extent()); // the original takes over again
        }
    };

    dock.release = function (morph) {
        // The mouse may be over a morph that is about to leave the world
        // (the pane is closed with its own button). The hand would tell
        // its parts "mouseLeave" at the next move - when they have no
        // world any more, which Snap!'s buttons need for it. They are
        // told now: the hint that was about to show does not, the cursor
        // of a handle is the arrow again, and the hand forgets them.
        var hand = this.world ? this.world.hand : null,
            inside = each => each.allParents().indexOf(morph) > -1;
        if (!hand || !morph) {return; }
        hand.mouseOverList.filter(inside).forEach(each => {
            if (each.mouseLeave) {each.mouseLeave(); }
        });
        hand.mouseOverList = hand.mouseOverList.filter(each => !inside(each));
        hand.mouseOverBounds = hand.mouseOverBounds.filter(each =>
            !inside(each));
        hand.destroyTemporaries();
    };

    dock.resize = function (size, byUser) {
        var lim = this.limits();
        this.isMaximized = false;
        this.size = Math.max(lim.min, Math.min(lim.max, Math.round(size)));
        this.layout();
        if (byUser && this.onResize) {
            this.onResize(this);
        }
    };

    dock.setSide = function (side) {
        if (side !== 'right' && side !== 'bottom') {
            throw new Error('CodePane.dock: unsupported side ' + side);
        }
        if (side === this.side) {return; }
        this.side = side;
        // the usual share of the world, on the new axis
        this.size = Math.round(this.axisLength() * this.share);
        this.layout();
    };

    dock.maximize = function (bool) {
        this.isMaximized = !!bool;
        this.layout();
    };

    // what belongs to the pane ///////////////////////////////////////////

    dock.owns = function (morph) {
        // answer true if the morph is the docked pane or a part of it
        var each = morph;
        if (!this.morph) {return false; }
        while (each) {
            if (each === this.morph) {return true; }
            each = each.parent;
        }
        return false;
    };

    dock.contains = function (node) {
        // answer true if the DOM node is part of the pane: one of its
        // parallel elements, or inside one of its native texts
        var root = this.morph ? this.morph.rootElement() : null;
        return !!node && !!root && root.contains(node);
    };

    dock.holeOf = function (node) {
        // answer the hole (morphs.js) whose native text the DOM node is
        // part of, or null
        var each = node;
        while (each && each.nodeType === 1) {
            if (each.morph && each.morph.isCodePaneHole) {
                return each.morph;
            }
            each = each.parentNode;
        }
        return null;
    };

    dock.tidy = function (again) {
        // The IDE is never narrower than its palette and stage need. Told
        // to be, it reaches under the pane - and so would the bar of zoom
        // buttons that it keeps at its lower right corner, in front of
        // everything else in the world: keep that where it can be seen.
        var ide = this.ide,
            bar = ide ? ide.zoomBar : null,
            free;
        if (!this.isOpen || !this.world || !bar || bar.parent !== this.world) {
            return;
        }
        if (again) {
            // from where the IDE itself puts it (IDE_Morph's fixLayout)
            bar.setRight(ide.right() - MorphicPreferences.scrollBarSize);
            bar.setBottom(ide.bottom());
        }
        free = this.rects().ide;
        if (bar.right() > free.right()) {
            bar.setRight(free.right() - MorphicPreferences.scrollBarSize);
        }
        if (bar.bottom() > free.bottom()) {
            bar.setBottom(free.bottom());
        }
    };

    // wrapping the IDE ///////////////////////////////////////////////////

    if (originalSetExtent) {
        IDE_Morph.prototype.setExtent = function (point) {
            if (dock.isOpen && dock.ide === this) {
                point = dock.ideExtent(point);
            }
            return originalSetExtent.call(this, point);
        };
        IDE_Morph.prototype.fixLayout = function () {
            var result = originalFixLayout.apply(this, arguments);
            if (dock.isOpen && dock.ide === this) {
                dock.tidy();
            }
            return result;
        };
        // What the IDE needs at least is one thing while it is edited in
        // and another while it presents, and its magnification changes
        // what there is to share (Snap! then also moves everything else
        // in the world to where it is fully inside it): how much the pane
        // gives way is worked out anew.
        ['toggleAppMode', 'setZoom'].forEach(name => {
            var original = IDE_Morph.prototype[name];
            if (!original) {return; }
            IDE_Morph.prototype[name] = function () {
                var result = original.apply(this, arguments);
                if (dock.isOpen && dock.ide === this) {
                    dock.layout();
                }
                return result;
            };
        });
    }

    // wrapping the world's keyboard handling /////////////////////////////

    dock.isForeign = function (world, node) {
        // answer true if the DOM node is neither part of the given world
        // (its canvas, hidden keyboard textarea, parallel a11y tree) nor the
        // document itself
        if (!node || node.nodeType !== 1) {return false; }
        if (node === document.body || node === document.documentElement) {
            return false;
        }
        if (node === world.worldCanvas || node === world.keyboardHandler) {
            return false;
        }
        if (world.a11yRoot && world.a11yRoot.contains(node)) {
            return false;
        }
        return true;
    };

    if (originalA11yKeydown) {
        WorldMorph.prototype.handleA11yKeydown = function (event) {
            var hole = dock.holeOf(event.target);
            if (event.key === 'Tab') {
                dock.lastTabBackwards = !!event.shiftKey;
            }
            if (hole) {
                // typing in native text (the editor, the console): it is
                // keyboard input, and the text's business - except for a
                // Tab the text does not want
                this.lastInputWasKeyboard = true;
                if (hole.handleKey(event)) {
                    event.preventDefault();
                    event.stopPropagation();
                }
                return;
            }
            if (dock.isForeign(this, event.target)) {
                // somebody else's DOM (a widget an editor component put
                // on the page): none of the world's business
                this.lastInputWasKeyboard = true;
                return;
            }
            return originalA11yKeydown.call(this, event);
        };
    }

    // moving keyboard focus //////////////////////////////////////////////

    dock.hasRing = function () {
        // is Snap!'s accessibility layer there, and switched on?
        var world = this.world;
        return !!world && !!world.a11yRoot && !!world.focusableMorphs &&
            !!world.setFocus;
    };

    dock.stops = function () {
        // the world's Tab ring (empty without the accessibility layer)
        return this.hasRing() ? this.world.focusableMorphs() : [];
    };

    dock.tabFrom = function (morph, backwards) {
        // move focus to the stop after / before the given morph in the
        // world's Tab ring; answer false if there is none (the browser
        // then takes the Tab key out of the page)
        var world = this.world,
            stops = this.stops(),
            index = stops.indexOf(morph),
            next;
        if (index === -1) {
            next = backwards ? stops[stops.length - 1] : stops[0];
        } else {
            next = stops[index + (backwards ? -1 : 1)];
        }
        if (!next) {return false; }
        world.lastInputWasKeyboard = true;
        this.lastTabBackwards = !!backwards;
        world.setFocus(next, {viaKeyboard: true, force: true});
        return true;
    };

    dock.focusWorld = function () {
        // move keyboard focus back into Snap!: to the morph that last had
        // the accessibility focus there, else its first Tab stop, else the
        // hidden keyboard textarea (plain Snap! without accessibility.js)
        var world = this.world,
            stops;
        if (!world) {return false; }
        if (this.hasRing()) {
            stops = this.stops().filter(each => !this.owns(each));
            if (stops.length) {
                world.lastInputWasKeyboard = true;
                world.setFocus(
                    stops.indexOf(this.lastWorldFocus) > -1 ?
                        this.lastWorldFocus : stops[0],
                    {viaKeyboard: true, force: true}
                );
                return true;
            }
        }
        if (world.keyboardHandler) {
            world.keyboardHandler.focus();
            return true;
        }
        return false;
    };

    dock.noteFocus = function () {
        // remember where the accessibility focus is while it is in Snap!
        var world = this.world,
            focused = world ? world.focusedMorph : null;
        if (focused && !this.owns(focused)) {
            this.lastWorldFocus = focused;
        }
    };
}());
