// The example projects that come with the Python extension
// (libraries/python/examples/, examples.js) and Matplotlib on the stage
// (libraries/python/py/snap_backend.py).
//
// The examples fetch from two public addresses; here those are answered
// from tests/fixtures/web/ (helpers/python-examples.js).

const fs = require('fs');
const { test, expect } = require('@playwright/test');
const {
    press, loadPython, loadRuntime, ideEval, consoleText, runPython,
    pythonQuestion, axeViolations
} = require('../helpers/python');
const examples = require('../helpers/python-examples');

const TEXTAREA = { config: { editor: 'textarea', preload: false } };
const IDS = examples.ids();

const editor = page => page.locator('#cp-textarea');
const toolbar = page => page.getByRole('toolbar', { name: 'Code pane' });
const status = page => page.locator('#cp-status');
const projectName = page => ideEval(page, ide => ide.getProjectName());

// what each example says and shows once it has run
const EXPECTED = {
    weather: {
        asks: [/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=37\.87&longitude=-122\.27&hourly=temperature_2m&forecast_days=3$/],
        bubble: '72 hours in Berkeley: 4.1 to 12.2 °C',
        console: /^$/
    },
    penguins: {
        asks: [/^https:\/\/raw\.githubusercontent\.com\/allisonhorst\/palmerpenguins\/main\/inst\/extdata\/penguins\.csv$/],
        bubble: null,
        console: /^species +birds +flipper +mass\nAdelie +151 +190\.0 mm +3701 g\nChinstrap +68 +195\.8 mm +3733 g\nGentoo +123 +217\.2 mm +5076 g\n$/
    },
    planets: {
        asks: [],
        bubble: null,
        console: /Neptune +30\.069 +164\.790 +0\.18\nyears = distance \*\* 1\.50\nFigure on the stage: "The further out, the slower" \(distance from the sun \(Earth = 1\) \/ years for one orbit\): 1 line, 1 set of points\n$/
    }
};

// a project file without what depends on the machine that drew it
function comparable(xml) {
    return xml
        .replace(/<thumbnail>[^<]*<\/thumbnail>/g, '<thumbnail/>')
        .replace(/<pentrails>[^<]*<\/pentrails>/g, '<pentrails/>')
        .trim();
}

// how much of the stage has been drawn on (pen trails), in its pixels
function painted(page) {
    return ideEval(page, ide => {
        const canvas = ide.stage.penTrails(),
            data = canvas.getContext('2d')
                .getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 3; i < data.length; i += 4) {
            if (data[i]) { count += 1; }
        }
        return { count, of: data.length / 4, width: canvas.width, height: canvas.height };
    });
}

// the errors Snap!'s scripts run into, as they happen
function watchBlockErrors(page) {
    return page.evaluate(() => {
        const original = Process.prototype.handleError;
        window.blockErrors = [];
        Process.prototype.handleError = function (error, element) {
            window.blockErrors.push(String(error && (error.message || error)));
            return original.call(this, error, element);
        };
    });
}

// the scripts Snap! started have ended, and the Python they called
// (a script that waits for Python is running all the while)
function ended(page, timeout = 150000) {
    return page.waitForFunction(() => {
        const ide = window.SnapPython.ide,
            runtime = window.SnapPython.runtime;
        return ['idle', 'listening'].includes(runtime.state) &&
            !window.SnapPython.scheduler.threads.size &&
            !/Running|Loading/.test(window.CodePane.pane.statusText) &&
            !ide.stage.threads.processes.some(each => each.isRunning());
    }, null, { timeout });
}

// Run, and the Python program has come to its end (or to an error).
// (Not "nothing is running": between pressing Run and the program there
// is Python to load, and packages - moments in which nothing runs yet.)
async function runToTheEnd(page, timeout = 150000) {
    const before = await page.evaluate(() => window.SnapPython.runtime.runCount);
    await press(toolbar(page).getByRole('button', { name: 'Run', exact: true }));
    await page.waitForFunction(count => {
        const runtime = window.SnapPython.runtime,
            text = window.CodePane.pane.statusText;
        return runtime.runCount > count &&
            !window.SnapPython.scheduler.threads.size && (
            !!runtime.lastError ||
                (runtime.state === 'idle' && text === 'Finished') ||
                (runtime.state === 'listening' && /^Waiting for events/.test(text))
        );
    }, before, { timeout });
}

async function openExample(page, id) {
    const done = await page.evaluate(which =>
        window.SnapPython.examples.open(which), id);
    expect(done).toBe(true);
    await expect(editor(page)).toHaveValue(
        examples.source(id).documents.sprite);
}

test.describe('python examples: what ships', () => {
    test('the index lists every example there are sources for, in order', async () => {
        const index = JSON.parse(fs.readFileSync(examples.indexPath(), 'utf8'));
        expect(index).toEqual(IDS.map(id => examples.indexEntry(id)));
        expect(IDS).toEqual(['weather', 'penguins', 'planets']);
        IDS.forEach(id => {
            expect(id).toMatch(/^[a-z0-9-]{1,40}$/);
            expect(fs.existsSync(examples.builtPath(id))).toBe(true);
        });
    });

    for (const id of IDS) {
        test(`${id}: the project file is what its sources build today`, async ({ page }) => {
            await loadPython(page, TEXTAREA);
            await loadRuntime(page);
            const built = await examples.build(page, id),
                shipped = fs.readFileSync(examples.builtPath(id), 'utf8');
            // (if this fails after a change to the mapping or to an
            // example: "npm run examples:build" in tests/, and look at
            // what changed)
            expect(comparable(built)).toBe(comparable(shipped));
            // the text that is kept is the source, to the letter
            const stored = await ideEval(page, ide =>
                window.CodePane.project.store.read(ide));
            expect(stored.docs['sprite:Sprite'].text)
                .toBe(examples.source(id).documents.sprite);
            expect((stored.files || []).map(file => file.name))
                .toEqual(examples.source(id).files.map(file => file.name));
        });
    }
});

test.describe('python examples: getting at them', () => {
    test('the File menu lists them, and one opens in place of the project', async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await press(toolbar(page).getByRole('button', { name: 'File' }));
        const menu = page.getByRole('menu', { name: 'File' });
        await expect(menu).toMatchAriaSnapshot(`
            - menu "File":
              - menuitem "Open into this document…"
              - menuitem "Add files…"
              - menuitem "New file…"
              - menuitem "Save as Sprite.py"
              - 'menuitem "Example: Weather"'
              - 'menuitem "Example: Penguins"'
              - 'menuitem "Example: Planets"'
        `);
        expect(await axeViolations(page, '[role="menu"]')).toEqual([]);
        await press(menu.getByRole('menuitem', { name: 'Example: Penguins' }));
        await expect.poll(() => projectName(page)).toBe('Penguins');
        await expect(editor(page)).toHaveValue(
            examples.source('penguins').documents.sprite);
        // its module is a file of the project, in a tab of its own
        await expect(page.getByRole('tab', { name: 'penguins.py' })).toBeVisible();
        // the blocks are the ones that were saved: nothing to convert
        await page.waitForFunction(() =>
            !/Editing|Converting/.test(window.CodePane.pane.statusText));
        await expect(status(page)).not.toHaveText(/error|Error|Traceback/);
        expect(await ideEval(page, ide =>
            ide.currentSprite.scripts.children.length)).toBeGreaterThan(0);
        expect(await axeViolations(page)).toEqual([]);
    });

    test('a project with changes is asked about first, as for any other project', async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await editor(page).fill('print("not saved yet")\n');
        await page.waitForFunction(() =>
            !/Editing/.test(window.CodePane.pane.statusText));
        await ideEval(page, ide => ide.recordUnsavedChanges());
        const opening = page.evaluate(() => {
            window.exampleOpened = null;
            window.SnapPython.examples.open('weather').then(done => {
                window.exampleOpened = done;
            });
        });
        await opening;
        const question = page.getByRole('dialog', { name: 'Unsaved Changes!' });
        await expect(question).toBeVisible();
        expect(await projectName(page)).not.toBe('Weather');
        await press(question.getByRole('button', { name: 'Yes' }));
        await expect.poll(() => projectName(page)).toBe('Weather');
        await expect.poll(() => page.evaluate(() => window.exampleOpened)).toBe(true);
    });

    test('python.html?example=<id> opens one with the page, in the view it was saved in', async ({ page }) => {
        await loadPython(page, { ...TEXTAREA, query: '?example=planets' });
        await expect.poll(() => projectName(page)).toBe('Planets');
        await expect(editor(page)).toHaveValue(
            examples.source('planets').documents.sprite);
        expect(await page.evaluate(() => window.CodePane.pane.view)).toBe('code');
        await expect(page.getByRole('tab', { name: 'planets.csv' })).toBeVisible();
    });

    test('an id that is not in the list opens nothing, and what is not an id is not even looked at', async ({ page }) => {
        await loadPython(page, { ...TEXTAREA, query: '?example=nothing-here' });
        await expect(status(page)).toHaveText('There is no such example: nothing-here');
        expect(await projectName(page)).toBe('');
        expect(await page.evaluate(() =>
            window.SnapPython.examples.open('../../tests/fixtures/x'))).toBe(false);
        expect(await projectName(page)).toBe('');

        const requests = [];
        page.on('request', request => requests.push(request.url()));
        await loadPython(page, {
            ...TEXTAREA,
            query: '?example=' + encodeURIComponent('https://example.com/x.xml')
        });
        expect(await page.evaluate(() =>
            window.SnapPython.config.example || null)).toBe(null);
        await page.waitForTimeout(300);
        expect(requests.filter(url =>
            new URL(url).hostname === 'example.com')).toEqual([]);
        expect(await projectName(page)).toBe('');
    });

    test('an example is the site\'s own: its Python runs without the question', async ({ page }) => {
        await examples.routeWeb(page);
        await loadPython(page, { ...TEXTAREA, query: '?example=weather' });
        await expect.poll(() => projectName(page)).toBe('Weather');
        expect(await page.evaluate(() =>
            window.SnapPython.trust.isTrusted())).toBe(true);
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(() => ideEval(page, ide => {
            const morph = ide.currentSprite.talkBubble();
            return morph ? String(morph.contents) : null;
        }), { timeout: 60000 }).toBe(EXPECTED.weather.bubble);
        await expect(pythonQuestion(page)).toHaveCount(0);
    });
});

test.describe('python examples: they run', () => {
    for (const id of IDS) {
        for (const engine of ['blocks', 'Python']) {
            test(`${id}, run by ${engine === 'blocks' ? 'the green flag next to the blocks' : 'Run, as a Python program'}`, async ({ page }) => {
                test.setTimeout(180000);
                const asked = await examples.routeWeb(page);
                const other = [];
                page.on('request', request => {
                    const url = new URL(request.url());
                    if (url.hostname !== '127.0.0.1' &&
                            /^https?:$/.test(url.protocol) &&
                            !/api\.open-meteo\.com|raw\.githubusercontent\.com/.test(url.hostname)) {
                        other.push(url.hostname);
                    }
                });
                await loadPython(page, { ...TEXTAREA, query: '?example=' + id });
                await expect.poll(() => projectName(page)).toBe(
                    examples.source(id).meta.name);
                await expect(editor(page)).toHaveValue(
                    examples.source(id).documents.sprite);
                // (the hosts Snap! itself talks to when it starts are
                // not this test's business)
                other.length = 0;
                await watchBlockErrors(page);
                if (engine === 'blocks') {
                    await page.evaluate(() => window.CodePane.pane.setView('split'));
                    await ideEval(page, ide => ide.runScripts());
                    await ended(page);
                } else {
                    await runToTheEnd(page);
                }
                // no errors, of either kind
                expect(await page.evaluate(() => window.blockErrors)).toEqual([]);
                expect(await page.evaluate(() =>
                    window.SnapPython.runtime.lastError)).toBe(null);
                expect(await consoleText(page)).not.toMatch(/Traceback|Error|Warning/);
                // it says what it should ...
                expect(await consoleText(page)).toMatch(EXPECTED[id].console);
                expect(await ideEval(page, ide => {
                    const morph = ide.currentSprite.talkBubble();
                    return morph ? String(morph.contents) : null;
                })).toBe(EXPECTED[id].bubble);
                // ... has drawn on the stage ...
                const stage = await painted(page);
                expect(stage.count).toBeGreaterThan(id === 'planets' ?
                    stage.of - 1 : 1000);
                // ... and has fetched what it says it fetches, once,
                // and nothing else
                expect(asked.length).toBe(EXPECTED[id].asks.length);
                EXPECTED[id].asks.forEach((pattern, index) =>
                    expect(asked[index]).toMatch(pattern));
                expect(other).toEqual([]);
            });
        }
    }

    test('Penguins draws the same picture under both engines', async ({ page }) => {
        test.setTimeout(120000);
        await examples.routeWeb(page);
        await loadPython(page, { ...TEXTAREA, query: '?example=penguins' });
        await expect.poll(() => projectName(page)).toBe('Penguins');
        await ideEval(page, ide => ide.runScripts());
        await ended(page);
        const blocks = await painted(page);
        await runToTheEnd(page);
        const python = await painted(page);
        expect(blocks.count).toBeGreaterThan(10000);
        expect(python.count).toBe(blocks.count);
    });
});

test.describe('python examples: Matplotlib draws on the stage', () => {
    const FIGURE = [
        'import matplotlib.pyplot as plt',
        'plt.plot([1, 2, 3], [2, 4, 8], label="doubling")',
        'plt.bar([1, 2, 3], [1, 1, 1])',
        'plt.title("Growth")',
        'plt.xlabel("day")',
        'plt.ylabel("cells")',
        'plt.show()',
        ''
    ].join('\n');

    test.beforeEach(async ({ page }) => {
        test.setTimeout(120000);
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
    });

    test('plt.show() paints the figure onto the stage and says what it shows', async ({ page }) => {
        expect((await painted(page)).count).toBe(0);
        const result = await runPython(page, FIGURE, { timeout: 90000 });
        expect(result.out).toBe(
            'Figure on the stage: "Growth" (day / cells): 1 line, 3 bars\n');
        // the whole stage: the figure has the stage's shape and size
        const stage = await painted(page);
        expect(stage.count).toBe(stage.of);
        // it is a picture on the stage like what the pen draws:
        // "clear" wipes it
        await runPython(page, 'clear()\n');
        expect((await painted(page)).count).toBe(0);
    });

    test('a plot after show() begins a new figure', async ({ page }) => {
        const result = await runPython(page, FIGURE + [
            'plt.scatter([1, 2], [3, 4])',
            'plt.title("Second")',
            'plt.show()',
            ''
        ].join('\n'), { timeout: 90000 });
        expect(result.out).toBe(
            'Figure on the stage: "Growth" (day / cells): 1 line, 3 bars\n' +
            'Figure on the stage: "Second": 1 set of points\n');
    });

    test('a figure with a size of its own is fitted into the stage, whole', async ({ page }) => {
        const result = await runPython(page, [
            'import matplotlib.pyplot as plt',
            'figure = plt.figure(figsize=(8, 2), facecolor="#257de0")',
            'plt.show()',
            'print(figure.get_dpi(), [float(side) for side in figure.get_size_inches()])',
            ''
        ].join('\n'), { timeout: 90000 });
        // (what the program asked for is what it still has afterwards)
        expect(result.out).toContain('100.0 [8.0, 2.0]\n');
        // 8 : 2 in a stage of 480 : 360 - a band of 480 by 120, centred
        const stage = await painted(page);
        expect(stage.count / stage.of).toBeCloseTo(120 / 360, 1);
        const rows = await ideEval(page, ide => {
            const canvas = ide.stage.penTrails(),
                context = canvas.getContext('2d'),
                alpha = y => context.getImageData(
                    Math.floor(canvas.width / 2), y, 1, 1).data[3];
            return [alpha(2), alpha(Math.floor(canvas.height / 2)),
                alpha(canvas.height - 3)];
        });
        expect(rows).toEqual([0, 255, 0]);
    });
});

test.describe('python examples: Matplotlib on a dense screen', () => {
    test.use({ deviceScaleFactor: 2 });

    test('the figure is drawn in the stage\'s real pixels, and still fits', async ({ page }) => {
        test.setTimeout(120000);
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
        await page.evaluate(() => {
            const scheduler = window.SnapPython.scheduler,
                original = scheduler.pasteImage;
            window.pasted = [];
            scheduler.pasteImage = function (bytes, width, height, ratio) {
                window.pasted.push([bytes.length, width, height, ratio]);
                return original.apply(this, arguments);
            };
        });
        const result = await runPython(page, [
            'import matplotlib.pyplot as plt',
            'plt.plot([1, 2, 3])',
            'plt.show()',
            ''
        ].join('\n'), { timeout: 90000 });
        // (a plot without a title is said to have none)
        expect(result.out).toBe('Figure on the stage: no title: 1 line\n');
        const stage = await painted(page);
        // twice the pixels each way (Snap! reports the size of a canvas
        // in the units it draws in; the picture read back has them
        // all), and every one of them is the figure's
        expect([stage.width, stage.height]).toEqual([480, 360]);
        expect(stage.of).toBe(960 * 720);
        expect(stage.count).toBe(stage.of);
        // ... drawn for those pixels, not enlarged afterwards: this is
        // what Matplotlib rendered
        expect(await page.evaluate(() => window.pasted)).toEqual(
            [[960 * 720 * 4, 960, 720, 2]]);
    });
});
