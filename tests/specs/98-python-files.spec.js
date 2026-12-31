// Python files and projects of several of them (libraries/codepane/pane.js
// + project.js, libraries/python/runtime.js, py/_snaprt.py).

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, loadRuntime, ideEval, runState, consoleText, scriptsXML,
    axeViolations, allowPython
} = require('../helpers/python');

const TEXTAREA = { config: { editor: 'textarea', preload: false } };

const toolbar = page => page.getByRole('toolbar', { name: 'Code pane' });
const fileButton = page => toolbar(page).getByRole('button', { name: 'File' });
const menu = page => page.getByRole('menu', { name: 'File' });
const item = (page, name) => menu(page).getByRole('menuitem', { name });
const editor = page => page.locator('#cp-textarea');
const tabs = page => page.getByRole('tab').allTextContents();

const asFile = (name, text) => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(text, 'utf8')
});

// pick files in the dialog that a menu item opens
async function choose(page, itemName, files) {
    await press(fileButton(page));
    const waiting = page.waitForEvent('filechooser');
    await press(item(page, itemName));
    const chooser = await waiting;
    await chooser.setFiles(files);
    return chooser;
}

async function run(page) {
    await press(toolbar(page).getByRole('button', { name: 'Run' }));
    await page.waitForFunction(() => {
        const runtime = window.SnapPython.runtime;
        return ['idle', 'listening'].includes(runtime.state) &&
            !window.SnapPython.scheduler.threads.size &&
            window.CodePane.pane.statusText !== 'Running…';
    }, null, { timeout: 30000 });
    return consoleText(page);
}

function settled(page) {
    return page.waitForFunction(() => {
        const status = window.CodePane.pane.statusText;
        return status !== '' && !/Editing/.test(status);
    }, null, { timeout: 15000 });
}

test.describe('python files: the File menu', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    test('is one of Snap!\'s menus, and works with the keyboard', async ({ page }) => {
        const button = fileButton(page);
        const active = id => expect(menu(page))
            .toHaveAttribute('aria-activedescendant', 'cp-menu-file-' + id);
        await expect(button).toHaveAttribute('aria-haspopup', 'menu');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(menu(page)).toHaveCount(0);
        await button.focus();
        await page.keyboard.press('Enter');
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect(menu(page)).toBeVisible();
        // a morph like every other menu of Snap!, named after its button;
        // what cannot be done now (there is no file to remove) is left
        // out of it, as Snap! leaves it out of its own menus
        expect(await page.evaluate(() => world.activeMenu instanceof MenuMorph &&
            world.activeMenu.parent === world)).toBe(true);
        await expect(menu(page)).toMatchAriaSnapshot(`
            - menu "File":
              - menuitem "Open into this document…"
              - menuitem "Add files…"
              - menuitem "New file…"
              - menuitem "Save as Sprite.py"
              - 'menuitem "Example: Weather"'
              - 'menuitem "Example: Penguins"'
              - 'menuitem "Example: Planets"'
        `);
        await expect(item(page, 'Remove this file')).toHaveCount(0);
        // the menu has the keyboard and says which item is the current
        // one (Snap!'s way: aria-activedescendant); arrows move, and wrap
        await expect(menu(page)).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await active('open');
        await page.keyboard.press('ArrowDown');
        await active('add');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('ArrowUp');
        // (the examples the language comes with are the last items)
        await active('example-planets');
        await page.keyboard.press('ArrowDown');
        await active('open');
        expect(await axeViolations(page)).toEqual([]);
        expect(await axeViolations(page, '[role="menu"]')).toEqual([]);
        // Escape closes the menu and goes back to its button
        await page.keyboard.press('Escape');
        await expect(menu(page)).toHaveCount(0);
        await expect(button).toBeFocused();
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        // Down on the button opens it on its first item; a click
        // elsewhere closes it
        await page.keyboard.press('ArrowDown');
        await active('open');
        await editor(page).click();
        await expect(menu(page)).toHaveCount(0);
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(editor(page)).toBeFocused();
        // Left and Right still walk the toolbar
        await button.focus();
        await page.keyboard.press('ArrowRight');
        await expect(toolbar(page).getByRole('button', { name: 'Blocks and code' }))
            .toBeFocused();
    });

    test('New file… asks for the name in a Snap! dialog; Remove this file', async ({ page }) => {
        const asking = page.getByRole('dialog', { name: 'Name of the new file' });
        const newFile = async () => {
            await press(fileButton(page));
            await press(item(page, 'New file…'));
            await expect(asking).toBeVisible();
        };
        await newFile();
        // Snap!'s own prompt: a dialog of the canvas with the name in its
        // field, ready to be typed over
        expect(await page.evaluate(() => {
            const dialog = world.children.find(morph =>
                morph instanceof DialogBoxMorph && morph.key === 'codepane-ask');
            return dialog ? dialog.body.getValue() : null;
        })).toBe('module.py');
        expect(await axeViolations(page, '[role="dialog"]')).toEqual([]);
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('notes.txt');
        await page.keyboard.press('Enter');
        await expect(asking).toHaveCount(0);
        await expect.poll(() => tabs(page))
            .toEqual(['Global', 'Stage', 'Sprite', 'notes.txt']);
        await expect(page.getByRole('tab', { name: 'notes.txt' }))
            .toHaveAttribute('aria-selected', 'true');
        // the Enter that closed the dialog does not press the button the
        // keyboard goes back to
        await expect(fileButton(page)).toBeFocused();
        await expect(fileButton(page)).toHaveAttribute('aria-expanded', 'false');
        await expect(menu(page)).toHaveCount(0);
        // a file is named as what it is
        await expect(page.getByRole('tabpanel').getByRole('textbox'))
            .toHaveAccessibleName('File notes.txt');
        await editor(page).fill('remember the milk\n');
        expect(await ideEval(page, ide => window.CodePane.project.store
            .get(ide, 'files'))).toEqual([{ name: 'notes.txt', text: 'remember the milk\n' }]);
        expect(await ideEval(page, ide => ide.scene.hasUnsavedEdits)).toBe(true);
        expect(await axeViolations(page)).toEqual([]);
        // the same name again gets a number
        await newFile();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('notes.txt');
        await press(asking.getByRole('button', { name: 'OK' }));
        await expect.poll(() => tabs(page)).toEqual(['Global', 'Stage', 'Sprite',
            'notes.txt', 'notes_2.txt']);
        // with a file showing, the menu has the item to remove it
        await press(fileButton(page));
        await expect(menu(page)).toMatchAriaSnapshot(`
            - menu "File":
              - menuitem "Open into this document…"
              - menuitem "Add files…"
              - menuitem "New file…"
              - menuitem "Save as notes_2.txt"
              - menuitem "Remove this file"
        `);
        await press(item(page, 'Remove this file'));
        await expect.poll(() => tabs(page))
            .toEqual(['Global', 'Stage', 'Sprite', 'notes.txt']);
        // cancelling the question adds nothing
        await newFile();
        await page.keyboard.press('Escape');
        await expect(asking).toHaveCount(0);
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite', 'notes.txt']);
        await expect(fileButton(page)).toBeFocused();
    });

    test('Save as: the document as a file on the disk', async ({ page }) => {
        await editor(page).fill('print("saved")\n');
        await press(fileButton(page));
        let waiting = page.waitForEvent('download');
        await press(item(page, 'Save as Sprite.py'));
        let download = await waiting;
        expect(download.suggestedFilename()).toBe('Sprite.py');
        const stream = await download.createReadStream();
        const chunks = [];
        for await (const chunk of stream) { chunks.push(chunk); }
        expect(Buffer.concat(chunks).toString('utf8')).toBe('print("saved")\n');
        // the other documents under their names
        await press(page.getByRole('tab', { name: 'Global' }));
        await press(fileButton(page));
        await expect(item(page, 'Save as Global.py')).toBeVisible();
        await page.keyboard.press('Escape');
        await ideEval(page, () => {
            window.CodePane.project.addFile('data set.csv', 'a,b\n1,2\n');
        });
        await press(fileButton(page));
        waiting = page.waitForEvent('download');
        await press(item(page, 'Save as data set.csv'));
        download = await waiting;
        expect(download.suggestedFilename()).toBe('data set.csv');
    });
});

test.describe('python files: a project of several', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
    });

    test('Open into this document: a .py file becomes the sprite\'s code, and blocks', async ({ page }) => {
        await choose(page, 'Open into this document…', asFile('square.py', [
            '@when_flag_clicked',
            'def square():',
            '    for _ in range(4):',
            '        move(50)',
            '        turn_right(90)',
            ''
        ].join('\r\n')));
        await settled(page);
        // (line ends of other systems are Python's own here)
        await expect(editor(page)).toHaveValue(
            '@when_flag_clicked\ndef square():\n    for _ in range(4):\n        move(50)\n        turn_right(90)\n');
        // (the status line says so, and with it a screen reader)
        await expect(page.locator('#cp-status')).toHaveText('square.py opened');
        expect(await scriptsXML(page)).toEqual(['<script><block s="receiveGo"></block>' +
            '<block s="doRepeat"><l>4</l><script><block s="forward"><l>50</l></block>' +
            '<block s="turn"><l>90</l></block></script></block></script>']);
        // no file was added: it is the sprite's document
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite']);
        // opening another one replaces it, and the editor can undo that
        await choose(page, 'Open into this document…',
            asFile('other.py', 'say("other")\n'));
        await expect(editor(page)).toHaveValue('say("other")\n');
        await expect(page.locator('#cp-status')).toHaveText('other.py opened');
        expect(await scriptsXML(page)).toEqual(['<script><block s="receiveGo"></block>' +
            '<block s="bubble"><l>other</l></block></script>']);
    });

    test('Add files: modules to import, data to read; what the program writes comes back', async ({ page }) => {
        await choose(page, 'Add files…', [
            asFile('shapes.py', 'import math\n\ndef area(radius):\n    return math.pi * radius ** 2\n'),
            asFile('helpers.py', 'from shapes import area\n\nGREETING = "hello"\n\ndef describe(radius):\n    return f"{GREETING}: {area(radius):.1f}"\n'),
            asFile('words.txt', 'kiwi\nbanana\nfig\n')
        ]);
        await expect.poll(() => tabs(page)).toEqual(['Global', 'Stage', 'Sprite',
            'shapes.py', 'helpers.py', 'words.txt']);
        await expect(page.locator('#cp-status')).toHaveText('3 files added');
        // the last one is showing; go back to the sprite and use them
        await expect(page.getByRole('tab', { name: 'words.txt' }))
            .toHaveAttribute('aria-selected', 'true');
        await expect(editor(page)).toHaveValue('kiwi\nbanana\nfig\n');
        await press(page.getByRole('tab', { name: 'Sprite', exact: true }));
        await editor(page).fill([
            'import helpers',
            'from shapes import area',
            '',
            'print(helpers.describe(2))',
            'print(round(area(1), 2))',
            'with open("words.txt") as file:',
            '    words = file.read().split()',
            'print(sorted(words, key=len))',
            'with open("report.txt", "w") as file:',
            '    file.write(f"{len(words)} words\\n")',
            'with open("words.txt", "a") as file:',
            '    file.write("plum\\n")',
            ''
        ].join('\n'));
        await settled(page);
        expect(await run(page)).toBe('hello: 12.6\n3.14\n[\'fig\', \'kiwi\', \'banana\']\n');
        // the file the program wrote is a file of the project now, the
        // one it changed has its new text
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite',
            'shapes.py', 'helpers.py', 'words.txt', 'report.txt']);
        const files = await ideEval(page, () => window.CodePane.project.files);
        expect(files.find(file => file.name === 'report.txt').text).toBe('3 words\n');
        expect(files.find(file => file.name === 'words.txt').text)
            .toBe('kiwi\nbanana\nfig\nplum\n');
        // an edited module is imported anew by the next run
        await press(page.getByRole('tab', { name: 'helpers.py' }));
        await editor(page).fill('from shapes import area\n\nGREETING = "bonjour"\n\ndef describe(radius):\n    return f"{GREETING}: {area(radius):.1f}"\n');
        await page.evaluate(() => window.CodePane.pane.clearConsole());
        expect(await run(page)).toContain('bonjour: 12.6\n');
        // the files are there for the console as well
        await page.evaluate(() => window.CodePane.pane.clearConsole());
        await page.evaluate(() => window.SnapPython.runtime.evaluate(
            'import shapes; print(open("report.txt").read().strip(), shapes.area(0))')
            .then(() => true));
        expect(await consoleText(page)).toBe('4 words 0.0\n');
    });

    test('an error inside a file is marked in its tab', async ({ page }) => {
        await ideEval(page, () => {
            window.CodePane.project.addFile('broken.py',
                'def halve(n):\n    return n / 0\n', { activate: false });
        });
        await editor(page).fill('import broken\nprint(broken.halve(4))\n');
        await settled(page);
        const out = await run(page);
        expect(out).toContain('File "/project/broken.py", line 2, in halve');
        expect(out).toContain('ZeroDivisionError: division by zero');
        await expect(page.getByRole('tab', { name: 'broken.py' }))
            .toHaveAttribute('aria-selected', 'true');
        const markers = await page.evaluate(() => window.CodePane.pane
            .document('file:broken.py').markers.map(m => [m.line, m.message]));
        expect(markers).toEqual([[2, 'ZeroDivisionError: division by zero']]);
        // a syntax error in a file is found when it is imported
        await editor(page).fill('def halve(n):\n    return n /\n');
        await page.evaluate(() => window.CodePane.pane.clearConsole());
        expect(await run(page)).toContain('SyntaxError: invalid syntax');
    });

    test('files dropped onto the pane, and a .py file dropped onto Snap!', async ({ page }) => {
        const drop = files => page.evaluate(list => {
            const data = new DataTransfer();
            list.forEach(([name, text]) =>
                data.items.add(new File([text], name, { type: 'text/plain' })));
            document.querySelector('#codepane .cp-panel').dispatchEvent(
                new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
        }, files);
        // one file onto an empty document: it is that document's text
        await drop([['hello.py', 'say("dropped")\n']]);
        await expect(editor(page)).toHaveValue('say("dropped")\n');
        await settled(page);
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite']);
        expect((await scriptsXML(page))[0]).toContain('<block s="bubble"><l>dropped</l></block>');
        // now the document has text: what is dropped is added as files
        await drop([['one.py', 'ONE = 1\n'], ['two.py', 'TWO = 2\n']]);
        await expect(page.getByRole('tab', { name: 'two.py' }))
            .toHaveAttribute('aria-selected', 'true');
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite', 'one.py', 'two.py']);
        // nothing of it went to Snap! as a variable or a costume
        expect(await ideEval(page, ide => Object.keys(ide.globalVariables.vars)
            .filter(name => !ide.globalVariables.vars[name].isHidden))).toEqual([]);
        // Snap! itself hands a dropped .py file to the pane
        await ideEval(page, ide => ide.droppedText('THREE = 3\n', 'three.py', 'text/x-python'));
        await expect(page.getByRole('tab', { name: 'three.py' })).toBeVisible();
        expect(await ideEval(page, ide => Object.keys(ide.globalVariables.vars)
            .filter(name => !ide.globalVariables.vars[name].isHidden))).toEqual([]);
        // ... while other text is Snap!'s to import, as before
        await ideEval(page, ide => ide.droppedText('a,b\n1,2\n', 'table.csv', 'text/csv'));
        expect(await tabs(page)).not.toContain('table.csv');
    });

    test('the files are saved with the project and come back with it', async ({ page }) => {
        await ideEval(page, () => {
            const project = window.CodePane.project;
            project.addFile('helpers.py', 'def twice(n):\n    return 2 * n\n');
            project.addFile('words.txt', 'one two\n');
        });
        const xml = await ideEval(page, ide => ide.getProjectXML());
        // a standard project file; the files are in a hidden variable
        expect(xml.startsWith('<project')).toBe(true);
        expect(xml).toContain('<variable name="__python__" hidden="true">');
        // a new project has no files ...
        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => tabs(page)).toEqual(['Global', 'Stage', 'Sprite']);
        expect(await ideEval(page, () => window.CodePane.project.files)).toEqual([]);
        // ... and the saved one has its own again
        await ideEval(page, (ide, source) => ide.openProjectString(source), xml);
        await expect.poll(() => tabs(page), { timeout: 15000 })
            .toEqual(['Global', 'Stage', 'Sprite', 'helpers.py', 'words.txt']);
        await press(page.getByRole('tab', { name: 'helpers.py' }));
        await expect(editor(page)).toHaveValue('def twice(n):\n    return 2 * n\n');
        // and they work (a project that was opened asks before its
        // Python runs - spec 85; this one is the test's own)
        await allowPython(page);
        await press(page.getByRole('tab', { name: 'Sprite', exact: true }));
        await editor(page).fill('import helpers\nprint(helpers.twice(21), open("words.txt").read().split())\n');
        await settled(page);
        expect(await run(page)).toBe('42 [\'one\', \'two\']\n');
        expect(await runState(page)).toBe('idle');
    });

    test('a block that calls one of the project\'s modules gets the packages the module imports', async ({ page }) => {
        // (the code of the blocks names no package: what has to be loaded
        // is named in the file)
        await ideEval(page, () => window.CodePane.project.addFile(
            'mystats.py',
            'import numpy as np\n\n\ndef mean(values):\n    return float(np.mean(values))\n',
            { activate: false }
        ));
        await editor(page).fill('import mystats\nsay(mystats.mean([1, 2, 6]))\n');
        await settled(page);
        const loaded = () => page.evaluate(() =>
            Object.keys(window.SnapPython.runtime.pyodide.loadedPackages));
        expect(await loaded()).not.toContain('numpy');
        // the green flag of Snap!: the blocks run, not the text
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(() => ideEval(page, ide => {
            const bubble = ide.currentSprite.talkBubble();
            return bubble ? String(bubble.contents) : null;
        }), { timeout: 60000 }).toBe('3');
        expect(await loaded()).toContain('numpy');
    });

    test('the prompt gets the packages of the project\'s modules too', async ({ page }) => {
        await ideEval(page, () => window.CodePane.project.addFile(
            'mystats.py',
            'import numpy as np\n\n\ndef mean(values):\n    return float(np.mean(values))\n',
            { activate: false }
        ));
        await page.evaluate(() => window.SnapPython.runtime.evaluate(
            'import mystats; print(mystats.mean([2, 4]))').then(() => true));
        expect(await consoleText(page)).toBe('3.0\n');
    });
});
