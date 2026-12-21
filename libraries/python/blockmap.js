/*

    blockmap.js

    how Snap! blocks are spelled in Python - the one table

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
    Everything the generator (blocks -> Python), the parser (Python ->
    blocks) and the Python-side `snap` module need to agree on:

    * names      the Python function a primitive block is called by, e.g.
                 forward -> move. Two blocks may share a name if they differ
                 in the number of inputs: say(text) / say(text, secs).
                 Blocks that are not listed get a name derived from their
                 spec, so every block has a spelling.
    * hats       the decorator a hat block becomes
    * special    selectors that are *not* written as a plain call but as
                 Python syntax (operators, control flow, list idioms, ...);
                 generate.js and parse.js hold the matching code
    * slots      what kind of thing goes into each input slot of a block,
                 derived from Snap!'s own label part table
    * identifiers  turning Snap! names into Python identifiers and back

    Changing a name here changes the generated text, what the parser
    accepts and the generated Python API in one go.

    prerequisites:
    --------------
    needs init.js, blocks.js, objects.js, byob.js

*/

/*global TemplateSlotMorph, SnapPython, SpriteMorph, SyntaxElementMorph, BlockMorph,
CustomBlockDefinition, InputSlotMorph*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var map;

    if (SnapPython.blockmap) {return; } // loaded twice

    map = SnapPython.blockmap = {};

    // names //////////////////////////////////////////////////////////////

    // selector -> Python function name, for blocks written as plain calls
    map.names = {
        // motion
        forward: 'move',
        turn: 'turn_right',
        turnLeft: 'turn_left',
        setHeading: 'point_in_direction',
        doFaceTowards: 'point_towards',
        gotoXY: 'go_to',                    // go_to(x, y)
        doGotoObject: 'go_to',              // go_to(target)
        doGlide: 'glide',
        changeXPosition: 'change_x',
        setXPosition: 'set_x',
        changeYPosition: 'change_y',
        setYPosition: 'set_y',
        bounceOffEdge: 'if_on_edge_bounce',
        getPosition: 'position',
        xPosition: 'x_position',
        yPosition: 'y_position',
        direction: 'direction',

        // looks
        doSwitchToCostume: 'switch_to_costume',
        doWearNextCostume: 'next_costume',
        getCostumeIdx: 'costume_number',
        reportGetImageAttribute: 'costume_attribute',
        reportNewCostume: 'new_costume',
        reportNewCostumeStretched: 'stretch_costume',
        reportNewCostumeSkewed: 'skew_costume',
        doSayFor: 'say',                    // say(text, secs)
        bubble: 'say',                      // say(text)
        doThinkFor: 'think',                // think(text, secs)
        doThink: 'think',                   // think(text)
        changeEffect: 'change_effect',
        setEffect: 'set_effect',
        getEffect: 'effect',
        clearEffects: 'clear_effects',
        changeScale: 'change_size',
        setScale: 'set_size',
        getScale: 'size',
        show: 'show',
        hide: 'hide',
        reportShown: 'shown',
        goToLayer: 'go_to_layer',
        goBack: 'go_back',
        doScreenshot: 'save_as_costume',
        reportCostumes: 'wardrobe',
        alert: 'alert',
        log: 'console_log',

        // sound
        playSound: 'play_sound',
        doPlaySoundUntilDone: 'play_sound_until_done',
        doPlaySoundAtRate: 'play_sound_at_rate',
        doStopAllSounds: 'stop_all_sounds',
        reportGetSoundAttribute: 'sound_attribute',
        reportNewSoundFromSamples: 'new_sound',
        doRest: 'rest',
        doPlayNote: 'play_note',
        doPlayFrequency: 'play_frequency',  // play_frequency(hz, secs)
        playFreq: 'play_frequency',         // play_frequency(hz)
        stopFreq: 'stop_frequency',
        doSetInstrument: 'set_instrument',
        doChangeTempo: 'change_tempo',
        doSetTempo: 'set_tempo',
        getTempo: 'tempo',
        changeVolume: 'change_volume',
        setVolume: 'set_volume',
        getVolume: 'volume',
        changePan: 'change_balance',
        setPan: 'set_balance',
        getPan: 'balance',
        reportSounds: 'jukebox',

        // pen
        clear: 'clear',
        down: 'pen_down',
        up: 'pen_up',
        getPenDown: 'is_pen_down',
        setColor: 'set_pen_color',
        setPenColorDimension: 'set_pen',
        changePenColorDimension: 'change_pen',
        getPenAttribute: 'pen_attribute',
        setBackgroundColor: 'set_background_color',
        setBackgroundColorDimension: 'set_background',
        changeBackgroundColorDimension: 'change_background',
        changeSize: 'change_pen_size',
        setSize: 'set_pen_size',
        doStamp: 'stamp',
        floodFill: 'fill',
        write: 'write',
        reportPenTrailsAsCostume: 'pen_trails',
        reportPentrailsAsSVG: 'pen_vectors',
        doPasteOn: 'paste_on',
        doCutFrom: 'cut_from',
        doDrawOn: 'draw_on',
        reportColor: 'color',
        reportColorAttribute: 'color_attribute',
        reportNewColor: 'new_color',

        // control
        getLastMessage: 'message',
        doBroadcast: 'broadcast',
        doBroadcastAndWait: 'broadcast_and_wait',
        reportPoll: 'request',
        doWait: 'wait',
        doStopThis: 'stop',
        doRun: 'run',
        fork: 'launch',
        evaluate: 'call',
        doCallCC: 'run_with_continuation',
        reportCallCC: 'call_with_continuation',
        doTellTo: 'tell',
        reportAskFor: 'ask_for',
        createClone: 'create_clone',
        newClone: 'new_clone',
        removeClone: 'delete_this_clone',
        doDefineBlock: 'define_block',
        doSetBlockAttribute: 'set_block_attribute',
        doDeleteBlock: 'delete_block',
        reportBlockAttribute: 'block_attribute',
        reportEnvironment: 'this',
        doSetSlot: 'set_slot',
        doPauseAll: 'pause_all',
        doSwitchToScene: 'switch_to_scene',
        reportPipe: 'pipe',
        reportNewProcess: 'new_process',
        reportProcessAttribute: 'process_attribute',
        reportProcessState: 'is_process',
        doChangeProcess: 'change_process',
        reportHyperZip: 'hyper_zip',

        // sensing
        reportTouchingObject: 'touching',
        reportTouchingColor: 'touching_color',
        reportColorIsTouchingColor: 'color_is_touching',
        reportAspect: 'aspect_at',
        reportStackSize: 'stack_size',
        reportFrameCount: 'frames',
        reportYieldCount: 'yields',
        reportThreadCount: 'processes',
        doAsk: 'ask',
        getLastAnswer: 'answer',
        reportLastAnswer: 'answer',
        reportMousePosition: 'mouse_position',
        reportMouseX: 'mouse_x',
        reportMouseY: 'mouse_y',
        reportMouseDown: 'mouse_down',
        reportKeyPressed: 'key_pressed',
        reportRelationTo: 'relation_to',
        doResetTimer: 'reset_timer',
        getTimer: 'timer',
        reportTimer: 'timer',
        reportAttributeOf: 'attribute_of',
        reportObject: 'get_object',
        reportURL: 'url',
        doSetGlobalFlag: 'set_setting',
        reportGlobalFlag: 'setting',
        reportDate: 'current',
        reportGet: 'my_attribute',
        reportAudio: 'microphone',
        doSetVideoTransparency: 'set_video_transparency',
        reportVideo: 'video',

        // operators
        reportRandom: 'pick_random',
        reportAtan2: 'atan2',
        reportLetter: 'letter',
        reportIsA: 'is_a',
        reportTextSplit: 'split',
        reportJSFunction: 'js_function',
        reportTypeOf: 'type_of',
        reportTextFunction: 'text_function',
        reportCompiled: 'compile_ring',
        reportMonadic: 'monadic',           // only when the function is
                                            // computed, see map.monadic

        // variables
        doSetVar: 'set_variable',           // only when the name is computed
        doChangeVar: 'change_variable',     // (otherwise: x = 1, x += 1)
        doShowVar: 'show_variable',
        doHideVar: 'hide_variable',
        doDeleteAttr: 'inherit',

        // lists
        reportListIndex: 'index_of',
        reportListIsEmpty: 'is_empty',
        reportListAttribute: 'list_attribute', // other than "length"
        reportTextAttribute: 'text_attribute', // other than the Python idioms
        reportConcatenatedLists: 'concatenate', // only for "input list:"
        reportCrossproduct: 'combinations',
        reportTranspose: 'transpose',
        reportReshape: 'reshape',
        reportFindFirst: 'find_first',
        reportCombine: 'combine',
        reportMap: 'map_over',              // only for rings a comprehension
        reportKeep: 'keep_from',            // cannot express, see generate.js
        reportAtomicMap: 'blitz_map',
        reportAtomicKeep: 'blitz_keep',
        reportAtomicFindFirst: 'blitz_find_first',
        reportAtomicCombine: 'blitz_combine',
        reportListItem: 'item_of',          // only for "random" & co.
        doDeleteFromList: 'delete_from',    // only for computed options
        doInsertInList: 'insert_in',        // only for "last" / "random"
        doReplaceInList: 'replace_in',      // only for "random" & co.
        doShowTable: 'show_table',

        // other
        doMapCodeOrHeader: 'map_to_code',
        doMapValueCode: 'map_value_to_code',
        doMapListCode: 'map_list_to_code',
        reportMappedCode: 'code_of',
        doPrimitive: 'primitive',
        doApplyExtension: 'extension',      // as a statement
        reportApplyExtension: 'extension'   // as an expression
    };

    // hat selector -> decorator
    map.hats = {
        receiveGo: 'when_flag_clicked',
        receiveKey: 'when_key_pressed',
        receiveInteraction: 'when_i_am',
        receiveMessage: 'when_i_receive',
        receiveCondition: 'when',
        receiveConditionEvent: 'when_event',
        receiveOnClone: 'when_i_start_as_a_clone',
        receiveUserEdit: 'when_edited',
        receiveSlotEvent: 'when_slot_signals'
    };
    map.scriptDecorator = 'script';         // a script without a hat block
    map.customHatDecorator = 'when_custom'; // a custom hat block

    // default function names for the scripts of a hat
    map.hatFunctionNames = {
        receiveGo: 'on_flag',
        receiveKey: 'on_key',
        receiveInteraction: 'on',
        receiveMessage: 'on_receive',
        receiveCondition: 'on_condition',
        receiveConditionEvent: 'on_event',
        receiveOnClone: 'on_clone',
        receiveUserEdit: 'on_edit',
        receiveSlotEvent: 'on_slot'
    };

    // "<fn> of <n>" with a fixed function choice -> Python spelling.
    // A string is a function name, a pair is [prefix, suffix] syntax.
    map.monadic = {
        abs: 'abs',
        neg: ['-', ''],
        sign: 'sign',
        ceiling: 'ceiling',
        floor: 'floor',
        sqrt: 'sqrt',
        sin: 'sin',
        cos: 'cos',
        tan: 'tan',
        asin: 'asin',
        acos: 'acos',
        atan: 'atan',
        ln: 'ln',
        log: 'log10',
        lg: 'log2',
        'e^': 'exp',
        '10^': ['10 ** ', ''],
        '2^': ['2 ** ', ''],
        id: 'identity'
    };

    // selectors that generate.js / parse.js handle as Python syntax
    map.special = new Set([
        'reportGetVar', 'doSetVar', 'doChangeVar', 'doDeclareVariables',
        'doIf', 'doIfElse', 'reportIfElse', 'doRepeat', 'doForever',
        'doUntil', 'doFor', 'doForEach', 'doWaitUntil', 'doWarp', 'doReport',
        'doRun', 'evaluate',
        'reportVariadicSum', 'reportDifference', 'reportVariadicProduct',
        'reportQuotient', 'reportPower', 'reportModulus', 'reportRound',
        'reportMonadic', 'reportVariadicMin', 'reportVariadicMax',
        'reportVariadicEquals', 'reportVariadicNotEquals',
        'reportVariadicLessThan', 'reportVariadicLessThanOrEquals',
        'reportVariadicGreaterThan', 'reportVariadicGreaterThanOrEquals',
        'reportVariadicAnd', 'reportVariadicOr', 'reportNot',
        'reportBoolean', 'reportFalse', 'reportVariadicIsIdentical',
        'reportJoinWords', 'reportStringSize', 'reportTextAttribute',
        'reportUnicode', 'reportUnicodeAsLetter',
        'reportNewList', 'reportCONS', 'reportListItem', 'reportCDR',
        'reportListLength', 'reportListAttribute', 'reportListContainsItem',
        'reportNumbers', 'reportConcatenatedLists', 'reportMap',
        'reportKeep', 'doAddToList', 'doDeleteFromList', 'doInsertInList',
        'doReplaceInList', 'reifyScript', 'reifyReporter', 'reifyPredicate'
    ]);

    // Python operator precedence (higher binds tighter), as in the grammar
    map.prec = {
        lambda: 1,
        ternary: 2,
        or: 3,
        and: 4,
        not: 5,
        compare: 6,
        add: 11,
        mul: 12,
        unary: 13,
        power: 14,
        atom: 17
    };

    // slots //////////////////////////////////////////////////////////////

    map.isInputSpec = function (word) {
        // answer true if the spec word stands for an input slot
        var info;
        if (!word || word[0] !== '%' || word.length < 2) {return false; }
        if (word.indexOf('%mult') === 0 || word.indexOf('%group') === 0) {
            return true;
        }
        info = SyntaxElementMorph.prototype.labelParts[word];
        return !info || info.type !== 'break';
    };

    map.slot = function (word) {
        // answer what kind of slot a spec word like "%n" makes:
        //   {spec, kind, numeric, readOnly, textual, menu, multi, min, max}
        // kind: any | number | text | option | boolean | list | object |
        //       color | upvar | variable | cslot | ring | multi
        var info = SyntaxElementMorph.prototype.labelParts[word] || {},
            tags = (info.tags || '').split(' '),
            slot = {spec: word, kind: 'any'};

        if (word.indexOf('%mult') === 0 && word.length > 5) {
            slot.kind = 'multi';
            slot.slots = word.slice(5);
            return slot;
        }
        if (word.indexOf('%group') === 0) {
            slot.kind = 'multi';
            slot.slots = word.slice(7).split('%').map(each => '%' + each);
            return slot;
        }
        switch (info.type) {
        case 'input':
            slot.menu = info.menu || null;
            slot.numeric = tags.includes('numeric');
            slot.readOnly = tags.includes('read-only');
            slot.textual = tags.includes('textual');
            slot.unevaluated = tags.includes('unevaluated');
            if (slot.readOnly) {
                slot.kind = word === '%var' || word === '%hyperVar' ||
                    word === '%shd' ? 'variable' : 'option';
            } else if (slot.numeric) {
                slot.kind = 'number';
            } else if (slot.textual) {
                slot.kind = 'text';
            }
            break;
        case 'text entry':
            slot.kind = 'text';
            slot.textual = true;
            slot.multiline = true;
            break;
        case 'boolean':
            slot.kind = 'boolean';
            slot.unevaluated = tags.includes('unevaluated');
            break;
        case 'slot':
            slot.kind = info.kind === 'list' ? 'list' : 'object';
            break;
        case 'c':
        case 'command slot':
            slot.kind = 'cslot';
            break;
        case 'ring':
            slot.kind = 'ring';
            slot.ring = info.selector; // reifyScript / Reporter / Predicate
            break;
        case 'ring slot':
            slot.kind = 'ringslot';
            break;
        case 'template':
            slot.kind = 'upvar';
            break;
        case 'variable':
            slot.kind = 'variable';
            break;
        case 'color':
            slot.kind = 'color';
            break;
        case 'multi':
            slot.kind = 'multi';
            slot.slots = info.slots;
            slot.min = info.min || 0;
            slot.max = info.max || null;
            slot.infix = info.infix || null;
            slot.group = info.group || null;
            break;
        default:
            slot.kind = 'any';
        }
        return slot;
    };

    map.specWords = function (spec) {
        return BlockMorph.prototype.parseSpec(spec);
    };

    map.slotsOfSpec = function (spec) {
        // answer the slots of a block spec, in order
        return this.specWords(spec)
            .filter(word => this.isInputSpec(word))
            .map(word => this.slot(word));
    };

    map.info = function (selector) {
        // answer the primitive's record {type, category, spec, ...} or null
        var migration = SpriteMorph.prototype.blockMigrations[selector];
        return SpriteMorph.prototype.blocks[
            migration ? migration.selector : selector
        ] || null;
    };

    map.slotsOf = function (selector) {
        var info = this.info(selector);
        return info ? this.slotsOfSpec(info.spec) : [];
    };

    map.optionsOf = function (slot) {
        // answer the names a slot's menu offers as *options* - selectors
        // like "mouse-pointer" that Snap! keeps apart from typed text and
        // translates - as opposed to plain values like 90 or the name of a
        // sprite. For a computed menu these are its fixed entries (Snap!'s
        // menu functions report them when asked "for searching").
        var menu = slot && slot.menu,
            key = typeof menu === 'string' ? menu : slot && slot.spec,
            names,
            collect;
        if (!menu) {return []; }
        if (this.optionsCache.has(key)) {
            return this.optionsCache.get(key);
        }
        names = [];
        collect = dict => Object.keys(dict || {}).forEach(entry => {
            var value = dict[entry];
            if (value instanceof Array) {
                if (typeof value[0] === 'string') {names.push(value[0]); }
            } else if (value && typeof value === 'object' &&
                    value.constructor === Object) {
                collect(value); // a submenu
            }
        });
        if (typeof menu === 'string') {
            this.menuDictionaries(menu).forEach(collect);
            if (!SnapPython.ide) {
                return names; // not the whole story yet: do not cache
            }
        } else {
            collect(menu);
        }
        names = Array.from(new Set(names));
        this.optionsCache.set(key, names);
        return names;
    };

    map.menuDictionaries = function (menuName) {
        // ask one of Snap!'s computed slot menus for its entries, as it
        // would show them for a sprite and for the stage. The menu
        // functions expect to be called on a slot inside a block; a
        // stand-in of each is all they need.
        var ide = SnapPython.ide,
            fn = InputSlotMorph.prototype[menuName],
            results = [],
            ask = (target, searching) => {
                var slot = Object.create(InputSlotMorph.prototype),
                    block = {
                        selector: '',
                        scriptTarget: () => target,
                        inputs: () => [slot, slot, slot, slot],
                        parentThatIsA: () => null
                    };
                slot.parentThatIsA = () => block;
                slot.evaluate = () => '';
                try {
                    results.push(fn.call(slot, searching));
                } catch (err) {
                    return; // this menu needs more than a stand-in
                }
            };
        if (typeof fn !== 'function') {return results; }
        ask(null, true); // "for searching": the fixed entries, if any
        if (ide) {
            ask(ide.currentSprite, false);
            ask(ide.stage, false);
        }
        return results;
    };
    map.optionsCache = new Map();

    map.isOption = function (slot, value) {
        // is the text one of the options the slot's menu offers?
        return typeof value === 'string' && !!slot && !!slot.menu &&
            this.optionsOf(slot).indexOf(value) > -1;
    };

    // Python names of primitives /////////////////////////////////////////

    map.derivedName = function (selector) {
        // a name for a block that is not in the table: the words of its
        // spec, e.g. "set digital pin %n to %b" -> set_digital_pin_to
        var info = this.info(selector),
            words = info ? this.specWords(info.spec)
                .filter(word => word[0] !== '%' && word[0] !== '$')
                .join(' ') : '',
            name = this.identifier(words, true);
        if (!name || name === '_') {
            name = this.identifier(selector, true);
        }
        return this.keywords.has(name) ? name + '_' : name;
    };

    map.pyName = function (selector) {
        return Object.prototype.hasOwnProperty.call(this.names, selector) ?
            this.names[selector] : this.derivedName(selector);
    };

    map.arity = function (selector) {
        // answer {min, max} numbers of arguments of the block's call form;
        // max is Infinity if the last slot is variadic
        var slots = this.slotsOf(selector),
            last = slots[slots.length - 1],
            count = slots.length;
        if (last && last.kind === 'multi') {
            return {
                min: count - 1,
                max: last.max ? count - 1 + last.max : Infinity
            };
        }
        return {min: count, max: count};
    };

    map.calls = function () {
        // answer (and cache) the reverse table:
        //   Python name -> [{selector, type, min, max}]
        // over every primitive that can appear as a call
        var table = new Map();
        if (this.cachedCalls &&
                this.cachedCallsFor === SpriteMorph.prototype.blocks) {
            return this.cachedCalls;
        }
        Object.keys(SpriteMorph.prototype.blocks).forEach(selector => {
            var info = SpriteMorph.prototype.blocks[selector],
                name, arity, list;
            if (info.type === 'hat' || info.type === 'ring' ||
                    this.legacy.has(selector)) {
                return;
            }
            if (this.special.has(selector) && !Object.prototype
                    .hasOwnProperty.call(this.names, selector)) {
                return; // only ever written as Python syntax
            }
            name = this.pyName(selector);
            arity = this.arity(selector);
            list = table.get(name) || [];
            list.push({
                selector: selector,
                type: info.type,
                min: arity.min,
                max: arity.max
            });
            table.set(name, list);
        });
        this.cachedCalls = table;
        this.cachedCallsFor = SpriteMorph.prototype.blocks;
        return table;
    };

    map.selectorFor = function (name, argCount, asStatement) {
        // answer the selector a call `name(...)` with that many arguments
        // stands for, or null. Statement position prefers a command,
        // expression position a reporter.
        var candidates = (this.calls().get(name) || []).filter(each =>
                argCount >= each.min && argCount <= each.max),
            preferred;
        if (!candidates.length) {return null; }
        preferred = candidates.filter(each =>
            (each.type === 'command') === !!asStatement);
        // the visible palette block wins over a legacy twin (two selectors
        // for "answer" and "timer" exist for backwards compatibility)
        return (preferred[0] || candidates[0]).selector;
    };

    map.ambiguities = function () {
        // answer the call signatures that more than one selector claims
        // with the same statement-ness - there should be none (tested)
        var found = [];
        this.calls().forEach((list, name) => {
            list.forEach((a, i) => list.slice(i + 1).forEach(b => {
                var overlap = a.min <= b.max && b.min <= a.max,
                    sameUse = (a.type === 'command') === (b.type === 'command');
                if (overlap && sameUse) {
                    found.push(name + ': ' + a.selector + ' / ' + b.selector);
                }
            }));
        });
        return found;
    };

    // selectors Snap! keeps for old projects next to the block that is in
    // the palette today. They are written like their modern twin, and the
    // parser produces the modern one.
    map.legacy = new Set([
        'reportLastAnswer', // getLastAnswer
        'reportTimer',      // getTimer
        'reportListLength', // reportListAttribute [length]
        'reportStringSize', // reportTextAttribute [length]
        'reportFalse'       // reportBoolean
    ]);

    // identifiers ////////////////////////////////////////////////////////

    map.keywords = new Set([
        'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await',
        'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
        'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
        'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return',
        'try', 'while', 'with', 'yield', 'match', 'case', 'type', '_'
    ]);

    // names generated code relies on: a variable or custom block of the
    // same name must not shadow them
    map.builtins = new Set([
        'abs', 'all', 'any', 'bool', 'chr', 'dict', 'filter', 'float',
        'input', 'int', 'len', 'list', 'map', 'max', 'min', 'my', 'ord',
        'print', 'range', 'round', 'set', 'str', 'sum', 'tuple', 'zip',
        'rgb', 'rgba', 'join', 'product', 'numbers', 'warp', 'wait_until',
        'script', 'when_custom', 'sqrt', 'sin', 'cos', 'tan', 'asin',
        'acos', 'atan', 'ln', 'log10', 'log2', 'exp', 'sign', 'ceiling',
        'floor', 'identity', 'snap'
    ]);

    map.reserved = function () {
        // every identifier user names must stay clear of
        var all;
        if (this.cachedReserved &&
                this.cachedReservedFor === SpriteMorph.prototype.blocks) {
            return this.cachedReserved;
        }
        all = new Set([...this.keywords, ...this.builtins]);
        Object.keys(this.hats).forEach(key => all.add(this.hats[key]));
        this.calls().forEach((list, name) => all.add(name));
        this.cachedReserved = all;
        this.cachedReservedFor = SpriteMorph.prototype.blocks;
        return all;
    };

    map.syntaxNames = function () {
        // the names every piece of generated code may rely on: keywords
        // and the builtins / helpers that special forms are written with
        if (!this.cachedSyntaxNames) {
            this.cachedSyntaxNames = new Set(
                [...this.keywords, ...this.builtins]
            );
        }
        return this.cachedSyntaxNames;
    };

    map.identifier = function (name, raw, avoid) {
        // answer a Python identifier for a Snap! name. Letters of any
        // script are kept; everything else becomes an underscore.
        // Unless `raw`, names in `avoid` (default: everything reserved)
        // get a trailing underscore.
        var id = String(name === null || name === undefined ? '' : name)
            .normalize('NFKC')
            .trim()
            .replace(/[^\p{L}\p{N}_]+/gu, '_')
            .replace(/_{2,}/g, '_')
            .replace(/^_+(?=.)/, match => (raw ? '' : match))
            .replace(/(?<=.)_+$/, '');
        if (raw) {
            id = id.replace(/^_+|_+$/g, '').toLowerCase();
        }
        if (!id) {
            id = '_';
        }
        if (/^\p{N}/u.test(id)) {
            id = '_' + id;
        }
        if (!raw && (avoid || this.reserved()).has(id)) {
            id += '_';
        }
        return id;
    };

    map.snapName = function (identifier, candidates) {
        // the way back: answer the Snap! name an identifier stands for,
        // given the Snap! names that exist where it is used. An existing
        // name whose identifier matches wins; otherwise the identifier
        // itself is the name (minus the underscore that kept it clear of a
        // reserved word).
        var names = Array.from(candidates || []),
            exact = names.find(name => name === identifier),
            stripped;
        if (exact !== undefined) {return exact; }
        exact = names.find(name =>
            this.identifier(name) === identifier ||
                this.identifier(name, false, this.syntaxNames()) ===
                    identifier);
        if (exact !== undefined) {return exact; }
        stripped = identifier.replace(/_$/, '');
        if (stripped !== identifier && this.reserved().has(stripped)) {
            return stripped;
        }
        return identifier;
    };

    map.uniqueIdentifiers = function (names, taken) {
        // answer a Map from each Snap! name to a distinct identifier, in
        // the given order; `taken` (a Set) lists identifiers already used
        var result = new Map(),
            used = new Set(taken || []);
        names.forEach(name => {
            var base = this.identifier(name),
                id = base,
                count = 1;
            if (result.has(name)) {return; }
            while (used.has(id)) {
                count += 1;
                id = base + '_' + count;
            }
            used.add(id);
            result.set(name, id);
        });
        return result;
    };

    // custom blocks //////////////////////////////////////////////////////

    map.definitionWords = function (definition) {
        // the label words of a custom block, without its inputs
        return CustomBlockDefinition.prototype.parseSpec(definition.spec)
            .filter(part => !(part[0] === '%' && part.length > 1) &&
                part[0] !== '$')
            .join(' ');
    };

    map.definitionParts = function (spec) {
        // the parts of a custom block's label in order: [{word} | {input}]
        // where input is the index of the input slot at that place
        var index = -1;
        return CustomBlockDefinition.prototype.parseSpec(spec).map(part => {
            if (part[0] === '%' && part.length > 1) {
                index += 1;
                return {input: index, name: part.slice(1)};
            }
            return {word: part};
        });
    };

    map.blockSpecFor = function (spec, typeOf) {
        // what CustomBlockDefinition.blockSpec() answers for a definition
        // with this label, given the slot type of each input name - the
        // spec its instances are stored under
        return CustomBlockDefinition.prototype.parseSpec(spec).map(part => {
            if (part[0] === '%' && part.length > 1) {
                return typeOf(part.slice(1));
            }
            return part === '$nl' ? '%br' : part;
        }).join(' ').trim();
    };

    map.templateNames = function (top) {
        // the names of the variables a script declares for itself: script
        // variables, loop variables, parameters of rings
        var names = [];
        if (top && top.forAllChildren) {
            top.forAllChildren(morph => {
                var name;
                if (morph instanceof TemplateSlotMorph) {
                    name = morph.contents();
                    if (!names.includes(name)) {names.push(name); }
                }
            });
        }
        return names;
    };

    map.definitionOf = function (block, target) {
        // the definition of a custom block instance. Blocks "for this
        // sprite only" do not hold on to theirs: it is looked up by spec
        // in the sprite that owns the script.
        var owner;
        if (!block || !block.isCustomBlock) {return null; }
        if (block.definition) {return block.definition; }
        owner = target || (block.scriptTarget ? block.scriptTarget(true) :
            null);
        return owner && owner.getMethod ?
            owner.getMethod(block.semanticSpec) || null : null;
    };

    map.definitions = function (ide, sprite) {
        // answer the custom block definitions visible to the sprite (or to
        // the global scope if sprite is null): global ones first
        var stage = ide.stage,
            list = stage.globalBlocks.slice();
        if (sprite && sprite.customBlocks) {
            list = list.concat(sprite.customBlocks);
        }
        return list;
    };

    map.definitionNames = function (ide, sprite) {
        // answer a Map: definition -> Python function name. Deterministic:
        // global blocks are named first (so a global block's name does not
        // depend on which sprite is looked at), then the sprite's own.
        // A sprite-local block whose plain name is taken gets the sprite's
        // name in front.
        var result = new Map(),
            used = new Set(),
            stage = ide.stage,
            pick = (definition, prefix) => {
                var words = this.definitionWords(definition),
                    base = this.identifier(words || 'block'),
                    id = base,
                    count = 1;
                if (base === '_') {base = id = 'block'; }
                if (prefix && used.has(id)) {
                    base = id = this.identifier(prefix + ' ' + words);
                }
                while (used.has(id)) {
                    count += 1;
                    id = base + '_' + count;
                }
                used.add(id);
                result.set(definition, id);
            };
        stage.globalBlocks.forEach(definition => pick(definition));
        if (sprite && sprite.customBlocks) {
            sprite.customBlocks.forEach(definition =>
                pick(definition, sprite.name));
        }
        return result;
    };

    map.isBootstrapped = function (block) {
        // a primitive that the user's project has turned into a custom
        // block ("blocks all the way") is still that primitive to us
        return !!(block.isCustomBlock && block.isGlobal && block.definition &&
            block.definition.isBootstrapped &&
            block.definition.isBootstrapped());
    };

    map.selectorOf = function (block) {
        return this.isBootstrapped(block) ?
            block.definition.selector : block.selector;
    };

    // which sprite a name belongs to /////////////////////////////////////

    map.isSpriteVariable = function (name, sprite) {
        // answer true if the variable is one of the sprite's own ("for this
        // sprite only"), as opposed to a global one
        return !!(sprite && sprite.variables && sprite.variables.vars &&
            Object.prototype.hasOwnProperty.call(sprite.variables.vars, name));
    };
}());
