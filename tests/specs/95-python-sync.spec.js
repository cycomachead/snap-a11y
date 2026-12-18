// Snap! + Python: live two-way editing.
//
// Editing blocks rewrites the linked Python file; editing the text
// rebuilds the blocks once it is valid Python. Neither side echoes.

const { test, expect } = require('@playwright/test');
const { loadPython, py, setText, selectors } = require('../helpers/python');

const editorText = page => py(page, app => app.editor.getText(app.active));

// do what dropping a block from the palette does, including the
// notification Snap! records for it
const dropScript = (page, blocks) => py(page, (app, list) => {
    const sprite = app.ide.currentSprite;
    let top = null, last = null;
    list.forEach(([selector, value]) => {
        const block = sprite.blockForSelector(selector, true);
        if (value !== undefined) {block.inputs()[0].setContents(value); }
        if (last) {last.nextBlock(block); } else {top = block; }
        last = block;
    });
    top.setPosition(sprite.scripts.topLeft().add(new Point(20, 20)));
    sprite.scripts.add(top);
    sprite.scripts.changed();
    sprite.recordUserEdit('scripts', 'block', 'drop');
}, blocks);

test.describe('python.html: two-way editing', () => {
    test('editing blocks updates the Python text', async ({ page }) => {
        await loadPython(page);
        expect(await editorText(page)).toBe('from snap import *\n');
        await dropScript(page, [['receiveGo'], ['forward', 50], ['turn', 90]]);
        await expect.poll(() => editorText(page)).toBe([
            'from snap import *',
            '',
            '',
            '@when_flag_clicked',
            'def on_flag_clicked():',
            '    forward(50)',
            '    right(90)',
            ''
        ].join('\n'));
        await expect(page.locator('#sync-status'))
            .toHaveText(/Updated Sprite\.py from the blocks|In sync with the blocks of Sprite/);

        // changing a value inside a block is an edit too
        await py(page, app => {
            const sprite = app.ide.currentSprite,
                move = sprite.scripts.children[0].nextBlock();
            move.inputs()[0].setContents(75);
            sprite.recordUserEdit('scripts', 'input', 'edit');
        });
        await expect.poll(() => editorText(page)).toContain('forward(75)');
    });

    test('typing Python updates the blocks after a pause', async ({ page }) => {
        await loadPython(page);
        await py(page, app => app.editor.focus());
        await page.keyboard.press('Control+End');
        await page.keyboard.type(
            '\n@when_key_pressed("space")\ndef jump():\nchange_y(20)\n',
            { delay: 15 }
        );
        await expect(page.locator('#sync-status'))
            .toHaveText('In sync with the blocks of Sprite');
        expect(await selectors(page)).toEqual(['receiveKey', 'changeYPosition']);
        // the text is left exactly as typed (Monaco added the indentation)
        expect(await editorText(page)).toContain('def jump():\n    change_y(20)');
        // and the project now counts as changed
        expect(await py(page, app => app.ide.hasUnsavedEdits())).toBe(true);
    });

    test("the user's formatting and names survive; blocks do not echo back", async ({ page }) => {
        await loadPython(page);
        const mine = [
            'from snap import *',
            '',
            '# my own layout',
            '@when_flag_clicked',
            'def   begin( ):',
            '    forward( 10 )   # ten',
            '',
            '',
            '    right(90)',
            ''
        ].join('\n');
        await setText(page, mine);
        expect(await selectors(page)).toEqual(['receiveGo', 'forward', 'turn']);
        // several sync polls later the text is still the user's
        await page.waitForTimeout(700);
        expect(await editorText(page)).toBe(mine);

        // ... until the blocks are edited: then they are the authority
        await dropScript(page, [['up']]);
        await expect.poll(() => editorText(page)).toContain('penup()');
        expect(await editorText(page)).toContain('def on_flag_clicked():');
        expect(await editorText(page)).toContain('# my own layout');
    });

    test('invalid Python leaves the blocks alone and explains why', async ({ page }) => {
        await loadPython(page);
        await setText(page, 'from snap import *\n\nforward(10)\n');
        expect(await selectors(page)).toEqual(['forward']);

        const status = await setText(page,
            'from snap import *\n\nforward(10)\nif True\n    right(90)\n');
        expect(status).toBe("Line 4: SyntaxError: expected ':' — blocks not updated");
        await expect(page.locator('#sync-status')).toHaveAttribute('data-state', 'error');
        expect(await selectors(page)).toEqual(['forward']);
        expect(await py(page, app => app.editor.getMarkers(app.active)))
            .toMatchObject([{ line: 4, message: "SyntaxError: expected ':'" }]);

        // fixing the text clears the error and syncs
        expect(await setText(page,
            'from snap import *\n\nforward(10)\nif True:\n    right(90)\n'))
            .toBe('In sync with the blocks of Sprite');
        expect(await selectors(page))
            .toEqual(['forward', 'doIf', 'reportBoolean', 'turn']);
        expect(await py(page, app => app.editor.getMarkers(app.active)))
            .toEqual([]);
    });

    test('every sprite has its own file; selection follows both ways', async ({ page }) => {
        await loadPython(page);
        const tabs = page.getByRole('tablist', { name: 'Files' });
        await py(page, app => app.ide.addNewSprite());
        await expect(tabs.getByRole('tab')).toHaveCount(2);
        // the new sprite is selected in Snap!, so its file is shown
        await expect(tabs.getByRole('tab', { name: /Sprite_2\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
        await setText(page, 'from snap import *\n\nsay("I am the second")\n');

        // choosing a file selects its sprite
        await tabs.getByRole('tab', { name: /^Sprite\.py/ }).click();
        expect(await py(page, app => app.ide.currentSprite.name)).toBe('Sprite');
        expect(await selectors(page)).toEqual([]);

        // choosing a sprite shows its file
        await py(page, app => app.ide.selectSprite(app.ide.sprites.asArray()[1]));
        await expect(tabs.getByRole('tab', { name: /Sprite_2\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
        expect(await selectors(page)).toEqual(['bubble']);

        // renaming and deleting sprites is mirrored in the files
        await py(page, app => {
            app.ide.currentSprite.setName('Cat');
            app.ide.recordUnsavedChanges();
        });
        await expect(tabs.getByRole('tab', { name: /Cat\.py/ })).toBeVisible();
        await py(page, app => app.ide.removeSprite(app.ide.currentSprite));
        await expect(tabs.getByRole('tab')).toHaveCount(1);
    });

    test('custom blocks made in Snap! appear as functions in every file', async ({ page }) => {
        await loadPython(page);
        await py(page, app => app.ide.addNewSprite());
        await py(page, app => {
            const ide = app.ide,
                loaded = ide.serializer.loadBlocks(
                    '<blocks app="t" version="2"><block-definition ' +
                    's="hop %&apos;n&apos;" type="command" category="motion">' +
                    '<header></header><code></code><translations></translations>' +
                    '<inputs><input type="%n">10</input></inputs><script>' +
                    '<block s="changeYPosition"><block var="n"/></block>' +
                    '</script></block-definition></blocks>', ide.stage);
            loaded.global.forEach(def => {
                def.receiver = ide.stage;
                ide.stage.globalBlocks.push(def);
            });
            ide.recordUnsavedChanges();
        });
        await expect.poll(() => py(page, app => app.files.map(
            file => app.editor.getText(file.name).includes('def hop(n):'))))
            .toEqual([true, true]);
    });

    test('the green flag runs Python blocks; variables are shared', async ({ page }) => {
        await loadPython(page);
        const status = await setText(page, [
            'from snap import *',
            '',
            '@when_flag_clicked',
            'def start():',
            '    total = 3',
            '    data = {"bonus": total * 2}',
            '    total = data["bonus"] + 1',
            '    words = sorted(["pear", "fig", "banana"], key=len)',
            '    say(join(total, " ", words[0]))',
            '    print("ran from blocks", total, words)',
            ''
        ].join('\n'));
        expect(status).toContain('kept as Python code blocks');
        // Snap!'s own green flag, not the Run button
        await py(page, app => app.ide.runScripts());
        await expect(page.locator('#console-output'))
            .toContainText("ran from blocks 7 ['fig', 'pear', 'banana']");
        expect(await py(page, app => {
            const bubble = app.ide.currentSprite.talkBubble();
            return bubble ? String(bubble.contents) : null;
        })).toBe('7 fig');
    });

    test('an error in a Python block is a Snap! error and a Python traceback', async ({ page }) => {
        await loadPython(page);
        await setText(page, [
            'from snap import *',
            '',
            '@when_flag_clicked',
            'def start():',
            '    print(undefined_thing)',
            ''
        ].join('\n'));
        await py(page, app => app.ide.runScripts());
        await expect(page.locator('#console-output'))
            .toContainText("NameError: name 'undefined_thing' is not defined");
        // the script stopped with Snap!'s error highlight on it
        await expect.poll(() => py(page, app => app.ide.stage.threads.processes
            .some(proc => proc.errorFlag))).toBe(true);
    });

    test('Run executes the files of all sprites, like the green flag', async ({ page }) => {
        await loadPython(page);
        await setText(page, 'from snap import *\n\n@when_flag_clicked\n' +
            'def first():\n    goto(40, 0)\n    print("first sprite")\n');
        await py(page, app => app.ide.addNewSprite());
        await expect(page.getByRole('tab', { name: /Sprite_2\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
        await setText(page, 'from snap import *\n\n@when_flag_clicked\n' +
            'def second():\n    goto(-40, 0)\n    print("second sprite")\n');
        await py(page, app => app.run());
        await expect(page.locator('#console-output')).toContainText('first sprite');
        await expect(page.locator('#console-output')).toContainText('second sprite');
        // each handler moved its own sprite
        expect(await py(page, app => app.ide.sprites.asArray()
            .map(s => Math.round(s.xPosition())))).toEqual([40, -40]);
    });
});
