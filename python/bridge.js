// Snap! + Python - the stage bridge
//
// Python runs in a worker; sprites live here. This object is the part of
// the page that acts on Snap! on Python's behalf and tells Python what
// happens on the stage.
//
// Three kinds of work arrive (see docs/python/plans/03-...):
//
//   apply(ops)        fire-and-forget operations, applied in order
//       ['call', target, selector, args]   a synchronous sprite method
//       ['special', target, name, args]    things no block does (below)
//   request(kind, payload) -> value | Promise
//       'block'  run any block by selector in a real Snap! Process and
//                answer its result when it is done (timed blocks and all
//                reporters go this way, so they behave exactly as in Snap!)
//       'stage'  facts about the stage
//   subscribe(event)  Python registered an event handler; from now until
//                     the program ends, that event goes to Python instead
//                     of to Snap!'s hat blocks (the two programs are
//                     translations of each other - only one must react)
//
// `target` is a sprite name, the stage's name, or '#n' for a turtle that
// Python created (a temporary clone).

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    function Bridge(app) {
        this.app = app;
        this.turtles = new Map(); // '#n' -> clone morph
        this.subscriptions = new Set(); // 'key' | 'interaction'
        this.warned = new Set();
        this.install();
        app.on('run', () => this.reset(true));
        app.on('stop', () => this.reset(false));
        app.on('finished', () => this.subscriptions.clear());
    }

    Bridge.prototype.ide = function () {
        return this.app.ide;
    };

    Bridge.prototype.stage = function () {
        return this.app.ide.stage;
    };

    Bridge.prototype.reset = function (starting) {
        this.subscriptions.clear();
        this.warned.clear();
        this.turtles.forEach(clone => {
            if (clone.parent) {clone.destroy(); }
        });
        this.turtles.clear();
        if (starting) {
            this.stage().removeAllClones();
        }
    };

    // --- finding things ------------------------------------------------------

    Bridge.prototype.target = function (name) {
        var stage = this.stage(),
            ide = this.ide(),
            found;
        if (typeof name === 'string' && name[0] === '#') {
            found = this.turtles.get(name);
            if (found) {return found; }
            throw new Error('unknown turtle ' + name);
        }
        if (name === null || name === undefined) {return ide.currentSprite; }
        if (name === stage.name) {return stage; }
        found = ide.sprites.asArray().find(sprite => sprite.name === name);
        if (!found) {
            throw new Error('there is no sprite named "' + name + '"');
        }
        return found;
    };

    // --- values ----------------------------------------------------------------

    Bridge.prototype.toSnap = function (value) {
        if (Array.isArray(value)) {
            return new List(value.map(each => this.toSnap(each)));
        }
        return value === null || value === undefined ? '' : value;
    };

    Bridge.prototype.toPython = function (value, depth) {
        depth = depth || 0;
        if (value instanceof List) {
            return depth > 50 ? [] : value.itemsArray().map(each =>
                this.toPython(each, depth + 1));
        }
        if (value === null || value === undefined) {return null; }
        if (typeof value === 'number' || typeof value === 'boolean' ||
                typeof value === 'string') {
            return value;
        }
        if (value instanceof Color) {
            return [value.r, value.g, value.b, value.a];
        }
        if (value.name && (value instanceof SpriteMorph ||
                value instanceof StageMorph || value instanceof Costume ||
                value instanceof Sound)) {
            return value.name;
        }
        return String(value);
    };

    Bridge.prototype.toColor = function (value) {
        // [r, g, b, a?] (0-255, alpha 0-1) -> Color
        if (value instanceof Color) {return value; }
        if (Array.isArray(value) && value.length >= 3) {
            return new Color(
                +value[0] || 0,
                +value[1] || 0,
                +value[2] || 0,
                value.length > 3 ? +value[3] : 1
            );
        }
        return new Color(0, 0, 0);
    };

    // --- fire-and-forget operations ----------------------------------------------

    Bridge.prototype.apply = function (ops) {
        var i, op, target;
        for (i = 0; i < ops.length; i += 1) {
            op = ops[i];
            try {
                target = this.target(op[1]);
                if (op[0] === 'call') {
                    this.call(target, op[2], op[3] || []);
                } else if (op[0] === 'special') {
                    this.special(target, op[2], op[3] || [], op[1]);
                }
            } catch (err) {
                this.warn(String(err && err.message || err));
            }
        }
    };

    Bridge.prototype.warn = function (text) {
        // an operation that needs no answer failed: say so once
        if (this.warned.has(text)) {return; }
        this.warned.add(text);
        this.app.console.writeLine('Snap!: ' + text, 'stderr');
    };

    Bridge.prototype.call = function (target, selector, args) {
        if (typeof target[selector] !== 'function') {
            throw new Error(
                (target instanceof StageMorph ? 'the stage' :
                    'the sprite ' + target.name) +
                    ' cannot do "' + selector + '"'
            );
        }
        if (selector === 'setColor') {
            args = [this.toColor(args[0])];
        }
        target[selector].apply(target, args);
    };

    Bridge.prototype.special = function (target, name, args, key) {
        var stage = this.stage(),
            context, clone, position;
        switch (name) {
        case 'new_turtle':
            // args: [id] - a temporary clone of the target
            clone = target.newClone(true);
            clone.isDraggable = false;
            this.turtles.set(args[0], clone);
            break;
        case 'remove_turtle':
            if (target.isTemporary) {
                target.destroy();
                this.turtles.delete(key);
            }
            break;
        case 'bgcolor':
            stage.setColor(this.toColor(args[0]));
            break;
        case 'clear':
            stage.clearPenTrails();
            break;
        case 'fill':
            // args: [points [[x, y], ...], color, outline segments
            //        [[x1, y1, x2, y2, color, size], ...]]
            context = this.trails();
            context.fillStyle = this.toColor(args[1]).toString();
            context.beginPath();
            args[0].forEach((point, i) => {
                position = this.canvasPoint(point[0], point[1]);
                if (i) {
                    context.lineTo(position.x, position.y);
                } else {
                    context.moveTo(position.x, position.y);
                }
            });
            context.closePath();
            context.fill('evenodd');
            // the outline was drawn first; put it back on top
            (args[2] || []).forEach(segment => {
                var from = this.canvasPoint(segment[0], segment[1]),
                    to = this.canvasPoint(segment[2], segment[3]);
                context.strokeStyle = this.toColor(segment[4]).toString();
                context.lineWidth = segment[5];
                context.lineCap = 'round';
                context.beginPath();
                context.moveTo(from.x, from.y);
                context.lineTo(to.x, to.y);
                context.stroke();
            });
            this.trailsChanged();
            break;
        case 'dot':
            // args: [x, y, diameter, color]
            context = this.trails();
            position = this.canvasPoint(args[0], args[1]);
            context.fillStyle = this.toColor(args[3]).toString();
            context.beginPath();
            context.arc(position.x, position.y, Math.max(args[2], 1) / 2,
                0, 2 * Math.PI);
            context.fill();
            this.trailsChanged();
            break;
        case 'text':
            // args: [x, y, text, color, align, family, size, style]
            context = this.trails();
            position = this.canvasPoint(args[0], args[1]);
            context.fillStyle = this.toColor(args[3]).toString();
            context.font = (args[7] && args[7] !== 'normal' ?
                args[7] + ' ' : '') + (args[6] || 8) + 'pt ' +
                (args[5] || 'Arial') + ', sans-serif';
            context.textAlign = args[4] || 'left';
            context.textBaseline = 'alphabetic';
            context.fillText(String(args[2]), position.x, position.y);
            this.trailsChanged();
            break;
        default:
            throw new Error('unknown stage operation "' + name + '"');
        }
    };

    Bridge.prototype.trails = function () {
        var context = this.stage().penTrails().getContext('2d');
        context.globalCompositeOperation = 'source-over';
        return context;
    };

    Bridge.prototype.trailsChanged = function () {
        var stage = this.stage();
        stage.cachedPenTrailsMorph = null;
        stage.changed();
    };

    Bridge.prototype.canvasPoint = function (x, y) {
        // stage coordinates (origin in the centre, y up) -> pen trails
        var size = this.stage().dimensions;
        return {x: size.x / 2 + x, y: size.y / 2 - y};
    };

    // --- blocking requests -----------------------------------------------------------

    Bridge.prototype.request = function (kind, payload) {
        var stage = this.stage();
        if (kind === 'block') {
            return this.runBlock(
                this.target(payload.sprite),
                payload.selector,
                payload.args || []
            );
        }
        if (kind === 'stage') {
            return {
                width: stage.dimensions.x,
                height: stage.dimensions.y,
                name: stage.name,
                sprites: this.ide().sprites.asArray().map(s => s.name),
                current: this.ide().currentSprite.name
            };
        }
        throw new Error('unsupported request "' + kind + '"');
    };

    Bridge.prototype.argumentFor = function (value, slot, target) {
        // convert one argument according to the slot it goes into
        var names;
        if (slot instanceof MultiArgMorph) {
            return this.toSnap(Array.isArray(value) ? value : [value]);
        }
        if (slot instanceof ColorSlotMorph) {
            return this.toColor(value);
        }
        if (slot instanceof InputSlotMorph && slot.isReadOnly &&
                typeof value === 'string') {
            // a menu: Snap! marks its built-in choices by wrapping them in
            // an array; names of the user's own things are plain text
            names = this.ide().sprites.asArray().map(s => s.name)
                .concat([this.stage().name]);
            if (target.costumes) {
                names = names.concat(
                    target.costumes.asArray().map(c => c.name),
                    target.sounds.asArray().map(s => s.name)
                );
            }
            names = names.concat(this.stage().globalVariables().names());
            return names.includes(value) ? value : [value];
        }
        return this.toSnap(value);
    };

    Bridge.prototype.runBlock = function (target, selector, args) {
        // Run one block in a Snap! Process. Its inputs are variable getters
        // bound to a private frame that holds the argument values, so any
        // Snap! value can be passed without having to build literal slots.
        var stage = this.stage(),
            block = SpriteMorph.prototype.blocks[selector] ?
                target.blockForSelector(selector, true) : null,
            frame = new VariableFrame(),
            slots;
        if (!block) {
            throw new Error('Snap! has no block "' + selector + '"');
        }
        slots = block.inputs();
        args.forEach((value, i) => {
            var slot = slots[i],
                name = '⁣python argument ' + i;
            if (!slot) {return; } // surplus arguments are ignored
            frame.addVar(name, this.argumentFor(value, slot, target));
            block.replaceInput(slot, target.variableBlock(name));
        });
        return new Promise((resolve, reject) => {
            var failure = null,
                proc = stage.threads.startProcess(
                    block,
                    target,
                    false, // not thread safe: each call is its own script
                    false,
                    result => {
                        if (failure) {
                            reject(failure);
                        } else {
                            resolve(this.toPython(result));
                        }
                    },
                    false,
                    false,
                    false,
                    frame
                );
            proc.handleError = function (error) {
                // report to Python instead of a bubble on a block that
                // is not on screen
                failure = error instanceof Error ? error :
                    new Error(String(error));
                this.stop();
                this.isDead = true;
            };
        });
    };

    // --- events -------------------------------------------------------------------------

    Bridge.prototype.subscribe = function (event) {
        this.subscriptions.add(event);
    };

    Bridge.prototype.owns = function (event) {
        // does the running Python program handle this kind of event?
        return this.app.runtime && this.app.runtime.isBusy() &&
            this.subscriptions.has(event);
    };

    Bridge.prototype.install = function () {
        // Two additive wraps, in the style of src/execution-log.js. Both
        // fall through to Snap!'s own behaviour unless a Python program
        // that subscribed to the event is running.
        var bridge = this,
            fireKeyEvent = StageMorph.prototype.fireKeyEvent,
            receiveUserInteraction =
                SpriteMorph.prototype.receiveUserInteraction;

        if (StageMorph.prototype.fireKeyEvent.isPythonBridge) {return; }

        StageMorph.prototype.fireKeyEvent = function (key) {
            var evt = key.toLowerCase();
            if (this === bridge.stage() && bridge.owns('key') &&
                    !/^(ctrl|shift|meta|alt) /.test(evt) && evt !== 'esc') {
                this.keysPressed[evt] = true;
                bridge.app.runtime.sendEvent('key', {
                    argument: key === ' ' ? 'space' : evt
                });
                return [];
            }
            return fireKeyEvent.call(this, key);
        };
        StageMorph.prototype.fireKeyEvent.isPythonBridge = true;

        SpriteMorph.prototype.receiveUserInteraction = function (
            interaction,
            rightAway,
            threadSafe
        ) {
            if (bridge.owns('interaction') && interaction !== 'stopped' &&
                    this.parentThatIsA(StageMorph) === bridge.stage()) {
                bridge.app.runtime.sendEvent('interaction', {
                    argument: interaction,
                    sprite: this.name
                });
                return [];
            }
            return receiveUserInteraction.call(
                this,
                interaction,
                rightAway,
                threadSafe
            );
        };
    };

    SnapPython.Bridge = Bridge;
}());
