/*

    morphs.js

    the code pane's own morphs: everything around the text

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
    The pane is drawn by Morphic, with Snap!'s widgets, colours and
    themes, and is a child of the world next to the IDE (dock.js):

        CodePaneMorph             the pane
          CodePaneHandleMorph       its inner edge: resizes it
          CodePaneBarMorph          the toolbar
            CodePaneButtonMorph       a button, a toggle, a menu button
          CodePaneTabsMorph         one tab per document
            CodePaneTabMorph
          CodePaneButtonMorph       "all documents", when the tabs overflow
          CodePaneHoleMorph         the editor (*)
          CodePaneStatusMorph       the status line
          CodePaneHandleMorph       divides editor and console
          CodePaneGroupMorph        the console
            CodePaneButtonMorph       Clear
            CodePaneHoleMorph         its log and its input line (*)

    (*) Text is the one thing here that Morphic does not draw. A hole is a
    plain rectangle whose parallel DOM element (accessibility.js) is not
    an invisible stand-in but the real, visible thing: a text editor, the
    console's log and input line. It takes its place in the parallel tree
    like any other element, and the layer's geometry sync keeps it on its
    rectangle through moves, resizes and magnification.

    Morphic stays on top: every frame a hole cuts itself out (clip-path)
    around the other morphs of the world that overlap it - a menu, a
    dialog, a speech bubble, what the hand is dragging. What is cut out
    shows the canvas and passes pointer events to it. While a mouse button
    that went down on the canvas is held, or something is being dragged,
    the holes do not take pointer events at all.

    keyboard
    --------
    The pane's morphs are stops of the world's Tab ring, after Snap!'s
    own, in reading order. The toolbar is one stop (Left / Right / Home /
    End move inside it), so are the tabs (the arrow keys select). A hole
    is a stop that hands native focus to its text; Tab leaves a text that
    does not use the key itself (dock.js).

    prerequisites:
    --------------
    needs morphic.js, widgets.js, symbols.js, gui.js, dock.js

*/

/*global Morph, FrameMorph, StringMorph, SymbolMorph, ToggleButtonMorph,
TabMorph, MenuMorph, MenuItemMorph, IDE_Morph, MorphicPreferences, Color, Point,
Rectangle, WHITE, BLACK, ZOOM, localize, Path2D*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        ORDER = 1e12; // the pane's Tab stops come after all of Snap!'s

    if (CodePane.morphs) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    // colours ////////////////////////////////////////////////////////////

    // Everything is taken from the IDE's current theme. The few colours
    // Snap! has no name for (a toggle that is on, the kinds of status) are
    // chosen per theme so that text keeps a contrast of 4.5:1 and shapes
    // 3:1 against what is behind them; 91-python-a11y.spec.js computes it.

    CodePane.theme = function () {
        var ide = IDE_Morph.prototype,
            bright = !!ide.isBright;
        return {
            bright: bright,
            flat: !!MorphicPreferences.isFlat,
            frame: ide.frameColor,          // the bars
            group: ide.groupColor,          // behind text
            label: ide.buttonLabelColor,    // text on the bars
            buttons: bright ? ide.tabColors : [
                ide.groupColor,
                ide.frameColor.darker(50),
                ide.frameColor.darker(50)
            ],
            tabs: ide.tabColors,
            contrast: ide.buttonContrast,
            on: bright ? new Color(11, 92, 173) : new Color(108, 180, 255),
            onLabel: bright ? WHITE : new Color(10, 26, 43),
            go: bright ? new Color(0, 130, 0) : new Color(0, 200, 0),
            halt: bright ? new Color(190, 0, 0) : new Color(255, 90, 80),
            gap: ide.backgroundColor,       // the handles
            grip: bright ? new Color(95, 95, 105) : new Color(190, 190, 190),
            status: bright ? {
                info: new Color(79, 79, 79),
                busy: new Color(79, 79, 79),
                ok: new Color(11, 107, 43),
                warning: new Color(107, 74, 0),
                error: new Color(164, 0, 29)
            } : {
                info: new Color(194, 194, 194),
                busy: new Color(194, 194, 194),
                ok: new Color(127, 220, 155),
                warning: new Color(255, 212, 121),
                error: new Color(255, 154, 145)
            }
        };
    };

    CodePane.themeKey = function () {
        // changes when the pane has to be recoloured
        var ide = IDE_Morph.prototype;
        return [
            ide.isBright,
            MorphicPreferences.isFlat,
            ide.frameColor,
            ide.groupColor
        ].join('|');
    };

    CodePane.hex = function (color) {
        // '#rrggbb' of a Color
        return '#' + [color.r, color.g, color.b].map(part =>
            ('0' + Math.round(part).toString(16)).slice(-2)).join('');
    };

    CodePane.luminance = function (color) {
        // relative luminance (WCAG 2)
        var parts = [color.r, color.g, color.b].map(part => {
            var c = part / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
    };

    CodePane.contrast = function (one, other) {
        // contrast ratio of two Colors (WCAG 2)
        var a = CodePane.luminance(one),
            b = CodePane.luminance(other);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };

    // icons //////////////////////////////////////////////////////////////

    // Snap!'s own symbols where it has one; the rest are small paths in a
    // 16-unit box

    CodePane.iconPaths = {
        split: 'M1 2h14v12H1zM2.5 3.5v9h4.75v-9zm6.25 0v9h4.75v-9z',
        code: 'M1 2h14v12H1zM2.5 3.5v9h11v-9z',
        below: 'M1 2h14v12H1zM2.5 3.5v4.25h11V3.5zm0 5.75v3.25h11V9.25z',
        close: 'M3.2 2.1 8 6.9l4.8-4.8 1.1 1.1L9.1 8l4.8 4.8-1.1 1.1L8 ' +
            '9.1l-4.8 4.8-1.1-1.1L6.9 8 2.1 3.2z',
        more: 'M2 3h12v2H2zM2 7h12v2H2zM2 11h12v2H2z'
    };

    CodePane.makeIcon = function (name, size, theme) {
        var icon;
        switch (name) {
        case 'run':
            icon = new SymbolMorph('pointRight', size, theme.go);
            icon.keepsColor = true;
            return icon;
        case 'stop':
            icon = new SymbolMorph('octagon', size, theme.halt);
            icon.keepsColor = true;
            return icon;
        case 'file':
            return new SymbolMorph('file', size, theme.label);
        case 'help':
            return new SymbolMorph('keyboard', size, theme.label);
        case 'clear':
            return new SymbolMorph('trash', size, theme.label);
        default:
            return new CodePaneIconMorph(
                CodePane.iconPaths[name] || name,
                size,
                theme.label
            );
        }
    };

    // CodePaneIconMorph //////////////////////////////////////////////////

    // I draw a path given in a 16-unit box

    function CodePaneIconMorph(path, size, color) {
        this.init(path, size, color);
    }

    CodePaneIconMorph.prototype = new Morph();
    CodePaneIconMorph.prototype.constructor = CodePaneIconMorph;
    CodePaneIconMorph.uber = Morph.prototype;

    CodePaneIconMorph.prototype.init = function (path, size, color) {
        CodePaneIconMorph.uber.init.call(this);
        this.path = path || '';
        this.size = size || 12;
        this.color = color || BLACK;
        this.bounds.setWidth(this.size);
        this.bounds.setHeight(this.size);
    };

    CodePaneIconMorph.prototype.render = function (ctx) {
        var scale = this.size / 16;
        if (!this.path) {return; }
        ctx.save();
        ctx.scale(scale, scale);
        ctx.fillStyle = this.color.toString();
        ctx.fill(new Path2D(this.path), 'evenodd');
        ctx.restore();
    };

    // CodePaneButtonMorph ////////////////////////////////////////////////

    // I am a button of the pane: a push button, a toggle (spec.toggle),
    // or one that opens a menu (spec.menu, spec.items). My label is an
    // icon, a text, or both.
    //
    // spec: {id, label, icon, hint, action, toggle, menu, items, haspopup,
    //        primary, end, iconOnly}

    function CodePaneButtonMorph(spec, pane) {
        this.init(spec, pane);
    }

    CodePaneButtonMorph.prototype = new ToggleButtonMorph();
    CodePaneButtonMorph.prototype.constructor = CodePaneButtonMorph;
    CodePaneButtonMorph.uber = ToggleButtonMorph.prototype;

    CodePaneButtonMorph.prototype.init = function (spec, pane) {
        this.spec = spec || {};
        this.pane = pane || null;
        this.bar = null;        // the toolbar I am a part of, if any
        this.theme = CodePane.theme();
        this.iconOnly = !!this.spec.iconOnly;
        this.pressed = false;   // (a toggle that is on)
        this.paneOrder = 0;
        CodePaneButtonMorph.uber.init.call(
            this,
            this.theme.buttons,
            null,
            () => this.fire(),
            this.spec.label || '',
            () => this.pressed,
            null,
            this.spec.hint || null
        );
        this.applyTheme(this.theme);

        this.isAccessible = true;
        this.ariaRole = 'button';
        this.ariaTag = 'button';
        if (this.spec.id) {
            this.a11yId = 'cp-' + this.spec.id;
        }
        this._ariaLabel = this.spec.label || '';
        if (this.spec.toggle) {
            this.a11yUsePressed = true;
            this.setAria('aria-pressed', 'false');
        }
        if (this.spec.menu) {
            this.setAria('aria-haspopup', 'menu');
            this.setAria('aria-expanded', 'false');
        } else if (this.spec.haspopup) {
            this.setAria('aria-haspopup', this.spec.haspopup);
        }
    };

    // only one button of a toolbar is a stop of the Tab ring
    Object.defineProperty(CodePaneButtonMorph.prototype, 'excludeFromTabRing', {
        get: function () {
            return !!this.bar && this.bar.tabStop() !== this;
        },
        set: function () {
            return;
        },
        configurable: true
    });

    CodePaneButtonMorph.prototype.a11yOrderKey = function () {
        return ORDER + this.paneOrder;
    };

    CodePaneButtonMorph.prototype.applyTheme = function (theme) {
        this.theme = theme || CodePane.theme();
        this.color = this.theme.buttons[0];
        this.highlightColor = this.theme.buttons[1];
        this.pressColor = this.theme.on;
        this.labelColor = this.theme.label;
        this.labelPressColor = null; // (updateLabelColors does it)
        this.contrast = this.theme.contrast;
        this.corner = 6;
        this.padding = 4;
        this.wideWidth = null;
        this.createLabel();
        this.fixLayout();
        this.refresh();
    };

    CodePaneButtonMorph.prototype.createLabel = function () {
        var spec = this.spec || {},
            theme = this.theme || CodePane.theme(),
            part = new Morph(),
            parts = [],
            gap = 4,
            x = 0,
            height = 0;
        if (this.label) {
            this.label.destroy();
        }
        if (this.trueStateLabel) {
            this.trueStateLabel.destroy();
            this.trueStateLabel = null;
        }
        part.alpha = 0;
        if (spec.icon) {
            parts.push(CodePane.makeIcon(spec.icon, this.fontSize + 3, theme));
        }
        if (!parts.length || !this.iconOnly) {
            parts.push(new StringMorph(
                spec.label || '',
                this.fontSize,
                this.fontStyle,
                true,
                false,
                false,
                null,
                null,
                theme.label
            ));
        }
        if (spec.menu && !spec.iconOnly) {
            parts.push(new SymbolMorph(
                'arrowDown',
                Math.max(6, Math.round(this.fontSize * 0.6)),
                theme.label
            ));
        }
        parts.forEach(each => {height = Math.max(height, each.height()); });
        parts.forEach(each => {
            each.setPosition(new Point(
                x,
                Math.round((height - each.height()) / 2)
            ));
            x += each.width() + gap;
            part.add(each);
        });
        part.bounds = new Rectangle(0, 0, Math.max(0, x - gap), height);
        this.labelString = spec.label || '';
        this.label = part;
        this.add(part);
    };

    CodePaneButtonMorph.prototype.updateLabelColors = function () {
        var theme = this.theme || CodePane.theme(),
            on = this.state && this.spec && this.spec.toggle,
            color = on ? theme.onLabel : theme.label,
            alpha = this.isDisabled ? 0.35 : 1;
        if (!this.label) {return; }
        this.label.children.forEach(part => {
            if (!part.keepsColor) {
                part.color = color;
            }
            part.alpha = alpha;
            part.rerender();
        });
    };

    CodePaneButtonMorph.prototype.refresh = function () {
        CodePaneButtonMorph.uber.refresh.call(this);
        this.updateLabelColors();
    };

    CodePaneButtonMorph.prototype.setCompact = function (bool) {
        // show my icon only (my name stays what it is)
        var compact = !!bool && !!this.spec.icon && !this.spec.primary;
        if (this.spec.iconOnly || compact === this.iconOnly) {return; }
        this.iconOnly = compact;
        this.createLabel();
        this.fixLayout();
        this.rerender();
    };

    CodePaneButtonMorph.prototype.fullWidth = function () {
        // answer how wide I am with my words
        var compact = this.iconOnly;
        if (this.wideWidth === null) {
            this.setCompact(false);
            this.wideWidth = this.width();
            this.setCompact(compact);
        }
        return this.wideWidth;
    };

    CodePaneButtonMorph.prototype.setLabel = function (text) {
        this.spec.label = text;
        this.wideWidth = null;
        this.setAriaLabel(text);
        this.createLabel();
        this.fixLayout();
        this.rerender();
    };

    CodePaneButtonMorph.prototype.setEnabled = function (bool) {
        // (a button that cannot be used right now stays where it is, and
        // stays reachable: it is dimmed and says that it is disabled)
        this.isDisabled = !bool;
        this.setAria('aria-disabled', bool ? null : 'true');
        this.userState = this.state ? 'pressed' : 'normal';
        this.updateLabelColors();
        this.rerender();
    };

    CodePaneButtonMorph.prototype.setPressed = function (bool) {
        this.pressed = !!bool;
        this.refresh();
    };

    // events

    CodePaneButtonMorph.prototype.fire = function () {
        if (this.isDisabled) {return; }
        if (this.spec.menu) {
            return this.openMenu();
        }
        if (this.spec.action) {
            this.spec.action.call(this.pane, this);
        }
    };

    CodePaneButtonMorph.prototype.mouseEnter = function () {
        var contents = this.hint instanceof Function ? this.hint() : this.hint;
        if (!this.state && !this.isDisabled) {
            this.userState = 'highlight';
            this.rerender();
        }
        if (contents) {
            this.bubbleHelp(contents);
        }
    };

    CodePaneButtonMorph.prototype.mouseLeave = function () {
        // (the hand says so at its next move - also to a button that has
        // left the world in the meantime: a tab row that was made anew
        // under the mouse, a pane that was closed. Snap!'s buttons look
        // for the hand in their world then.)
        if (this.world()) {
            return CodePaneButtonMorph.uber.mouseLeave.call(this);
        }
        this.userState = 'normal';
        if (this.schedule) {
            this.schedule.isActive = false;
        }
    };

    CodePaneButtonMorph.prototype.popUpbubbleHelp = function (contents) {
        // (the hint is due half a second after the mouse came - if I am
        // still there)
        if (this.world()) {
            CodePaneButtonMorph.uber.popUpbubbleHelp.call(this, contents);
        }
    };

    CodePaneButtonMorph.prototype.mouseDownLeft = function () {
        // (no look of its own for the moment a button is held down: the
        // colour of "on" is for toggles that are on)
        if (!this.state && !this.isDisabled) {
            this.userState = 'highlight';
            this.rerender();
        }
        if (this.schedule) {
            this.schedule.isActive = false; // no help bubble after a press
        }
    };

    CodePaneButtonMorph.prototype.claimFocus = function () {
        // A click makes me the place Tab goes on from - and the button a
        // menu goes back to when it closes - without moving the native
        // focus or showing the focus ring. (The layer does this for a
        // clicked Tab stop; of a toolbar only one button is a stop.)
        var world = this.world();
        if (this.bar) {
            this.bar.current = this;
        }
        if (world && world.setFocus && world.focusedMorph !== this) {
            world.setFocus(this, {viaKeyboard: false, keepNativeFocus: true});
        }
    };

    CodePaneButtonMorph.prototype.mouseClickLeft = function () {
        if (this.isDisabled) {return; }
        this.claimFocus();
        CodePaneButtonMorph.uber.mouseClickLeft.call(this);
    };

    CodePaneButtonMorph.prototype.a11yActivate = function () {
        if (this.isDisabled) {return; }
        this.trigger();
    };

    CodePaneButtonMorph.prototype.reactToFocus = function () {
        if (this.bar) {
            this.bar.current = this;
        }
    };

    CodePaneButtonMorph.prototype.a11yHandleKey = function (event) {
        var world = this.world(),
            next;
        if (event.ctrlKey || event.altKey || event.metaKey) {return false; }
        if (this.spec.menu &&
                (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            if (!this.isDisabled) {
                this.openMenu(event.key === 'ArrowUp' ? 'last' : 'first');
            }
            return true;
        }
        next = this.bar ? this.bar.rove(this, event.key) : null;
        if (!next || !world) {return false; }
        world.setFocus(next, {viaKeyboard: true, force: true});
        return true;
    };

    // menu

    CodePaneButtonMorph.prototype.menuItems = function () {
        // what the menu offers right now: the items that can be used,
        // without separators at the ends or next to each other
        var items = (this.spec.items.call(this.pane) || [])
                .filter(item => !item || !item.disabled),
            result = [];
        items.forEach(item => {
            if (item || (result.length && result[result.length - 1])) {
                result.push(item);
            }
        });
        while (result.length && !result[result.length - 1]) {
            result.pop();
        }
        return result;
    };

    CodePaneButtonMorph.prototype.openMenu = function (select) {
        // an ordinary Snap! menu below me. select: 'first' | 'last' (when
        // opened with an arrow key)
        var world = this.world(),
            pane = this.pane,
            items = this.menuItems(),
            specs = items.filter(item => !!item),
            size = MorphicPreferences.menuFontSize,
            menu,
            entries;
        if (!world || !specs.length) {return null; }
        menu = new MenuMorph(this);
        menu.ariaLabel = () => this.ariaLabel(); // (it has no title to show)
        items.forEach(item => {
            if (!item) {
                return menu.addLine();
            }
            menu.addItem(
                item.checked === undefined ? item.label : [
                    new SymbolMorph(
                        item.checked ? 'tick' : 'blank',
                        size * 0.75
                    ),
                    item.label
                ],
                () => item.action.call(pane),
                item.hint || null,
                null,
                false,
                false,
                null,
                null,
                true // as it is: names of files and sprites
            );
        });
        menu.popup(world, this.bottomLeft());
        entries = menu.accessibleItems ? menu.accessibleItems() :
            menu.children.filter(each => each instanceof MenuItemMorph);
        entries.forEach((entry, index) => {
            var item = specs[index];
            if (!item) {return; }
            if (item.id && this.spec.id) {
                entry.a11yId = 'cp-menu-' + this.spec.id + '-' + item.id;
                if (entry.a11yElement) {
                    entry.a11yElement.id = entry.a11yId;
                }
            }
            if (item.checked !== undefined) {
                // one of several to choose from
                entry.ariaRole = 'menuitemradio';
                if (entry.a11yElement) {
                    entry.a11yElement.setAttribute('role', 'menuitemradio');
                }
                entry.setAria('aria-checked', item.checked ? 'true' : 'false');
            }
        });
        if (select && entries.length) {
            menu.select(entries[select === 'last' ? entries.length - 1 : 0]);
        }
        return menu;
    };

    // CodePaneBarMorph ///////////////////////////////////////////////////

    // I am the toolbar: I lay my buttons out in rows, and I am one stop of
    // the Tab ring - the arrow keys move between my buttons

    function CodePaneBarMorph(pane) {
        this.init(pane);
    }

    CodePaneBarMorph.prototype = new Morph();
    CodePaneBarMorph.prototype.constructor = CodePaneBarMorph;
    CodePaneBarMorph.uber = Morph.prototype;

    CodePaneBarMorph.prototype.init = function (pane) {
        CodePaneBarMorph.uber.init.call(this);
        this.pane = pane || null;
        this.buttons = [];      // in reading order
        this.current = null;    // my Tab stop
        this.padding = 5;
        this.gap = 4;
        this.color = CodePane.theme().frame;
        this.isAccessible = true;
        this.ariaRole = 'toolbar';
        this.excludeFromTabRing = true;
        this.a11yId = 'cp-toolbar';
        this._ariaLabel = tr('Code pane');
        this.setAria('aria-orientation', 'horizontal');
    };

    CodePaneBarMorph.prototype.addButton = function (button, before) {
        var index = before ? this.buttons.indexOf(before) : -1;
        button.bar = this;
        if (index === -1) {
            this.buttons.push(button);
        } else {
            this.buttons.splice(index, 0, button);
        }
        this.add(button);
        // my buttons are my parts, in reading order: the order in which
        // their parallel elements are made, now or when I enter the world
        this.children = this.buttons.slice();
        this.orderElements();
        return button;
    };

    CodePaneBarMorph.prototype.orderElements = function () {
        // the parallel elements of my buttons in reading order (a button
        // that was added later may stand before others)
        var el = this.a11yElement,
            world = this.world(),
            active = document.activeElement,
            wanted,
            now;
        if (!el) {return; }
        wanted = this.buttons.map(each => each.a11yElement).filter(node =>
            !!node && node.parentNode === el);
        now = Array.from(el.children).filter(node =>
            wanted.indexOf(node) > -1);
        if (wanted.every((node, index) => node === now[index])) {return; }
        wanted.forEach(node => el.appendChild(node));
        // moving a node blurs it
        if (active && active !== document.activeElement && active.morph &&
                world && world.setFocus) {
            world.setFocus(active.morph, {force: true});
        }
    };

    CodePaneBarMorph.prototype.visibleButtons = function () {
        return this.buttons.filter(each => each.isVisible);
    };

    CodePaneBarMorph.prototype.tabStop = function () {
        var buttons = this.visibleButtons();
        return buttons.indexOf(this.current) > -1 ? this.current :
            buttons[0] || null;
    };

    CodePaneBarMorph.prototype.rove = function (from, key) {
        // answer the button an arrow / Home / End key leads to, or null
        var buttons = this.visibleButtons(),
            index = buttons.indexOf(from);
        if (!buttons.length) {return null; }
        switch (key) {
        case 'ArrowRight':
            return buttons[(index + 1) % buttons.length];
        case 'ArrowLeft':
            return buttons[(index - 1 + buttons.length) % buttons.length];
        case 'Home':
            return buttons[0];
        case 'End':
            return buttons[buttons.length - 1];
        default:
            return null;
        }
    };

    CodePaneBarMorph.prototype.arrange = function (width) {
        // lay my buttons out in rows: with their words if two rows are
        // enough for that, as icons if not. The buttons that end the bar
        // (spec.end) go to the far edge of the last row.
        var buttons = this.visibleButtons(),
            pad = this.padding,
            gap = this.gap,
            room = Math.max(0, width - pad * 2),
            left = this.left() + pad,
            y = this.top() + pad,
            rowHeight = 0,
            compact,
            rows;

        function rowsOf(widthOf) {
            var result = [[]],
                used = 0;
            buttons.forEach(each => {
                var w = widthOf(each);
                if (used > 0 && used + w > room) {
                    result.push([]);
                    used = 0;
                }
                result[result.length - 1].push(each);
                used += w + gap;
            });
            return result;
        }

        compact = rowsOf(each => each.fullWidth()).length > 2;
        buttons.forEach(each => each.setCompact(compact));
        rows = rowsOf(each => each.width());
        buttons.forEach(each => {
            rowHeight = Math.max(rowHeight, each.height());
        });
        rows.forEach((row, index) => {
            var x = left,
                ends = [],
                i;
            row.forEach(each => {
                each.setPosition(new Point(
                    x,
                    y + Math.round((rowHeight - each.height()) / 2)
                ));
                x += each.width() + gap;
            });
            if (index === rows.length - 1) {
                for (i = row.length - 1; i >= 0 && row[i].spec.end; i -= 1) {
                    ends.unshift(row[i]);
                }
                x = left + room - ends.reduce(
                    (sum, each) => sum + each.width() + gap,
                    -gap
                );
                if (ends.length && x >= ends[0].left()) {
                    ends.forEach(each => {
                        each.setLeft(x);
                        x += each.width() + gap;
                    });
                }
            }
            y += rowHeight + gap;
        });
        this.setExtent(new Point(
            width,
            pad * 2 + rows.length * rowHeight + (rows.length - 1) * gap
        ));
    };

    // CodePaneTabMorph ///////////////////////////////////////////////////

    // I am the tab of a document, the kind of tab that stands above
    // Snap!'s scripting area

    function CodePaneTabMorph(doc, pane) {
        this.init(doc, pane);
    }

    // (not "new TabMorph()", Morphic's way: a tab cannot be made without
    // a label)
    CodePaneTabMorph.prototype = Object.create(TabMorph.prototype);
    CodePaneTabMorph.prototype.constructor = CodePaneTabMorph;
    CodePaneTabMorph.uber = TabMorph.prototype;

    CodePaneTabMorph.prototype.maxLabelLength = 28;

    CodePaneTabMorph.prototype.init = function (doc, pane) {
        var theme = CodePane.theme(),
            title;
        this.doc = doc || {id: '', title: ''};
        this.pane = pane || null;
        this.paneOrder = 0;
        title = String(this.doc.title);
        if (title.length > this.maxLabelLength) {
            title = title.slice(0, this.maxLabelLength - 1) + '…';
        }
        CodePaneTabMorph.uber.init.call(
            this,
            theme.tabs,
            null,
            () => this.pick(),
            this.doc.isFile ? [new SymbolMorph('file', 10), title] : title,
            () => !!this.pane && this.pane.activeId === this.doc.id,
            null,
            this.doc.hint || null
        );
        this.padding = 3;
        this.corner = 15;
        this.edge = 1;
        this.labelShadowOffset = new Point(-1, -1);
        this.labelShadowColor = theme.tabs[1];
        this.labelColor = theme.label;
        this.fixLayout();

        this.isAccessible = true;
        this.ariaRole = 'tab';
        this.ariaTag = 'button';
        this.a11yId = pane ? pane.tabId(this.doc) : null;
        this.setAria('aria-controls', 'cp-panel');
        this.refresh();
    };

    // only the selected tab is a stop of the Tab ring
    Object.defineProperty(CodePaneTabMorph.prototype, 'excludeFromTabRing', {
        get: function () {
            return !this.state;
        },
        set: function () {
            return;
        },
        configurable: true
    });

    CodePaneTabMorph.prototype.a11yOrderKey = function () {
        return ORDER + this.paneOrder;
    };

    CodePaneTabMorph.prototype.createLabelString = function (string) {
        // (as it is: a title is the name of a sprite or of a file)
        var shading = !MorphicPreferences.isFlat || this.is3D;
        return new StringMorph(
            string,
            this.fontSize,
            this.fontStyle,
            true,
            false,
            false,
            shading ? this.labelShadowOffset : null,
            this.labelShadowColor,
            this.labelColor
        );
    };

    CodePaneTabMorph.prototype.pick = function () {
        if (this.pane) {
            this.pane.activate(this.doc.id, true);
        }
    };

    CodePaneTabMorph.prototype.refresh = function () {
        // (not TabMorph's, which brings the selected tab to the front by
        // adding it to its owner again - that would build its parallel
        // element anew, at the end of the tab list, and drop the focus)
        var siblings = this.parent ? this.parent.children : null;
        ToggleButtonMorph.prototype.refresh.call(this);
        if (this.state && siblings &&
                siblings[siblings.length - 1] !== this) {
            siblings.splice(siblings.indexOf(this), 1);
            siblings.push(this);
            this.parent.changed();
        }
        this.setAria('aria-selected', this.state ? 'true' : 'false');
    };

    CodePaneTabMorph.prototype.updateAccessibleElement = function () {
        // my name is my text, so that it can be read like any tab's
        var el = this.a11yElement,
            title = String(this.doc.title);
        if (!el) {return; }
        Morph.prototype.updateAccessibleElement.call(this);
        if (el.textContent !== title) {
            el.textContent = title;
        }
    };

    CodePaneTabMorph.prototype.syncAccessibleGeometry = function () {
        // a tab that is scrolled out of the row is still a tab of the
        // list (the arrow keys reach it, and bring it into view)
        Morph.prototype.syncAccessibleGeometry.call(this);
        if (this.a11yElement && this.a11yIsShowing()) {
            this.a11yElement.removeAttribute('aria-hidden');
        }
    };

    // (like the buttons: without a world there is nothing to leave)
    CodePaneTabMorph.prototype.mouseLeave = function () {
        if (this.world()) {
            return CodePaneTabMorph.uber.mouseLeave.call(this);
        }
        this.userState = 'normal';
        if (this.schedule) {
            this.schedule.isActive = false;
        }
    };

    CodePaneTabMorph.prototype.popUpbubbleHelp = function (contents) {
        if (this.world()) {
            CodePaneTabMorph.uber.popUpbubbleHelp.call(this, contents);
        }
    };

    CodePaneTabMorph.prototype.mouseClickLeft = function () {
        // (a clicked tab is where Tab goes on from, see the buttons)
        var world;
        CodePaneTabMorph.uber.mouseClickLeft.call(this);
        world = this.world();
        if (world && world.setFocus && world.focusedMorph !== this) {
            world.setFocus(this, {viaKeyboard: false, keepNativeFocus: true});
        }
    };

    CodePaneTabMorph.prototype.a11yActivate = function () {
        this.trigger();
    };

    CodePaneTabMorph.prototype.a11yHandleKey = function (event) {
        var pane = this.pane,
            docs = pane ? pane.documents : [],
            index = docs.findIndex(doc => doc.id === this.doc.id),
            next;
        if (event.ctrlKey || event.altKey || event.metaKey || !docs.length) {
            return false;
        }
        switch (event.key) {
        case 'ArrowRight':
            next = (index + 1) % docs.length;
            break;
        case 'ArrowLeft':
            next = (index - 1 + docs.length) % docs.length;
            break;
        case 'Home':
            next = 0;
            break;
        case 'End':
            next = docs.length - 1;
            break;
        default:
            return false;
        }
        // tabs are selected when they get the focus (cheap to switch)
        pane.activate(docs[next].id, true);
        pane.focusActiveTab();
        return true;
    };

    // CodePaneTabsMorph //////////////////////////////////////////////////

    // I am the row of tabs. I clip it, and keep the selected tab in view.

    function CodePaneTabsMorph(pane) {
        this.init(pane);
    }

    CodePaneTabsMorph.prototype = new FrameMorph();
    CodePaneTabsMorph.prototype.constructor = CodePaneTabsMorph;
    CodePaneTabsMorph.uber = FrameMorph.prototype;

    CodePaneTabsMorph.prototype.init = function (pane) {
        CodePaneTabsMorph.uber.init.call(this);
        this.pane = pane || null;
        this.tabs = [];         // in reading order
        this.offset = 0;        // how far the row is scrolled
        this.total = 0;         // the width of all tabs
        this.alpha = 0;
        this.acceptsDrops = false;
        this.isDraggable = false;
        this.isAccessible = true;
        this.ariaRole = 'tablist';
        this.excludeFromTabRing = true;
        this.a11yId = 'cp-tabs';
        this._ariaLabel = tr('Documents');
    };

    CodePaneTabsMorph.prototype.setDocuments = function (documents) {
        // answer true if the tabs had to be made anew
        var same = documents.length === this.tabs.length &&
                documents.every((doc, index) => {
                    var old = this.tabs[index].doc;
                    return old.id === doc.id && old.title === doc.title &&
                        !!old.isFile === !!doc.isFile &&
                        (old.hint || null) === (doc.hint || null);
                });
        if (same) {
            this.tabs.forEach((tab, index) => {tab.doc = documents[index]; });
            this.refresh();
            return false;
        }
        this.tabs.forEach(tab => tab.destroy());
        this.tabs = documents.map(doc => new CodePaneTabMorph(doc, this.pane));
        this.tabs.forEach(tab => this.add(tab));
        this.refresh();
        return true;
    };

    CodePaneTabsMorph.prototype.refresh = function () {
        this.tabs.forEach(tab => tab.refresh());
        this.arrange();
    };

    CodePaneTabsMorph.prototype.createAccessibleElementTree = function () {
        // The selected tab is the last of my parts, so that it is drawn
        // in front of its neighbours. The parallel elements are made in
        // the order of the parts (when the pane is opened again) - for my
        // tabs that has to be the order they are read in.
        var drawn = this.children;
        this.children = this.tabs.concat(
            drawn.filter(each => this.tabs.indexOf(each) === -1)
        );
        try {
            CodePaneTabsMorph.uber.createAccessibleElementTree.call(this);
        } finally {
            this.children = drawn;
        }
    };

    CodePaneTabsMorph.prototype.tabFor = function (id) {
        return this.tabs.find(tab => tab.doc.id === id) || null;
    };

    CodePaneTabsMorph.prototype.rowHeight = function () {
        return this.tabs.length ? this.tabs[0].height() : 22;
    };

    CodePaneTabsMorph.prototype.overflows = function (width) {
        return this.total > (width === undefined ? this.width() : width);
    };

    CodePaneTabsMorph.prototype.measure = function () {
        // answer where each tab starts; neighbours overlap, as they do
        // above the scripting area
        var x = 0,
            starts = [],
            overlap = 0;
        this.tabs.forEach(tab => {
            overlap = tab.corner * 2;
            starts.push(x);
            x += tab.width() - overlap;
        });
        this.total = this.tabs.length ? x + overlap : 0;
        return starts;
    };

    CodePaneTabsMorph.prototype.arrange = function () {
        var starts = this.measure(),
            width = this.width(),
            active = this.tabs.findIndex(tab => tab.state),
            left,
            right;
        if (active > -1) {
            left = starts[active];
            right = left + this.tabs[active].width();
            if (right - this.offset > width) {
                this.offset = right - width;
            }
            if (left - this.offset < 0) {
                this.offset = left;
            }
        }
        this.offset = Math.max(0, Math.min(this.offset, this.total - width));
        this.tabs.forEach((tab, index) => tab.setPosition(new Point(
            this.left() + starts[index] - this.offset,
            this.bottom() - tab.height()
        )));
        this.changed();
    };

    CodePaneTabsMorph.prototype.fixLayout = function () {
        this.arrange();
    };

    // CodePaneStatusMorph ////////////////////////////////////////////////

    // I am the status line: one line of text, said to assistive technology
    // when it changes (my parallel element is a live region)

    function CodePaneStatusMorph() {
        this.init();
    }

    CodePaneStatusMorph.prototype = new Morph();
    CodePaneStatusMorph.prototype.constructor = CodePaneStatusMorph;
    CodePaneStatusMorph.uber = Morph.prototype;

    CodePaneStatusMorph.prototype.init = function () {
        var theme = CodePane.theme();
        CodePaneStatusMorph.uber.init.call(this);
        this.text = '';
        this.kind = 'info';
        this.theme = theme;
        this.color = theme.frame;
        this.label = new StringMorph(
            '',
            10,
            'sans-serif',
            false,
            false,
            false,
            null,
            null,
            theme.status.info
        );
        this.add(this.label);
        this.isAccessible = true;
        this.ariaRole = 'status';
        this.excludeFromTabRing = true;
        this.a11yId = 'cp-status';
    };

    CodePaneStatusMorph.prototype.applyTheme = function (theme) {
        this.theme = theme || CodePane.theme();
        this.color = this.theme.frame;
        this.fixLayout();
        this.rerender();
    };

    CodePaneStatusMorph.prototype.setText = function (text, kind) {
        this.text = String(text === null || text === undefined ? '' : text);
        this.kind = kind || 'info';
        this.fixLayout();
        this.updateAccessibleElement();
    };

    CodePaneStatusMorph.prototype.isBusy = function () {
        return this.kind === 'busy';
    };

    CodePaneStatusMorph.prototype.fixLayout = function () {
        // show as much of my text as there is room for
        var label = this.label,
            inset = this.isBusy() ? 24 : 8,
            room = Math.max(0, this.width() - inset - 8),
            text = this.text,
            low = 0,
            high = text.length,
            middle;
        if (!label) {return; }
        label.color = this.theme.status[this.kind] || this.theme.status.info;
        label.isBold = this.kind === 'error';
        label.text = text;
        label.fixLayout(true);
        if (label.width() > room) {
            while (low < high) {
                middle = Math.ceil((low + high) / 2);
                label.text = text.slice(0, middle) + '…';
                label.fixLayout(true);
                if (label.width() > room) {
                    high = middle - 1;
                } else {
                    low = middle;
                }
            }
            label.text = text.slice(0, low) + '…';
            label.fixLayout(true);
        }
        label.setPosition(new Point(
            this.left() + inset,
            this.top() + Math.round((this.height() - label.height()) / 2)
        ));
        label.rerender();
        this.changed();
    };

    CodePaneStatusMorph.prototype.render = function (ctx) {
        var size = 9,
            x = 8 + size / 2,
            y = this.height() / 2,
            turn;
        ctx.fillStyle = this.color.toString();
        ctx.fillRect(0, 0, this.width(), this.height());
        if (!this.isBusy()) {return; }
        // something is going on: a turning arc
        turn = window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches ?
                0 : (Date.now() % 900) / 900 * Math.PI * 2;
        ctx.strokeStyle = this.theme.status.busy.toString();
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, size / 2, turn, turn + Math.PI * 1.5);
        ctx.stroke();
    };

    CodePaneStatusMorph.prototype.step = function () {
        if (this.isBusy()) {
            this.changed();
        }
    };

    CodePaneStatusMorph.prototype.fps = 12;

    CodePaneStatusMorph.prototype.updateAccessibleElement = function () {
        // my text is the content of my element: that is what a live region
        // announces
        var el = this.a11yElement;
        if (!el) {return; }
        el.removeAttribute('aria-label');
        if (el.textContent !== this.text) {
            el.textContent = this.text;
        }
        el.dataset.kind = this.kind;
    };

    // CodePaneHandleMorph ////////////////////////////////////////////////

    // I am a bar that can be dragged, or moved with the arrow keys:
    // kind 'pane' - the inner edge of the pane, resizes it
    // kind 'console' - between editor and console

    function CodePaneHandleMorph(kind, pane) {
        this.init(kind, pane);
    }

    CodePaneHandleMorph.prototype = new Morph();
    CodePaneHandleMorph.prototype.constructor = CodePaneHandleMorph;
    CodePaneHandleMorph.uber = Morph.prototype;

    CodePaneHandleMorph.prototype.init = function (kind, pane) {
        CodePaneHandleMorph.uber.init.call(this);
        this.kind = kind || 'pane';
        this.pane = pane || null;
        this.userState = 'normal';
        this.offset = 0;
        this.paneOrder = 0;
        this.isDraggable = false;
        this.theme = CodePane.theme();
        this.color = this.theme.gap;
        this.isAccessible = true;
        this.ariaRole = 'separator';
        this.a11yId = this.kind === 'pane' ? 'codepane-splitter' :
            'cp-console-splitter';
        this._ariaLabel = tr(this.kind === 'pane' ? 'Resize code pane' :
            'Resize console');
    };

    CodePaneHandleMorph.prototype.a11yOrderKey = function () {
        return ORDER + this.paneOrder;
    };

    CodePaneHandleMorph.prototype.applyTheme = function (theme) {
        this.theme = theme || CodePane.theme();
        this.color = this.theme.gap;
        this.rerender();
    };

    CodePaneHandleMorph.prototype.isHorizontal = function () {
        // (the orientation of the line I draw)
        return this.kind === 'console' || CodePane.dock.side === 'bottom';
    };

    CodePaneHandleMorph.prototype.render = function (ctx) {
        var w = this.width(),
            h = this.height(),
            across = this.isHorizontal(),
            length = 22,
            i,
            at;
        ctx.fillStyle = this.color.toString();
        ctx.fillRect(0, 0, w, h);
        // the grip: three short lines along me
        ctx.strokeStyle = (this.userState === 'highlight' ?
            this.theme.on : this.theme.grip).toString();
        ctx.lineWidth = 1;
        ctx.lineCap = 'round';
        for (i = -1; i <= 1; i += 1) {
            at = Math.round((across ? h : w) / 2) + i * 2 + 0.5;
            ctx.beginPath();
            if (across) {
                ctx.moveTo(w / 2 - length / 2, at);
                ctx.lineTo(w / 2 + length / 2, at);
            } else {
                ctx.moveTo(at, h / 2 - length / 2);
                ctx.lineTo(at, h / 2 + length / 2);
            }
            ctx.stroke();
        }
    };

    CodePaneHandleMorph.prototype.setCursor = function (on) {
        var world = this.world();
        if (world && world.worldCanvas) {
            world.worldCanvas.style.cursor = !on ? '' :
                this.isHorizontal() ? 'row-resize' : 'col-resize';
        }
    };

    CodePaneHandleMorph.prototype.mouseEnter = function () {
        this.userState = 'highlight';
        this.setCursor(true);
        this.rerender();
    };

    CodePaneHandleMorph.prototype.mouseLeave = function () {
        this.userState = 'normal';
        this.setCursor(false);
        this.rerender();
    };

    CodePaneHandleMorph.prototype.mouseDownLeft = function (pos) {
        this.offset = this.isHorizontal() ? pos.y - this.top() :
            pos.x - this.left();
        this.lockMouseFocus();
    };

    CodePaneHandleMorph.prototype.mouseMove = function (pos) {
        var dock = CodePane.dock,
            world = this.world(),
            owner = this.parent;
        if (!world || !owner) {return; }
        if (this.kind === 'console') {
            return this.pane.setConsoleShare(
                (owner.bottom() - (pos.y - this.offset) - this.height()) /
                    Math.max(1, owner.height())
            );
        }
        if (dock.side === 'bottom') {
            dock.resize(
                world.bottom() - (pos.y - this.offset) - dock.splitterSize,
                true
            );
        } else {
            dock.resize(
                world.right() - (pos.x - this.offset) - dock.splitterSize,
                true
            );
        }
    };

    CodePaneHandleMorph.prototype.mouseDoubleClick = function () {
        var dock = CodePane.dock;
        if (this.kind === 'console') {
            return this.pane.setConsoleShare(0.3);
        }
        dock.resize(Math.round(dock.axisLength() * dock.share), true);
    };

    CodePaneHandleMorph.prototype.a11yHandleKey = function (event) {
        var dock = CodePane.dock,
            pane = this.pane,
            key = event.key,
            lim,
            size,
            step;
        if (event.ctrlKey || event.altKey || event.metaKey) {return false; }
        if (this.kind === 'console') {
            step = event.shiftKey ? 0.1 : 0.03;
            if (key === 'ArrowUp') {
                pane.setConsoleShare(pane.consoleShare + step);
            } else if (key === 'ArrowDown') {
                pane.setConsoleShare(pane.consoleShare - step);
            } else if (key === 'Home') {
                pane.setConsoleShare(0.8);
            } else if (key === 'End') {
                pane.setConsoleShare(0.1);
            } else {
                return false;
            }
            return true;
        }
        // the pane is right of / below me: moving me left / up makes it
        // bigger
        step = event.shiftKey ? dock.bigStep : dock.step;
        lim = dock.limits();
        size = dock.effectiveSize();
        if (key === (dock.side === 'bottom' ? 'ArrowUp' : 'ArrowLeft')) {
            dock.resize(size + step, true);
        } else if (key ===
                (dock.side === 'bottom' ? 'ArrowDown' : 'ArrowRight')) {
            dock.resize(size - step, true);
        } else if (key === 'Home') {
            dock.resize(lim.max, true);
        } else if (key === 'End') {
            dock.resize(lim.min, true);
        } else {
            return false;
        }
        return true;
    };

    CodePaneHandleMorph.prototype.refreshAria = function () {
        // keep the separator's orientation and value in step with the
        // layout
        var dock = CodePane.dock,
            pane = this.pane,
            lim,
            size,
            percent;
        this.setAria(
            'aria-orientation',
            this.isHorizontal() ? 'horizontal' : 'vertical'
        );
        if (this.kind === 'console') {
            percent = Math.round(pane.consoleShare * 100);
            this.setAria('aria-valuemin', '10');
            this.setAria('aria-valuemax', '80');
            this.setAria('aria-valuenow', String(percent));
            this.setAria('aria-valuetext', tr('console') + ' ' + percent + '%');
            this.setAria('aria-controls', 'cp-console');
            return;
        }
        lim = dock.limits();
        size = dock.effectiveSize();
        percent = lim.total > 0 ?
            Math.round((lim.total - size) / lim.total * 100) : 0;
        this.setAria('aria-valuemin', '0');
        this.setAria('aria-valuemax', '100');
        this.setAria('aria-valuenow', String(percent));
        this.setAria(
            'aria-valuetext',
            tr('code pane') + ' ' + size + ' ' + tr('pixels') + ', Snap! ' +
                percent + '%'
        );
        this.setAria('aria-controls', 'codepane');
    };

    // CodePaneHoleMorph //////////////////////////////////////////////////

    // I am a rectangle of the pane that native text fills: my parallel
    // element is not a stand-in, it is the text itself.
    //
    // options:
    //   enter(backwards)   move native focus into my text
    //   wantsTab(event)    true if my text uses this Tab key itself
    //   stops()            the elements Tab walks through inside me

    function CodePaneHoleMorph(surface, options) {
        this.init(surface, options);
    }

    CodePaneHoleMorph.prototype = new Morph();
    CodePaneHoleMorph.prototype.constructor = CodePaneHoleMorph;
    CodePaneHoleMorph.uber = Morph.prototype;

    CodePaneHoleMorph.prototype.isCodePaneHole = true;

    CodePaneHoleMorph.prototype.init = function (surface, options) {
        CodePaneHoleMorph.uber.init.call(this);
        options = options || {};
        this.surface = surface || null;
        this.enter = options.enter || null;
        this.wantsTab = options.wantsTab || null;
        this.stops = options.stops || null;
        this.isWired = false;
        this.isPassive = false; // true: pointer events go to the canvas
        this.clip = '';         // my current clip-path
        this.placed = '';       // (without accessibility.js) where I am
        this.paneOrder = 0;
        this.isDraggable = false;
        this.acceptsDrops = false;
        this.color = CodePane.theme().group;
        this.isAccessible = true;
    };

    CodePaneHoleMorph.prototype.a11yOrderKey = function () {
        return ORDER + this.paneOrder;
    };

    CodePaneHoleMorph.prototype.a11yActiveTarget = function () {
        // no focus ring of the world's: the text shows where the focus is
        return null;
    };

    CodePaneHoleMorph.prototype.ariaLabel = function () {
        return null;
    };

    CodePaneHoleMorph.prototype.updateAccessibleElement = function () {
        return; // my text names and describes itself
    };

    CodePaneHoleMorph.prototype.adopt = function (parent) {
        // put my text into the page, as a child of the given element
        var el = this.surface;
        el.morph = this; // (how the layer, and dock.js, find me)
        Object.assign(el.style, {
            position: 'absolute',
            margin: '0',
            opacity: '1',
            boxSizing: 'border-box',
            pointerEvents: this.isPassive ? 'none' : 'auto'
        });
        this.wire();
        if (el.parentNode !== parent) {
            parent.appendChild(el);
        }
    };

    CodePaneHoleMorph.prototype.createAccessibleElement = function () {
        var world = this.a11yWorld ? this.a11yWorld() : null,
            el = this.surface;
        if (!el || this.a11yElement || this.a11yIgnore || !this.isAccessible) {
            return;
        }
        if (!world || !world.accessibilityEnabled || !world.a11yRoot) {
            return;
        }
        this.adopt(this.a11yParentElement() || world.a11yRoot);
        this.a11yElement = el;
        this._a11yDomParentMorph = this.a11yParentMorph();
        this.syncAccessibleGeometry();
        return el;
    };

    CodePaneHoleMorph.prototype.destroyAccessibleElement = function () {
        // take my text off the page - and keep it
        var el = this.a11yElement,
            world,
            hadFocus;
        if (!el) {return; }
        hadFocus = el.contains(document.activeElement);
        world = this.a11yWorld();
        if (world && world.focusedMorph === this) {
            world.focusedMorph = null;
            world.updateFocusRing(false);
        }
        if (el.parentNode) {
            el.parentNode.removeChild(el);
        }
        this.a11yElement = null;
        if (hadFocus && world && world.keyboardHandler) {
            world.keyboardHandler.focus();
        }
    };

    CodePaneHoleMorph.prototype.place = function (root) {
        // without accessibility.js nobody keeps my text on my rectangle
        // for me: do it myself, in an element over the canvas
        var el = this.surface,
            box = this.bounds,
            key;
        if (!el) {return; }
        if (el.parentNode !== root) {
            this.adopt(root);
        }
        key = [box.left(), box.top(), box.width(), box.height(), ZOOM].join();
        if (key === this.placed) {return; }
        this.placed = key;
        el.style.left = box.left() * ZOOM + 'px';
        el.style.top = box.top() * ZOOM + 'px';
        el.style.width = box.width() * ZOOM + 'px';
        el.style.height = box.height() * ZOOM + 'px';
    };

    CodePaneHoleMorph.prototype.wire = function () {
        var el = this.surface;
        if (this.isWired) {return; }
        this.isWired = true;
        el.addEventListener('focusin', () => this.focusEntered());
        el.addEventListener('focusout', event => {
            var world = this.world();
            if (world && world.handleA11yBlur &&
                    !el.contains(event.relatedTarget)) {
                world.handleA11yBlur(this, event.relatedTarget);
            }
        });
        el.addEventListener('pointerdown', () => this.pointerDown(), true);
        el.addEventListener('mouseenter', event => {
            // the pointer has left the canvas: let Morphic know where it
            // went, so that what it was over stops being highlighted
            var world = this.world();
            if (world) {
                world.hand.processMouseMove(event);
            }
        });
    };

    CodePaneHoleMorph.prototype.focusEntered = function () {
        // native focus is in my text: I have the world's focus
        var world = this.world(),
            active = document.activeElement;
        if (!world) {return; }
        if (world.cursor && world.stopEditing) {
            // end a text edit inside the canvas (which takes the native
            // focus for a moment)
            world.stopEditing();
            if (active && active !== document.activeElement && active.focus) {
                active.focus();
            }
        }
        if (world.setFocusFromDOM && !world._a11ySyncingFocus) {
            world.setFocusFromDOM(this);
        }
        this.surface.tabIndex = -1;
    };

    CodePaneHoleMorph.prototype.pointerDown = function () {
        // a press on my text is a press outside everything Morphic has
        // open: do what a press on the canvas would
        var world = this.world();
        if (!world) {return; }
        world.hand.destroyTemporaries();
        if (world.activeMenu) {
            world.activeMenu.destroy();
        }
        if (world.activeHandle) {
            world.activeHandle.destroy();
        }
        if (world.cursor) {
            world.stopEditing();
        }
        if (world.setPointerInput) {
            world.setPointerInput();
        }
    };

    CodePaneHoleMorph.prototype.reactToFocus = function () {
        // the Tab ring has arrived at me: the focus belongs to my text
        var el = this.surface,
            dock = CodePane.dock,
            backwards = dock.lastTabBackwards;
        dock.lastTabBackwards = false;
        el.tabIndex = -1; // (I am no stop of the browser's own Tab order)
        if (document.activeElement === el && this.enter) {
            this.enter(backwards);
        }
    };

    CodePaneHoleMorph.prototype.a11yActivate = function () {
        if (this.enter) {
            this.enter(false);
        }
    };

    CodePaneHoleMorph.prototype.handleKey = function (event) {
        // a key was pressed in my text (dock.js asks before anybody else
        // sees it). Answer true if it is dealt with. The only key I look
        // at is a Tab that my text does not use: it walks through what is
        // inside me, and then on through the world's Tab ring.
        var backwards = !!event.shiftKey,
            active = document.activeElement,
            stops,
            index,
            target;
        if (event.key !== 'Tab' || event.ctrlKey || event.altKey ||
                event.metaKey) {
            return false;
        }
        if (this.wantsTab && this.wantsTab(event)) {
            return false;
        }
        stops = this.stops ? this.stops() :
            CodePane.editor.tabbables(this.surface);
        index = stops.findIndex(node =>
            node === active || node.contains(active));
        target = index === -1 ? null : stops[index + (backwards ? -1 : 1)];
        if (target) {
            target.focus();
            return true;
        }
        return CodePane.dock.tabFrom(this, backwards);
    };

    function subtract(rect, hole) {
        // answer the parts of a rectangle that another one leaves: up to
        // four rectangles that do not overlap
        var cut = rect.intersect(hole),
            parts = [];
        if (cut.width() <= 0 || cut.height() <= 0) {
            return [rect];
        }
        if (cut.top() > rect.top()) {
            parts.push(new Rectangle(
                rect.left(), rect.top(), rect.right(), cut.top()));
        }
        if (cut.bottom() < rect.bottom()) {
            parts.push(new Rectangle(
                rect.left(), cut.bottom(), rect.right(), rect.bottom()));
        }
        if (cut.left() > rect.left()) {
            parts.push(new Rectangle(
                rect.left(), cut.top(), cut.left(), cut.bottom()));
        }
        if (cut.right() < rect.right()) {
            parts.push(new Rectangle(
                cut.right(), cut.top(), rect.right(), cut.bottom()));
        }
        return parts;
    }

    CodePaneHoleMorph.prototype.update = function (obstacles, passive) {
        // called every frame: stay out of the way of what Morphic draws
        // over me, and of what it is dragging
        var el = this.surface,
            mine = this.bounds,
            visible = [mine],
            clip;
        if (!el || !el.isConnected) {return; }
        if (!this.isVisible !== !!this.isGone) {
            // (hidden - the console of a pane that has no room for it:
            // my text is not there to be read, typed into or tabbed to)
            this.isGone = !this.isVisible;
            el.style.visibility = this.isGone ? 'hidden' : '';
        }
        if (passive !== this.isPassive) {
            this.isPassive = passive;
            el.style.pointerEvents = passive ? 'none' : 'auto';
        }
        obstacles.forEach(box => {
            visible = visible.reduce(
                (all, rect) => all.concat(subtract(rect, box)),
                []
            );
        });
        if (visible.length === 1 && visible[0] === mine) {
            clip = '';
        } else if (!visible.length) {
            clip = 'inset(50%)';
        } else {
            clip = 'path("' + visible.map(rect =>
                'M' + (rect.left() - mine.left()) * ZOOM +
                    ' ' + (rect.top() - mine.top()) * ZOOM +
                    'h' + rect.width() * ZOOM +
                    'v' + rect.height() * ZOOM +
                    'h' + -rect.width() * ZOOM + 'z'
            ).join('') + '")';
        }
        if (clip !== this.clip) {
            this.clip = clip;
            el.style.clipPath = clip || 'none';
        }
    };

    // CodePaneGroupMorph /////////////////////////////////////////////////

    // I am a named part of the pane that has parts of its own (the
    // console)

    function CodePaneGroupMorph(id, label) {
        this.init(id, label);
    }

    CodePaneGroupMorph.prototype = new Morph();
    CodePaneGroupMorph.prototype.constructor = CodePaneGroupMorph;
    CodePaneGroupMorph.uber = Morph.prototype;

    CodePaneGroupMorph.prototype.init = function (id, label) {
        CodePaneGroupMorph.uber.init.call(this);
        this.color = CodePane.theme().frame;
        this.isAccessible = true;
        this.ariaTag = 'section';
        this.excludeFromTabRing = true;
        this.a11yId = id || null;
        this._ariaLabel = label || null;
    };

    function seeThrough(morph) {
        // The elements of the parallel tree are invisible (opacity 0),
        // and what is inside an invisible element is invisible too. The
        // ones that have a hole inside are made "visible" instead - there
        // is nothing to see of them, they have neither text nor colour.
        if (morph.a11yElement) {
            morph.a11yElement.style.opacity = '1';
        }
    }

    CodePaneGroupMorph.prototype.createAccessibleElement = function () {
        var el = Morph.prototype.createAccessibleElement.call(this);
        seeThrough(this);
        return el;
    };

    // CodePaneMorph //////////////////////////////////////////////////////

    // I am the code pane. I build my parts in reading order - which is the
    // order of their parallel elements, and of the Tab ring - and lay them
    // out. What they show and do is CodePane.pane's business (pane.js).

    function CodePaneMorph(pane) {
        this.init(pane);
    }

    CodePaneMorph.prototype = new Morph();
    CodePaneMorph.prototype.constructor = CodePaneMorph;
    CodePaneMorph.uber = Morph.prototype;

    CodePaneMorph.prototype.isCodePane = true;

    CodePaneMorph.prototype.init = function (pane) {
        var theme = CodePane.theme();
        CodePaneMorph.uber.init.call(this);
        this.pane = pane || null;
        this.fallbackRoot = null; // (without accessibility.js)
        this.isDraggable = false;
        this.acceptsDrops = false;
        this.color = theme.frame;
        if (!pane) {return; } // (the prototype)

        this.isAccessible = true;
        this.ariaTag = 'section';
        this.excludeFromTabRing = true;
        this.a11yId = 'codepane';
        this._ariaLabel = tr('Code');

        this.handle = new CodePaneHandleMorph('pane', pane);
        this.toolbar = new CodePaneBarMorph(pane);
        this.tabs = new CodePaneTabsMorph(pane);
        this.more = new CodePaneButtonMorph({
            id: 'tabs-more',
            label: tr('All documents'),
            icon: 'more',
            iconOnly: true,
            menu: true,
            hint: tr('All documents'),
            items: () => pane.documents.map(doc => ({
                id: String(doc.id).replace(/[^A-Za-z0-9_-]/g, '_'),
                label: doc.title,
                checked: doc.id === pane.activeId,
                action: () => pane.activate(doc.id, true)
            }))
        }, pane);
        this.editorHole = new CodePaneHoleMorph(pane.panel, {
            enter: backwards => pane.enterEditor(backwards),
            wantsTab: () => pane.editorWantsTab(),
            stops: () => pane.editorStops()
        });
        this.status = new CodePaneStatusMorph();
        this.consoleHandle = new CodePaneHandleMorph('console', pane);
        this.console = new CodePaneGroupMorph('cp-console', tr('Console'));
        this.consoleTitle = new StringMorph(
            tr('Console'),
            10,
            'sans-serif',
            true,
            false,
            false,
            null,
            null,
            theme.label
        );
        this.clear = new CodePaneButtonMorph({
            id: 'clear',
            label: tr('Clear'),
            icon: 'clear',
            hint: tr('Clear the console') + ' (Ctrl+L)',
            action: () => pane.clearConsole()
        }, pane);
        this.consoleHole = new CodePaneHoleMorph(pane.consoleSurface, {
            enter: backwards => (backwards ? pane.input : pane.output).focus()
        });

        [
            this.handle,
            this.toolbar,
            this.tabs,
            this.more,
            this.editorHole,
            this.status,
            this.consoleHandle,
            this.console
        ].forEach(each => this.add(each));
        this.console.add(this.clear);
        this.console.add(this.consoleTitle);
        this.console.add(this.consoleHole);
        this.renumber();
    };

    // (Morphic has "holes" of its own, something else: regions of a morph
    // that cannot be touched)
    CodePaneMorph.prototype.textHoles = function () {
        return [this.editorHole, this.consoleHole];
    };

    CodePaneMorph.prototype.tabOrder = function () {
        // my stops of the Tab ring, in reading order
        return [this.handle]
            .concat(this.toolbar.buttons)
            .concat(this.tabs.tabs)
            .concat([
                this.more,
                this.editorHole,
                this.consoleHandle,
                this.clear,
                this.consoleHole
            ]);
    };

    CodePaneMorph.prototype.renumber = function () {
        this.tabOrder().forEach((each, index) => {
            each.paneOrder = index + 1;
        });
    };

    // the page

    CodePaneMorph.prototype.rootElement = function () {
        // the element of the page that everything of mine is inside
        return this.a11yElement || this.fallbackRoot || null;
    };

    CodePaneMorph.prototype.createAccessibleElement = function () {
        var el = Morph.prototype.createAccessibleElement.call(this);
        if (this.a11yElement) {
            seeThrough(this);
            this.dress(this.a11yElement);
        }
        return el;
    };

    CodePaneMorph.prototype.dress = function (el) {
        // what the style sheet of the native texts goes by
        var theme = CodePane.theme();
        el.classList.add('codepane');
        el.classList.toggle('codepane-dark', !theme.bright);
        el.style.setProperty('--cp-surface', CodePane.hex(theme.group));
        el.style.setProperty('--cp-bar', CodePane.hex(theme.frame));
        el.style.setProperty('--cp-zoom', String(ZOOM));
        if (this.pane && this.pane.runState) {
            el.dataset.runState = this.pane.runState;
        }
    };

    CodePaneMorph.prototype.useFallbackRoot = function (world) {
        // plain Snap! without the accessibility layer: an element of my
        // own over the canvas holds the native texts
        var root = this.fallbackRoot,
            canvas = world.worldCanvas,
            box = canvas.getBoundingClientRect();
        if (!root) {
            root = this.fallbackRoot = document.createElement('div');
            root.id = 'codepane';
            Object.assign(root.style, {
                position: 'absolute',
                margin: '0',
                padding: '0',
                border: '0',
                overflow: 'hidden',
                pointerEvents: 'none'
            });
        }
        if (!root.isConnected) {
            document.body.appendChild(root);
        }
        root.style.left = box.left + window.scrollX + 'px';
        root.style.top = box.top + window.scrollY + 'px';
        root.style.width = box.width + 'px';
        root.style.height = box.height + 'px';
        this.dress(root);
        this.textHoles().forEach(hole => hole.place(root));
    };

    CodePaneMorph.prototype.destroy = function () {
        // Snap! clears the world of whatever is next to the IDE when it
        // opens a project, switches to another scene or leaves developer
        // mode. I stay until the dock closes me.
        var dock = CodePane.dock;
        if (dock.isOpen && dock.morph === this) {return; }
        if (this.fallbackRoot && this.fallbackRoot.parentNode) {
            this.fallbackRoot.parentNode.removeChild(this.fallbackRoot);
        }
        CodePaneMorph.uber.destroy.call(this);
    };

    // layout

    CodePaneMorph.prototype.fixLayout = function () {
        var dock = CodePane.dock,
            pane = this.pane,
            below = dock.side === 'bottom',
            grip = dock.splitterSize,
            left = this.left() + (below ? 0 : grip),
            top = this.top() + (below ? grip : 0),
            width = Math.max(0, this.right() - left),
            bottom = this.bottom(),
            statusHeight = 22,
            dividerHeight = 7,
            barHeight,
            consoleHeight,
            editorHeight,
            hasConsole,
            moreWidth,
            rowHeight,
            y;
        if (!this.toolbar) {return; } // (not built yet)

        // my inner edge
        this.handle.setPosition(this.position());
        this.handle.setExtent(below ? new Point(this.width(), grip) :
            new Point(grip, this.height()));

        // toolbar
        this.toolbar.setPosition(new Point(left, top));
        this.toolbar.arrange(width);
        y = this.toolbar.bottom();

        // tabs; with a button that lists all of them if they do not fit
        rowHeight = this.tabs.rowHeight();
        this.tabs.measure();
        if (this.tabs.overflows(width - 8)) {
            this.more.show();
            moreWidth = this.more.width() + 6;
        } else {
            this.more.hide();
            moreWidth = 0;
        }
        this.tabs.setPosition(new Point(left + 4, y + 2));
        this.tabs.setExtent(new Point(
            Math.max(0, width - 8 - moreWidth),
            rowHeight
        ));
        this.tabs.arrange();
        this.more.setPosition(new Point(
            left + width - 4 - this.more.width(),
            y + 2 + Math.round((rowHeight - this.more.height()) / 2)
        ));
        y += rowHeight + 2;

        // from the bottom: console, divider, status - the editor gets
        // what is left
        barHeight = Math.max(this.clear.height(), 18) + 6;
        consoleHeight = Math.max(
            barHeight + 60,
            Math.round(this.height() * pane.consoleShare)
        );
        consoleHeight = Math.max(0, Math.min(
            consoleHeight,
            bottom - y - statusHeight - dividerHeight - 60
        ));
        // A pane that is lower than it can be made (a small window,
        // magnified) has no room for a line of output below the
        // console's bar: it does without its console, and the editor has
        // what there is. No part of me reaches out of me - Snap! moves
        // what does (IDE_Morph's setZoom keeps everything in the world).
        hasConsole = consoleHeight >= barHeight + 20;
        if (!hasConsole) {
            consoleHeight = 0;
            dividerHeight = 0;
        }
        [this.consoleHandle, this.console, this.clear, this.consoleTitle,
            this.consoleHole].forEach(each => {
            if (hasConsole !== each.isVisible) {
                each[hasConsole ? 'show' : 'hide']();
            }
        });
        editorHeight = Math.max(
            0,
            bottom - y - statusHeight - dividerHeight - consoleHeight
        );

        this.editorHole.setPosition(new Point(left, y));
        this.editorHole.setExtent(new Point(width, editorHeight));
        y += editorHeight;

        this.status.setPosition(new Point(left, Math.min(
            y,
            Math.max(top, bottom - statusHeight)
        )));
        this.status.setExtent(new Point(width, statusHeight));
        this.status.fixLayout();
        y += statusHeight;

        this.consoleHandle.setPosition(new Point(left, y));
        this.consoleHandle.setExtent(new Point(width, dividerHeight));
        y += dividerHeight;
        if (!hasConsole) {
            // (hidden, and where they are no part of my outline)
            [this.console, this.clear, this.consoleTitle,
                this.consoleHole].forEach(each => {
                each.setPosition(new Point(left, top));
                if (each === this.console || each === this.consoleHole) {
                    each.setExtent(new Point(width, 0));
                }
            });
            this.handle.refreshAria();
            return;
        }

        this.console.setPosition(new Point(left, y));
        this.console.setExtent(new Point(width, Math.max(0, bottom - y)));
        this.clear.setPosition(new Point(
            left + width - 6 - this.clear.width(),
            y + Math.round((barHeight - this.clear.height()) / 2)
        ));
        this.consoleTitle.setPosition(new Point(
            left + 8,
            y + Math.round((barHeight - this.consoleTitle.height()) / 2)
        ));
        this.consoleHole.setPosition(new Point(left, y + barHeight));
        this.consoleHole.setExtent(new Point(
            width,
            Math.max(0, bottom - y - barHeight)
        ));

        this.handle.refreshAria();
        this.consoleHandle.refreshAria();
    };

    CodePaneMorph.prototype.restyle = function () {
        // Snap!'s theme or design has changed: take on the new colours
        var theme = CodePane.theme(),
            documents = this.tabs.tabs.map(tab => tab.doc);
        this.color = theme.frame;
        this.handle.applyTheme(theme);
        this.consoleHandle.applyTheme(theme);
        this.toolbar.color = theme.frame;
        this.toolbar.buttons.concat([this.more, this.clear]).forEach(each =>
            each.applyTheme(theme));
        this.tabs.tabs.forEach(tab => tab.destroy());
        this.tabs.tabs = [];
        this.tabs.setDocuments(documents);
        this.status.applyTheme(theme);
        this.console.color = theme.frame;
        this.consoleTitle.color = theme.label;
        this.consoleTitle.rerender();
        this.colorHoles(theme);
        if (this.rootElement()) {
            this.dress(this.rootElement());
        }
        this.renumber();
        this.fixLayout();
        this.rerender();
        this.fullChanged();
    };

    CodePaneMorph.prototype.colorHoles = function (theme) {
        // What I draw where a text is, is seen where a piece has been cut
        // out of that text (see CodePaneHoleMorph.update): the colour that
        // is behind the text - Snap!'s, or the editor's own.
        var own = this.pane.editorBackground ?
                this.pane.editorBackground() : null;
        theme = theme || CodePane.theme();
        this.textHoles().forEach(hole => {
            hole.color = theme.group;
        });
        if (own) {
            this.editorHole.color = new Color(own[0], own[1], own[2]);
        }
        this.textHoles().forEach(hole => hole.rerender());
    };

    CodePaneMorph.prototype.setConsoleTitle = function (text) {
        this.consoleTitle.text = text;
        this.consoleTitle.fixLayout(true);
        this.consoleTitle.rerender();
        this.console.changed();
    };

    // stepping

    CodePaneMorph.prototype.obstacles = function (world) {
        // the rectangles of everything Morphic draws in front of me -
        // without their shadows: a text shows up to the edge of what is
        // in front of it (its shadow would fall on the canvas under the
        // text, where it would only be a strip with nothing in it)
        var ide = CodePane.dock.ide,
            mine = this.bounds,
            result = [];
        function note(morph) {
            var box;
            if (!morph.isVisible) {return; }
            box = morph.fullBoundsNoShadow();
            if (box.intersects(mine)) {
                result.push(box);
            }
        }
        world.children.forEach(each => {
            if (each !== this && each !== ide && each !== world.focusRing) {
                note(each);
            }
        });
        world.hand.children.forEach(note);
        return result;
    };

    CodePaneMorph.prototype.step = function () {
        var world = this.world(),
            hand,
            obstacles,
            passive;
        if (!world) {return; }
        if (!world.a11yRoot) {
            this.useFallbackRoot(world);
        }
        hand = world.hand;
        passive = !!hand.mouseButton || hand.children.length > 0;
        obstacles = this.obstacles(world);
        this.textHoles().forEach(hole => hole.update(obstacles, passive));
        CodePane.dock.noteFocus();
        if (this.pane && this.pane.tick) {
            this.pane.tick();
        }
    };

    // events

    CodePaneMorph.prototype.reactToWorldResize = function () {
        CodePane.dock.layout();
    };

    CodePane.morphs = {
        CodePaneMorph: CodePaneMorph,
        CodePaneIconMorph: CodePaneIconMorph,
        CodePaneButtonMorph: CodePaneButtonMorph,
        CodePaneBarMorph: CodePaneBarMorph,
        CodePaneTabMorph: CodePaneTabMorph,
        CodePaneTabsMorph: CodePaneTabsMorph,
        CodePaneStatusMorph: CodePaneStatusMorph,
        CodePaneHandleMorph: CodePaneHandleMorph,
        CodePaneHoleMorph: CodePaneHoleMorph,
        CodePaneGroupMorph: CodePaneGroupMorph
    };
    // (Morphic names its classes globally)
    Object.keys(CodePane.morphs).forEach(name => {
        window[name] = CodePane.morphs[name];
    });
}());
