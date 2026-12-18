/*

    dock.js

    dock a DOM panel next to the Snap! canvas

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
    Morphic sizes its world to the whole browser window. This module lets an
    extension claim a part of the window for an ordinary HTML panel (a text
    editor, a console, documentation, ...) and makes the world fill what is
    left over. A splitter between the two can be dragged or moved with the
    arrow keys.

        CodePane.dock.open(element, {side: 'right', size: 480});
        CodePane.dock.resize(600);
        CodePane.dock.setSide('bottom');
        CodePane.dock.maximize(true);   // the panel takes all but a strip
        CodePane.dock.close();

    Everything here is additive and inert while no panel is docked:

    * WorldMorph.prototype.fillPage is wrapped. With a panel docked the world
      fills the remaining rectangle; without one the original runs unchanged.
    * WorldMorph.prototype.handleA11yKeydown (accessibility.js, if present)
      is wrapped so that keys typed inside foreign DOM (anything that is not
      the canvas, the hidden keyboard textarea or the parallel a11y tree) are
      left alone. Without this, Tab / Enter / Space / arrow keys typed into a
      docked text editor would be claimed by whichever morph last had the
      accessibility focus.

    prerequisites:
    --------------
    needs morphic.js

*/

/*global WorldMorph, Point, ZOOM, localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        originalFillPage = WorldMorph.prototype.fillPage,
        originalA11yKeydown = WorldMorph.prototype.handleA11yKeydown,
        dock;

    if (CodePane.dock) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    dock = CodePane.dock = {
        world: null,        // the WorldMorph sharing the window with the panel
        panel: null,        // the docked element
        splitter: null,     // the separator between world and panel, which
                            // the dock inserts as the panel's first child
        side: 'right',      // 'right' | 'bottom'
        size: 480,          // panel size in px along the split axis
        isOpen: false,
        isMaximized: false, // the panel takes everything but `stripSize`
        minSize: 240,       // smallest panel
        minWorld: 320,      // smallest world
        stripSize: 0.38,    // share of the window left to the world when
                            // the panel is maximized
        splitterSize: 8,
        step: 16,           // arrow-key resize step in px
        bigStep: 64,        // with shift
        onLayout: null,     // optional callback(dock) after every layout
        onResize: null      // optional callback(dock) after a user resize
    };

    // geometry ///////////////////////////////////////////////////////////

    dock.windowExtent = function () {
        // the same numbers the original fillPage() works with
        var width = window.innerWidth,
            height = window.innerHeight;
        if (document.documentElement.scrollTop) {
            height = document.documentElement.clientHeight;
        }
        if (document.documentElement.scrollLeft) {
            width = document.documentElement.clientWidth;
        }
        return {width: width, height: height};
    };

    dock.axisLength = function () {
        var win = this.windowExtent();
        return this.side === 'bottom' ? win.height : win.width;
    };

    dock.limits = function () {
        // answer the smallest and largest panel size the window allows
        var total = this.axisLength() - this.splitterSize,
            minWorld = Math.min(this.minWorld, Math.floor(total / 2)),
            max = Math.max(0, total - minWorld),
            min = Math.min(this.minSize, max);
        return {min: min, max: max, total: total};
    };

    dock.effectiveSize = function () {
        var lim = this.limits();
        if (this.isMaximized) {
            return Math.max(
                lim.min,
                Math.min(lim.max, Math.round(lim.total * (1 - this.stripSize)))
            );
        }
        return Math.max(lim.min, Math.min(lim.max, Math.round(this.size)));
    };

    dock.rects = function () {
        // answer the rectangles (in CSS px) of the world and of the panel.
        // The splitter is the leading edge of the panel (its first child),
        // so everything the dock adds to the page sits inside the panel -
        // and thereby inside whatever landmark the panel is
        var win = this.windowExtent(),
            sp = this.splitterSize,
            size = this.effectiveSize(),
            rest;
        if (this.side === 'bottom') {
            rest = Math.max(0, win.height - size - sp);
            return {
                world: {left: 0, top: 0, width: win.width, height: rest},
                panel: {
                    left: 0,
                    top: rest,
                    width: win.width,
                    height: size + sp
                }
            };
        }
        rest = Math.max(0, win.width - size - sp);
        return {
            world: {left: 0, top: 0, width: rest, height: win.height},
            panel: {left: rest, top: 0, width: size + sp, height: win.height}
        };
    };

    function place(element, rect) {
        element.style.position = 'absolute';
        element.style.left = rect.left + 'px';
        element.style.top = rect.top + 'px';
        element.style.width = rect.width + 'px';
        element.style.height = rect.height + 'px';
    }

    dock.layout = function () {
        // position splitter and panel, and make the world fill the rest
        var world = this.world,
            canvas,
            rects;
        if (!this.isOpen || !world) {return; }
        rects = this.rects();
        canvas = world.worldCanvas;

        place(this.panel, rects.panel);
        this.panel.style.boxSizing = 'border-box';
        this.panel.style.paddingLeft =
            this.side === 'bottom' ? '0' : this.splitterSize + 'px';
        this.panel.style.paddingTop =
            this.side === 'bottom' ? this.splitterSize + 'px' : '0';

        // the world: same steps as WorldMorph.prototype.fillPage, with the
        // free rectangle instead of the whole window
        place(canvas, rects.world);
        canvas.style.right = 'auto';
        if (canvas.width !== rects.world.width) {
            canvas.width = rects.world.width;
        }
        if (canvas.height !== rects.world.height) {
            canvas.height = rects.world.height;
        }
        world.setExtent(
            new Point(rects.world.width, rects.world.height).divideBy(ZOOM)
        );
        world.children.forEach(child => {
            if (child.reactToWorldResize) {
                child.reactToWorldResize(world.bounds);
            }
        });
        if (world.updateAccessibilityRoot) { // accessibility.js
            world.updateAccessibilityRoot();
        }
        this.updateSplitter();
        if (this.onLayout) {
            this.onLayout(this);
        }
    };

    // opening and closing ////////////////////////////////////////////////

    dock.open = function (panel, options) {
        options = options || {};
        if (this.isOpen && this.panel !== panel) {
            this.close();
        }
        this.world = options.world || window.world;
        if (!this.world) {
            throw new Error('CodePane.dock: no world to dock to');
        }
        this.panel = panel;
        if (options.side) {this.side = options.side; }
        if (options.size) {this.size = options.size; }
        if ('maximized' in options) {this.isMaximized = !!options.maximized; }
        if (!this.splitter) {
            this.splitter = this.createSplitter();
        }
        // DOM order = Tab order: Snap! first, then the splitter, then the
        // panel's own content
        panel.insertBefore(this.splitter, panel.firstChild);
        document.body.appendChild(panel);
        this.isOpen = true;
        document.documentElement.classList.add('codepane-docked');
        this.fixCanvasTabStop(true);
        this.layout();
        return this;
    };

    dock.fixCanvasTabStop = function (docked) {
        // accessibility.js hides the canvas from assistive technology
        // (aria-hidden) because the parallel DOM speaks for it - but leaves
        // it in the Tab order, where it would be a silent stop between
        // Snap!'s accessible elements and the panel. While docked, take it
        // out (it stays focusable by script, which is all Morphic needs).
        var canvas = this.world && this.world.worldCanvas;
        if (!canvas) {return; }
        if (docked) {
            if (canvas.getAttribute('aria-hidden') === 'true' &&
                    canvas.tabIndex >= 0) {
                this.canvasTabIndex = canvas.getAttribute('tabindex');
                canvas.setAttribute('tabindex', '-1');
            }
        } else if (this.canvasTabIndex !== undefined) {
            canvas.setAttribute('tabindex', this.canvasTabIndex);
            this.canvasTabIndex = undefined;
        }
    };

    dock.close = function () {
        var world = this.world;
        if (!this.isOpen) {return; }
        this.isOpen = false;
        document.documentElement.classList.remove('codepane-docked');
        if (this.splitter && this.splitter.parentNode) {
            this.splitter.parentNode.removeChild(this.splitter);
        }
        if (this.panel && this.panel.parentNode) {
            this.panel.parentNode.removeChild(this.panel);
        }
        if (this.panel) {
            this.panel.style.paddingLeft = '';
            this.panel.style.paddingTop = '';
        }
        this.panel = null;
        this.fixCanvasTabStop(false);
        if (world) {
            world.worldCanvas.style.top = '';
            world.fillPage(); // the original takes over again
            if (world.updateAccessibilityRoot) {
                world.updateAccessibilityRoot();
            }
        }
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
        // keep the same share of the window on the new axis
        this.size = Math.round(this.axisLength() * 0.45);
        this.layout();
    };

    dock.maximize = function (bool) {
        this.isMaximized = !!bool;
        this.layout();
    };

    dock.contains = function (node) {
        // answer true if the DOM node is part of the docked panel
        return !!node && !!this.panel && this.panel.contains(node);
    };

    // the splitter ///////////////////////////////////////////////////////

    dock.createSplitter = function () {
        // a focusable WAI-ARIA window splitter
        var el = document.createElement('div'),
            myself = this,
            dragging = false;

        el.className = 'codepane-splitter';
        el.id = 'codepane-splitter';
        el.setAttribute('role', 'separator');
        el.setAttribute('tabindex', '0');
        el.setAttribute('aria-label', tr('Resize code pane'));
        el.setAttribute('aria-valuemin', '0');
        el.setAttribute('aria-valuemax', '100');

        el.addEventListener('keydown', event => {
            var step = event.shiftKey ? myself.bigStep : myself.step,
                lim = myself.limits(),
                size = myself.effectiveSize(),
                grow, shrink;
            // the panel is right of / below the splitter: moving the
            // splitter left / up makes the panel bigger
            if (myself.side === 'bottom') {
                grow = 'ArrowUp';
                shrink = 'ArrowDown';
            } else {
                grow = 'ArrowLeft';
                shrink = 'ArrowRight';
            }
            if (event.key === grow) {
                myself.resize(size + step, true);
            } else if (event.key === shrink) {
                myself.resize(size - step, true);
            } else if (event.key === 'Home') {
                myself.resize(lim.max, true);
            } else if (event.key === 'End') {
                myself.resize(lim.min, true);
            } else {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
        });

        el.addEventListener('pointerdown', event => {
            if (event.button !== 0) {return; }
            dragging = true;
            el.classList.add('codepane-dragging');
            if (el.setPointerCapture) {
                try {
                    el.setPointerCapture(event.pointerId);
                } catch (err) {
                    dragging = true; // synthetic events have no capture
                }
            }
            event.preventDefault();
        });
        el.addEventListener('pointermove', event => {
            var win;
            if (!dragging) {return; }
            win = myself.windowExtent();
            if (myself.side === 'bottom') {
                myself.resize(
                    win.height - event.clientY - myself.splitterSize / 2,
                    true
                );
            } else {
                myself.resize(
                    win.width - event.clientX - myself.splitterSize / 2,
                    true
                );
            }
        });
        function endDrag() {
            dragging = false;
            el.classList.remove('codepane-dragging');
        }
        el.addEventListener('pointerup', endDrag);
        el.addEventListener('pointercancel', endDrag);
        el.addEventListener('dblclick', () =>
            myself.resize(Math.round(myself.axisLength() * 0.45), true));
        return el;
    };

    dock.updateSplitter = function () {
        // keep the separator's orientation and value in sync with the layout
        var el = this.splitter,
            lim = this.limits(),
            size = this.effectiveSize(),
            percent = lim.total > 0 ?
                Math.round((lim.total - size) / lim.total * 100) : 0;
        if (!el) {return; }
        // a separator's orientation is that of the line it draws
        el.setAttribute(
            'aria-orientation',
            this.side === 'bottom' ? 'horizontal' : 'vertical'
        );
        el.classList.toggle('codepane-splitter-horizontal',
            this.side === 'bottom');
        el.setAttribute('aria-valuenow', String(percent));
        el.setAttribute(
            'aria-valuetext',
            tr('code pane') + ' ' + size + ' ' + tr('pixels') + ', Snap! ' +
                percent + '%'
        );
        if (this.panel && this.panel.id) {
            el.setAttribute('aria-controls', this.panel.id);
        }
    };

    // wrapping the world /////////////////////////////////////////////////

    WorldMorph.prototype.fillPage = function () {
        if (dock.isOpen && dock.world === this) {
            return dock.layout();
        }
        return originalFillPage.call(this);
    };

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
            if (dock.isForeign(this, event.target)) {
                // typing in somebody else's DOM (e.g. a docked editor):
                // it is keyboard input, but none of the world's business
                this.lastInputWasKeyboard = true;
                return;
            }
            return originalA11yKeydown.call(this, event);
        };
    }

    dock.releaseWorldFocus = function () {
        // focus has moved into the panel: end a pending in-canvas text edit
        // and drop the world's accessibility focus, so the focus ring leaves
        // the canvas and no morph keeps reacting to keys
        var world = this.world,
            active = document.activeElement;
        if (!world) {return; }
        if (world.cursor && world.stopEditing) {
            world.stopEditing(); // moves native focus back to the canvas...
            if (active && active !== document.activeElement && active.focus) {
                active.focus(); // ...so give it back
            }
        }
        if (world.focusedMorph) {
            if (world.focusedMorph.a11yElement) {
                world.focusedMorph.a11yElement.tabIndex = -1;
            }
            if (world.focusedMorph.reactToUnfocus) {
                world.focusedMorph.reactToUnfocus();
            }
            world.focusedMorph = null;
        }
        if (world.updateFocusRing) {
            world.updateFocusRing(false);
        }
    };

    dock.focusWorld = function () {
        // move keyboard focus back into Snap!: to the morph that last had the
        // accessibility focus, else the first Tab stop, else the hidden
        // keyboard textarea (plain Snap! without accessibility.js)
        var world = this.world,
            stops;
        if (!world) {return false; }
        if (world.focusableMorphs && world.setFocus) {
            stops = world.focusableMorphs();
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

    document.addEventListener('focusin', event => {
        var world = dock.world;
        if (!dock.isOpen || !world) {return; }
        if (dock.contains(event.target)) {
            if (world.focusedMorph) {
                dock.lastWorldFocus = world.focusedMorph;
            }
            dock.releaseWorldFocus();
        }
    }, true);

    window.addEventListener('resize', () => {
        // worlds that do not fill the page are not resized by Morphic
        if (dock.isOpen && dock.world && !dock.world.useFillPage) {
            dock.layout();
        }
    });
}());
