// Helpers for the Python mode (python.html) specs.
//
// The page downloads Pyodide (CPython for WebAssembly, ~10 MB per worker)
// and Monaco from the jsDelivr CDN. Every Playwright test gets a fresh
// browser context, i.e. an empty HTTP cache, so `cacheCdn` keeps a copy of
// every CDN response on disk (tests/.cdn-cache/, cached by CI) and serves it
// from there.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CACHE_DIR = path.join(__dirname, '..', '.cdn-cache');
const CDN = 'https://cdn.jsdelivr.net/';

async function cacheCdn(context) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    await context.route(CDN + '**', async route => {
        const url = route.request().url(),
            key = crypto.createHash('sha1').update(url).digest('hex'),
            body = path.join(CACHE_DIR, key),
            meta = body + '.json';
        if (fs.existsSync(body) && fs.existsSync(meta)) {
            const headers = JSON.parse(fs.readFileSync(meta, 'utf8'));
            return route.fulfill({ status: 200, headers, body: fs.readFileSync(body) });
        }
        let response;
        try {
            response = await route.fetch();
        } catch (error) {
            return route.abort();
        }
        const buffer = await response.body();
        if (response.status() === 200) {
            const headers = {};
            for (const name of ['content-type', 'access-control-allow-origin',
                'cross-origin-resource-policy']) {
                const value = response.headers()[name];
                if (value) { headers[name] = value; }
            }
            headers['access-control-allow-origin'] = '*';
            headers['cross-origin-resource-policy'] = 'cross-origin';
            fs.writeFileSync(body, buffer);
            fs.writeFileSync(meta, JSON.stringify(headers));
        }
        return route.fulfill({ response, body: buffer });
    });
}

/**
 * Open python.html and wait until Snap!, the editor and the language
 * service are ready. Options:
 *   query      extra query string, e.g. '?editor=textarea'
 *   runtime    also wait for the runtime worker (default true)
 */
async function loadPythonMode(page, options = {}) {
    await cacheCdn(page.context());
    await page.goto('/python.html' + (options.query || ''));
    await page.waitForFunction(
        () => document.body.dataset.ready === 'true',
        null, { timeout: 120000 }
    );
    if (options.runtime !== false) {
        await waitForRuntime(page, ['idle', 'done']);
    }
    return page;
}

async function waitForRuntime(page, states, timeout = 120000) {
    await page.waitForFunction(
        states => states.includes(window.pythonMode.runtime.state),
        states, { timeout }
    );
}

/** Replace the editor's text (as if typed) and wait for the sync. */
async function setPython(page, text, { sync = true } = {}) {
    await page.evaluate(text => {
        window.pythonMode.editor.setValue(text);
        window.pythonMode.textChanged();
    }, text);
    if (sync) {
        await page.evaluate(() => window.pythonMode.syncTextToBlocks());
    }
}

async function runProgram(page, { until = ['done', 'error', 'listening', 'stopped'] } = {}) {
    await page.evaluate(() => window.pythonMode.run());
    await page.waitForFunction(() => window.pythonMode.runtime.state === 'running' ||
        ['done', 'error', 'listening', 'stopped'].includes(window.pythonMode.runtime.state));
    await waitForRuntime(page, until, 60000);
    // let the console and the renderer catch up
    await page.waitForTimeout(200);
}

function consoleText(page) {
    return page.evaluate(() => document.getElementById('output').textContent);
}

function editorText(page) {
    return page.evaluate(() => window.pythonMode.editor.getValue());
}

/** Selectors of the current sprite's top-level blocks, script by script. */
function spriteScripts(page) {
    return page.evaluate(() => {
        const sprite = window.pythonMode.ide.currentSprite;
        return sprite.scripts.children
            .filter(m => m.selector || m.definition)
            .sort((a, b) => a.top() - b.top())
            .map(top => {
                const list = [];
                let block = top;
                while (block) {
                    list.push(block.selector === 'evaluateCustomBlock' ?
                        block.blockSpec : block.selector);
                    block = block.nextBlock ? block.nextBlock() : null;
                }
                return list;
            });
    });
}

module.exports = {
    cacheCdn,
    loadPythonMode,
    waitForRuntime,
    setPython,
    runProgram,
    consoleText,
    editorText,
    spriteScripts
};
