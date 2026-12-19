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

    prerequisites:
    --------------
    needs scheduler.js, blockmap.js, threads.js, objects.js, lists.js

*/

/*global SnapPython, Process, Context, SpriteMorph, StageMorph, IDE_Morph,
List, Color, VariableFrame, Variable, MultiArgMorph, isSnapObject, isNil*/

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
                result;
            if (args.length && args[args.length - 1] instanceof Process) {
                args.pop();
            }
            scheduler.override.push(isSnapObject(this) ? this :
                scheduler.receiver());
            try {
                result = scheduler.python.call_sync(
                    fn,
                    ...args.map(each => myself.toPython(each))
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

    bridge.toArray = function (list) {
        return list.itemsArray().map(item =>
            (item instanceof List ? this.toArray(item) :
                    (isNil(item) ? '' : item)));
    };

    bridge.toPython = function (value) {
        // a Snap! value -> what Python works with
        var pyodide = scheduler.pyodide;
        if (isNil(value)) {
            return undefined; // None
        }
        if (typeof value !== 'object' && typeof value !== 'function') {
            return value;
        }
        if (value instanceof List) {
            if (this.isPlain(value)) {
                return pyodide.toPy(this.toArray(value));
            }
            return scheduler.python.make_list(
                value.itemsArray().map(item => this.toPython(item))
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

        getSpriteVariable: function (id) {
            var found = bridge.spriteVariable(scheduler.receiver(), id);
            if (!found) {
                throw new Error('this sprite has no variable named ' + id);
            }
            return bridge.toPython(found.frame.vars[found.name].value);
        },

        setSpriteVariable: function (id, value) {
            var receiver = scheduler.receiver(),
                found = bridge.spriteVariable(receiver, id);
            if (found) {
                found.frame.vars[found.name].value = bridge.toSnap(value);
            } else {
                receiver.variables.addVar(id, bridge.toSnap(value));
            }
        },

        setVariable: function (name, value) {
            // by its Snap! name, wherever it is visible from the sprite
            scheduler.receiver().variables.setVar(name, bridge.toSnap(value));
        },

        changeVariable: function (name, delta) {
            var vars = scheduler.receiver().variables;
            vars.setVar(name, (+vars.getVar(name) || 0) + (+delta || 0));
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
        }
    });

    bridge.spriteVariable = function (sprite, id) {
        // find the sprite's own variable an identifier stands for
        var frame = sprite && sprite.variables,
            names, name;
        if (!frame) {return null; }
        names = Object.keys(frame.vars);
        name = names.find(each => each === id) ||
            names.find(each => map.identifier(each) === id);
        return name === undefined ? null : {frame: frame, name: name};
    };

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

    wrap(SpriteMorph.prototype, 'clonify', original => function () {
        var result = original.apply(this, arguments);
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

    // global variables: Python's and Snap!'s are kept the same ///////////

    bridge.primeGlobals = function () {
        // Python code that is not a program of the project (the console,
        // before anything was run): let it see the project's global
        // variables all the same
        var ide = SnapPython.ide,
            python = scheduler.python,
            vars, names, ids;
        if (!ide || !python) {return; }
        vars = ide.globalVariables.vars;
        names = Object.keys(vars).filter(name => !vars[name].isHidden);
        ids = map.uniqueIdentifiers(
            names,
            new Set(map.definitionNames(ide, null).values())
        );
        if (this.globalIdsFor !== names.join('\n')) {
            // (syncGlobals starts over when the variables are others)
            this.globalIds = ids;
            this.globalIdsFor = names.join('\n');
            this.mirrored = new Map();
        }
        this.mirrored = this.mirrored || new Map();
        names.forEach(name => {
            var id = ids.get(name);
            if (!this.mirrored.has(name) && !python.has_global(id)) {
                python.set_global(id, this.toPython(vars[name].value));
                this.mirrored.set(name, vars[name].value);
            }
        });
    };

    bridge.syncGlobals = function () {
        // once per frame while a program is live: a global variable that
        // exists on both sides has one value. Whoever changed it last wins.
        var ide = SnapPython.ide,
            python = scheduler.python,
            vars,
            names;
        if (!ide || !python || !python.namespace) {return; }
        vars = ide.globalVariables.vars;
        names = Object.keys(vars).filter(name => !vars[name].isHidden);
        if (!names.length) {return; }
        if (!this.globalIds || this.globalIdsFor !== names.join('\n')) {
            this.globalIds = map.uniqueIdentifiers(
                names,
                new Set(map.definitionNames(ide, null).values())
            );
            this.globalIdsFor = names.join('\n');
            this.mirrored = new Map();
        }
        names.forEach(name => {
            var id = this.globalIds.get(name),
                value;
            if (python.global_changed(id)) {
                value = this.toSnap(python.take_global(id));
                vars[name].value = value;
                this.mirrored.set(name, value);
            } else if (this.mirrored.has(name) &&
                    this.mirrored.get(name) !== vars[name].value) {
                // changed in Snap! (a block, a slider): tell Python
                python.set_global(id, this.toPython(vars[name].value));
                this.mirrored.set(name, vars[name].value);
            }
        });
    };
}());
