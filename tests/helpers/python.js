// Shared helpers for the Python code pane tests (specs/9x-python-*).
//
// The pane is ordinary DOM, so most assertions are plain Playwright
// locators; state inside Snap! or the extension is read with page.evaluate.
//
// Third-party components (Pyodide, Monaco, Python packages) are the ones
// "npm ci" installs into libraries/python/vendor - what a site serves. No
// test may reach another server (asserted in 90-python-pane.spec.js and
// 94-python-runtime.spec.js).

const { expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { dismissNagDialogs } = require('./snap');

// where "npm ci" in libraries/python puts Pyodide, Monaco and the Python
// packages: the suite runs on exactly what a site serves
const VENDOR = '/libraries/python/vendor';

/**
 * Click what Morphic draws: `await press(locator)`.
 *
 * The pane's buttons, tabs, handles and menus are morphs. Their elements
 * in the page only stand in for them (Snap!'s parallel accessibility
 * tree): the canvas takes the mouse. So the mouse is pressed where the
 * element is - which is where the morph is drawn - without Playwright
 * first waiting for the element itself to be the one that gets the event
 * (`force`). What it would also have waited for is done here: that the
 * control can be used (a button that is disabled says so with
 * aria-disabled). The editor and the console are real elements: a plain
 * click() does for them.
 *
 * Afterwards Morphic is given its next step. A press on the canvas takes
 * the keyboard away from Morphic's own input and gives it back "at the
 * next step" (WorldMorph.initEventListeners, an old kludge of Snap!'s) -
 * a moment later, and from whatever has it by then: a test that goes on
 * to type into the editor at once would now and then type into nothing.
 * (A person is not that fast. And the next step is also when the
 * elements of a menu that the press opened are where the menu is.)
 */
const PRESS = { force: true };

/**
 * Let Morphic finish a display cycle: `await frame(page)`.
 *
 * The elements that stand in for morphs are not moved at the moment
 * their morphs move. Snap!'s accessibility layer puts them where the
 * morphs are once per display cycle, after the canvas has been repainted
 * (accessibility.js, WorldMorph.prototype.a11yFlushGeometry) - a moment
 * later, like the picture itself. Whoever asks where an element is, or
 * presses the mouse there, right after something was laid out lets a
 * cycle pass first. (Two frames: the first may be under way already.)
 */
function frame(page) {
    return page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(true)))));
}

async function press(locator, options = {}) {
    await expect(locator).toBeEnabled();
    // (the element is where its morph is drawn - once the cycle is over
    // in which the morph was put there: a button that was only just made
    // or moved would be pressed where it was before)
    await frame(locator.page());
    await locator.click({ ...PRESS, ...options });
    await locator.page().waitForFunction(() =>
        typeof world === 'undefined' || !world.onNextStep);
}

/**
 * Record the hosts a page talks to that are not the one it came from.
 * Answers a function that reports them (sorted, without duplicates).
 */
function watchForeignHosts(page) {
    const hosts = new Set();
    page.on('request', request => {
        const url = new URL(request.url());
        if (/^https?:$/.test(url.protocol) &&
                url.origin !== new URL(page.url() || 'http://127.0.0.1').origin &&
                url.hostname !== '127.0.0.1') {
            hosts.add(url.hostname);
        }
    });
    return () => Array.from(hosts).sort();
}

/**
 * The other servers plain Snap! (snap.html: its cloud, its usage counter)
 * talks to - what the Python pane must not add to.
 */
async function snapOwnHosts(browser) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const hosts = watchForeignHosts(page);
    await page.goto('/snap.html');
    await page.waitForFunction(() => typeof world !== 'undefined' &&
        world.children.length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const found = hosts();
    await context.close();
    return found;
}

// the rule sets every axe scan in this suite uses (same as 70-axe.spec.js)
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

/**
 * Configure the extension (e.g. {editor: 'textarea'}). Must be called
 * before the page navigates. Pyodide and Monaco come from where they are
 * installed - the defaults; nothing is overridden for the tests.
 */
async function configurePython(page, config = {}) {
    await page.addInitScript(cfg => {
        window.SnapPythonConfig = Object.assign(
            {},
            cfg,
            window.SnapPythonConfig || {}
        );
    }, { ...config });
}

/**
 * Wait until the extension has loaded and, unless it was told to stay
 * closed, the pane is open with its editor ready.
 */
async function waitForPane(page, { closed = false } = {}) {
    await page.waitForFunction(
        () => window.SnapPython && window.SnapPython.isLoading === false,
        null,
        { timeout: 30000 }
    );
    const error = await page.evaluate(() =>
        window.SnapPython.error ? String(window.SnapPython.error) : null);
    if (error) {
        throw new Error('the Python extension failed to load: ' + error);
    }
    if (!closed) {
        await page.waitForFunction(
            () => window.CodePane.pane.isOpen() && !!window.CodePane.pane.editor,
            null,
            { timeout: 30000 }
        );
    }
}

/**
 * Open python.html and wait for the pane.
 *   options.query   e.g. '?view=code'
 *   options.config  merged into window.SnapPythonConfig
 *   options.closed  the pane is expected to stay closed (view: 'none')
 */
async function loadPython(page, options = {}) {
    await configurePython(page, options.config);
    await page.goto('/python.html' + (options.query || ''));
    await page.waitForFunction(() => {
        const ide = typeof world !== 'undefined' && world !== null &&
            world.children.find(m => m instanceof IDE_Morph);
        return ide && ide.currentSprite && ide.palette &&
            ide.palette.contents.children.length > 0;
    }, null, { timeout: 30000 });
    await dismissNagDialogs(page);
    await waitForPane(page, { closed: !!options.closed });
    return page;
}

/** Evaluate fn(ide, arg) in the page (like snapEval). */
function ideEval(page, fn, arg) {
    return page.evaluate(
        ([src, a]) => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            // eslint-disable-next-line no-eval
            return eval(`(${src})`)(ide, a);
        },
        [fn.toString(), arg]
    );
}

/**
 * The geometry of the window, the canvas, the IDE and the pane, in CSS
 * pixels. The canvas - the Morphic world - fills the window; the IDE and
 * the pane are two morphs that share it. `pane` is the pane's element in
 * the page (its place in the parallel accessibility tree), `paneMorph`
 * what Morphic draws.
 */
async function layout(page) {
    // (the pane's element follows its morph at the end of the display
    // cycle, see frame())
    await frame(page);
    return page.evaluate(() => {
        const canvas = world.worldCanvas.getBoundingClientRect(),
            pane = document.getElementById('codepane'),
            box = pane ? pane.getBoundingClientRect() : null,
            root = world.a11yRoot ? world.a11yRoot.getBoundingClientRect() : null,
            ide = world.children.find(m => m instanceof IDE_Morph),
            docked = window.CodePane && window.CodePane.dock.isOpen ?
                window.CodePane.dock.morph : null,
            rect = r => r && {
                left: Math.round(r.left),
                top: Math.round(r.top),
                width: Math.round(r.width),
                height: Math.round(r.height)
            },
            morph = m => m && {
                left: Math.round(m.left() * ZOOM),
                top: Math.round(m.top() * ZOOM),
                width: Math.round(m.width() * ZOOM),
                height: Math.round(m.height() * ZOOM)
            };
        return {
            window: { width: window.innerWidth, height: window.innerHeight },
            canvas: rect(canvas),
            ide: morph(ide),
            pane: rect(box),
            paneMorph: morph(docked),
            a11yRoot: rect(root),
            world: {
                width: Math.round(world.width() * ZOOM),
                height: Math.round(world.height() * ZOOM)
            },
            order: world.children.map(m => m.constructor.name)
        };
    });
}

/** Run axe on the given selector (default: the pane) and list violations. */
async function axeViolations(page, selector = '#codepane', disabled = []) {
    const results = await new AxeBuilder({ page })
        .include(selector)
        .withTags(AXE_TAGS)
        .disableRules(disabled)
        .analyze();
    return results.violations.map(v => ({
        rule: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map(n => n.target.join(' '))
    }));
}

/** The accessible name / role of the focused element. */
function focused(page) {
    return page.evaluate(() => {
        const el = document.activeElement;
        if (!el) { return null; }
        return {
            id: el.id || null,
            tag: el.tagName.toLowerCase(),
            role: el.getAttribute('role'),
            label: el.getAttribute('aria-label') ||
                (el.textContent || '').trim().slice(0, 60),
            inPane: !!el.closest('#codepane')
        };
    });
}

/** Switch Snap! to its bright theme (the default is dark). */
async function setBrightTheme(page, bright = true) {
    await page.evaluate(isBright => {
        const ide = world.children.find(m => m instanceof IDE_Morph);
        if (isBright) {
            ide.setBrightTheme();
        } else {
            ide.setDefaultTheme();
        }
        ide.refreshIDE();
    }, bright);
    // refreshIDE rebuilds the IDE asynchronously (serialize + reload)
    await page.waitForFunction(isBright =>
        document.getElementById('codepane') &&
            document.getElementById('codepane').classList
                .contains('codepane-dark') === !isBright,
        bright, { timeout: 15000 });
}

/**
 * Replace the current sprite's scripts. `scripts` is one script's blocks
 * (XML) or an array of them; each becomes a script of its own, top to
 * bottom.
 */
function setScripts(page, scripts) {
    const list = Array.isArray(scripts) ? scripts : [scripts];
    const xml = '<scriptsonly app="Snap! tests" version="2">' +
        list.map((blocks, i) =>
            `<script x="20" y="${20 + i * 150}">${blocks}</script>`).join('') +
        '</scriptsonly>';
    return ideEval(page, (ide, source) => {
        // the serializer finds custom blocks through its current scene
        // (see SnapSerializer.prototype.loadScriptModel)
        ide.serializer.scene = new Scene(ide.stage);
        try {
            ide.currentSprite.synchScriptsFrom(source);
        } finally {
            ide.serializer.scene = new Scene();
        }
    }, xml);
}

/** The Python the generator writes for the current sprite. */
function generated(page) {
    return ideEval(page, ide =>
        window.SnapPython.generate(ide.currentSprite, ide).text);
}

/** The Python the generator writes for the global scope. */
function generatedGlobal(page) {
    return ideEval(page, ide => window.SnapPython.generate(null, ide).text);
}

/**
 * Declare variables and load custom blocks (a <blocks> XML string) the
 * way a project would have them.
 */
function prepareProject(page, { variables = {}, blocks = null } = {}) {
    return ideEval(page, (ide, arg) => {
        (arg.variables.global || []).forEach(name =>
            ide.globalVariables.addVar(name, 0));
        (arg.variables.sprite || []).forEach(name =>
            ide.currentSprite.variables.addVar(name, 0));
        if (arg.blocks) {
            ide.rawOpenBlocksString(arg.blocks, '', true);
            // (blocks that are imported make a project ask before its
            // Python runs; these are the test's own)
            window.SnapPython.trust.allow(ide);
        }
    }, { variables, blocks });
}

/**
 * The project that is open is the user's own: its Python runs without
 * asking (libraries/python/trust.js). For tests that open a project of
 * their own making and are not about the question.
 */
function allowPython(page) {
    return page.evaluate(() => window.SnapPython.trust.allow());
}

/** The dialog that asks whether the Python of a project may run. */
function pythonQuestion(page) {
    return page.getByRole('dialog', { name: 'Run Python?' });
}

/**
 * Answer it, 'Yes' or 'No', the way a user does: once it has been there
 * long enough for a "Yes" to count (trust.js, trust.patience).
 */
async function answerPython(page, answer) {
    const question = pythonQuestion(page);
    await expect(question).toBeVisible();
    await page.waitForFunction(() => {
        const dialog = window.SnapPython.trust.dialog;
        return dialog && Date.now() >= dialog.acceptFrom;
    });
    await press(question.getByRole('button', { name: answer }));
    await expect(question).toHaveCount(0);
}

/**
 * Compile Python sources with real CPython (the extension's own Pyodide,
 * installed in libraries/python/vendor) and answer the error message for each
 * source that does not compile. `sources` is {name: text}.
 */
function pythonSyntaxErrors(page, sources) {
    return page.evaluate(async files => {
        await window.SnapPython.runtime.load();
        const check = window.SnapPython.runtime.pyodide.runPython(`
def _check(name, source):
    try:
        compile(source, name, "exec")
        return None
    except SyntaxError as error:
        return f"{name}:{error.lineno}: {error.msg}: {(error.text or '').strip()}"
_check
`);
        const errors = [];
        Object.keys(files).forEach(name => {
            const error = check(name, files[name]);
            if (error) { errors.push(error); }
        });
        check.destroy();
        return errors;
    }, sources);
}

/** Load Python (Pyodide) and wait until it is ready. */
async function loadRuntime(page) {
    await page.evaluate(() =>
        window.SnapPython.runtime.load().then(() => true));
}

/** The text of the pane's console. */
function consoleText(page) {
    return page.evaluate(() => {
        window.SnapPython.runtime.flush();
        return window.CodePane.pane.consoleText();
    });
}

/** What the program is doing: idle | loading | running | listening. */
function runState(page) {
    return page.evaluate(() => window.SnapPython.runtime.state);
}

/**
 * Put Python into the pane's documents and press Run.
 *   source          the current sprite's document
 *   options.global  the Global document
 *   options.stage   the Stage document
 *   options.docs    {document id: text} for anything else
 *   options.wait    false: answer as soon as the program has started
 * Answers {started, state, status, out, markers, alert} once the program
 * has ended or is only waiting for events.
 */
async function runPython(page, source, options = {}) {
    const started = await page.evaluate(([src, opts]) => {
        const pane = window.CodePane.pane,
            ide = window.SnapPython.ide,
            sprite = 'sprite:' + ide.currentSprite.name;
        pane.clearConsole();
        pane.documents.forEach(doc => pane.setText(doc.id, ''));
        pane.setText(sprite, src);
        if (opts.global) { pane.setText('global', opts.global); }
        if (opts.stage) { pane.setText('stage', opts.stage); }
        Object.keys(opts.docs || {}).forEach(id =>
            pane.setText(id, opts.docs[id]));
        return window.SnapPython.runtime.run();
    }, [source, { global: options.global, stage: options.stage, docs: options.docs }]);
    if (options.wait !== false) {
        await page.waitForFunction(
            () => ['idle', 'listening'].includes(window.SnapPython.runtime.state),
            null,
            { timeout: options.timeout || 15000 }
        );
    }
    return { started, ...(await programState(page)) };
}

/** A snapshot of the program and the pane after / during a run. */
function programState(page) {
    return page.evaluate(() => {
        const pane = window.CodePane.pane,
            runtime = window.SnapPython.runtime,
            // what was last said assertively (Snap!'s own live region)
            live = world.a11yLiveRegion,
            markers = {};
        runtime.flush();
        pane.documents.forEach(doc => {
            if (doc.markers && doc.markers.length) {
                markers[doc.id] = doc.markers.map(m => [m.line, m.message]);
            }
        });
        return {
            state: runtime.state,
            status: pane.statusText,
            out: pane.consoleText(),
            markers,
            alert: live && live.getAttribute('role') === 'alert' ?
                live.textContent : '',
            active: pane.activeId,
            threads: window.SnapPython.scheduler.threads.size
        };
    });
}

/** Put the current sprite back to the middle, facing right, pen up. */
function resetSprite(page) {
    return ideEval(page, ide => {
        // (an error in the stage's code selects the stage)
        const sprite = ide.currentSprite instanceof SpriteMorph ?
            ide.currentSprite : ide.sprites.asArray()[0];
        if (ide.currentSprite !== sprite) {
            ide.selectSprite(sprite);
        }
        ide.stage.removeAllClones();
        sprite.gotoXY(0, 0);
        sprite.setHeading(90);
        sprite.up();
        sprite.clear();
        sprite.stopTalking();
        sprite.show();
    });
}

/** Where the current sprite is. */
function spriteState(page) {
    return ideEval(page, ide => {
        const sprite = ide.currentSprite,
            round = n => Math.round(n * 1000) / 1000;
        return {
            x: round(sprite.xPosition()),
            y: round(sprite.yPosition()),
            direction: round(sprite.direction())
        };
    });
}

/**
 * The current sprite's scripts as Snap! XML, top to bottom, without their
 * positions. Comment widths are left out (text does not carry them).
 */
function scriptsXML(page) {
    return ideEval(page, ide =>
        ide.currentSprite.scripts.sortedElements().map(morph =>
            (morph instanceof BlockMorph ?
                new SnapSerializer().serialize(morph)
                    .replace(/<comment w="[^"]*" collapsed="[^"]*">/g,
                        '<comment>') :
                'NOTE: ' + morph.text())));
}

/**
 * Turn Python text into blocks, the way typing it into the pane does
 * (minus the wait for the typing to stop). `id` is the document:
 * 'sprite:<name>' (default: the current sprite), 'stage' or 'global'.
 * Works with the pane open or closed. Answers {ok, errors}.
 */
function applyPython(page, text, id) {
    return page.evaluate(async ([source, docId]) => {
        const ide = window.SnapPython.ide,
            project = window.CodePane.project,
            pane = window.CodePane.pane,
            doc = docId || 'sprite:' + ide.currentSprite.name;
        let result;
        if (pane.isOpen()) {
            pane.setText(doc, source);
            const ok = await project.pushText(doc);
            return {
                ok,
                errors: (pane.document(doc).markers || []).map(m =>
                    [m.line, m.message])
            };
        }
        result = await window.SnapPython.parse(
            source,
            doc === 'global' ? null :
                (doc === 'stage' ? ide.stage : ide.currentSprite),
            ide
        );
        if (result.ok) { result.apply(); }
        return {
            ok: result.ok,
            errors: result.errors.map(m => [m.line, m.message])
        };
    }, [text, id || null]);
}

/**
 * Blocks -> text -> blocks for the current sprite: generate the text of
 * what is there, throw the scripts away and build them again from the
 * text alone. Answers {text, before, after, textAfter} - the scripts' XML
 * before and after, and what the new blocks generate (without the memory
 * of the text they were made from).
 */
function roundTrip(page) {
    return page.evaluate(async () => {
        const ide = window.SnapPython.ide,
            sprite = ide.currentSprite,
            xml = () => sprite.scripts.sortedElements()
                .filter(morph => morph instanceof BlockMorph)
                .map(block => new SnapSerializer().serialize(block)
                    .replace(/<comment w="[^"]*" collapsed="[^"]*">/g,
                        '<comment>')),
            text = window.SnapPython.generate(sprite, ide).text,
            before = xml(),
            result = await window.SnapPython.parse(text, sprite, ide);
        if (!result.ok) {
            return { text, before, errors: result.errors };
        }
        sprite.scripts.children.slice().forEach(morph => morph.destroy());
        result.apply();
        const after = xml();
        sprite.scripts.children.forEach(morph =>
            window.SnapPython.chunks.delete(morph));
        return {
            text,
            before,
            after,
            textAfter: window.SnapPython.generate(sprite, ide).text
        };
    });
}

/** Strip "@script / def script_1():" and one level of indentation. */
function functionBody(text) {
    const lines = text.replace(/\n$/, '').split('\n');
    const start = lines.findIndex(line => line.startsWith('def '));
    return lines.slice(start + 1)
        .map(line => line.replace(/^ {4}/, ''))
        .join('\n');
}

/**
 * The question that is up on the stage - Snap!'s "ask", which is also
 * Python's input(): {kind, question, bubble, label, name, button, keyboard,
 * hasKeyboard} or null if nothing is being asked.
 *   kind         'text' (an answer is typed) | 'choice' (a menu of answers)
 *   question     what was asked
 *   bubble       what the sprite says (a sprite asks in a speech bubble)
 *   label        what the answer box itself says (the stage and hidden
 *                sprites ask there)
 *   name/button  the accessible names of the answer field and its button
 *                in the parallel DOM
 *   keyboard     the accessible name of Morphic's key receiver
 *   hasKeyboard  whether that has the native focus
 */
function stageQuestion(page) {
    return page.evaluate(() => {
        const ide = window.SnapPython.ide,
            stage = ide.stage,
            world = ide.world(),
            prompter = stage.children.find(morph =>
                (morph instanceof StagePrompterMorph ||
                    morph instanceof StagePickerMorph) && !morph.isDone),
            asker = stage.children.concat([stage]).find(morph =>
                morph.talkBubble && morph.talkBubble()),
            name = id => {
                const element = document.getElementById(id);
                return element ? element.getAttribute('aria-label') : null;
            };
        if (!prompter) { return null; }
        return {
            kind: prompter instanceof StagePickerMorph ? 'choice' : 'text',
            question: prompter.pythonQuestion,
            bubble: asker ? String(asker.talkBubble().contents) : null,
            label: prompter.label ? prompter.label.text : null,
            name: name('snap-answer'),
            button: name('snap-answer-accept'),
            keyboard: world.keyboardHandler.getAttribute('aria-label'),
            hasKeyboard: document.activeElement === world.keyboardHandler
        };
    });
}

/**
 * Answer the question on the stage the way a user does: type the text
 * into the answer field and press Enter (a choice is picked from the
 * menu). `question`, if given, is what has to be asked. Answers what
 * stageQuestion() said before the answer went in.
 */
async function answerOnStage(page, text, question) {
    let asked = null;
    await expect.poll(async () => {
        asked = await stageQuestion(page);
        return asked === null ? null :
            (question === undefined ? true : asked.question);
    }, { timeout: 15000 }).toBe(question === undefined ? true : question);
    await page.evaluate(() => {
        const stage = window.SnapPython.ide.stage;
        window.pyTestPrompter = stage.children.find(morph =>
            (morph instanceof StagePrompterMorph ||
                morph instanceof StagePickerMorph) && !morph.isDone);
    });
    if (asked.kind === 'choice') {
        await page.evaluate(choice => {
            const item = window.pyTestPrompter.children.find(each =>
                each.labelString === choice);
            item.trigger();
        }, text);
    } else {
        if (!asked.hasKeyboard) {
            // somebody went elsewhere meanwhile: click into the field
            const point = await page.evaluate(() => {
                const field = window.pyTestPrompter.inputField,
                    canvas = window.SnapPython.ide.world().worldCanvas
                        .getBoundingClientRect(),
                    center = field.center();
                return { x: canvas.left + center.x, y: canvas.top + center.y };
            });
            await page.mouse.click(point.x, point.y);
        }
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
    }
    // the answer is in when the box is gone from the stage
    await page.waitForFunction(() => !window.SnapPython.ide.stage.children
        .includes(window.pyTestPrompter), null, { timeout: 15000 });
    return asked;
}

module.exports = {
    VENDOR,
    PRESS,
    press,
    frame,
    stageQuestion,
    answerOnStage,
    watchForeignHosts,
    snapOwnHosts,
    setScripts,
    generated,
    generatedGlobal,
    prepareProject,
    allowPython,
    pythonQuestion,
    answerPython,
    pythonSyntaxErrors,
    functionBody,
    scriptsXML,
    applyPython,
    roundTrip,
    loadRuntime,
    consoleText,
    runState,
    runPython,
    programState,
    resetSprite,
    spriteState,
    AXE_TAGS,
    configurePython,
    waitForPane,
    loadPython,
    ideEval,
    layout,
    axeViolations,
    focused,
    setBrightTheme
};
