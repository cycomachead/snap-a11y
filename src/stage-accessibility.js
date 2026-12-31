/*

    stage-accessibility.js

    playing a Snap! project with a keyboard and a screen reader:
    the Stage as a Tab stop that passes key presses on to the project,
    and the sprites a player can click as buttons inside the Stage landmark

    written by the snap-a11y contributors

    Copyright (C) 2026 by Jens Mönig and the snap-a11y contributors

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


    prerequisites:
    --------------
    needs morphic.js, accessibility.js, widgets.js, threads.js, objects.js
    and gui.js


    what this is
    ------------
    The first step of docs/A11Y-PLAYING-PROJECTS.md (its §5 and §6), the
    part everything else in those notes depends on:

        * keys. Morphic routes key events from a hidden textarea to
          world.keyboardFocus, which is the stage whenever nobody else wants
          the keyboard. The parallel DOM (accessibility.js) gives real focus
          to real elements instead, so the moment a keyboard user tabbed to
          anything, the running project stopped hearing the keyboard and
          there was no way back. Now the Stage region is a Tab stop, and
          while it (or a sprite button inside it) holds the focus every key
          press and release is handed to the stage exactly as the textarea
          would have done. Tab and Shift+Tab are never passed on, so the
          stage cannot become a keyboard trap. Keys that are still held when
          the focus leaves are released, so "key pressed?" cannot get stuck

        * click targets. Every visible sprite on the stage that has a
          "when I am clicked" or "when I am pressed" script becomes a button
          inside the Stage region, named after the sprite and positioned
          over it. Enter, Space or a screen reader's "click" run its pressed
          and clicked scripts. The set is kept up to date while the project
          runs (sprites hiding, showing, moving, cloning, being deleted)

        * a summary. The Stage region is described by one short sentence
          saying that keys go to the project, which keys start scripts and
          which sprites can be clicked

        * ask. The answer field of the "ask" block is named after the
          question, the question is announced, and when it has been answered
          the focus goes back to where it was on the stage

    Everything in this file is additive. It adds methods to StageMorph,
    SpriteMorph and IDE_Morph and wraps StageMorph.prototype.step and
    Process.prototype.doAsk; gui.js calls setAccessibleStage() only if it
    exists, so snap.html keeps working if this file is left out.

    not (yet) covered: say / think bubbles, write, watchers, "ask" with a
    list of options, hover, dragging, and the pointer. See the notes.

*/

/*global modules, Morph, StageMorph, SpriteMorph, IDE_Morph, Process,
StagePrompterMorph, InputSlotMorph, localize, document*/

/*jshint esversion: 11*/

modules.stageAccessibility = '2026-December-31';

// Settings ////////////////////////////////////////////////////////////////

// how often (msecs) the stage looks for sprites that became, or stopped
// being, click targets. Sprites hide, clone and delete themselves all the
// time while a project runs; polling at a low rate is simpler and cheaper
// than hooking every place that can happen
StageMorph.prototype.a11ySyncInterval = 250;

// never expose more than this many sprites at once. A board game made of
// clones can have hundreds of click targets (Snap! allows 5000 clones),
// and one Tab stop each is no use to anybody. Grouping them is future work
StageMorph.prototype.a11yMaxClickTargets = 100;

// how many keys / sprite names the summary spells out before it says
// "and N more"
StageMorph.prototype.a11ySummaryLimit = 8;

// a moving sprite calls changed() many times per frame, each of which would
// reposition its parallel element. Reposition at most this often (msecs)
SpriteMorph.prototype.a11yGeometryInterval = 100;

// IDE_Morph: wiring ///////////////////////////////////////////////////////

IDE_Morph.prototype.setAccessibleStage = function () {
    // called from setAccessibleRegions(), i.e. on every fixLayout(), so a
    // stage that got replaced (new project, another scene) is covered too.
    // Must stay cheap and idempotent.
    var stage = this.stage;
    if (!stage || !stage.a11yElement) {return; }
    // a landmark like the other panes, but also a Tab stop: this is where
    // a player parks the focus to play
    stage.excludeFromTabRing = false;
    stage.a11yUpdateSummary();
};

// StageMorph: the Tab stop ////////////////////////////////////////////////

StageMorph.prototype.a11yOrderKey = function () {
    // my place in the Tab ring. The ring is ordered by screen position (top,
    // then left), and by that rule the stage - top right in the IDE - would
    // land between the category buttons and the palette. Order me by my
    // bottom edge instead: that puts me after the palette and the scripting
    // area and before the sprite corral, which is where the stage sits in
    // the landmark reading order (IDE_Morph.accessibleRegions)
    return this.bounds.bottom() * 100000 + this.bounds.left();
};

StageMorph.prototype.a11yChildOrder = function (morph) {
    // a fraction between 0 and 1: where the given morph comes among the
    // things inside me, in reading order (top to bottom, left to right).
    // Added to my own order key it keeps everything inside the stage
    // together in the Tab ring, right after the stage itself
    var h = Math.max(this.height(), 1),
        w = Math.max(this.width(), 1),
        y = Math.min(Math.max((morph.top() - this.top()) / h, 0), 0.999),
        x = Math.min(Math.max((morph.left() - this.left()) / w, 0), 0.999);
    return 0.001 + (Math.floor(y * 1000) + x) / 1002;
};

StageMorph.prototype.reactToFocus = function () {
    this._a11yHadFocus = this; // see a11yWatchFocus
    this.a11yUpdateSummary();
};

StageMorph.prototype.reactToUnfocus = function () {
    this._a11yHadFocus = null;
    this.a11yReleaseKeys();
};

StageMorph.prototype.a11yActiveTarget = function () {
    // the focus ring is for a keyboard / AT user who has put the focus on
    // the stage. After a mouse click the hidden textarea holds the native
    // focus; don't let a ring pop up around the stage in the middle of a
    // game just because the stage redraws (Morph.changed) after a key press
    return this.a11yKeysArriveNatively(this.world()) ? null : this;
};

StageMorph.prototype.a11yActivate = function (event) {
    // a screen reader's "click" on the Stage region is a click on the stage.
    // Enter and Space are NOT: with the focus on the stage they belong to
    // the project like every other key
    if (event && event.type === 'click') {
        this.mouseDownLeft();
        this.mouseClickLeft();
    }
};

// StageMorph: passing keys on to the project //////////////////////////////

StageMorph.prototype.a11yKeysArriveNatively = function (world) {
    // true while the hidden textarea holds the native focus. Morphic's own
    // handlers deliver the keys then (this is what happens after a mouse
    // click on the stage) and passing them on here would deliver them twice
    return !world || document.activeElement === world.keyboardHandler;
};

StageMorph.prototype.a11yHandleKey = function (event) {
    // keydown while the Stage region (or, forwarded from below, a sprite in
    // it) holds the AT focus. Answer true to consume the event.
    var world = this.world(),
        id;
    if (this.a11yKeysArriveNatively(world)) {return false; }
    if (event.keyCode === 9) {
        return false; // Tab always moves on - never a keyboard trap
    }
    // mirror what the textarea's keydown handler does (morphic.js)
    world.currentKey = event.keyCode;
    id = event.code || event.keyCode;
    if (!this._a11yHeldKeys) {
        this._a11yHeldKeys = {};
    }
    this._a11yHeldKeys[id] = {
        keyCode: event.keyCode,
        charCode: event.charCode,
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey
    };
    this.processKeyDown(event);
    if (world.keyboardFocus && world.keyboardFocus !== this) {
        // the key made somebody else the key receiver (shift-enter starts
        // keyboard editing of the scripts): they listen to the textarea
        this.a11yReleaseKeys();
        this.a11yFocusKeyboardHandler(world);
    }
    return !this.a11yLeavesKeyToBrowser(event);
};

StageMorph.prototype.a11yHandleKeyUp = function (event) {
    var world = this.world();
    if (this.a11yKeysArriveNatively(world)) {return false; }
    if (event.keyCode === 9) {return false; }
    world.currentKey = null;
    if (this._a11yHeldKeys) {
        delete this._a11yHeldKeys[event.code || event.keyCode];
    }
    this.processKeyUp(event);
    return !this.a11yLeavesKeyToBrowser(event);
};

StageMorph.prototype.a11yLeavesKeyToBrowser = function (event) {
    // the project gets to see every key, but the browser's and the screen
    // reader's own commands must keep working: only swallow the default
    // action of plain keys (Space and the arrows would scroll the page) and
    // of the handful of Ctrl / Cmd combinations Snap! itself overrides
    // (same list as the textarea handler in morphic.js)
    var key = (event.key || '').toLowerCase();
    if (event.ctrlKey || event.metaKey) {
        return !(key.length === 1 && 'dfiops'.includes(key));
    }
    if (event.altKey) {return true; }
    return /^f\d+$/.test(key); // F1 ... F12
};

StageMorph.prototype.a11yReleaseKeys = function () {
    // let go of every key that was passed on and is still down, so that
    // "key pressed?" does not stay true after the focus has left the stage
    var held = this._a11yHeldKeys,
        world;
    if (!held) {return; }
    this._a11yHeldKeys = null;
    Object.keys(held).forEach(id => this.processKeyUp(held[id]));
    world = this.world();
    if (world) {
        world.currentKey = null;
    }
};

StageMorph.prototype.a11yDropStaleKeys = function (world) {
    // a key that went down while the hidden textarea had the focus is only
    // let go by a keyup that arrives there too. If the focus has moved to a
    // parallel element in between (Tab does exactly that) the keyup never
    // comes and the key - and with it "any key pressed?" - stays down for
    // good. Nothing I have not passed on myself can still be held then.
    if (document.activeElement === world.keyboardHandler ||
            (this._a11yHeldKeys && Object.keys(this._a11yHeldKeys).length)) {
        return;
    }
    if (Object.keys(this.keysPressed).length) {
        this.keysPressed = {};
    }
};

StageMorph.prototype.a11yFocusKeyboardHandler = function (world) {
    // move native focus to the hidden textarea without disturbing the AT
    // focus bookkeeping (same as IDE_Morph.startKeyboardEditing)
    if (!world || !world.keyboardHandler) {return; }
    world._a11ySyncingFocus = true;
    try {
        world.keyboardHandler.focus();
    } finally {
        world._a11ySyncingFocus = false;
    }
};

// StageMorph: keeping the parallel elements up to date ////////////////////

(function () {
    var step = StageMorph.prototype.step;

    StageMorph.prototype.step = function () {
        this.a11yStep();
        return step.call(this);
    };
}());

StageMorph.prototype.a11yStep = function () {
    // called every frame - bail out as fast as possible
    var now, world;
    if (!this.a11yElement) {return; }
    now = Date.now();
    if (now - (this._a11yLastSync || 0) < this.a11ySyncInterval) {return; }
    this._a11yLastSync = now;
    world = this.world();
    if (!world || !world.accessibilityEnabled) {return; }
    this.a11ySync(world);
};

StageMorph.prototype.a11ySync = function (world) {
    world = world || this.world();
    if (!world || !this.a11yElement) {return; }
    this.a11ySyncClickTargets();
    this.a11yUpdateSummary();
    this.a11yWatchFocus(world);
    this.a11yDropStaleKeys(world);
};

StageMorph.prototype.a11ySyncClickTargets = function () {
    // give every sprite a player can click a button, take it away from
    // those that can no longer be clicked
    var count = 0,
        max = this.a11yMaxClickTargets,
        names = [];
    // a copy: untagging may move the focus, which must not disturb the walk
    this.children.slice().forEach(morph => {
        if (!(morph instanceof SpriteMorph)) {return; }
        if (count < max && morph.a11yIsClickTarget()) {
            count += 1;
            morph.a11yBeClickTarget(true);
            names.push(morph.ariaLabel());
        } else if (morph.isAccessible) {
            morph.a11yBeClickTarget(false);
        }
    });
    this._a11yClickTargetNames = names;
};

StageMorph.prototype.a11yClickTargets = function () {
    return this.children.filter(morph =>
        morph instanceof SpriteMorph && morph.isAccessible &&
            morph.a11yIsTagged());
};

StageMorph.prototype.a11yWatchFocus = function (world) {
    // two ways the AT focus can fall off the stage without the player
    // having moved it: the focused sprite goes away (it hides, gets deleted,
    // loses its script), or an "ask" prompt that took the focus closes.
    // Either would strand a screen reader on the nameless hidden textarea,
    // so bring the focus back to the stage.
    var prev = this._a11yHadFocus,
        prompter = this._a11yPrompter,
        target = null;

    // _a11yHadFocus is set when I or one of my sprites get the focus and
    // cleared when we are told that we lost it (reactToFocus / -Unfocus).
    // A morph whose parallel element is destroyed is not told
    if (prev && world.focusedMorph !== prev) {
        this._a11yHadFocus = null;
        this.a11yReleaseKeys();
        target = this; // the focused sprite is gone
    }

    // (a destroyed morph keeps its parent pointer, so ask my children)
    if (prompter && !this.children.includes(prompter)) { // answered / stopped
        target = this._a11yAskReturnFocus || target;
        this._a11yPrompter = null;
        this._a11yAskReturnFocus = null;
    }

    if (!target || !this.a11yFocusIsAdrift(world)) {return; }
    if (target !== this && !(this.a11yHasClickTarget(target) &&
            target.isFocusable())) {
        target = this;
    }
    if (this.a11yElement && this.isFocusable()) {
        world.setFocus(target, {force: true});
    }
};

StageMorph.prototype.a11yHasClickTarget = function (morph) {
    // is the given morph one of my sprites, on stage and exposed right now?
    return morph instanceof SpriteMorph && !!morph.a11yElement &&
        this.children.includes(morph);
};

StageMorph.prototype.a11yFocusIsAdrift = function (world) {
    // true if nobody holds the focus: no text is being edited, the AT focus
    // is on nothing that is still on screen, and the native focus rests on
    // the hidden textarea (or on nothing at all)
    var m = world.focusedMorph,
        active = document.activeElement;
    if (world.a11yTextEditing) {return false; }
    if (!(!active || active === document.body ||
            active === world.keyboardHandler)) {
        return false;
    }
    // walk up from the focused morph: is it still attached to the world?
    while (m && m !== world) {
        if (!m.parent || !m.parent.children.includes(m)) {
            return true; // destroyed or removed
        }
        m = m.parent;
    }
    return !m;
};

// StageMorph: the summary /////////////////////////////////////////////////

StageMorph.prototype.a11yProjectKeys = function () {
    // the keys named in "when _ key pressed" hat blocks, in the order they
    // are found. Only top-level hat blocks are read, which is cheap enough
    // to repeat while the project runs. Scripts that poll "key _ pressed?"
    // are not found this way.
    var keys = [];
    this.children.concat(this).forEach(obj => {
        if (!(obj instanceof SpriteMorph || obj instanceof StageMorph) ||
                obj.isTemporary || !obj.scripts) {
            return;
        }
        obj.scripts.children.forEach(block => {
            var slot, choice;
            if (block.selector !== 'receiveKey') {return; }
            slot = block.inputs()[0];
            if (!(slot instanceof InputSlotMorph)) {return; }
            choice = slot.evaluate();
            choice = choice instanceof Array ? choice[0] : choice;
            if (choice !== null && choice !== undefined && choice !== '' &&
                    !keys.includes('' + choice)) {
                keys.push('' + choice);
            }
        });
    });
    return keys;
};

StageMorph.prototype.a11ySummary = function () {
    // one short sentence for a screen reader to read after "Stage, region"
    var limit = this.a11ySummaryLimit,
        keys = this.a11yProjectKeys(),
        names = this._a11yClickTargetNames || [],
        parts = [localize('Keys you press here go to the project.')];

    function listing(items) {
        // "a, b, c (3), and 2 more": same names are counted, not repeated
        // (a hundred clones are all called "... clone")
        var counts = new Map(),
            shown;
        items.forEach(each => counts.set(each, (counts.get(each) || 0) + 1));
        shown = Array.from(counts.keys()).slice(0, limit).map(each =>
            localize(each) +
                (counts.get(each) > 1 ? ' (' + counts.get(each) + ')' : ''));
        if (counts.size > limit) {
            shown.push(localize('and') + ' ' + (counts.size - limit) + ' ' +
                localize('more'));
        }
        return shown.join(', ');
    }

    if (keys.length) {
        parts.push(localize('Scripts start on these keys:') + ' ' +
            listing(keys) + '.');
    }
    if (names.length) {
        parts.push(localize('Sprites you can click:') + ' ' +
            listing(names) + '.');
    }
    parts.push(localize('Press Tab to move on.'));
    return parts.join(' ');
};

StageMorph.prototype.a11yUpdateSummary = function () {
    // keep the description element (aria-describedby) current; touches the
    // DOM only when the text actually changed
    var el = this.a11yElement,
        world = this.world(),
        node = this._a11ySummaryNode,
        text;
    if (!el || !world) {return; }
    if (!node || node.parentNode !== el) {
        node = document.createElement('div');
        node.id = this.ensureA11yId() + '-summary';
        Object.assign(node.style, world.a11yHiddenStyle);
        node.style.width = '1px';
        node.style.height = '1px';
        el.insertBefore(node, el.firstChild);
        el.setAttribute('aria-describedby', node.id);
        this._a11ySummaryNode = node;
    }
    text = this.a11ySummary();
    if (node.textContent !== text) {
        node.textContent = text;
    }
};

// SpriteMorph: click targets //////////////////////////////////////////////

SpriteMorph.prototype.a11yIsClickTarget = function () {
    // can a player click me right now? I'm showing, and I have a script
    // that starts when I'm clicked or pressed
    var scripts = this.scripts ? this.scripts.children : [],
        i, block, choice;
    if (!this.isVisible || this.isCorpse) {return false; }
    for (i = 0; i < scripts.length; i += 1) {
        block = scripts[i];
        if (block.selector === 'receiveInteraction') {
            choice = block.inputs()[0];
            choice = choice instanceof InputSlotMorph ?
                choice.evaluate() : null;
            choice = choice instanceof Array ? choice[0] : choice;
            if (choice === 'clicked' || choice === 'pressed') {
                return true;
            }
        }
    }
    return false;
};

SpriteMorph.prototype.a11yName = function () {
    // what to call me. Clones have no name of their own
    if (this.isTemporary) {
        return (this.cloneOriginName || localize('Sprite')) + ' ' +
            localize('clone');
    }
    return this.name || localize('Sprite');
};

SpriteMorph.prototype.a11yBeClickTarget = function (bool) {
    // expose me as a button inside the Stage region, or stop doing so.
    // Deliberately keyed on isAccessible rather than a flag of my own:
    // clones are copies, and Morph.copy() resets isAccessible for them
    var label;
    if (!bool) {
        if (this.isAccessible) {
            this.setAccessible(false);
            this.ariaRole = null;
        }
        return;
    }
    label = this.a11yName();
    this.isAccessible = true;
    this.ariaRole = 'button';
    this.ariaTag = 'button'; // a real <button>: Enter / Space / AT click
    if (this._ariaLabel !== label) {
        this.setAriaLabel(label);
    }
    if (!this.a11yIsTagged()) {
        this.createAccessibleElement();
    }
    if (this._a11yGeometryStale) {
        this.syncAccessibleGeometry(true);
    }
};

SpriteMorph.prototype.syncAccessibleGeometry = function (now) {
    // rate-limited: see a11yGeometryInterval. The stage's periodic sync
    // flushes whatever was skipped (a11yBeClickTarget)
    var time;
    if (!this.a11yElement) {return; }
    time = Date.now();
    if (now !== true && this._a11yGeometryTime &&
            time - this._a11yGeometryTime < this.a11yGeometryInterval) {
        this._a11yGeometryStale = true;
        return;
    }
    this._a11yGeometryTime = time;
    this._a11yGeometryStale = false;
    Morph.prototype.syncAccessibleGeometry.call(this);
};

SpriteMorph.prototype.a11yOrderKey = function () {
    // in the Tab ring right after the stage, in reading order
    var stage = this.parent;
    if (stage instanceof StageMorph) {
        return stage.a11yOrderKey() + stage.a11yChildOrder(this);
    }
    return Morph.prototype.a11yOrderKey.call(this);
};

SpriteMorph.prototype.a11yActiveTarget = function () {
    // like the stage: no focus ring after a mere mouse click on me
    var stage = this.parent;
    if (stage instanceof StageMorph &&
            stage.a11yKeysArriveNatively(stage.world())) {
        return null;
    }
    return this;
};

SpriteMorph.prototype.a11yActivate = function () {
    // Enter / Space / a screen reader's click: what a mouse click does,
    // press first, then click
    this.mouseDownLeft();
    this.mouseClickLeft();
};

SpriteMorph.prototype.a11yIsActivationKey = function (event) {
    return (event.key === 'Enter' || event.key === ' ') &&
        !event.ctrlKey && !event.metaKey && !event.altKey;
};

SpriteMorph.prototype.a11yHandleKey = function (event) {
    // Enter and Space click me (the native button does that, so they are
    // left alone here). Every other key still belongs to the project
    var stage = this.parent;
    if (!(stage instanceof StageMorph) || this.a11yIsActivationKey(event)) {
        return false;
    }
    return stage.a11yHandleKey(event);
};

SpriteMorph.prototype.a11yHandleKeyUp = function (event) {
    var stage = this.parent;
    if (!(stage instanceof StageMorph) || this.a11yIsActivationKey(event)) {
        return false; // a <button> clicks on Space keyUP - don't cancel that
    }
    return stage.a11yHandleKeyUp(event);
};

SpriteMorph.prototype.reactToFocus = function () {
    var stage = this.parent;
    if (stage instanceof StageMorph) {
        stage._a11yHadFocus = this; // see StageMorph a11yWatchFocus
    }
};

SpriteMorph.prototype.reactToUnfocus = function () {
    var stage = this.parent;
    if (stage instanceof StageMorph) {
        stage._a11yHadFocus = null;
        stage.a11yReleaseKeys();
    }
};

// Process: ask ////////////////////////////////////////////////////////////

(function () {
    var doAsk = Process.prototype.doAsk;

    Process.prototype.doAsk = function (data) {
        // doAsk runs once per frame while it waits for the answer; only the
        // call that opens the prompt is of interest here
        var opening = !this.prompter && data,
            stage = null,
            world = null,
            focus = null,
            result;
        if (opening) {
            stage = this.homeContext.receiver.parentThatIsA(StageMorph);
            world = stage ? stage.world() : null;
            focus = world ? world.focusedMorph : null;
        }
        result = doAsk.call(this, data);
        if (opening && this.prompter && stage) {
            stage.a11yAskOpened(this.prompter, data, focus);
        }
        return result;
    };
}());

StageMorph.prototype.a11yAskOpened = function (prompter, question, focus) {
    // an "ask" prompt just opened and (for a text question) started editing
    // its field. Name the field after the question, say the question, and
    // remember where the focus was so it can go back there afterwards
    var world = this.world(),
        field = prompter.inputField,
        myself = this,
        label;
    if (!world || !world.accessibilityEnabled || !this.a11yElement) {return; }
    if (!this._a11yPrompter) { // else: a second question right after a first
        this._a11yAskReturnFocus = (focus === this ||
            (focus instanceof SpriteMorph && focus.parent === this)) ?
                focus : null;
    }
    this._a11yPrompter = prompter;
    if (!(prompter instanceof StagePrompterMorph) || !field) {
        return; // "ask" with a list of options: not handled yet
    }
    label = ('' + question).replace(/\s+/g, ' ').trim() ||
        localize('Answer');
    field.isAccessible = true;
    field.a11yOrderKey = function () {
        return myself.a11yOrderKey() + 0.9995; // after the sprites
    };
    field.setAriaLabel(label);
    field.createAccessibleElement();
    if (prompter.button) {
        prompter.button.isAccessible = true;
        prompter.button.ariaRole = 'button';
        prompter.button.ariaTag = 'button';
        prompter.button.a11yOrderKey = function () {
            return myself.a11yOrderKey() + 0.9996;
        };
        prompter.button.setAriaLabel(localize('OK'));
        prompter.button.createAccessibleElement();
    }
    if (world.a11yTextEditing && world.cursor &&
            world.cursor.target.parentThatIsA(StagePrompterMorph) ===
                prompter) {
        // the edit began before the field had its name: pass it on to the
        // hidden textarea (which is what actually holds the focus) now
        world.a11yPrepareTextEdit(world.cursor.target);
    }
    world.announce(label);
};
