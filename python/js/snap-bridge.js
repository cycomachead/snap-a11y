/*
    snap-bridge.js — everything the Python mode does *to* Snap!

    * embedSnap(container): open the complete Snap! IDE in a world that
      fills a page region (instead of the whole window) and follows its size;
    * readBundle(ide, sprite): the sprite's variables, local custom blocks and
      scripts as the "sprite bundle" XML the transpiler reads;
    * applyBundle(ide, sprite, xml): replace them with a translated bundle,
      using Snap!'s own serializer;
    * context helpers (known custom blocks, global variable names, sprite
      state) and a fingerprint of a sprite's blocks.

    All Snap! globals (WorldMorph, IDE_Morph, Point, …) come from the classic
    <script> tags in python.html.
*/

/* global WorldMorph, IDE_Morph, Point, ZOOM, Scene */

export function embedSnap (container, config = {}, host = null) {
    // `host`: where Snap!'s own DOM (the hidden keyboard textarea and the
    // accessibility layer's parallel DOM) should live, so that it sits
    // inside the page's "blocks" landmark and in a sensible Tab order. It
    // must not be a positioned element (the parallel DOM is positioned in
    // document coordinates).
    const canvas = document.createElement('canvas');
    canvas.id = 'world';
    // the accessibility layer hides the canvas from assistive tech; keyboard
    // users reach Snap! through its parallel DOM instead
    canvas.tabIndex = -1;
    container.appendChild(canvas);

    const world = new WorldMorph(canvas, true);
    // fill our container instead of the window
    world.fillPage = function () {
        const width = Math.max(1, Math.floor(container.clientWidth)),
            height = Math.max(1, Math.floor(container.clientHeight));
        canvas.style.position = 'absolute';
        canvas.style.left = '0px';
        canvas.style.top = '0px';
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
        if (canvas.width !== width) {canvas.width = width; }
        if (canvas.height !== height) {canvas.height = height; }
        this.setExtent(new Point(width, height).divideBy(ZOOM));
        this.children.forEach(child => {
            if (child.reactToWorldResize) {
                child.reactToWorldResize(this.bounds);
            }
        });
        if (this.updateAccessibilityRoot) {
            this.updateAccessibilityRoot();
        }
    };
    world.fillPage();
    window.world = world; // Snap! (and its tests) expect a global world

    const ide = new IDE_Morph(Object.assign({noDevWarning: true}, config));
    ide.openIn(world);
    if (host) {
        if (world.keyboardHandler) {
            host.appendChild(world.keyboardHandler);
        }
        if (world.a11yRoot) {
            host.insertBefore(world.a11yRoot, host.firstChild);
            world.a11yRoot.setAttribute('aria-label', 'Snap!');
        }
    }

    let pending = false;
    const observer = new ResizeObserver(() => {
        if (pending) {return; }
        pending = true;
        requestAnimationFrame(() => {
            pending = false;
            world.fillPage();
        });
    });
    observer.observe(container);

    const FPS = 60;
    let lastTime = 0;
    const loop = timestamp => {
        requestAnimationFrame(loop);
        if (timestamp - lastTime < 1000 / FPS) {return; }
        world.doOneCycle();
        lastTime = Math.max(lastTime + 1000 / FPS, timestamp - 1000 / FPS);
    };
    requestAnimationFrame(loop);
    return {world, ide, canvas};
}

export function whenReady (ide) {
    return new Promise(resolve => {
        const check = () => {
            if (ide.currentSprite && ide.palette &&
                    ide.palette.contents.children.length > 0 &&
                    !ide.onNextStep) {
                resolve(ide);
            } else {
                setTimeout(check, 30);
            }
        };
        check();
    });
}

// -- reading -----------------------------------------------------------------

const esc = text => String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    .replace(/\n/g, '&#xD;');

function valueXML (value) {
    if (typeof value === 'boolean') {
        return '<bool>' + value + '</bool>';
    }
    if (typeof value === 'number' || typeof value === 'string') {
        return '<l>' + esc(value) + '</l>';
    }
    if (value && value.constructor && value.constructor.name === 'List') {
        return '<list struct="atomic"></list>';
    }
    return '<l>0</l>';
}

export function readBundle (ide, sprite) {
    const ser = ide.serializer,
        vars = sprite.variables ? sprite.variables.vars : {},
        variables = Object.keys(vars).map(name =>
            '<variable name="' + esc(name) + '">' +
                valueXML(vars[name].value) + '</variable>'
        ).join(''),
        blocks = sprite.customBlocks.map(def => ser.serialize(def)).join(''),
        // (ScriptsMorph.toXML answers the <script>s without a wrapper)
        scripts = ser.serialize(sprite.scripts);
    return '<python-bundle version="1"><variables>' + variables +
        '</variables><blocks>' + blocks + '</blocks><scripts>' + scripts +
        '</scripts></python-bundle>';
}

export function fingerprint (ide, sprite) {
    // a cheap hash of everything the Python text is generated from
    const ser = ide.serializer,
        text = sprite.customBlocks.map(def => ser.serialize(def)).join('') +
            ser.serialize(sprite.scripts) +
            Object.keys(sprite.variables ? sprite.variables.vars : {})
                .join(',');
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) {
        hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    }
    return (hash >>> 0).toString(36) + '-' + text.length.toString(36);
}

export function translationContext (ide, sprite) {
    const knownBlocks = [];
    ide.stage.globalBlocks.forEach(def => knownBlocks.push({
        spec: def.blockSpec(),
        type: def.type,
        definition: def.spec
    }));
    sprite.customBlocks.forEach(def => knownBlocks.push({
        spec: def.blockSpec(),
        type: def.type,
        definition: def.spec,
        local: true,
        types: def.inputNames().map(name =>
            (def.declarations.get(name) || ['%s'])[0])
    }));
    return {
        knownBlocks,
        globalVars: Object.keys(ide.globalVariables.vars),
        filename: moduleName(sprite)
    };
}

export function moduleName (sprite) {
    const base = String(sprite.name || 'Sprite')
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/^(\d)/, '_$1') || 'Sprite';
    return base + '.py';
}

export function spriteState (sprite) {
    const color = sprite.color || {r: 0, g: 0, b: 255};
    return {
        x: sprite.xPosition ? sprite.xPosition() : 0,
        y: sprite.yPosition ? sprite.yPosition() : 0,
        heading: sprite.heading || 90,
        penDown: !!sprite.isDown,
        color: [color.r, color.g, color.b],
        penSize: sprite.size || 1,
        scale: (sprite.scale || 1) * 100,
        visible: sprite.isVisible !== false,
        costume: sprite.getCostumeIdx ? sprite.getCostumeIdx() : 0,
        costumes: sprite.costumes ?
            sprite.costumes.asArray().map(c => c.name) : []
    };
}

export function stageInfo (ide) {
    return {
        width: ide.stage.dimensions.x,
        height: ide.stage.dimensions.y
    };
}

// -- writing -----------------------------------------------------------------

/**
 * Replace the sprite's scripts, local custom blocks and variables by the
 * contents of a translated bundle. Answers the fingerprint of the result.
 */
export function applyBundle (ide, sprite, bundleXML, options = {}) {
    const ser = ide.serializer,
        model = ser.parse(bundleXML),
        localDefs = model.childNamed('blocks'),
        helperDefs = model.childNamed('global-blocks'),
        variables = model.childNamed('variables'),
        scripts = model.childNamed('scripts'),
        existing = new Set(ide.stage.globalBlocks.map(d => d.blockSpec()));

    // 1. custom block definitions (helpers are global, defs are local)
    const defsXML = '<blocks app="' + ser.app + '" version="' + ser.version +
        '">' +
        (helperDefs ? helperDefs.children.map(c => c.toString()).join('') :
            '') +
        '<local>' +
        (localDefs ? localDefs.children.map(c => c.toString()).join('') :
            '') +
        '</local></blocks>';
    const loaded = ser.loadBlocksModel(ser.parse(defsXML), ide.stage);
    loaded.global.forEach(def => {
        if (!existing.has(def.blockSpec())) {
            def.receiver = ide.stage;
            ide.stage.globalBlocks.push(def);
        }
    });
    loaded.local.forEach(def => def.receiver = sprite);
    sprite.customBlocks = loaded.local;

    // 2. variables: exactly the module's globals (Snap! globals excluded)
    const wanted = new Map();
    (variables ? variables.children : []).forEach(child => {
        const value = child.children[0];
        let parsed = 0;
        if (value && value.tag === 'l') {
            parsed = value.contents;
            if (parsed !== '' && !isNaN(+parsed)) {parsed = +parsed; }
        } else if (value && value.tag === 'bool') {
            parsed = value.contents === 'true';
        } else if (value && value.tag === 'list') {
            parsed = 'list';
        }
        wanted.set(child.attributes.name, parsed);
    });
    const previous = options.previousValues || new Map();
    Object.keys(sprite.variables.vars).forEach(name => {
        if (!wanted.has(name)) {
            sprite.deleteVariableWatcher(name);
            sprite.variables.deleteVar(name);
        }
    });
    wanted.forEach((value, name) => {
        const isNew = !sprite.variables.vars[name],
            changed = previous.has(name) && previous.get(name) !== value;
        if (isNew) {
            sprite.variables.addVar(name);
        }
        if (isNew || changed) {
            sprite.variables.vars[name].value = value === 'list' ?
                ide.newList([]) : value;
        }
    });

    // 3. scripts, keeping the positions of scripts the user arranged
    const old = sprite.scripts.children
            .filter(m => m.isCorpse === undefined || !m.isCorpse)
            .filter(m => m.topBlock || m.fullBounds)
            .sort((a, b) => a.top() - b.top() || a.left() - b.left()),
        oldPositions = old.map(m => m.position().subtract(
            sprite.scripts.topLeft()));
    sprite.scripts.children.slice().forEach(m => m.destroy());
    // resolve global custom blocks against the live project while loading
    ser.scene = ide.scene;
    try {
        if (scripts) {
            ser.loadScripts(sprite, sprite.scripts, scripts);
        }
    } finally {
        ser.scene = new Scene();
    }
    if (options.keepPositions !== false) {
        sprite.scripts.children
            .slice()
            .sort((a, b) => a.top() - b.top())
            .forEach((script, i) => {
                if (oldPositions[i]) {
                    script.setPosition(
                        sprite.scripts.topLeft().add(oldPositions[i])
                    );
                }
            });
    }
    sprite.scripts.adjustBounds();
    sprite.scripts.changed();
    sprite.primitivesCache.variables = null;
    ide.flushBlocksCache();
    if (ide.currentSprite === sprite) {
        ide.refreshPalette();
    }
    return {fingerprint: fingerprint(ide, sprite), values: wanted};
}

export function spriteByName (ide, name) {
    if (!name || name === ide.stage.name) {
        return name ? ide.stage : ide.currentSprite;
    }
    return ide.sprites.asArray().find(s => s.name === name) || null;
}

export function allSprites (ide) {
    return [ide.stage].concat(ide.sprites.asArray());
}
