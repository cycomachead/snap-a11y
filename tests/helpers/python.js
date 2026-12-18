// Shared helpers for the Snap! + Python page (python.html).
//
// Pyodide and Monaco are served from tests/node_modules through
// window.SnapPythonConfig, so the suite never touches a CDN.

const LOCAL_CONFIG = {
    pyodideURL: '/tests/node_modules/pyodide/',
    monacoURL: '/tests/node_modules/monaco-editor/min/vs',
    remember: false,
    syncDelay: 150
};

/**
 * Open python.html and wait until Snap!, the editor and Python are ready.
 * options: { view: 'split' | 'python' | 'blocks', query: 'a=b',
 *            hash: '#open:...', config: {} }
 */
async function loadPython(page, options = {}) {
    const config = Object.assign({}, LOCAL_CONFIG, options.config || {});
    const params = [];
    if (options.view) {params.push('view=' + options.view); }
    if (options.query) {params.push(options.query); }
    await page.addInitScript(cfg => {
        window.SnapPythonConfig = cfg;
    }, config);
    await page.goto('/python.html' +
        (params.length ? '?' + params.join('&') : '') + (options.hash || ''));
    await page.waitForFunction(
        () => document.body.dataset.ready === 'true',
        null,
        { timeout: 60000 }
    );
    return page;
}

/**
 * Evaluate a function in the page with the application object:
 * py(page, app => app.active)
 */
function py(page, fn, arg) {
    return page.evaluate(
        ([src, a]) => {
            // eslint-disable-next-line no-eval
            return eval(`(${src})`)(window.SnapPython.app, a);
        },
        [fn.toString(), arg]
    );
}

/**
 * Replace the text of the active file as if the user had typed it, and
 * wait until it has been translated to blocks (if the file is linked).
 * Answers the text of the sync status line.
 */
function setText(page, source) {
    return py(page, async (app, src) => {
        const file = app.activeFile();
        app.editor.setText(file.name, src);
        file.text = src;
        app.emit('text-changed', file, src);
        if (app.sync) {await app.sync.flush(); }
        return document.getElementById('sync-status').textContent;
    }, source);
}

/**
 * Put `source` into a new plain (not blocks-linked) file and make it the
 * active one.
 */
function newPlainFile(page, name, source) {
    return py(page, (app, [n, src]) => {
        app.addFile(n, src, { activate: true });
    }, [name, source]);
}

/**
 * Run the active file and wait for it to end. Answers
 * { error, stopped, output } where output is the console text.
 */
async function run(page, options = {}) {
    const result = await py(page, async (app, timeout) => {
        const outcome = await Promise.race([
            app.run(),
            new Promise(resolve => setTimeout(
                () => resolve({ timedOut: true }),
                timeout
            ))
        ]);
        // let the console render
        await new Promise(resolve => requestAnimationFrame(
            () => requestAnimationFrame(resolve)
        ));
        return Object.assign({}, outcome, { output: app.console.text() });
    }, options.timeout || 20000);
    return result;
}

/** The console's text, including what is not rendered yet. */
function consoleText(page) {
    return py(page, app => app.console.text());
}

/** The Python the current sprite's blocks translate to. */
function generated(page) {
    return py(page, app => {
        const file = app.fileForSprite(app.ide.currentSprite.name);
        return app.sync.generate(file.spriteRef, file);
    });
}

/** Replace the current sprite's scripts with the given script XML. */
function setScripts(page, scriptsXML) {
    return py(page, async (app, xml) => {
        const sprite = app.ide.currentSprite;
        sprite.synchScriptsFrom(
            '<scriptsonly app="test" version="2">' + xml + '</scriptsonly>'
        );
        // the sync notices the edit by polling ide.version
        await new Promise(resolve => setTimeout(resolve, 450));
        return app.editor.getText(app.fileForSprite(sprite.name).name);
    }, scriptsXML);
}

/** Selectors of all blocks in the current sprite's scripts, in order. */
function selectors(page) {
    return py(page, app => {
        const result = [];
        app.ide.currentSprite.scripts.children
            .filter(morph => morph instanceof BlockMorph)
            .sort((a, b) => a.top() - b.top())
            .forEach(top => top.allChildren().forEach(morph => {
                // (the variable blobs inside "script variables", loop
                // and ring headers are templates, not part of the code)
                if (morph instanceof BlockMorph &&
                        !(morph.parent instanceof TemplateSlotMorph)) {
                    result.push(morph.selector === 'evaluateCustomBlock' ?
                        'custom:' + morph.blockSpec :
                        morph.selector);
                }
            }));
        return result;
    });
}

module.exports = {
    LOCAL_CONFIG,
    loadPython,
    py,
    setText,
    newPlainFile,
    run,
    consoleText,
    generated,
    setScripts,
    selectors
};
