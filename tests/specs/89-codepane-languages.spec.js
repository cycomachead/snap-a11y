// The code pane is not a Python pane (libraries/codepane/languages.js,
// project.js, lisp.js): languages register themselves, and the pane makes
// of each what it can do. Python is one of them; Snap!'s own Lisp
// notation - an example plug-in of 250 lines - is another.

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, loadRuntime, ideEval, setScripts, scriptsXML, consoleText,
    axeViolations
} = require('../helpers/python');
const cases = require('../helpers/python-cases');

const TEXTAREA = { config: { editor: 'textarea', preload: false } };

const toolbar = page => page.getByRole('toolbar', { name: 'Code pane' });
const editor = page => page.locator('#cp-textarea');
const tabs = page => page.getByRole('tab').allTextContents();
const languageButton = page => page.locator('#cp-language');

function settled(page) {
    return page.waitForFunction(() => {
        const status = window.CodePane.pane.statusText;
        return status !== '' && !/Editing/.test(status);
    }, null, { timeout: 15000 });
}

function loadLisp(page) {
    return page.evaluate(() =>
        window.SnapPython.loadFile('../codepane/lisp.js').then(() => true));
}

async function choose(page, name) {
    await press(languageButton(page));
    await press(page.getByRole('menuitemradio', { name }));
}

test.describe('code pane: languages', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    test('with one language there is nothing to choose', async ({ page }) => {
        expect(await page.evaluate(() =>
            window.CodePane.languages.list().map(language => language.id)))
            .toEqual(['python']);
        await expect(languageButton(page)).toHaveCount(0);
    });

    test('a second language registers itself, and the toolbar offers the choice', async ({ page }) => {
        await setScripts(page, cases.B('receiveGo') + cases.B('forward', cases.L(10)));
        await expect(editor(page)).toHaveValue(/def on_flag\(\):\n    move\(10\)/);
        await loadLisp(page);
        // the pane shows what it showed, and says in which language
        await expect(languageButton(page)).toBeVisible();
        await expect(languageButton(page)).toHaveAccessibleName('Python');
        await expect(languageButton(page)).toHaveAttribute('aria-haspopup', 'menu');
        await press(languageButton(page));
        await expect(page.getByRole('menu', { name: 'Python' })).toMatchAriaSnapshot(`
            - menu "Python":
              - menuitemradio "Python" [checked]
              - menuitemradio "Snap! Lisp"
        `);
        expect(await axeViolations(page)).toEqual([]);
        await press(page.getByRole('menuitemradio', { name: 'Snap! Lisp' }));
        // the same blocks, in the other notation
        await expect(languageButton(page)).toHaveAccessibleName('Snap! Lisp');
        await expect(editor(page)).toHaveValue('((receiveGo) (move 10))\n');
        await expect(page.getByRole('tabpanel').getByRole('textbox'))
            .toHaveAccessibleName('Snap! Lisp code for Sprite');
        // this language has scripts only: no document for the project
        expect(await tabs(page)).toEqual(['Stage', 'Sprite']);
        await expect(page.locator('#codepane .cp-prompt')).toHaveText('>');
        await expect(toolbar(page).getByRole('button', { name: 'Run' })).toBeVisible();
        expect(await axeViolations(page)).toEqual([]);
        // and back
        await choose(page, 'Python');
        await expect(editor(page)).toHaveValue(/def on_flag\(\):\n    move\(10\)/);
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite']);
        await expect(page.locator('#codepane .cp-prompt')).toHaveText('>>>');
    });

    test('Snap! Lisp, both ways', async ({ page }) => {
        await loadLisp(page);
        await choose(page, 'Snap! Lisp');
        // blocks -> text, live
        await setScripts(page, [
            cases.B('receiveGo') + cases.B('doRepeat', cases.L(4),
                cases.S(cases.B('forward', cases.L(50)), cases.B('turn', cases.L(90)))),
            cases.B('reportVariadicSum', cases.LIST(cases.L(3), cases.L(4)))
        ]);
        await ideEval(page, ide => ide.recordUnsavedChanges());
        await expect(editor(page)).toHaveValue(
            '((receiveGo) (repeat 4 ((move 50) (right 90))))\n\n(+ 3 4)\n');
        const before = await scriptsXML(page);
        // text -> blocks: change one script, add another
        await editor(page).fill(
            '((receiveGo) (repeat 4 ((move 50) (right 90))))\n\n(+ 3 5)\n\n((receiveKey [space]) (say "hi"))\n');
        await settled(page);
        await expect(page.locator('#cp-status')).toHaveText('Blocks are up to date');
        const after = await scriptsXML(page);
        expect(after.length).toBe(3);
        expect(after[0]).toBe(before[0]);     // untouched
        expect(after[1]).toContain('<l>5</l>');
        expect(after[2]).toContain('<block s="receiveKey">');
        expect(after[2]).toContain('<block s="bubble"><l>hi</l></block>');
        // the one thing this reader complains about
        await editor(page).fill('((receiveGo) (move 10)\n');
        await settled(page);
        await expect(page.locator('#cp-status')).toHaveText('a ( is not closed');
        expect(await scriptsXML(page)).toEqual(after);
        expect(await page.evaluate(() => window.CodePane.pane
            .document(window.CodePane.pane.activeId).markers.length)).toBe(1);
    });

    test('its console evaluates a form on the sprite that is showing', async ({ page }) => {
        await loadLisp(page);
        await choose(page, 'Snap! Lisp');
        const input = page.getByRole('textbox', { name: 'Console input' });
        await input.click();
        await page.keyboard.type('(+ 3 4)');
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() =>
            window.CodePane.pane.consoleText())).toBe('> (+ 3 4)\n7\n');
        await page.keyboard.type('(move 25)');
        await page.keyboard.press('Enter');
        await expect.poll(() => ideEval(page, ide =>
            Math.round(ide.currentSprite.xPosition()))).toBe(25);
        // not closed yet: the input is continued
        await page.keyboard.type('(* 2');
        await page.keyboard.press('Enter');
        await expect(input).toHaveValue('(* 2\n');
        await page.keyboard.type('21)');
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() =>
            window.CodePane.pane.consoleText())).toContain('42\n');
    });

    test('the other language never touches what was typed in Python', async ({ page }) => {
        await loadRuntime(page);
        const typed = [
            '@when_flag_clicked',
            'def  start( ):',
            '    move( 10 )      # my own spacing',
            ''
        ].join('\n');
        await editor(page).fill(typed);
        await settled(page);
        const blocks = await scriptsXML(page);
        await loadLisp(page);
        await choose(page, 'Snap! Lisp');
        await expect(editor(page)).toHaveValue(/^\(\(receiveGo\)/);
        // look, do not touch: nothing was applied by showing the text
        expect(await scriptsXML(page)).toEqual(blocks);
        await choose(page, 'Python');
        await expect(editor(page)).toHaveValue(typed);
        expect(await scriptsXML(page)).toEqual(blocks);
        // nothing of Lisp went into the project's state
        expect(await ideEval(page, ide => window.CodePane.project.store
            .get(ide, 'docs', {})['sprite:Sprite'].text)).toBe(typed);
    });

    test('a language that can only generate text gets a read-only pane without Run', async ({ page }) => {
        await page.evaluate(() => {
            // the smallest possible language: one line per script
            window.CodePane.languages.register({
                id: 'outline',
                name: 'Outline',
                generate: target => ({
                    text: target ? target.scripts.sortedElements()
                        .filter(morph => morph instanceof BlockMorph)
                        .map(top => top.selector + ' … ' + top.allChildren()
                            .filter(morph => morph instanceof BlockMorph).length +
                            ' blocks').join('\n') + '\n' : '',
                    map: []
                })
            });
        });
        await setScripts(page, cases.B('receiveGo') + cases.B('forward', cases.L(10)));
        await choose(page, 'Outline');
        await ideEval(page, ide => ide.recordUnsavedChanges());
        await expect(editor(page)).toHaveValue('receiveGo … 2 blocks\n');
        await expect(editor(page)).toHaveAttribute('readonly', '');
        await expect(page.getByRole('tabpanel').getByRole('textbox'))
            .toHaveAccessibleName('Outline code for Sprite, read only');
        await expect(toolbar(page).getByRole('button', { name: 'Run' })).toBeHidden();
        await expect(toolbar(page).getByRole('button', { name: 'Stop' })).toBeHidden();
        // the console has nobody to talk to
        const input = page.getByRole('textbox', { name: 'Console input' });
        await input.click();
        await page.keyboard.type('anything');
        await page.keyboard.press('Enter');
        expect(await consoleText(page).catch(() => page.evaluate(() =>
            window.CodePane.pane.consoleText()))).toBe('');
        expect(await axeViolations(page)).toEqual([]);
        // the registry knows who claims which file
        expect(await page.evaluate(() => {
            const languages = window.CodePane.languages;
            return [languages.forFileName('a.py').id,
                languages.forFileName('notes.txt'),
                languages.supports('parse', languages.get('outline')),
                languages.supports('parse', languages.get('python'))];
        })).toEqual(['python', null, false, true]);
    });
});
