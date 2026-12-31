/*

    bridge.js

    Python <-> Snap!: values, primitives, events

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
    values      numbers, text and booleans cross as they are. A Python list
                becomes a Snap! List and vice versa (copies). A Python
                function becomes something Snap! can call as a ring, a Snap!
                ring something Python can call. Sprites are Sprite objects
                in Python. Everything else is passed through untouched.

    primitives  call(selector, ...args) runs the primitive behind a block
                for the current sprite, one of three ways:
                  method   it is a plain method of the sprite / stage
                  process  it is a synchronous primitive of Process: called
                           on a stand-in Process object
                  block    anything else (timed blocks, blocks that evaluate
                           rings, sound, ask ...): a block is built and run
                           as a real Snap! process. If that takes more than
                           one step, the Python thread waits for it.
                So every block can be called, and the common ones cost about
                a microsecond.

    events      while a Python program is live, Snap!'s key, click, message
                and clone events start the matching Python handlers, and
                Snap!'s own hat blocks keep quiet so nothing happens twice.

    questions   input() in Python is Snap!'s "ask": the question is asked
                on the stage by Snap!'s own prompter, for either engine
                (DECISIONS.md, D16). Added here: the answer field has a
                name for assistive technology - the one the fork's own
                stage-accessibility.js gives it, where that is loaded -,
                question and answer are written to the pane's console,
                and whoever was typing in the pane is taken back there.

    variables   Python's and Snap!'s are two sets, and nothing here keeps
                them equal (docs/python/DECISIONS.md, D15). What crosses,
                crosses because the program says so: snap_variables[...]
                in Python reads and writes Snap!'s variables; a watcher
                that Python asks for (show_variable) shows a Python
                variable on the stage.

    prerequisites:
    --------------
    needs scheduler.js, blockmap.js, threads.js, objects.js, lists.js

*/

/*global SnapPython, Process, Context, SpriteMorph, StageMorph, IDE_Morph,
List, Color, VariableFrame, MultiArgMorph, WatcherMorph, StagePrompterMorph,
StagePickerMorph, CodePane, Point, ImageData, newCanvas, localize,
isSnapObject, isNil*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var scheduler = SnapPython.scheduler,
        map = SnapPython.blockmap,
        bridge;

    if (SnapPython.bridge) {return; } // loaded twice

    bridge = SnapPython.bridge = {
        PENDING: '\u0000snap:pending',
        isLive: false,          // a Python program is running / listening
        isBroadcasting: false,  // we are sending a message ourselves
        kinds: new Map(),       // selector -> 'method' | 'process' | 'block'
        processes: new WeakMap() // receiver -> stand-in Process
    };

    // Process primitives that return without yielding or evaluating rings
    // although their name does not start with "report" / "get"
    bridge.syncCommands = new Set([
        'doSwitchToCostume', 'doResetTimer', 'doSetGlobalFlag',
        'doSetInstrument', 'doChangeTempo', 'doSetTempo', 'doStopAllSounds',
        'doSetVideoTransparency', 'createClone', 'doPasteOn', 'doCutFrom',
        'doDrawOn', 'doScreenshot', 'doFaceTowards', 'doGotoObject',
        'changePenColorDimension', 'setPenColorDimension',
        'setBackgroundColor', 'setBackgroundColorDimension',
        'changeBackgroundColorDimension', 'doShowTable', 'log', 'alert'
    ]);

    // ... and reporters that do need the real evaluator
    bridge.asyncReporters = new Set([
        'reportURL', 'reportAskFor', 'reportCallCC', 'reportMap',
        'reportKeep', 'reportFindFirst', 'reportCombine', 'reportAtomicMap',
        'reportAtomicKeep', 'reportAtomicFindFirst', 'reportAtomicCombine',
        'reportPoll', 'reportPipe', 'reportHyperZip', 'reportNewProcess',
        'reportIfElse', 'reportVariadicAnd', 'reportVariadicOr',
        'reportApplyExtension', 'reportEnvironment', 'reportCompiled',
        'reportJSFunction', 'evaluate'
    ]);

    // values /////////////////////////////////////////////////////////////

    bridge.isPyProxy = function (value) {
        var ffi = scheduler.pyodide && scheduler.pyodide.ffi;
        return !!(ffi && ffi.PyProxy && value instanceof ffi.PyProxy);
    };

    bridge.toSnap = function (value) {
        // a value coming from Python -> what Snap! works with
        var items, morph;
        if (value === undefined || value === null) {
            return '';
        }
        if (typeof value === 'bigint') {
            return Number(value);
        }
        if (!this.isPyProxy(value)) {
            return value; // numbers, text, booleans, Snap! objects
        }
        switch (value.type) {
        case 'list':
        case 'tuple':
        case 'range':
        case 'set':
        case 'frozenset':
            items = Array.from(value.toJs({depth: 1, create_pyproxies: true}));
            return new List(items.map(item => {
                var converted = this.toSnap(item);
                if (this.isPyProxy(item) && converted !== item &&
                        typeof converted !== 'function') {
                    item.destroy();
                }
                return converted;
            }));
        case 'Sprite':
            morph = value._morph;
            return morph;
        default:
            if (typeof value === 'function') {
                return this.functionFor(value);
            }
            // An iterator - what zip(), enumerate(), map() or a
            // generator answer - and the keys, values and items of a
            // dictionary: Snap! has lists, and what crosses is a value.
            // (What a block answers has become a list in Python
            // already, see _snaprt._crossing; this is for the ones that
            // come as the input of a block.)
            items = scheduler.python.list_of(value);
            if (items) {
                try {
                    return this.toSnap(items);
                } finally {
                    items.destroy();
                }
            }
            return value.copy(); // opaque to Snap!, alive as long as kept
        }
    };

    bridge.functionFor = function (pyFunction) {
        // a Python callable as something Snap! can CALL / RUN: Snap! invokes
        // JavaScript functions with the inputs followed by the process, and
        // `this` bound to the sprite the block is evaluated for
        var fn = pyFunction.copy(),
            myself = this;
        function ring() {
            var args = Array.prototype.slice.call(arguments),
                asWritten,
                result;
            if (args.length && args[args.length - 1] instanceof Process) {
                args.pop();
            }
            // (called by a script of Snap!'s, not from within Python: what
            // was typed into a slot is a number if it reads like one)
            asWritten = !scheduler.current;
            scheduler.override.push(isSnapObject(this) ? this :
                scheduler.receiver());
            try {
                result = scheduler.python.call_sync(
                    fn,
                    ...args.map(each => myself.toPython(each, asWritten))
                );
            } finally {
                scheduler.override.pop();
            }
            return myself.toSnap(result);
        }
        ring.pythonFunction = fn;
        return ring;
    };

    bridge.isPlain = function (list, depth) {
        // only numbers, text, booleans and lists of those, all the way down?
        var items = list.itemsArray(),
            i, item;
        if ((depth || 0) > 50) {return false; }
        for (i = 0; i < items.length; i += 1) {
            item = items[i];
            if (item instanceof List) {
                if (!this.isPlain(item, (depth || 0) + 1)) {return false; }
            } else if (item !== null && typeof item === 'object') {
                return false;
            } else if (typeof item === 'function') {
                return false;
            }
        }
        return true;
    };

    bridge.asWritten = function (value) {
        // Snap! does not tell the text 3 from the number 3 - whatever is
        // typed into a slot is a text. Python does. Where values are
        // handed to Python code by a block, a text that reads as a number
        // is the number: what the code pane shows as  n = 3  is 3.
        var literal;
        if (typeof value !== 'string') {return value; }
        literal = SnapPython.generatorTools.numberLiteral(value);
        return literal === null ? value : Number(literal);
    };

    bridge.toArray = function (list, asWritten) {
        return list.itemsArray().map(item =>
            (item instanceof List ? this.toArray(item, asWritten) :
                    (isNil(item) ? '' :
                            (asWritten ? this.asWritten(item) : item))));
    };

    bridge.toPython = function (value, asWritten) {
        // a Snap! value -> what Python works with. `asWritten`: see above
        var pyodide = scheduler.pyodide;
        if (isNil(value)) {
            return undefined; // None
        }
        if (typeof value !== 'object' && typeof value !== 'function') {
            return asWritten ? this.asWritten(value) : value;
        }
        if (value instanceof List) {
            if (this.isPlain(value)) {
                return pyodide.toPy(this.toArray(value, asWritten));
            }
            return scheduler.python.make_list(
                value.itemsArray().map(item => this.toPython(item, asWritten))
            );
        }
        if (value instanceof Array) {
            return value.length ? value[0] : ''; // an option: its name
        }
        if (isSnapObject(value)) {
            return scheduler.snap.Sprite(value);
        }
        if (value instanceof Context) {
            return scheduler.python.wrap_ring(value);
        }
        if (typeof value === 'function' && value.pythonFunction) {
            // a Python function coming home (as a copy, see below)
            return this.isPyProxy(value.pythonFunction) ?
                value.pythonFunction.copy() : value.pythonFunction;
        }
        if (this.isPyProxy(value)) {
            // a Python object that Snap! was keeping (in a variable, a
            // list): hand out a copy of the proxy - Pyodide destroys a
            // proxy that a JavaScript function returns to Python
            return value.copy();
        }
        return value; // colours, costumes, sounds ...: as they are
    };

    bridge.callRing = function (context, args) {
        // Python calls a Snap! ring: run it to completion, right now
        var receiver = scheduler.receiver(),
            result = window.invoke(
                context,
                new List(Array.from(args).map(each => this.toSnap(each))),
                receiver,
                5000,
                'a Snap! ring called from Python took too long'
            );
        return this.toPython(result);
    };

    // primitives /////////////////////////////////////////////////////////

    bridge.kindOf = function (selector, receiver) {
        var kind = this.kinds.get(selector);
        if (kind) {
            return kind === 'method' && typeof receiver[selector] !==
                'function' ? 'block' : kind;
        }
        if (typeof Process.prototype[selector] === 'function') {
            kind = !this.asyncReporters.has(selector) &&
                (/^(report|get)/.test(selector) ||
                    this.syncCommands.has(selector)) ? 'process' : 'block';
        } else if (typeof SpriteMorph.prototype[selector] === 'function' ||
                typeof StageMorph.prototype[selector] === 'function') {
            kind = 'method';
        } else {
            kind = 'block';
        }
        this.kinds.set(selector, kind);
        return kind === 'method' && typeof receiver[selector] !== 'function' ?
            'block' : kind;
    };

    bridge.pack = function (selector, args) {
        // shape Python's flat arguments the way the primitive expects them:
        // an option of a slot's menu ("mouse-pointer") is an option, not a
        // text, and the inputs of a variadic slot come as one List
        var slots = this.slotsCache.get(selector),
            last,
            shaped;
        if (!slots) {
            slots = map.slotsOf(selector);
            this.slotsCache.set(selector, slots);
        }
        shaped = args.map((arg, i) => {
            var slot = slots[Math.min(i, slots.length - 1)];
            if (typeof arg === 'string' && slot) {
                if (slot.kind === 'multi' && typeof slot.slots === 'string') {
                    slot = map.slot(slot.slots);
                } else if (slot.kind === 'multi' &&
                        slot.slots instanceof Array) {
                    slot = map.slot(slot.slots[
                        (i - (slots.length - 1)) % slot.slots.length
                    ]);
                }
                if (map.isOption(slot, arg)) {
                    return [arg];
                }
            }
            return arg;
        });
        last = slots.length - 1;
        if (last >= 0 && slots[last].kind === 'multi') {
            return shaped.slice(0, last).concat(
                [new List(shaped.slice(last))]
            );
        }
        return shaped;
    };
    bridge.slotsCache = new Map();

    bridge.processFor = function (receiver) {
        // a stand-in Process: primitives that neither yield nor evaluate
        // rings only need `this` to know the sprite and its variables
        var proc = this.processes.get(receiver);
        if (!proc) {
            proc = new Process(null, receiver);
            proc.receiver = receiver;
            proc.homeContext = new Context(null, null, null, receiver);
            proc.homeContext.variables.parentFrame = receiver.variables;
            proc.context = new Context(null, null, proc.homeContext, receiver);
            proc.isPythonBridge = true;
            proc.pushContext = function () {
                throw new bridge.NeedsProcess();
            };
            this.processes.set(receiver, proc);
        }
        proc.readyToTerminate = false;
        proc.context.inputs = [];
        proc.context.accumulator = null;
        return proc;
    };

    bridge.NeedsProcess = function () {
        this.message = 'needs a real process';
    };

    bridge.call = function (selector) {
        // run the primitive behind a block for the current sprite.
        // Answers its value, or PENDING if Python has to wait for it.
        var receiver = scheduler.receiver(),
            raw = Array.prototype.slice.call(arguments, 1),
            args,
            kind,
            proc;
        if (!receiver) {
            throw new Error('there is no sprite to do this');
        }
        args = this.pack(selector, raw.map(each => this.toSnap(each)));
        kind = this.kindOf(selector, receiver);
        if (kind === 'method') {
            return this.toPython(receiver[selector].apply(receiver, args));
        }
        if (kind === 'process') {
            proc = this.processFor(receiver);
            try {
                return this.toPython(proc[selector].apply(proc, args));
            } catch (err) {
                if (!(err instanceof this.NeedsProcess)) {
                    throw err;
                }
                this.kinds.set(selector, 'block'); // remembered
            }
        }
        return this.viaProcess(selector, args, receiver);
    };

    bridge.viaProcess = function (selector, args, receiver) {
        // build the block, bind the arguments to variables, run it as a
        // real Snap! process
        var block = SpriteMorph.prototype.blockForSelector(selector, false),
            frame = new VariableFrame(),
            stage = receiver.parentThatIsA(StageMorph) ||
                (SnapPython.ide && SnapPython.ide.stage),
            state = {done: false},
            proc,
            promise;

        if (!block) {
            throw new Error('unknown block: ' + selector);
        }
        if (!stage) {
            throw new Error('the sprite is not on a stage');
        }
        block.inputs().forEach((input, i) => {
            var name = '__python_arg_' + i;
            if (i >= args.length) {return; }
            frame.addVar(name, args[i]);
            if (input instanceof MultiArgMorph || input.setContents ||
                    input.nestedBlock) {
                block.replaceInput(
                    input,
                    SpriteMorph.prototype.variableBlock(name)
                );
            }
        });
        block.fixLayout = block.fixLayout || function () {return; };

        promise = new Promise((resolve, reject) => {
            state.resolve = resolve;
            state.reject = reject;
        });
        proc = stage.threads.startProcess(
            block,
            receiver,
            false, // thread safe
            false, // export result
            result => { // on complete
                state.done = true;
                state.resolve(this.toPython(result));
            },
            false, // is clicked
            false, // right away - we step it ourselves, below
            false, // atomic
            frame,
            true   // no halo
        );
        proc.isPythonBridge = true;
        proc.handleError = function (error) {
            state.error = error;
            this.stop();
            this.errorFlag = false;
        };
        proc.runStep();
        if (!proc.isRunning()) {
            // done in one step: no need to wait for Snap!'s scheduler
            stage.threads.processes = stage.threads.processes.filter(each =>
                each !== proc);
            proc.onComplete = null;
            if (state.error) {
                throw state.error instanceof Error ? state.error :
                    new Error(String(state.error));
            }
            return this.toPython(proc.homeContext.inputs[0]);
        }
        // it takes time: Python suspends until the process is done
        proc.handleError = function (error) {
            this.stop();
            this.errorFlag = false;
            state.done = true;
            state.reject(error instanceof Error ? error :
                new Error(String(error)));
        };
        this.watch(proc, state);
        scheduler.setPending(promise);
        return this.PENDING;
    };

    bridge.watch = function (proc, state) {
        // a process stopped from outside (the stop sign) never calls back
        var thread = scheduler.current;
        if (thread) {
            thread.process = proc;
        }
        state.poll = () => {
            if (state.done) {return; }
            if (!proc.isRunning() || proc.isDead) {
                state.done = true;
                state.resolve(undefined);
            }
        };
        this.watched.push(state);
    };
    bridge.watched = [];

    scheduler.on('frame', () => {
        if (bridge.watched.length) {
            bridge.watched = bridge.watched.filter(state => {
                state.poll();
                return !state.done;
            });
        }
    });

    bridge.stopProcesses = function () {
        // end the Snap! processes Python threads are waiting for
        var ide = SnapPython.ide;
        if (!ide || !ide.stage) {return; }
        ide.stage.threads.processes.forEach(proc => {
            if (proc.isPythonBridge) {
                proc.stop();
            }
        });
    };

    // what Python calls (host.*) /////////////////////////////////////////

    Object.assign(scheduler, {
        call: function () {
            return bridge.call.apply(bridge, arguments);
        },

        callRing: function (context, args) {
            return bridge.callRing(context, args);
        },

        color: function (r, g, b, a) {
            return new Color(+r || 0, +g || 0, +b || 0, a === undefined ? 1 : +a);
        },

        findSprite: function (name) {
            var ide = SnapPython.ide,
                me = scheduler.receiver();
            if (name === 'myself' || name === '') {return me; }
            if (name === ide.stage.name || name === 'Stage') {
                return ide.stage;
            }
            // (undefined, not null: Python sees null as `jsnull`, not None)
            return ide.sprites.asArray().find(each => each.name === name);
        },

        spriteName: function (morph) {
            return morph.name || morph.cloneOriginName || '';
        },

        sameObject: function (a, b) {
            return a === b;
        },

        ask: function (prompt) {
            // Python's input(): the question is asked on the stage - by
            // the primitive that the "input" block of the library calls,
            // in a real Snap! process of the current sprite, for it has to
            // wait. Answers the answer, or PENDING.
            var receiver = scheduler.receiver();
            if (!receiver) {
                throw new Error('there is no sprite to ask');
            }
            SnapPython.runtime.flush(); // what was printed so far, first
            prompt = bridge.toSnap(prompt); // (a list: a menu of answers)
            return bridge.viaProcess(
                'reportApplyExtension',
                ['py_input(prompt)', new List([
                    prompt instanceof List ? prompt : String(prompt)
                ])],
                receiver
            );
        },

        // Snap!'s variables, by their Snap! names, as the current sprite
        // sees them - for Python's snap_variables, the explicit bridge
        getVariable: function (name) {
            var vars = scheduler.receiver().variables;
            if (!vars.silentFind(name)) {
                return bridge.MISSING;
            }
            return bridge.toPython(vars.getVar(name));
        },

        setVariable: function (name, value) {
            var ide = SnapPython.ide,
                vars = scheduler.receiver().variables;
            if (vars.silentFind(name)) {
                vars.setVar(name, bridge.toSnap(value));
                return;
            }
            // a new name: a global variable, as "Make a variable" makes
            ide.globalVariables.addVar(name, bridge.toSnap(value));
            ide.flushBlocksCache('variables');
            ide.refreshPalette();
        },

        variableNames: function () {
            var vars = scheduler.receiver().variables,
                found = [],
                frame = vars;
            while (frame) {
                Object.keys(frame.vars).forEach(name => {
                    if (!frame.vars[name].isHidden && !found.includes(name)) {
                        found.push(name);
                    }
                });
                frame = frame.parentFrame;
            }
            return found;
        },

        isSnapVariable: function (id) {
            // is there a variable of Snap!'s that the text calls by this
            // name? (For the hint a NameError gets, see _snaprt.py.)
            return scheduler.variableNames().some(name =>
                map.identifier(String(name)) === id);
        },

        // Python's own state per sprite (my.x): which sprite is it
        receiverKey: function () {
            return bridge.keyOf(scheduler.receiver());
        },

        receiverName: function () {
            var receiver = scheduler.receiver();
            return receiver ? receiver.name || receiver.cloneOriginName || '' :
                '';
        },

        identifier: function (name) {
            return map.identifier(String(name));
        },

        showWatcher: function (label) {
            bridge.showWatcher(String(label));
        },

        hideWatcher: function (label) {
            bridge.hideWatcher(String(label));
        },

        removeClone: function () {
            var receiver = scheduler.receiver();
            if (receiver && receiver.isTemporary && receiver.removeClone) {
                receiver.removeClone();
                return true;
            }
            return false;
        },

        broadcast: function (message, to, data, wait) {
            return bridge.broadcast(message, to, data, wait);
        },

        receiversFor: function (owner, target, only, kind) {
            return bridge.receiversFor(owner, target, only, kind);
        },

        stageExtent: function () {
            // for a picture that is to fill the stage (Matplotlib, see
            // py/snap_backend.py): its width and height in steps, and
            // how many pixels its pen trails keep for a step - more than
            // one on a dense ("retina") screen
            var stage = SnapPython.ide.stage,
                context = stage.penTrails().getContext('2d'),
                ratio = context.getTransform ? context.getTransform().a : 1;
            return [
                stage.dimensions.x,
                stage.dimensions.y,
                ratio >= 1 && Number.isFinite(ratio) ? ratio : 1
            ];
        },

        pasteImage: function (bytes, width, height, ratio) {
            // paint a picture (RGBA bytes, row by row; `ratio` pixels
            // for a step) onto the middle of the stage's pen trails:
            // "clear" wipes it off, the sprites are in front of it
            var stage = SnapPython.ide.stage,
                picture = newCanvas(new Point(width, height), true),
                scale = +ratio || 1,
                w = width / scale,
                h = height / scale;
            picture.getContext('2d').putImageData(
                new ImageData(
                    new Uint8ClampedArray(
                        bytes.buffer,
                        bytes.byteOffset,
                        width * height * 4
                    ),
                    width,
                    height
                ),
                0,
                0
            );
            stage.penTrails().getContext('2d').drawImage(
                picture,
                (stage.dimensions.x - w) / 2,
                (stage.dimensions.y - h) / 2,
                w,
                h
            );
            stage.cachedPenTrailsMorph = null;
            stage.changed();
        }
    });

    // events /////////////////////////////////////////////////////////////

    bridge.receiversFor = function (owner, target, only, kind) {
        // the sprites a handler registered by `owner` runs for: the sprite
        // itself and its clones - or just `target` if the event belongs to
        // one sprite (a click, a clone starting)
        var stage = SnapPython.ide.stage,
            isMine = sprite => sprite === owner ||
                (sprite.isTemporary && owner &&
                    sprite.cloneOriginName === owner.name),
            all;
        if (target) {
            return isMine(target) ? [target] : [];
        }
        if (kind === 'flag') {
            return [owner]; // clones are gone when the flag is clicked
        }
        all = stage.children.concat(stage).filter(each =>
            isSnapObject(each) && isMine(each));
        if (only) {
            all = all.filter(each => only.includes(each));
        }
        return all.length ? all : (only ? [] : [owner]);
    };

    bridge.fire = function (kind, key, target, data, only) {
        // start the Python handlers for something that happened in Snap!
        var started;
        if (!this.isLive || !scheduler.snap) {return []; }
        started = scheduler.snap._fire(kind, key, target, data, only);
        return started && started.toJs ? Array.from(started.toJs()) : [];
    };

    bridge.broadcast = function (message, to, data, wait) {
        // broadcast from Python: Python handlers directly (with the data),
        // and Snap!'s own machinery for everybody else who listens
        var ide = SnapPython.ide,
            stage = ide.stage,
            msg = this.toSnap(message),
            payload = isNil(data) ? '' : this.toSnap(data),
            target = isNil(to) || to === '' ? 'all' : this.toSnap(to),
            only = null,
            ids,
            proc,
            procs = [];

        if (target !== 'all') {
            only = (target instanceof List ? target.itemsArray() : [target])
                .map(each => (isSnapObject(each) ? each :
                    scheduler.findSprite(String(each))))
                .filter(each => !!each);
        }
        ids = this.fire('message', msg, null, payload, only);
        // Snap!'s side: message listeners, and hat blocks if they are not
        // muted (sprites that have no Python counterpart)
        this.isBroadcasting = true;
        try {
            proc = this.processFor(scheduler.receiver() || stage);
            proc.canBroadcast = true;
            procs = proc.doBroadcast(
                msg,
                new List(target === 'all' && payload === '' ? [] :
                    [target === 'all' ? ['all'] : target, payload])
            ) || [];
        } finally {
            this.isBroadcasting = false;
        }
        if (!wait) {return null; }
        return Promise.all([
            scheduler.finishedPromise(ids),
            new Promise(resolve => {
                var state = {
                    done: false,
                    poll: () => {
                        if (!procs.some(each => each.isRunning())) {
                            state.done = true;
                            resolve();
                        }
                    }
                };
                state.poll();
                if (!state.done) {bridge.watched.push(state); }
            })
        ]);
    };

    bridge.goLive = function (isLive) {
        // a Python program starts / stops listening to Snap!'s events
        var stage = SnapPython.ide && SnapPython.ide.stage,
            list;
        this.isLive = !!isLive;
        if (!stage) {return; }
        list = stage.messageCallbacks[''] || [];
        list = list.filter(each => each !== this.messageListener);
        if (isLive) {
            list.push(this.messageListener);
        }
        stage.messageCallbacks[''] = list;
    };

    bridge.messageListener = function (message) {
        // a message broadcast by blocks (or through the API)
        if (!bridge.isBroadcasting) {
            bridge.fire('message', message, null, '');
        }
    };

    bridge.mutes = function (sprite) {
        // while a Python program is live it handles the events; the hat
        // blocks say the same thing and must not say it a second time
        return this.isLive && isSnapObject(sprite);
    };

    function wrap(proto, name, replacement) {
        var original = proto[name];
        if (!original || original.snapPythonWrapped) {return; }
        proto[name] = replacement(original);
        proto[name].snapPythonWrapped = true;
    }

    [SpriteMorph.prototype, StageMorph.prototype].forEach(proto => {
        ['allHatBlocksFor', 'allHatBlocksForKey',
            'allHatBlocksForInteraction', 'allGenericHatBlocks'
        ].forEach(name => wrap(proto, name, original => function () {
            if (bridge.mutes(this)) {
                return [];
            }
            return original.apply(this, arguments);
        }));

        wrap(proto, 'receiveUserInteraction', original => function (
            interaction
        ) {
            var result = original.apply(this, arguments);
            if (bridge.isLive && interaction !== 'stopped') {
                bridge.fire('interaction', interaction, this);
            }
            return result;
        });
    });

    wrap(StageMorph.prototype, 'fireKeyEvent', original => function (key) {
        var result = original.apply(this, arguments);
        if (bridge.isLive) {
            bridge.fire('key', String(key).toLowerCase());
        }
        return result;
    });

    wrap(SpriteMorph.prototype, 'createClone', original => function () {
        // (clonify, below, has to know whose clone it is making)
        var before = bridge.cloningFrom;
        bridge.cloningFrom = this;
        try {
            return original.apply(this, arguments);
        } finally {
            bridge.cloningFrom = before;
        }
    });

    wrap(SpriteMorph.prototype, 'clonify', original => function () {
        var result = original.apply(this, arguments);
        if (bridge.cloningFrom && scheduler.python) {
            // a clone starts with what its parent has - in Snap! (its
            // variables) and in Python (its attributes, my.x)
            scheduler.python.copy_store(
                bridge.keyOf(bridge.cloningFrom),
                bridge.keyOf(this)
            );
        }
        if (bridge.isLive) {
            bridge.fire('clone', null, this);
        }
        return result;
    });

    // the stop sign stops Python, too
    wrap(IDE_Morph.prototype, 'stopAllScripts', original => function () {
        if (SnapPython.ide === this && SnapPython.runtime &&
                SnapPython.runtime.isActive()) {
            SnapPython.runtime.stop();
        }
        return original.apply(this, arguments);
    });

    // questions //////////////////////////////////////////////////////////

    // "ask" and Python's input() are one thing: Snap!'s prompter on the
    // stage. Process.prototype.doAsk is followed from the outside - when
    // it puts a question up, and when the answer is in.

    bridge.asking = undefined; // the question that is being put up

    bridge.questionText = function (question) {
        // what was asked, as a line of text
        if (isNil(question)) {return ''; }
        if (question instanceof List) {
            return question.itemsArray().map(each => String(each)).join(' / ');
        }
        return typeof question === 'string' || typeof question === 'number' ||
            typeof question === 'boolean' ? String(question) : '';
    };

    bridge.questionName = function (question) {
        // the question as a name: one line, nothing around it
        return this.questionText(question).replace(/\s+/g, ' ').trim();
    };

    bridge.tagPrompter = function (prompter, question) {
        // the answer field of the stage, for assistive technology: a text
        // box that is named by the question it answers (the question
        // itself is a picture: a speech bubble, or a label on the canvas).
        //
        // The fork names the field of an "ask" itself by now
        // (stage-accessibility.js, StageMorph.prototype.a11yAskOpened);
        // what is given here are the same names, for what that does not
        // see - a prompter that is not put up by doAsk, a Snap! without
        // that file - and the ids by which the two elements are found.
        var field = prompter.inputField,
            button = prompter.button;
        prompter.pythonQuestion = this.questionText(question);
        if (field) {
            field.isAccessible = true;
            field.ariaRole = 'textbox';
            field.a11yId = 'snap-answer';
            field.setAriaLabel(
                this.questionName(question) || localize('Answer')
            );
        }
        if (button) {
            button.isAccessible = true;
            button.ariaRole = 'button';
            button.ariaTag = 'button';
            button.a11yId = 'snap-answer-accept';
            button.setAriaLabel(localize('OK'));
        }
    };

    wrap(StagePrompterMorph.prototype, 'init', original => function (
        question
    ) {
        var result = original.apply(this, arguments);
        bridge.tagPrompter(
            this,
            bridge.asking === undefined ? question : bridge.asking
        );
        return result;
    });

    bridge.putUp = function (proc, question, action) {
        // run `action` - a step of asking for the process - and see to
        // what it brings: a question on the stage, or its answer
        var before = proc.prompter,
            outer = this.asking,
            active = document.activeElement,
            result;
        this.asking = question;
        try {
            result = action();
        } finally {
            this.asking = outer;
        }
        if (!before && proc.prompter) {
            this.questionOpened(proc.prompter, question, active);
        } else if (before && !proc.prompter && before.isDone) {
            this.questionAnswered(before);
        }
        return result;
    };

    wrap(Process.prototype, 'doAsk', original => function (data) {
        return bridge.putUp(this, data, () => original.apply(this, arguments));
    });

    bridge.questionOpened = function (prompter, question, active) {
        var world = SnapPython.ide ? SnapPython.ide.world() : null,
            pane = CodePane.pane,
            text = this.questionText(question),
            runtime = SnapPython.runtime;
        if (prompter.pythonQuestion === undefined) {
            prompter.pythonQuestion = text; // (a picker: a menu of answers)
        }
        // whoever was typing in the pane - the editor, the prompt - comes
        // back to where they were once they have answered (the last of
        // the questions, if one follows the other)
        if (active && CodePane.dock.contains(active)) {
            this.returnTo = active;
        } else if (this.returnTo && !(this.returnFor &&
                this.returnFor.isDone && this.isNowhere(active, world))) {
            // not a question that follows an answer: the one that was
            // asked from the pane has been withdrawn (Stop), or the
            // keyboard has gone somewhere else since - to the stage, where
            // the fork itself gives it back (stage-accessibility.js)
            this.returnTo = null;
        }
        this.returnFor = this.returnTo ? prompter : null;
        // (said once, in the same words, also where the fork has said
        // it already: the later announcement replaces the earlier one)
        if (world && world.announce && text) {
            world.announce(this.questionName(question));
        }
        if (runtime && runtime.isActive()) {
            runtime.status(localize('Waiting for an answer on the stage'),
                'info');
        }
    };

    bridge.questionAnswered = function (prompter) {
        var pane = CodePane.pane,
            runtime = SnapPython.runtime,
            question = prompter.pythonQuestion || '',
            answer = isNil(prompter.answer) ? '' : prompter.answer;
        if (pane.built) {
            // question and answer, the way a terminal would show them
            runtime.flush();
            pane.print(question + (/\s$/.test(question) || !question ?
                '' : ' '), 'out');
            pane.print((answer instanceof List ?
                answer.itemsArray().join(', ') : String(answer)) + '\n', 'in');
        }
        if (runtime && runtime.isActive()) {
            runtime.restoreStatus();
        }
        if (this.returnTo) {
            window.setTimeout(() => this.returnFocus(), 150);
        }
    };

    bridge.returnTo = null;  // the element of the pane that had the keyboard
    bridge.returnFor = null; // ... and the question it is owed the keyboard for

    bridge.isNowhere = function (element, world) {
        // the keyboard is with nobody in particular: with the page, the
        // canvas, or the field Morphic types into
        return !element || element === document.body ||
            (!!world && (element === world.keyboardHandler ||
                element === world.worldCanvas));
    };

    bridge.returnFocus = function () {
        // after an answer: back to where the user was typing - unless the
        // next question is up already (then after that one), or they have
        // gone somewhere else meanwhile
        var ide = SnapPython.ide,
            world = ide ? ide.world() : null,
            back = this.returnTo,
            now = document.activeElement;
        if (!back || (ide && ide.stage && ide.stage.children.some(morph =>
                morph instanceof StagePrompterMorph ||
                    morph instanceof StagePickerMorph))) {
            return;
        }
        this.returnTo = null;
        this.returnFor = null;
        if (document.contains(back) && this.isNowhere(now, world)) {
            back.focus();
        }
    };

    // two environments ///////////////////////////////////////////////////

    // Python keeps its own state per sprite (my.x). A sprite is known to
    // Python by a number; the map is weak, so nothing is kept alive, and
    // nothing is written into the sprite (a copy would take it along).
    bridge.MISSING = '\u0000snap:missing';
    bridge.keys = new WeakMap();
    bridge.keyCount = 0;

    bridge.keyOf = function (sprite) {
        var key;
        if (!sprite) {return 0; }
        key = this.keys.get(sprite);
        if (!key) {
            this.keyCount += 1;
            key = this.keyCount;
            this.keys.set(sprite, key);
        }
        return key;
    };

    // Watchers for Python's variables: show_variable(name) in a Python
    // program puts a watcher on the stage - Snap!'s own WatcherMorph,
    // looking at a variable frame that belongs to nobody. runtime.js
    // copies the values of the watched Python variables into that frame
    // once per frame. A display, in one direction: it is not part of the
    // project (not saved), and Snap!'s variables are not involved.
    bridge.watchFrame = new VariableFrame();
    bridge.watchers = new Map(); // label -> WatcherMorph

    bridge.showWatcher = function (label) {
        var stage = SnapPython.ide.stage,
            watcher = this.watchers.get(label),
            others;
        if (!this.watchFrame.vars[label]) {
            this.watchFrame.addVar(label, '');
        }
        if (watcher && watcher.parent === stage) {
            if (!watcher.isVisible) {
                watcher.show();
                watcher.fixLayout();
                watcher.keepWithin(stage);
            }
            return;
        }
        watcher = new WatcherMorph(
            label,
            SpriteMorph.prototype.blockColor.variables,
            this.watchFrame,
            label
        );
        watcher.isPythonWatcher = true;
        watcher.toXML = () => ''; // not a part of the project
        watcher.setPosition(stage.position().add(10));
        others = stage.watchers(watcher.left());
        if (others.length > 0) {
            watcher.setTop(others[others.length - 1].bottom());
        }
        watcher.fixLayout();
        watcher.keepWithin(stage);
        stage.add(watcher);
        watcher.changed();
        this.watchers.set(label, watcher);
    };

    bridge.hideWatcher = function (label) {
        var watcher = this.watchers.get(label);
        if (watcher && watcher.isVisible) {
            watcher.hide();
        }
    };

    bridge.removeWatchers = function () {
        // a new program: the variables of the last one are gone
        this.watchers.forEach(watcher => watcher.destroy());
        this.watchers = new Map();
        this.watchFrame = new VariableFrame();
    };

    bridge.updateWatchers = function () {
        // once per frame: what the watched Python variables are now
        var python = scheduler.python,
            changes, list, i, variable, value;
        if (!this.watchers.size || !python || !python.watch_changes) {
            return;
        }
        changes = python.watch_changes();
        list = changes.toJs({depth: 1, create_pyproxies: true});
        changes.destroy();
        // label, value, label, value ...
        for (i = 0; i + 1 < list.length; i += 2) {
            variable = this.watchFrame.vars[list[i]];
            value = this.toSnap(list[i + 1]);
            if (this.isPyProxy(list[i + 1]) && value !== list[i + 1]) {
                list[i + 1].destroy();
            }
            if (variable) {
                variable.value = value;
            }
        }
    };
}());
