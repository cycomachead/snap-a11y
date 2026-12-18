// Only this adapter knows about Morphic. Never evaluate a reporter to read it.
const specs = {
    pySet: ['command', 'set %code = %code', ['x', '1']],
    pyPrint: ['command', 'print %code', ['x']],
    pyLambda: ['reporter', 'lambda %code : %code', ['x', 'x * 2']],
    pyList: ['reporter', '[ %code %code ]', ['x', 'for x in range(5)']],
    pyMove: ['command', 'turtle %code %code', ['forward', 'x']],
    pyFor: ['command', 'for %code in %code %loop', ['x', 'range(5)']],
    pyIf: ['command', 'if %code %c', ['x > 0']],
    pyWhen: ['hat', 'when %code def %code', ['green flag', 'start']],
    pyCode: ['command', 'Python %code', ['pass']]
};
const native = {
    receiveGo: 0, receiveMessage: 1, doBroadcast: 1, bubble: 1,
    forward: 1, turn: 1, turnLeft: 1, down: 0, up: 0, clear: 0, doRepeat: 2,
    reportDifference: 2, reportQuotient: 2, reportVariadicSum: 1,
    reportVariadicProduct: 1, reportVariadicLessThan: 1,
    reportVariadicGreaterThan: 1, reportVariadicEquals: 1, doIf: 2
};

export function connect(win, sendEvent, transfer) {
    const ide = win.world.children.find(child => child instanceof win.IDE_Morph);
    const proto = win.SpriteMorph.prototype;
    const extensions = win.SnapExtensions;
    extensions.buttons.palette.push({
        category: 'control', label: 'Blocks → Python', action: transfer
    });
    // Extension primitives do not provide draggable templates with arbitrary
    // syntax. Register these selectors only in the embedded editor.
    const definitions = {};
    for (const [selector, [type, spec, defaults]] of Object.entries(specs)) {
        definitions[selector] = {type, spec, defaults, category: 'control'};
        proto[selector] = () => { throw Error('Use Blocks → Python, then Run'); };
    }
    const primitives = proto.primitiveBlocks;
    proto.primitiveBlocks = function () {
        return Object.assign(primitives.call(this), definitions);
    };
    Object.assign(proto.blocks, definitions);
    const templates = proto.blockTemplates;
    proto.blockTemplates = function (category, ...options) {
        const blocks = templates.call(this, category, ...options);
        if (category === 'control') {
            blocks.push('-');
            for (const selector of Object.keys(specs)) {
                const block = this.blockForSelector(selector, true);
                block.isDraggable = false;
                block.isTemplate = true;
                blocks.push(block);
            }
        }
        return blocks;
    };
    ide.flushBlocksCache();
    ide.refreshPalette();
    // Leave the user's saved stage-size preference alone.
    ide.isSmallStage = true;
    ide.stageRatio = 0.5;
    ide.fixLayout();
    function listen() {
        if (!ide.stage.messageCallbacks['']?.includes(sendEvent)) {
            ide.addMessageListenerForAll(sendEvent);
        }
    }
    listen();
    // A stack containing Python syntax must run in CPython. Don't also
    // launch it as a native Snap! process when its ordinary hat fires.
    for (const prototype of [proto, win.StageMorph.prototype]) {
        const hats = prototype.allHatBlocksFor;
        prototype.allHatBlocksFor = function (message) {
            return hats.call(this, message).filter(hat =>
                !hat.allChildren().some(item => Object.hasOwn(specs, item.selector)));
        };
    }
    const greenFlag = win.StageMorph.prototype.fireGreenFlagEvent;
    win.StageMorph.prototype.fireGreenFlagEvent = function () {
        sendEvent('green flag');
        return greenFlag.call(this);
    };

    function build([selector, ...args]) {
        const block = proto.blockForSelector(selector, true);
        const multi = selector.startsWith('reportVariadic') && block.inputs()[0];
        const inputs = multi ? multi.inputs() : block.inputs();
        args.forEach((value, index) => {
            const slot = inputs[index];
            if (typeof value === 'string') slot.setContents(value);
            else if (Array.isArray(value[0])) slot.nestedBlock(stack(value));
            else (multi || block).replaceInput(slot, build(value));
        });
        return block;
    }

    function stack(nodes) {
        const [first, ...rest] = nodes.map(build);
        rest.reduce((previous, next) => {
            previous.nextBlock(next);
            return next;
        }, first);
        return first;
    }

    function read(block) {
        const key = block.selector;
        if (!Object.hasOwn(specs, key) && !Object.hasOwn(native, key)) {
            throw Error('Unsupported block: ' + key);
        }
        const slots = block.inputs();
        if (key.startsWith('reportVariadic')) {
            return [key, ...slots[0].inputs().map(readInput)];
        }
        const count = native[key] ?? slots.length;
        if (slots.length > count && slots[count].inputs().length) {
            throw Error('Unsupported optional inputs on ' + key);
        }
        return [key, ...slots.slice(0, count).map(readInput)];
    }

    function readInput(slot) {
        if (slot instanceof win.ReporterBlockMorph) return read(slot);
        if (slot instanceof win.CommandSlotMorph) return readStack(slot.nestedBlock());
        const value = slot.evaluate();
        if (Array.isArray(value)) throw Error('Choose a literal message');
        if (typeof value === 'boolean') return value ? 'True' : 'False';
        return String(value);
    }

    function readStack(block) {
        const nodes = [];
        for (let item = block; item; item = item.nextBlock?.()) nodes.push(read(item));
        return nodes;
    }

    return {
        get sprite() {
            listen();
            return ide.currentSprite;
        },
        read() {
            return this.sprite.scripts.sortedElements()
                .filter(item => item instanceof win.BlockMorph).map(readStack);
        },
        write(stacks) {
            const scripts = this.sprite.scripts;
            const built = stacks.map(stack);
            if (scripts.children.length && !confirm('Replace all scripts and comments on the selected sprite?')) return;
            scripts.children.slice().forEach(item => item.destroy());
            let y = 24;
            for (const block of built) {
                scripts.add(block);
                block.setPosition(scripts.position().add(new win.Point(22, y)));
                y += block.fullBounds().height() + 26;
            }
            scripts.adjustBounds();
            scripts.changed();
            ide.recordUnsavedChanges(this.sprite.name, ['scripts', 'python']);
        }
    };
}
