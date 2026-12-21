// Python that comes with a project asks before it runs
// (libraries/python/trust.js, and the bookkeeping in init.js).
//
// Blocks are confined, Python is not: "import js" is the page. A project
// that was made in the page is the user's own; one that was opened - from
// a file, the cloud, a link - asks, once, before any of its Python runs.

const { test, expect } = require('@playwright/test');
const {
    press, loadPython, loadRuntime, ideEval, runState, consoleText,
    allowPython, pythonQuestion, answerPython, axeViolations
} = require('../helpers/python');

const TEXTAREA = { config: { editor: 'textarea', preload: false } };

const editor = page => page.locator('#cp-textarea');
const toolbar = page => page.getByRole('toolbar', { name: 'Code pane' });
const status = page => page.locator('#cp-status');

// two scripts for the green flag and one for a key, each with Python in
// it that the blocks cannot say: three scripts that have to ask
const PROGRAM = [
    'import math',
    '',
    '@when_flag_clicked',
    'def go():',
    '    say(math.factorial(5))',
    '',
    '@when_key_pressed("space")',
    'def more():',
    '    say(math.factorial(6))',
    ''
].join('\n');

function settled(page) {
    return page.waitForFunction(() =>
        window.CodePane.pane.statusText === 'Blocks are up to date',
    null, { timeout: 30000 });
}

const bubble = page => ideEval(page, ide => {
    const morph = ide.currentSprite.talkBubble();
    return morph ? String(morph.contents) : null;
});

const trusted = page => page.evaluate(() => window.SnapPython.trust.isTrusted());

// what the scripts of the page have made of Python so far: nothing has
// run as long as no thread was ever started
const threadsStarted = page => page.evaluate(() =>
    window.SnapPython.scheduler.nextId - 1);

/** The project of PROGRAM as a file - made in a page of its own. */
async function programFile(browser) {
    const context = await browser.newContext(),
        page = await context.newPage();
    await loadPython(page, TEXTAREA);
    await loadRuntime(page);
    await editor(page).fill(PROGRAM);
    await settled(page);
    const xml = await ideEval(page, ide => ide.getProjectXML());
    await context.close();
    return xml;
}

async function open(page, xml) {
    await ideEval(page, (ide, source) => ide.openProjectString(source), xml);
    await expect(editor(page)).toHaveValue(PROGRAM);
    await page.waitForFunction(() =>
        !/Editing/.test(window.CodePane.pane.statusText));
}

test.describe('python trust: a project of one\'s own', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    test('what is typed into the project the page starts with runs without a question', async ({ page }) => {
        expect(await trusted(page)).toBe(true);
        await editor(page).fill('print("mine")\n');
        await press(toolbar(page).getByRole('button', { name: 'Run', exact: true }));
        await expect.poll(() => consoleText(page), { timeout: 60000 }).toBe('mine\n');
        await expect(pythonQuestion(page)).toHaveCount(0);
    });

    test('a new project is the user\'s own, and so is a new scene', async ({ page }) => {
        await ideEval(page, ide => ide.newProject());
        expect(await trusted(page)).toBe(true);
        await ideEval(page, ide => ide.createNewScene());
        expect(await ideEval(page, ide => ide.scenes.length())).toBe(2);
        expect(await page.evaluate(() => {
            const ide = window.SnapPython.ide;
            return ide.scenes.asArray().map(scene =>
                window.SnapPython.trust.own.has(scene));
        })).toEqual([true, true]);
    });

    test('it stays the user\'s own when Snap! itself reads it in again: bigger blocks, another look', async ({ page }) => {
        await loadRuntime(page);
        await editor(page).fill(PROGRAM);
        await settled(page);
        const scene = await page.evaluateHandle(() => window.SnapPython.ide.scene);
        await ideEval(page, ide => ide.setBlocksScale(1.25));
        await expect.poll(() => page.evaluate(before =>
            window.SnapPython.ide.scene !== before, scene)).toBe(true);
        expect(await trusted(page)).toBe(true);
        const second = await page.evaluateHandle(() => window.SnapPython.ide.scene);
        await ideEval(page, ide => ide.refreshIDE());
        await expect.poll(() => page.evaluate(before =>
            window.SnapPython.ide.scene !== before, second)).toBe(true);
        expect(await trusted(page)).toBe(true);
        // (nothing of the text that was written is kept afterwards)
        expect(await page.evaluate(() => [
            window.SnapPython.trust.written,
            window.SnapPython.trust.reopening
        ])).toEqual([null, null]);
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(() => bubble(page), { timeout: 60000 }).toBe('120');
        await expect(pythonQuestion(page)).toHaveCount(0);
        await ideEval(page, ide => ide.setBlocksScale(1));
    });

    test('blocks that are imported into it make it ask', async ({ page }) => {
        await editor(page).fill('print("mine")\n');
        await ideEval(page, ide => ide.droppedText(
            '<blocks app="Snap! 12, https://snap.berkeley.edu" version="2">' +
            '<block-definition s="borrowed" type="command" category="other">' +
            '<header></header><code></code><translations></translations>' +
            '<inputs></inputs></block-definition></blocks>',
            'borrowed',
            ''
        ));
        await expect.poll(() => trusted(page)).toBe(false);
        await press(toolbar(page).getByRole('button', { name: 'Run', exact: true }));
        await expect(pythonQuestion(page)).toBeVisible();
        await answerPython(page, 'Yes');
        await expect.poll(() => consoleText(page), { timeout: 60000 }).toBe('mine\n');
        expect(await trusted(page)).toBe(true);
    });

    test('a Python file that the user opens in the pane does not: it is theirs to read and to run', async ({ page }) => {
        await ideEval(page, ide =>
            ide.droppedText('THREE = 3\n', 'three.py', 'text/x-python'));
        await expect(page.getByRole('tab', { name: 'three.py' })).toBeVisible();
        expect(await trusted(page)).toBe(true);
    });
});

test.describe('python trust: a project that was opened', () => {
    let file;

    test.beforeAll(async ({ browser }) => {
        file = await programFile(browser);
    });

    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
        await open(page, file);
    });

    test('asks before a block runs Python - once, whatever is waiting - and "Yes" lets it run', async ({ page }) => {
        const before = await threadsStarted(page);
        expect(await trusted(page)).toBe(false);
        await ideEval(page, ide => ide.runScripts());
        const question = pythonQuestion(page);
        await expect(question).toBeVisible();
        // one of Snap!'s dialogs, and one only, for the two scripts
        expect(await page.evaluate(() =>
            world.children.filter(morph => morph instanceof DialogBoxMorph)
                .map(morph => morph.labelString))).toEqual(['Run Python?']);
        await expect(question).toHaveAttribute('aria-modal', 'true');
        await expect(question).toHaveAttribute('aria-description',
            /This project comes with Python code\./);
        await expect(question).toHaveAttribute('aria-description',
            /it can do everything this page can\./);
        await expect(question).toHaveAttribute('aria-description',
            /only if you trust where the project comes from/);
        // nothing has run, and nothing does while the question is up
        await page.waitForTimeout(300);
        expect(await threadsStarted(page)).toBe(before);
        expect(await bubble(page)).toBe(null);
        // the scripts wait for the answer
        expect(await ideEval(page, ide => ide.stage.threads.processes
            .filter(process => process.isRunning()).length)).toBe(2);
        await answerPython(page, 'Yes');
        await expect(question).toHaveCount(0);
        await expect.poll(() => bubble(page), { timeout: 60000 }).toBe('120');
        // the project is the user's own now: nothing asks again
        expect(await trusted(page)).toBe(true);
        await ideEval(page, ide => ide.stage.fireKeyEvent('space', true));
        await expect.poll(() => bubble(page)).toBe('720');
        await expect(question).toHaveCount(0);
    });

    test('"No" runs none of it; nothing asks again until the user tries anew', async ({ page }) => {
        const before = await threadsStarted(page);
        const question = pythonQuestion(page);
        await ideEval(page, ide => ide.runScripts());
        await expect(question).toBeVisible();
        await answerPython(page, 'No');
        await expect(question).toHaveCount(0);
        await expect(status(page)).toHaveText('Python was not allowed to run in this project');
        // the scripts end with that as their error
        await expect.poll(() => ideEval(page, ide => ide.stage.threads.processes
            .filter(process => process.isRunning()).length)).toBe(0);
        expect(await ideEval(page, ide => ide.currentSprite.scripts.children
            .filter(top => top.getHighlight && top.getHighlight()).length))
            .toBeGreaterThan(0);
        // a key does not bring the question back - it is not the user
        // trying to run the project again
        await ideEval(page, ide => ide.stage.fireKeyEvent('space', true));
        await page.waitForTimeout(400);
        await expect(question).toHaveCount(0);
        expect(await bubble(page)).toBe(null);
        expect(await threadsStarted(page)).toBe(before);
        expect(await trusted(page)).toBe(false);
        // the green flag does
        await ideEval(page, ide => ide.runScripts());
        await expect(question).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(question).toHaveCount(0);
        expect(await threadsStarted(page)).toBe(before);
        expect(await trusted(page)).toBe(false);
    });

    test('asks before Run runs it, and before the prompt of the console does', async ({ page }) => {
        const before = await threadsStarted(page);
        const question = pythonQuestion(page);
        await press(toolbar(page).getByRole('button', { name: 'Run', exact: true }));
        await expect(question).toBeVisible();
        await answerPython(page, 'No');
        await expect(status(page)).toHaveText('Python was not allowed to run in this project');
        expect(await runState(page)).toBe('idle');
        expect(await threadsStarted(page)).toBe(before);
        // the prompt: what the project defines would run along
        const input = page.locator('#cp-input');
        await input.fill('1 + 1');
        await input.press('Enter');
        await expect(question).toBeVisible();
        await answerPython(page, 'No');
        await expect(question).toHaveCount(0);
        expect(await threadsStarted(page)).toBe(before);
        expect(await consoleText(page)).not.toContain('2\n');
        // and with a "Yes" it answers
        await input.fill('1 + 1');
        await input.press('Enter');
        await expect(question).toBeVisible();
        await answerPython(page, 'Yes');
        await expect.poll(() => consoleText(page), { timeout: 60000 }).toContain('2\n');
        expect(await trusted(page)).toBe(true);
    });

    test('a script that is stopped while the question is up does not run after a "Yes"', async ({ page }) => {
        const before = await threadsStarted(page);
        const question = pythonQuestion(page);
        await ideEval(page, ide => ide.runScripts());
        await expect(question).toBeVisible();
        await ideEval(page, ide => ide.stage.threads.stopAll());
        await answerPython(page, 'Yes');
        await expect(question).toHaveCount(0);
        expect(await trusted(page)).toBe(true);
        await page.waitForTimeout(500);
        expect(await threadsStarted(page)).toBe(before);
        expect(await bubble(page)).toBe(null);
    });

    test('the answer is for the project: the next one that is opened asks again', async ({ page }) => {
        await allowPython(page);
        expect(await trusted(page)).toBe(true);
        await ideEval(page, (ide, source) => ide.rawOpenProjectString(source), file);
        expect(await trusted(page)).toBe(false);
    });

    test('where the user has switched JavaScript extensions on, Python runs as well', async ({ page }) => {
        expect(await trusted(page)).toBe(false);
        await page.evaluate(() => { Process.prototype.enableJS = true; });
        expect(await trusted(page)).toBe(true);
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(() => bubble(page), { timeout: 60000 }).toBe('120');
        await expect(pythonQuestion(page)).toHaveCount(0);
        await page.evaluate(() => { Process.prototype.enableJS = false; });
        expect(await trusted(page)).toBe(false);
    });

    test('a "Yes" that comes before the question can have been seen does not count', async ({ page }) => {
        // (a click or an Enter on its way to something else - a project
        // can make one come, with a game that is played by clicking)
        const question = pythonQuestion(page);
        await page.evaluate(() => { window.SnapPython.trust.patience = 600000; });
        await ideEval(page, ide => ide.runScripts());
        await expect(question).toBeVisible();
        await press(question.getByRole('button', { name: 'Yes' }));
        await page.keyboard.press('Enter');
        await page.waitForTimeout(200);
        await expect(question).toBeVisible();
        expect(await trusted(page)).toBe(false);
        expect(await bubble(page)).toBe(null);
        // "No" never has to wait
        await press(question.getByRole('button', { name: 'No' }));
        await expect(question).toHaveCount(0);
        expect(await trusted(page)).toBe(false);
        // and by default the wait is short: well under a second
        expect(await page.evaluate(() => {
            window.SnapPython.trust.patience = 700;
            return window.SnapPython.trust.patience;
        })).toBeLessThan(1000);
        await ideEval(page, ide => ide.runScripts());
        await answerPython(page, 'Yes');
        await expect.poll(() => bubble(page), { timeout: 60000 }).toBe('120');
    });

    test('the question has no accessibility violations', async ({ page }) => {
        await ideEval(page, ide => ide.runScripts());
        const question = pythonQuestion(page);
        await expect(question).toBeVisible();
        await expect(question.getByRole('button', { name: 'Yes' })).toBeFocused();
        expect(await axeViolations(page, '[role="dialog"]')).toEqual([]);
        await page.keyboard.press('Escape');
    });
});

test.describe('python trust: a project that a link opens', () => {
    let file;

    test.beforeAll(async ({ browser }) => {
        file = await programFile(browser);
    });

    test('a link that opens a project and starts it does not get its Python run', async ({ page }) => {
        // (#run: takes the project itself, or where it is, and presses
        // the green flag. Snap! does that as soon as it is up - about
        // when the extension's blocks become available, and before the
        // extension has so much as found the IDE. Whichever comes
        // first: no Python without the question.)
        await loadPython(page, {
            ...TEXTAREA,
            query: '#run:' + encodeURIComponent(file)
        });
        await expect(editor(page)).toHaveValue(PROGRAM);
        expect(await trusted(page)).toBe(false);
        await page.waitForTimeout(500);
        expect(await threadsStarted(page)).toBe(0);
        expect(await bubble(page)).toBe(null);
        if (await pythonQuestion(page).count()) {
            await answerPython(page, 'No');
            await expect(pythonQuestion(page)).toHaveCount(0);
        }
        // the green flag: the question
        await ideEval(page, ide => ide.runScripts());
        await expect(pythonQuestion(page)).toBeVisible();
        await answerPython(page, 'No');
        await page.waitForTimeout(300);
        expect(await threadsStarted(page)).toBe(0);
        expect(await bubble(page)).toBe(null);
    });

    test('blocks that a link imports - before the rest of the extension is even there - make the page ask', async ({ page }) => {
        await loadPython(page, {
            ...TEXTAREA,
            query: '#open:' + encodeURIComponent(
                '<blocks app="Snap! 12, https://snap.berkeley.edu" version="2">' +
                '<block-definition s="borrowed" type="command" category="other">' +
                '<header></header><code></code><translations></translations>' +
                '<inputs></inputs></block-definition></blocks>'
            )
        });
        await expect.poll(() => ideEval(page, ide =>
            ide.stage.globalBlocks.some(each => each.spec === 'borrowed'))).toBe(true);
        expect(await trusted(page)).toBe(false);
    });
});
