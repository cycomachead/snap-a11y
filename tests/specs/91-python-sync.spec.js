// Python ⇄ blocks: live, bidirectional editing (docs/python/plans/03-page.md)

const { test, expect } = require('@playwright/test');
const { loadPythonMode, setPython, editorText, spriteScripts } = require('../helpers/python');

test.describe('Python ⇄ blocks sync @python', () => {
    test.describe.configure({ mode: 'serial', timeout: 180000 });

    let page;

    test.beforeAll(async ({ browser }) => {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        page = await context.newPage();
        await loadPythonMode(page, { runtime: false });
    });

    test.afterAll(async () => {
        await page.context().close();
    });

    test('a new project starts with a Python program and its blocks', async () => {
        expect(await editorText(page)).toContain('@when_flag_clicked');
        expect(await spriteScripts(page)).toEqual([['receiveGo', 'down', 'doRepeat']]);
    });

    test('typing Python updates the blocks (debounced, without a button)', async () => {
        await setPython(page, 'move(10)\nturn_right(15)\n', { sync: false });
        await expect.poll(() => spriteScripts(page), { timeout: 10000 })
            .toEqual([['forward', 'turn']]);
        await expect(page.locator('#status')).toContainText('Blocks updated from Python');
    });

    test('events, custom blocks, variables, lambdas and comprehensions', async () => {
        await setPython(page, [
            'from snap import *',
            '',
            'score = 0',
            '',
            'def square(size):',
            '    for _ in range(4):',
            '        move(size)',
            '        turn_right(90)',
            '',
            '@when_flag_clicked',
            'def on_green_flag():',
            '    global score',
            '    evens = [n for n in range(10) if n % 2 == 0]',
            '    doubled = [n * 2 for n in evens]',
            '    add = lambda a, b: a + b',
            '    score = add(len(doubled), 1)',
            '    square(score)',
            ''
        ].join('\n'));
        const info = await page.evaluate(() => {
            const sprite = window.pythonMode.ide.currentSprite;
            return {
                vars: Object.keys(sprite.variables.vars),
                blocks: sprite.customBlocks.map(d => d.spec),
                xml: sprite.scriptsOnlyXML()
            };
        });
        expect(info.vars).toEqual(['score']);
        expect(info.blocks).toEqual(["square %'size'"]);
        for (const selector of ['receiveGo', 'reportKeep', 'reportMap',
            'reifyReporter', 'reifyPredicate', 'evaluate']) {
            expect(info.xml).toContain(`s="${selector}"`);
        }
        expect(info.xml).toContain('<custom-block s="square %s" scope="local">');
    });

    test('Python that does not parse leaves the blocks alone', async () => {
        const before = await spriteScripts(page);
        await setPython(page, 'def broken(:\n    pass\n');
        expect(await spriteScripts(page)).toEqual(before);
        await expect(page.locator('#problems')).toContainText('SyntaxError');
        await expect(page.locator('#status')).toContainText('Blocks not updated');
    });

    test('editing blocks in Snap! rewrites the Python', async () => {
        await setPython(page, 'move(10)\nturn_right(15)\n');
        await page.evaluate(() => {
            const ide = window.pythonMode.ide,
                block = ide.currentSprite.scripts.children.find(b => b.selector === 'forward');
            // what Snap! does when the user edits the number slot
            block.inputs()[0].setContents(77);
            ide.currentSprite.recordUserEdit('scripts', 'block', 'edit');
        });
        await expect.poll(() => editorText(page), { timeout: 10000 })
            .toBe('from snap import *\n\nmove(77)\nturn_right(15)\n');
        await expect(page.locator('#status')).toContainText('Python updated from blocks');
    });

    test('adding a script with Snap!\'s own XML import shows up as Python', async () => {
        await page.evaluate(() => {
            const ide = window.pythonMode.ide;
            ide.rawOpenScriptsOnlyString(
                '<scriptsonly app="Snap! 12" version="2"><script x="10" y="300">' +
                '<block s="receiveKey"><l><option>space</option></l><list></list></block>' +
                '<block s="doSayFor"><l>Jump!</l><l>1</l></block></script></scriptsonly>');
        });
        await expect.poll(() => editorText(page), { timeout: 10000 })
            .toContain("@when_key_pressed('space')\ndef on_key_space():\n    say('Jump!', 1)");
    });

    test('blocks edits do not overwrite unsynced typing', async () => {
        await page.evaluate(() => window.pythonMode.autoSync = false);
        await setPython(page, 'move(1)\n# still typing', { sync: false });
        await page.evaluate(() => {
            window.pythonMode.blocksChanged();
        });
        await page.evaluate(() => window.pythonMode.maybeSyncBlocksToText());
        expect(await editorText(page)).toBe('move(1)\n# still typing');
        await page.evaluate(() => window.pythonMode.autoSync = true);
    });

    test('the manual buttons sync each way', async () => {
        await setPython(page, 'say("manual")\n', { sync: false });
        await page.getByRole('button', { name: 'Python to blocks' }).click();
        await expect.poll(() => spriteScripts(page)).toEqual([['bubble']]);
        await page.getByRole('button', { name: 'Blocks to Python' }).click();
        await expect.poll(() => editorText(page)).toBe("from snap import *\n\nsay('manual')\n");
    });

    test('each sprite has its own module', async () => {
        await page.evaluate(() => {
            const ide = window.pythonMode.ide;
            ide.addNewSprite();
        });
        await expect(page.getByRole('tab', { name: /Sprite\(2\)\.py|Sprite_2_\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
        await setPython(page, 'turn_left(45)\n');
        expect(await spriteScripts(page)).toEqual([['turnLeft']]);
        // back to the first sprite: its module and blocks are untouched
        await page.getByRole('tab', { name: /^Sprite\.py/ }).click();
        await expect.poll(() => editorText(page)).toContain("say('manual')");
        expect(await spriteScripts(page)).toEqual([['bubble']]);
    });
});
