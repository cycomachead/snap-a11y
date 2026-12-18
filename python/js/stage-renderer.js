/*
    stage-renderer.js — performs the Python runtime's drawing commands with
    real Snap! sprites on the Snap! stage

    The runtime (python/py/runtime/snap.py, turtle.py) keeps the turtle's
    state in Python and sends batches of commands such as
        {op: 'state', id: 'default', x, y, heading, pen, dur}
        {op: 'say', id, text}        {op: 'dot', id, x, y, size, color}
        {op: 'fill', id, points, color}   {op: 'clear'}   …
    'default' is the sprite whose module is running; other ids are extra
    turtles, shown as temporary sprites that disappear on the next run.

    Commands are performed in order; a 'state' command with a duration
    animates the sprite (the Python side waits for the same time, so the
    two stay in step).
*/

/* global SpriteMorph, List, Color, Point, localize */

const css2rgba = (() => {
    let ctx = null;
    return function (css) {
        if (Array.isArray(css)) {
            return [css[0], css[1], css[2], css.length > 3 ? css[3] : 1];
        }
        if (!ctx) {
            ctx = document.createElement('canvas').getContext('2d');
        }
        ctx.fillStyle = '#000000';
        ctx.fillStyle = String(css);
        const value = ctx.fillStyle;
        if (value.startsWith('#')) {
            return [parseInt(value.slice(1, 3), 16),
                parseInt(value.slice(3, 5), 16),
                parseInt(value.slice(5, 7), 16), 1];
        }
        const parts = value.match(/[\d.]+/g).map(Number);
        return [parts[0], parts[1], parts[2],
            parts.length > 3 ? parts[3] : 1];
    };
})();

export {css2rgba};

export class StageRenderer {

    constructor (ide, options = {}) {
        this.ide = ide;
        this.queue = [];
        this.busy = false;
        this.turtles = new Map(); // id -> sprite
        this.defaultSprite = null;
        this.onEvent = options.onEvent || (() => {});
        this.onBroadcast = options.onBroadcast || (() => {});
        this.timers = [];
        this.clickable = new Set();
    }

    get stage () {
        return this.ide.stage;
    }

    /** Prepare for a new run of the module of `sprite`. */
    begin (sprite) {
        this.reset();
        this.defaultSprite = sprite;
        this.turtles.set('default', sprite);
    }

    reset () {
        this.queue = [];
        this.timers.forEach(clearTimeout);
        this.timers = [];
        this.clickable.clear();
        this.turtles.forEach((sprite, id) => {
            if (id !== 'default') {
                sprite.destroy();
            }
        });
        this.turtles.clear();
        this.stage.changed();
    }

    sprite (id) {
        return this.turtles.get(id) || this.defaultSprite;
    }

    enqueue (commands) {
        this.queue.push(...commands);
        if (!this.busy) {
            this.drain();
        }
    }

    async drain () {
        this.busy = true;
        try {
            while (this.queue.length) {
                const command = this.queue.shift();
                try {
                    if (command.op === 'state' && command.dur > 0 &&
                            this.queue.length < 50) {
                        await this.animate(command);
                    } else {
                        this.perform(command);
                    }
                } catch (error) {
                    console.warn('Python mode: could not draw', command,
                        error);
                }
            }
        } finally {
            this.busy = false;
        }
    }

    animate (command) {
        const sprite = this.sprite(command.id);
        if (!sprite) {return Promise.resolve(); }
        const x0 = sprite.xPosition(),
            y0 = sprite.yPosition(),
            h0 = sprite.heading,
            dh = ((command.heading - h0 + 540) % 360) - 180,
            start = performance.now();
        this.applyPen(sprite, command);
        return new Promise(resolve => {
            const step = now => {
                const t = Math.min(1, (now - start) / command.dur);
                sprite.gotoXY(x0 + (command.x - x0) * t,
                    y0 + (command.y - y0) * t);
                sprite.setHeading(h0 + dh * t);
                if (t < 1) {
                    requestAnimationFrame(step);
                } else {
                    this.perform(command);
                    resolve();
                }
            };
            requestAnimationFrame(step);
        });
    }

    applyPen (sprite, command) {
        if (command.color !== undefined) {
            const [r, g, b, a] = css2rgba(command.color);
            sprite.setColor(new Color(r, g, b, a));
        }
        if (command.size !== undefined) {
            sprite.setSize(command.size);
        }
        if (command.pen !== undefined) {
            if (command.pen && !sprite.isDown) {
                sprite.down();
            } else if (!command.pen && sprite.isDown) {
                sprite.up();
            }
        }
    }

    perform (command) {
        const sprite = this.sprite(command.id),
            stage = this.stage;
        switch (command.op) {
        case 'state':
            this.applyPen(sprite, command);
            sprite.gotoXY(command.x, command.y);
            sprite.setHeading(command.heading);
            if (command.visible !== undefined) {
                if (command.visible) {sprite.show(); } else {sprite.hide(); }
            }
            if (command.stretch) {
                sprite.setScale(100 * Math.max(command.stretch[0],
                    command.stretch[1]));
            }
            break;
        case 'say':
            sprite.bubble(command.text === '' ? null : command.text,
                command.think);
            break;
        case 'costume':
            if (command.next) {
                sprite.doWearNextCostume();
            } else {
                sprite.doSwitchToCostume(
                    typeof command.costume === 'number' ?
                        sprite.costumes.at(command.costume) ||
                            command.costume
                        : sprite.costumes.asArray().find(c =>
                            c.name === command.costume) || null
                );
            }
            break;
        case 'effect':
            if (command.clear) {
                sprite.clearEffects();
            } else {
                sprite.setEffect([command.name], command.value);
            }
            break;
        case 'scale':
            sprite.setScale(command.percent);
            break;
        case 'visible':
            if (command.visible) {sprite.show(); } else {sprite.hide(); }
            break;
        case 'layer':
            if (command.where === 'front') {
                sprite.comeToFront();
            } else if (command.where === 'back') {
                sprite.goBack(stage.children.length);
            } else if (command.back !== undefined) {
                sprite.goBack(command.back);
            }
            break;
        case 'clear':
        case 'clearmine':
            stage.clearPenTrails();
            break;
        case 'pencolor':
            this.applyPen(sprite, {color: command.color});
            break;
        case 'pensize':
            sprite.setSize(command.size);
            break;
        case 'stamp':
            sprite.doStamp();
            break;
        case 'floodfill':
            sprite.floodFill();
            break;
        case 'write':
            if (command.font) {
                this.writeText(command);
            } else {
                sprite.write(command.text, command.size);
            }
            break;
        case 'bg': {
            const [r, g, b, a] = css2rgba(command.color);
            stage.setColor(new Color(r, g, b, a));
            break;
        }
        case 'dot':
            this.drawDot(command);
            break;
        case 'fill':
            this.drawPath(sprite, command.points, command.color, true);
            break;
        case 'polyline':
            this.drawPath(sprite, command.points, command.color, false,
                command.size);
            break;
        case 'new':
            this.newTurtle(command.id);
            break;
        case 'remove': {
            const turtle = this.turtles.get(command.id);
            if (turtle && command.id !== 'default') {
                turtle.destroy();
                this.turtles.delete(command.id);
            }
            break;
        }
        case 'broadcast':
            this.onBroadcast(command.message, command.wait);
            break;
        case 'stop':
            this.ide.stage.threads.stopAll();
            break;
        case 'vars':
            this.setVariables(command.values);
            break;
        case 'watcher':
            this.toggleWatcher(command.name, command.show);
            break;
        case 'timer':
            this.timers.push(setTimeout(
                () => this.onEvent('timer', {n: command.n}),
                command.ms
            ));
            break;
        case 'clickable':
            if (command.on) {
                this.clickable.add(command.id);
            } else {
                this.clickable.delete(command.id);
            }
            break;
        case 'title':
        case 'hold':
        case 'update':
            break;
        }
    }

    newTurtle (id) {
        const original = this.defaultSprite,
            turtle = new SpriteMorph(this.ide.globalVariables);
        turtle.name = localize('turtle') + ' ' + id.replace(/^\D+/, '');
        turtle.isTemporary = true;
        turtle.pythonTurtleId = id;
        turtle.color = original ? original.color.copy() :
            new Color(0, 0, 0);
        this.stage.add(turtle);
        turtle.gotoXY(0, 0);
        turtle.setHeading(90);
        this.turtles.set(id, turtle);
        return turtle;
    }

    pentrailsPoint (x, y) {
        const dim = this.stage.dimensions;
        return [dim.x / 2 + x, dim.y / 2 - y];
    }

    drawDot (command) {
        const ctx = this.stage.penTrails().getContext('2d'),
            [px, py] = this.pentrailsPoint(command.x, command.y),
            [r, g, b, a] = css2rgba(command.color);
        ctx.save();
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
        ctx.beginPath();
        ctx.arc(px, py, command.size / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        this.stage.changed();
    }

    drawPath (sprite, points, color, filled, size) {
        const keepColor = sprite.color,
            keepSize = sprite.size,
            [r, g, b, a] = css2rgba(color);
        sprite.color = new Color(r, g, b, a);
        if (size !== undefined) {sprite.size = size; }
        sprite.drawPath(
            new List(points.map(p => new List([p[0], p[1]]))),
            filled,
            !filled
        );
        sprite.color = keepColor;
        sprite.size = keepSize;
        this.stage.changed();
    }

    writeText (command) {
        const ctx = this.stage.penTrails().getContext('2d'),
            [px, py] = this.pentrailsPoint(command.x, command.y),
            [family, size, style] = command.font,
            [r, g, b, a] = css2rgba(command.color);
        ctx.save();
        ctx.font = `${style === 'normal' ? '' : style} ${size * 1.3}px ` +
            `${family}, sans-serif`;
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
        ctx.textAlign = command.align === 'center' ? 'center' :
            command.align === 'right' ? 'right' : 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(command.text, px, py);
        ctx.restore();
        this.stage.changed();
    }

    setVariables (values) {
        const sprite = this.defaultSprite;
        if (!sprite || !sprite.variables) {return; }
        Object.keys(values).forEach(name => {
            const frame = sprite.variables.silentFind ?
                    sprite.variables.silentFind(name) : null,
                value = values[name];
            if (frame) {
                frame.vars[name].value = Array.isArray(value) ?
                    new List(value) : value;
            }
        });
    }

    toggleWatcher (name, show) {
        const sprite = this.defaultSprite;
        if (sprite && sprite.toggleVariableWatcher) {
            const watcher = sprite.findVariableWatcher(name);
            if (!!(watcher && watcher.isVisible) !== !!show) {
                sprite.toggleVariableWatcher(name);
            }
        }
    }
}
