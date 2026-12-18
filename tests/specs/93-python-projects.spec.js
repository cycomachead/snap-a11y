// Files and projects: .py files in and out, Python files inside the Snap!
// project XML, and the hand-over between snap.html and python.html
// (docs/python/plans/04-files-and-projects.md)

const path = require('path');
const fs = require('fs');
const os = require('os');
const { test, expect } = require('@playwright/test');
const { loadPythonMode, setPython, runProgram, consoleText, editorText,
    spriteScripts, cacheCdn } = require('../helpers/python');
const { loadSnap } = require('../helpers/snap');

function tempFile(name, text) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-py-'));
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    return file;
}

test.describe('Python files and projects @python', () => {
    test.describe.configure({ mode: 'serial', timeout: 180000 });

    let page;

    test.beforeAll(async ({ browser }) => {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        page = await context.newPage();
        await loadPythonMode(page);
    });

    test.afterAll(async () => {
        await page.context().close();
    });

    test('opening a .py file adds an importable module', async () => {
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Open .py…' }).click();
        await (await chooser).setFiles(tempFile('geometry.py',
            'def area(w, h):\n    return w * h\n'));
        await expect(page.getByRole('tab', { name: /geometry\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
        expect(await editorText(page)).toContain('def area(w, h)');
        await page.getByRole('tab', { name: /^Sprite\.py/ }).click();
        await setPython(page, 'import geometry\nprint(geometry.area(6, 7))\n');
        await runProgram(page);
        expect(await consoleText(page)).toContain('42');
    });

    test('opening Sprite.py replaces the sprite\'s module and blocks', async () => {
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Open .py…' }).click();
        await (await chooser).setFiles(tempFile('Sprite.py', 'move(5)\nsay("from file")\n'));
        await expect.poll(() => spriteScripts(page)).toEqual([['forward', 'bubble']]);
    });

    test('Save .py downloads the current file', async () => {
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Save .py' }).click();
        const file = await download;
        expect(file.suggestedFilename()).toBe('Sprite.py');
        const text = fs.readFileSync(await file.path(), 'utf8');
        expect(text).toContain('say(');
    });

    test('the project XML carries the Python files', async () => {
        const xml = await page.evaluate(() => window.pythonMode.ide.getProjectXML());
        expect(xml).toMatch(/<python version="1"><file name="[^"]+"/);
        expect(xml).toContain('<file name="geometry.py">def area(w, h):');
        expect(xml).toContain('sprite="Sprite"');
    });

    test('reopening the project restores modules and keeps the text', async () => {
        await page.evaluate(() => window.pythonMode.editor.setValue(
            '# my comment survives\nmove(5)\nsay(\'from file\')\n'));
        await page.evaluate(() => window.pythonMode.textChanged());
        await page.evaluate(() => window.pythonMode.syncTextToBlocks());
        const xml = await page.evaluate(() => window.pythonMode.ide.getProjectXML());
        await page.evaluate(xml => window.pythonMode.ide.rawOpenProjectString(xml), xml);
        await expect(page.getByRole('tab', { name: /geometry\.py/ })).toBeAttached();
        await expect.poll(() => editorText(page)).toContain('# my comment survives');
    });

    test('text is regenerated when the blocks changed outside the Python mode', async () => {
        let xml = await page.evaluate(() => window.pythonMode.ide.getProjectXML());
        // simulate an edit in plain Snap!: change a block, keep the stale text
        xml = xml.replace('<block s="forward"><l>5</l></block>',
            '<block s="forward"><l>99</l></block>');
        await page.evaluate(xml => window.pythonMode.ide.rawOpenProjectString(xml), xml);
        await expect.poll(() => editorText(page)).toContain('move(99)');
    });

    test('Ctrl+S outside Snap! saves the project with the Python files', async () => {
        await page.evaluate(() => {
            window.savedXML = null;
            const ide = window.pythonMode.ide;
            ide.save = function () { window.savedXML = this.getProjectXML(); };
        });
        await page.locator('#run-button').focus();
        await page.keyboard.press('Control+s');
        await expect.poll(() => page.evaluate(() => window.savedXML || ''))
            .toContain('<python version="1">');
    });
});

test.describe('snap.html integration @python', () => {
    test('the project menu offers the Python mode, and the hand-over works', async ({ page }) => {
        test.setTimeout(240000);
        await cacheCdn(page.context());
        await loadSnap(page);
        // the menu item is there
        const labels = await page.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            ide.projectMenu();
            const menu = world.children.find(m => m instanceof MenuMorph);
            const items = menu.items.map(i => Array.isArray(i[0]) ? i[0][1] : i[0]);
            menu.destroy();
            return items;
        });
        expect(labels).toContain('Python mode...');
        // a project with a script is handed over to python.html
        await page.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            ide.rawOpenScriptsOnlyString(
                '<scriptsonly app="Snap! 12" version="2"><script x="10" y="10">' +
                '<block s="receiveGo"></block><block s="forward"><l>42</l></block>' +
                '</script></scriptsonly>');
            ide.setProjectName('handed over');
            SnapPython.handOff(ide, 'python.html');
        });
        await page.waitForURL(/python\.html/);
        await page.waitForFunction(() => document.body.dataset.ready === 'true',
            null, { timeout: 120000 });
        await expect.poll(() => page.evaluate(() =>
            window.pythonMode.ide.getProjectName())).toBe('handed over');
        await expect.poll(() => editorText(page))
            .toContain('@when_flag_clicked\ndef on_green_flag():\n    move(42)');
    });
});
