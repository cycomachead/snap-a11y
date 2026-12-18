// Shared helpers for the Python code pane tests (specs/9x-python-*).
//
// The pane is ordinary DOM, so most assertions are plain Playwright
// locators; state inside Snap! or the extension is read with page.evaluate.
//
// Third-party components are served from tests/node_modules so the suite
// does not depend on a CDN: the versions pinned in package.json are the
// versions the extension pins in libraries/python/init.js (asserted in
// 90-python-pane.spec.js).

const AxeBuilder = require('@axe-core/playwright').default;
const { dismissNagDialogs } = require('./snap');

const LOCAL_COMPONENTS = {
    pyodideURL: '/tests/node_modules/pyodide/',
    monacoURL: '/tests/node_modules/monaco-editor/min/vs'
};

// the rule sets every axe scan in this suite uses (same as 70-axe.spec.js)
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

/**
 * Make the extension load Pyodide / Monaco from tests/node_modules. Must be
 * called before the page navigates. Extra config (e.g. {editor: 'textarea'})
 * is merged in.
 */
async function configurePython(page, config = {}) {
    await page.addInitScript(cfg => {
        window.SnapPythonConfig = Object.assign(
            {},
            cfg,
            window.SnapPythonConfig || {}
        );
    }, { ...LOCAL_COMPONENTS, ...config });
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

/** The geometry of the canvas, the pane and the window. */
function layout(page) {
    return page.evaluate(() => {
        const canvas = world.worldCanvas.getBoundingClientRect(),
            pane = document.getElementById('codepane'),
            box = pane ? pane.getBoundingClientRect() : null,
            root = world.a11yRoot ? world.a11yRoot.getBoundingClientRect() : null,
            rect = r => r && {
                left: Math.round(r.left),
                top: Math.round(r.top),
                width: Math.round(r.width),
                height: Math.round(r.height)
            };
        return {
            window: { width: window.innerWidth, height: window.innerHeight },
            canvas: rect(canvas),
            pane: rect(box),
            a11yRoot: rect(root),
            world: { width: world.width(), height: world.height() }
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
        }
    }, { variables, blocks });
}

/**
 * Compile Python sources with real CPython (Pyodide from
 * tests/node_modules) and answer the error message for each source that
 * does not compile. `sources` is {name: text}.
 */
function pythonSyntaxErrors(page, sources) {
    return page.evaluate(async ([files, url]) => {
        if (!window.testPyodide) {
            const module = await import(url + 'pyodide.mjs');
            window.testPyodide = await module.loadPyodide({ indexURL: url });
        }
        const check = window.testPyodide.runPython(`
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
        return errors;
    }, [sources, LOCAL_COMPONENTS.pyodideURL]);
}

/** Strip "@script / def script_1():" and one level of indentation. */
function functionBody(text) {
    const lines = text.replace(/\n$/, '').split('\n');
    const start = lines.findIndex(line => line.startsWith('def '));
    return lines.slice(start + 1)
        .map(line => line.replace(/^ {4}/, ''))
        .join('\n');
}

module.exports = {
    LOCAL_COMPONENTS,
    setScripts,
    generated,
    generatedGlobal,
    prepareProject,
    pythonSyntaxErrors,
    functionBody,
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
