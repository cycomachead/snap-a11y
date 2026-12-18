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
    forward: 1, turn: 1, turnLeft: 1, down: 0, up: 0, clear: 0, doRepeat: 2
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

    function build([selector, ...args]) {
        const block = proto.blockForSelector(selector, true);
        const inputs = block.inputs();
        args.forEach((value, index) => {
            const slot = inputs[index];
            if (typeof value === 'string') slot.setContents(value);
            else if (Array.isArray(value[0])) slot.nestedBlock(stack(value));
            else block.replaceInput(slot, build(value));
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
        const count = native[key] ?? slots.length;
        if (slots.length > count && slots[count].inputs().length) {
            throw Error('Message payloads and targeted broadcasts are unsupported');
        }
        const values = slots.slice(0, count).map(slot => {
            if (slot instanceof win.ReporterBlockMorph) return read(slot);
            if (slot instanceof win.CommandSlotMorph) return readStack(slot.nestedBlock());
            const value = slot.evaluate();
            if (Array.isArray(value)) throw Error('Choose a literal message');
            return String(value);
        });
        return [key, ...values];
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
