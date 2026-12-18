// Snap! + Python - the correspondence between blocks and Python names
//
// One table drives three things:
//
//   1. blocks -> Python   (translate/blocks-to-python.js)
//   2. Python -> blocks   (translate/python-to-blocks.js)
//   3. the functions of the Python `snap` module (py/snap.py builds them
//      from this table when the worker starts), so the names a translation
//      produces are, by construction, names that run
//
// Only blocks that are a plain "call" live here. Blocks with a Python
// *syntax* of their own - loops, operators, variables, lists, rings, hats -
// are handled in the translators.
//
// Row format: [python name, Snap! selector, type, slots, options]
//
//   type    'c' command, 'r' reporter, 'p' predicate
//   slots   one character per input slot of the block:
//             v  any value            o  a menu option (constant in [ ])
//             c  a color              L  variadic: all remaining arguments
//   options (all optional)
//             fast: true    a plain synchronous sprite method - Python does
//                           not wait for it (see python/bridge.js)
//             pre: [...]    option values for leading slots that the Python
//                           name already implies (distance_to -> "distance")
//             alias: [...]  other Python names accepted when reading Python
//                           (turtle-style short forms)
//             doc: '...'    one line for help() and the reference table

(function (root) {
    'use strict';

    var rows = [
        // --- motion -------------------------------------------------------
        ['forward', 'forward', 'c', 'v', {fast: true,
            alias: ['fd', 'move'], doc: 'move %n steps'}],
        ['right', 'turn', 'c', 'v', {fast: true,
            alias: ['rt', 'turn_right'], doc: 'turn clockwise %n degrees'}],
        ['left', 'turnLeft', 'c', 'v', {fast: true,
            alias: ['lt', 'turn_left'],
            doc: 'turn counterclockwise %n degrees'}],
        ['setheading', 'setHeading', 'c', 'v', {fast: true,
            alias: ['seth', 'point_in_direction'],
            doc: 'point in direction %n (0 is up, 90 is right)'}],
        ['point_towards', 'doFaceTowards', 'c', 'o',
            {doc: 'point towards "mouse-pointer", "center" or a sprite'}],
        ['goto', 'gotoXY', 'c', 'vv', {fast: true,
            alias: ['setpos', 'setposition', 'go_to_xy'],
            doc: 'go to x: %n y: %n'}],
        ['go_to', 'doGotoObject', 'c', 'o',
            {doc: 'go to "random position", "mouse-pointer", "center" ' +
                'or a sprite'}],
        ['glide', 'doGlide', 'c', 'vvv', {doc: 'glide %n secs to x: %n y: %n'}],
        ['change_x', 'changeXPosition', 'c', 'v',
            {fast: true, doc: 'change x by %n'}],
        ['setx', 'setXPosition', 'c', 'v',
            {fast: true, alias: ['set_x'], doc: 'set x to %n'}],
        ['change_y', 'changeYPosition', 'c', 'v',
            {fast: true, doc: 'change y by %n'}],
        ['sety', 'setYPosition', 'c', 'v',
            {fast: true, alias: ['set_y'], doc: 'set y to %n'}],
        ['bounce_off_edge', 'bounceOffEdge', 'c', '',
            {fast: true, doc: 'if on edge, bounce'}],
        ['position', 'getPosition', 'r', '', {alias: ['pos'],
            doc: 'position as a list [x, y]'}],
        ['x_position', 'xPosition', 'r', '', {alias: ['xcor'],
            doc: 'x position'}],
        ['y_position', 'yPosition', 'r', '', {alias: ['ycor'],
            doc: 'y position'}],
        ['direction', 'direction', 'r', '', {alias: ['heading'],
            doc: 'direction'}],

        // --- looks --------------------------------------------------------
        ['switch_to_costume', 'doSwitchToCostume', 'c', 'v',
            {doc: 'switch to costume (name or number)'}],
        ['next_costume', 'doWearNextCostume', 'c', '', {doc: 'next costume'}],
        ['costume_number', 'getCostumeIdx', 'r', '', {doc: 'costume #'}],
        ['say_for', 'doSayFor', 'c', 'vv', {doc: 'say %s for %n secs'}],
        ['say', 'bubble', 'c', 'v', {fast: true, doc: 'say %s'}],
        ['think_for', 'doThinkFor', 'c', 'vv', {doc: 'think %s for %n secs'}],
        ['think', 'doThink', 'c', 'v', {fast: true, doc: 'think %s'}],
        ['change_effect', 'changeEffect', 'c', 'ov',
            {doc: 'change "ghost", "color", ... effect by %n'}],
        ['set_effect', 'setEffect', 'c', 'ov',
            {doc: 'set "ghost", "color", ... effect to %n'}],
        ['effect', 'getEffect', 'r', 'o', {doc: 'the value of an effect'}],
        ['clear_effects', 'clearEffects', 'c', '',
            {fast: true, doc: 'clear graphic effects'}],
        ['change_size', 'changeScale', 'c', 'v',
            {fast: true, doc: 'change size by %n'}],
        ['set_size', 'setScale', 'c', 'v',
            {fast: true, doc: 'set size to %n %'}],
        ['size', 'getScale', 'r', '', {doc: 'size'}],
        ['show', 'show', 'c', '', {fast: true, alias: ['showturtle', 'st'],
            doc: 'show'}],
        ['hide', 'hide', 'c', '', {fast: true, alias: ['hideturtle', 'ht'],
            doc: 'hide'}],
        ['shown', 'reportShown', 'p', '', {alias: ['isvisible'],
            doc: 'shown?'}],
        ['go_to_layer', 'goToLayer', 'c', 'o',
            {doc: 'go to "front" or "back" layer'}],
        ['go_back', 'goBack', 'c', 'v', {doc: 'go back %n layers'}],

        // --- sound --------------------------------------------------------
        ['play_sound', 'playSound', 'c', 'v', {doc: 'play sound %s'}],
        ['play_sound_until_done', 'doPlaySoundUntilDone', 'c', 'v',
            {doc: 'play sound %s until done'}],
        ['stop_all_sounds', 'doStopAllSounds', 'c', '',
            {doc: 'stop all sounds'}],
        ['rest', 'doRest', 'c', 'v', {doc: 'rest for %n beats'}],
        ['play_note', 'doPlayNote', 'c', 'vv',
            {doc: 'play note %n for %n beats'}],
        ['set_instrument', 'doSetInstrument', 'c', 'v',
            {doc: 'set instrument to %n'}],
        ['change_tempo', 'doChangeTempo', 'c', 'v',
            {doc: 'change tempo by %n'}],
        ['set_tempo', 'doSetTempo', 'c', 'v', {doc: 'set tempo to %n bpm'}],
        ['tempo', 'getTempo', 'r', '', {doc: 'tempo'}],
        ['change_volume', 'changeVolume', 'c', 'v',
            {doc: 'change volume by %n'}],
        ['set_volume', 'setVolume', 'c', 'v', {doc: 'set volume to %n %'}],
        ['volume', 'getVolume', 'r', '', {doc: 'volume'}],
        ['play_frequency', 'playFreq', 'c', 'v',
            {doc: 'play frequency %n Hz'}],
        ['stop_frequency', 'stopFreq', 'c', '', {doc: 'stop frequency'}],

        // --- pen ----------------------------------------------------------
        ['clear', 'clear', 'c', '', {fast: true, doc: 'clear'}],
        ['pendown', 'down', 'c', '', {fast: true,
            alias: ['pd', 'down', 'pen_down'], doc: 'pen down'}],
        ['penup', 'up', 'c', '', {fast: true,
            alias: ['pu', 'up', 'pen_up'], doc: 'pen up'}],
        ['is_pen_down', 'getPenDown', 'p', '', {alias: ['isdown'],
            doc: 'pen down?'}],
        ['pencolor', 'setColor', 'c', 'c', {fast: true,
            alias: ['set_pen_color'],
            doc: 'set pen color to "red", "#ff0000" or (255, 0, 0)'}],
        ['set_pen', 'setPenColorDimension', 'c', 'ov',
            {doc: 'set pen "hue", "saturation", "brightness" or ' +
                '"transparency" to %n'}],
        ['change_pen', 'changePenColorDimension', 'c', 'ov',
            {doc: 'change pen "hue", ... by %n'}],
        ['pen', 'getPenAttribute', 'r', 'o',
            {doc: 'pen "size", "hue", "saturation", ...'}],
        ['set_background_color', 'setBackgroundColor', 'c', 'c',
            {doc: 'set background color'}],
        ['change_pen_size', 'changeSize', 'c', 'v',
            {fast: true, doc: 'change pen size by %n'}],
        ['pensize', 'setSize', 'c', 'v', {fast: true,
            alias: ['width', 'set_pen_size'], doc: 'set pen size to %n'}],
        ['stamp', 'doStamp', 'c', '', {fast: true, doc: 'stamp'}],
        ['fill', 'floodFill', 'c', '', {doc: 'fill'}],
        ['write', 'write', 'c', 'vv', {doc: 'write %s size %n'}],

        // --- control ------------------------------------------------------
        ['stop', 'doStopThis', 'c', 'o',
            {doc: 'stop "all", "this script", "this block", ...'}],
        ['create_clone', 'createClone', 'c', 'o',
            {doc: 'create a clone of "myself" or a sprite'}],
        ['delete_this_clone', 'removeClone', 'c', '',
            {doc: 'delete this clone'}],

        // --- sensing ------------------------------------------------------
        ['touching', 'reportTouchingObject', 'p', 'o',
            {doc: 'touching "mouse-pointer", "edge" or a sprite?'}],
        ['touching_color', 'reportTouchingColor', 'p', 'c',
            {doc: 'touching a color?'}],
        ['ask', 'doAsk', 'c', 'v',
            {doc: 'ask %s and wait; returns the answer'}],
        ['answer', 'getLastAnswer', 'r', '', {doc: 'answer'}],
        ['mouse_x', 'reportMouseX', 'r', '', {doc: 'mouse x'}],
        ['mouse_y', 'reportMouseY', 'r', '', {doc: 'mouse y'}],
        ['mouse_down', 'reportMouseDown', 'p', '', {doc: 'mouse down?'}],
        ['key_pressed', 'reportKeyPressed', 'p', 'o',
            {doc: 'key "space", "a", ... pressed?'}],
        ['distance_to', 'reportRelationTo', 'r', 'o', {pre: ['distance'],
            alias: ['distance'], doc: 'distance to "mouse-pointer" or sprite'}],
        ['direction_to', 'reportRelationTo', 'r', 'o', {pre: ['direction'],
            alias: ['towards'], doc: 'direction to "mouse-pointer" or sprite'}],
        ['reset_timer', 'doResetTimer', 'c', '', {doc: 'reset timer'}],
        ['timer', 'getTimer', 'r', '', {doc: 'timer'}],
        ['attribute_of', 'reportAttributeOf', 'r', 'ov',
            {doc: '"x position", "costume #", ... of a sprite'}],
        ['current', 'reportDate', 'r', 'o',
            {doc: 'current "year", "month", "date", "hour", ...'}],
        ['my', 'reportGet', 'r', 'o', {doc: 'my "name", "clones", ...'}],
        ['url', 'reportURL', 'r', 'v', {doc: 'fetch the text at a URL'}],

        // --- variables ------------------------------------------------------
        ['show_variable', 'doShowVar', 'c', 'v', {doc: 'show variable %s'}],
        ['hide_variable', 'doHideVar', 'c', 'v', {doc: 'hide variable %s'}]
    ];

    var bySelector = new Map(),
        byName = new Map(),
        entries = rows.map(row => {
            var options = row[4] || {},
                entry = {
                    py: row[0],
                    selector: row[1],
                    type: row[2],
                    slots: row[3],
                    fast: !!options.fast,
                    pre: options.pre || [],
                    alias: options.alias || [],
                    doc: options.doc || ''
                };
            return entry;
        });

    entries.forEach(entry => {
        var key = entry.selector + '|' + entry.pre.join('|');
        bySelector.set(key, entry);
        byName.set(entry.py, entry);
    });
    // aliases never override a primary name
    entries.forEach(entry => entry.alias.forEach(name => {
        if (!byName.has(name)) {byName.set(name, entry); }
    }));

    // Python functions that correspond to hat blocks (used as decorators)
    var hats = [
        // [decorator, selector, takes an argument?]
        ['when_flag_clicked', 'receiveGo', false],
        ['when_key_pressed', 'receiveKey', true],
        ['when_clicked', 'receiveInteraction', false], // option "clicked"
        ['when_i_am', 'receiveInteraction', true],
        ['when_i_receive', 'receiveMessage', true],
        ['when', 'receiveCondition', true], // @when(lambda: condition)
        ['when_i_start_as_a_clone', 'receiveOnClone', false]
    ];

    // reportMonadic options <-> Python expressions with a hole
    var monadic = {
        abs: 'abs(@)',
        neg: '-@',
        ceiling: 'math.ceil(@)',
        floor: 'math.floor(@)',
        sqrt: 'math.sqrt(@)',
        sin: 'math.sin(math.radians(@))',
        cos: 'math.cos(math.radians(@))',
        tan: 'math.tan(math.radians(@))',
        asin: 'math.degrees(math.asin(@))',
        acos: 'math.degrees(math.acos(@))',
        atan: 'math.degrees(math.atan(@))',
        ln: 'math.log(@)',
        log: 'math.log10(@)',
        lg: 'math.log2(@)',
        'e^': 'math.exp(@)'
    };

    // names that Python programs get from `from snap import *` in addition
    // to the table: implemented natively in py/snap.py
    var natives = [
        'wait', 'wait_until', 'warp', 'join', 'broadcast',
        'broadcast_and_wait', 'launch', 'block', 'color', 'sprite', 'stage',
        'pick_random'
    ];

    var mapping = {
        entries: entries,
        hats: hats,
        monadic: monadic,
        natives: natives,

        forSelector: function (selector, firstOptions) {
            // firstOptions: values of the leading option slots, to tell
            // "distance to" from "direction to"
            var options = firstOptions || [],
                i, entry;
            for (i = options.length; i >= 0; i -= 1) {
                entry = bySelector.get(
                    selector + '|' + options.slice(0, i).join('|')
                );
                if (entry && entry.pre.length === i) {return entry; }
            }
            return null;
        },

        forName: function (name) {
            return byName.get(name) || null;
        },

        hatForDecorator: function (name) {
            return hats.find(hat => hat[0] === name) || null;
        },

        // what the worker needs to define the `snap` module
        api: function () {
            return entries.map(entry => ({
                py: entry.py,
                selector: entry.selector,
                type: entry.type,
                slots: entry.slots,
                fast: entry.fast,
                pre: entry.pre,
                alias: entry.alias,
                doc: entry.doc
            }));
        },

        // every name `from snap import *` provides
        names: function () {
            var names = new Set(natives);
            entries.forEach(entry => {
                names.add(entry.py);
                entry.alias.forEach(alias => names.add(alias));
            });
            hats.forEach(hat => names.add(hat[0]));
            return names;
        }
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = mapping;
    } else {
        (root.SnapPython = root.SnapPython || {}).mapping = mapping;
    }
}(typeof window !== 'undefined' ? window : globalThis));
