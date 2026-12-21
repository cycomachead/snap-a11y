// The Python code pane: accessibility of the shell.
//
// * axe-core scans of the pane (both themes, both dock sides, the help
//   dialog) and of the whole page with the pane open
// * roles and accessible names of every region and control
// * keyboard operation: toolbar, tabs, both separators, F6 between areas,
//   leaving the editor, the help dialog
// * the pane and Snap!'s own accessibility layer keep out of each other's
//   keyboard handling

const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { snapEval } = require('../helpers/snap');
const {
    AXE_TAGS, loadPython, ideEval, layout, axeViolations, focused,
    setBrightTheme
} = require('../helpers/python');

// the plain text area editor: these tests are about the shell, and must not
// depend on a particular editor component (92-python-editor covers Monaco)
const SHELL = { config: { editor: 'textarea' } };

test.describe('python pane a11y: axe', () => {
    test('no violations in the pane, dark theme (Snap! default)', async ({ page }) => {
        await loadPython(page, SHELL);
        await expect(page.locator('#codepane')).toHaveClass(/codepane-dark/);
        expect(await axeViolations(page)).toEqual([]);
    });

    test('no violations in the pane, bright theme', async ({ page }) => {
        await loadPython(page, SHELL);
        await setBrightTheme(page);
        await expect(page.locator('#codepane')).not.toHaveClass(/codepane-dark/);
        expect(await axeViolations(page)).toEqual([]);
    });

    test('no violations with content: text, problems, console output', async ({ page }) => {
        await loadPython(page, SHELL);
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setText(pane.activeId, 'for i in range(3):\n    print(i)\n');
            pane.setMarkers(pane.activeId, [
                { line: 1, column: 1, message: 'an error', severity: 'error' },
                { line: 2, column: 5, message: 'a warning', severity: 'warning' }
            ]);
            pane.print('hello\n', 'out');
            pane.print('Traceback (most recent call last):\n', 'err');
            pane.print('>>> 1 + 1\n', 'in');
            pane.print('2\n', 'result');
            pane.print('note\n', 'info');
            pane.setStatus('The blocks wait until the code is valid', 'warning');
        });
        expect(await axeViolations(page)).toEqual([]);
        await setBrightTheme(page);
        expect(await axeViolations(page)).toEqual([]);
        await page.evaluate(() =>
            window.CodePane.pane.setStatus('Something failed', 'error'));
        expect(await axeViolations(page)).toEqual([]);
    });

    test('no violations docked below, in the code-only view, and in the help dialog', async ({ page }) => {
        await loadPython(page, SHELL);
        await page.getByRole('button', { name: 'Dock below' }).click();
        expect(await axeViolations(page)).toEqual([]);
        await page.getByRole('button', { name: 'Code only' }).click();
        expect(await axeViolations(page)).toEqual([]);
        await page.getByRole('button', { name: 'Keys' }).click();
        await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
        expect(await axeViolations(page)).toEqual([]);
    });

    test('the whole page with the pane open adds no violations to plain Snap!', async ({ page }) => {
        await loadPython(page, SHELL);
        const results = await new AxeBuilder({ page })
            .include('body')
            .withTags(AXE_TAGS)
            .analyze();
        // 'region' is the one known finding of the page without the pane
        // (see 70-axe.spec.js); nothing of it may point into the pane
        const violations = results.violations.filter(v => v.id !== 'region');
        expect(violations.map(v => v.id)).toEqual([]);
        const inPane = results.violations.flatMap(v => v.nodes)
            .filter(node => node.target.join(' ').includes('codepane') ||
                node.target.join(' ').includes('#cp-'));
        expect(inPane.map(node => node.target.join(' '))).toEqual([]);
    });
});

test.describe('python pane a11y: semantics', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, SHELL);
    });

    test('the pane is a landmark with named parts', async ({ page }) => {
        const pane = page.getByRole('region', { name: 'Code', exact: true });
        await expect(pane).toBeVisible();
        await expect(pane.getByRole('toolbar', { name: 'Code pane' })).toBeVisible();
        await expect(pane.getByRole('tablist', { name: 'Documents' })).toBeVisible();
        await expect(pane.getByRole('tabpanel', { name: 'Sprite' })).toBeVisible();
        await expect(pane.getByRole('status')).toHaveText('Ready');
        await expect(pane.getByRole('region', { name: 'Console' })).toBeVisible();
        await expect(pane.getByRole('log', { name: 'Console output' })).toBeVisible();
        await expect(pane.getByRole('textbox', { name: 'Python prompt (interactive mode)' })).toBeVisible();
        await expect(pane.getByRole('separator', { name: 'Resize code pane' })).toBeVisible();
        await expect(pane.getByRole('separator', { name: 'Resize console' })).toBeVisible();
    });

    test('the structure of the pane (ARIA snapshot)', async ({ page }) => {
        await expect(page.locator('#codepane')).toMatchAriaSnapshot(`
            - region "Code":
              - separator "Resize code pane"
              - toolbar "Code pane":
                - button "Run"
                - button "Stop" [disabled]
                - button "File"
                - button "Blocks and code" [pressed]
                - button "Code only"
                - button "Dock below"
                - button "Keys"
                - button "Close"
              - tablist "Documents":
                - tab "Global"
                - tab "Stage"
                - tab "Sprite" [selected]
              - tabpanel "Sprite":
                - textbox /Python code for Sprite/
              - status: Ready
              - separator "Resize console"
              - region "Console":
                - button "Clear"
                - log "Console output"
                - text: ">>>"
                - textbox "Python prompt (interactive mode)"
        `);
    });

    test('the editor is named after the language and the document', async ({ page }) => {
        const editor = page.getByRole('tabpanel').getByRole('textbox');
        await expect(editor).toHaveAccessibleName(/^Python code for Sprite/);
        await expect(editor).toHaveAccessibleDescription(
            'Press Escape, then Tab, to leave the editor.');
        await page.getByRole('tab', { name: 'Stage' }).click();
        await expect(page.getByRole('tabpanel', { name: 'Stage' })
            .getByRole('textbox')).toHaveAccessibleName(/^Python code for Stage/);
    });

    test('the separators expose their position', async ({ page }) => {
        const splitter = page.getByRole('separator', { name: 'Resize code pane' });
        await expect(splitter).toHaveAttribute('aria-orientation', 'vertical');
        await expect(splitter).toHaveAttribute('aria-valuenow', /^\d+$/);
        await expect(splitter).toHaveAttribute('aria-valuetext', /code pane \d+ pixels/);
        await expect(splitter).toHaveAttribute('aria-controls', 'codepane');
        const consoleSplitter = page.getByRole('separator', { name: 'Resize console' });
        await expect(consoleSplitter).toHaveAttribute('aria-orientation', 'horizontal');
        await expect(consoleSplitter).toHaveAttribute('aria-valuenow', '30');
    });

    test('status changes are announced politely, alerts assertively', async ({ page }) => {
        await page.evaluate(() =>
            window.CodePane.pane.setStatus('Blocks are up to date', 'ok'));
        await expect(page.locator('#codepane').getByRole('status'))
            .toHaveText('Blocks are up to date');
        await page.evaluate(() =>
            window.CodePane.pane.announce('NameError: name x is not defined', true));
        await expect(page.locator('#codepane').getByRole('alert'))
            .toHaveText('NameError: name x is not defined');
    });

    test('console output is a log that keeps its streams apart', async ({ page }) => {
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.print('one ', 'out');
            pane.print('line\n', 'out');
            pane.print('oops\n', 'err');
        });
        const log = page.getByRole('log', { name: 'Console output' });
        await expect(log).toHaveText('one line\noops\n');
        await expect(log.locator('.cp-stream-out')).toHaveText('one line\n');
        await expect(log.locator('.cp-stream-err')).toHaveText('oops\n');
        await page.getByRole('button', { name: 'Clear' }).click();
        await expect(log).toHaveText('');
    });
});

test.describe('python pane a11y: keyboard', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, SHELL);
    });

    test('the toolbar is one Tab stop; arrows, Home and End move inside it', async ({ page }) => {
        const toolbar = page.getByRole('toolbar', { name: 'Code pane' });
        expect(await toolbar.locator('button[tabindex="0"]').count()).toBe(1);
        await toolbar.getByRole('button', { name: 'Blocks and code' }).focus();
        await page.keyboard.press('ArrowRight');
        expect((await focused(page)).label).toBe('Code only');
        await page.keyboard.press('End');
        expect((await focused(page)).label).toBe('Close');
        await page.keyboard.press('ArrowRight'); // wraps
        expect((await focused(page)).label).toBe('Run');
        await page.keyboard.press('ArrowLeft');
        expect((await focused(page)).label).toBe('Close');
        await page.keyboard.press('Home');
        expect((await focused(page)).label).toBe('Run');
        // a button that cannot be used right now stays reachable
        await page.keyboard.press('ArrowRight');
        expect((await focused(page)).label).toBe('Stop');
        await expect(toolbar.getByRole('button', { name: 'Stop' }))
            .toHaveAttribute('aria-disabled', 'true');
        expect(await toolbar.locator('button[tabindex="0"]').count()).toBe(1);
        // Tab leaves the toolbar instead of walking through its buttons
        await page.keyboard.press('Tab');
        expect((await focused(page)).role).toBe('tab');
    });

    test('toolbar buttons work with Enter and Space', async ({ page }) => {
        await page.getByRole('button', { name: 'Dock below' }).focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('button', { name: 'Dock below' }))
            .toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Space');
        await expect(page.getByRole('button', { name: 'Dock below' }))
            .toHaveAttribute('aria-pressed', 'false');
        // and Snap! did not take the keys for itself
        expect(await ideEval(page, () => window.CodePane.pane.isOpen())).toBe(true);
    });

    test('arrow keys move between tabs and select them', async ({ page }) => {
        await page.getByRole('tab', { name: 'Sprite' }).focus();
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByRole('tab', { name: 'Stage' })).toBeFocused();
        await expect(page.getByRole('tab', { name: 'Stage' }))
            .toHaveAttribute('aria-selected', 'true');
        expect(await ideEval(page, ide => ide.currentSprite.name)).toBe('Stage');
        await page.keyboard.press('Home');
        await expect(page.getByRole('tab', { name: 'Global' })).toBeFocused();
        await page.keyboard.press('End');
        await expect(page.getByRole('tab', { name: 'Sprite' })).toBeFocused();
        await page.keyboard.press('ArrowRight'); // wraps
        await expect(page.getByRole('tab', { name: 'Global' })).toBeFocused();
        // only the selected tab is a Tab stop
        expect(await page.locator('[role=tab][tabindex="0"]').count()).toBe(1);
    });

    test('the splitter resizes the pane with the arrow keys', async ({ page }) => {
        const splitter = page.getByRole('separator', { name: 'Resize code pane' });
        const width = async () => (await layout(page)).pane.width;
        const start = await width();
        await splitter.focus();
        await page.keyboard.press('ArrowLeft');
        expect(await width()).toBe(start + 16);
        await page.keyboard.press('Shift+ArrowRight');
        expect(await width()).toBe(start + 16 - 64);
        const value = Number(await splitter.getAttribute('aria-valuenow'));
        await page.keyboard.press('Home'); // largest pane
        expect(await width()).toBeGreaterThan(start);
        expect(Number(await splitter.getAttribute('aria-valuenow'))).toBeLessThan(value);
        await page.keyboard.press('End'); // smallest pane
        expect(await width()).toBeLessThan(start);
        // the world followed every step
        const box = await layout(page);
        expect(box.canvas.width + box.pane.width).toBe(box.window.width);
        expect(box.world.width).toBe(box.canvas.width);
    });

    test('the console separator resizes the console with the arrow keys', async ({ page }) => {
        const splitter = page.getByRole('separator', { name: 'Resize console' });
        const height = async () =>
            (await page.locator('#cp-console').boundingBox()).height;
        const start = await height();
        await splitter.focus();
        await page.keyboard.press('ArrowUp');
        await expect(splitter).toHaveAttribute('aria-valuenow', '33');
        expect(await height()).toBeGreaterThan(start);
        await page.keyboard.press('End');
        await expect(splitter).toHaveAttribute('aria-valuenow', '10');
    });

    test('F6 cycles Snap!, editor and console; Shift+F6 goes back', async ({ page }) => {
        await page.getByRole('tabpanel').getByRole('textbox').focus();
        await page.keyboard.press('F6');
        expect((await focused(page)).id).toBe('cp-input');
        await page.keyboard.press('F6');
        // focus is in Snap! now: on one of its accessible elements
        const inSnap = await focused(page);
        expect(inSnap.inPane).toBe(false);
        expect(await page.evaluate(() =>
            !!world.focusedMorph &&
                document.activeElement === world.focusedMorph.a11yElement)).toBe(true);
        await page.keyboard.press('F6');
        expect((await focused(page)).id).toBe('cp-textarea');
        await page.keyboard.press('Shift+F6');
        expect((await focused(page)).inPane).toBe(false);
        await page.keyboard.press('Shift+F6');
        expect((await focused(page)).id).toBe('cp-input');
    });

    test('Tab indents in the editor; Escape then Tab leaves it', async ({ page }) => {
        const editor = page.getByRole('tabpanel').getByRole('textbox');
        // make the document editable for this test
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.activeDocument().readOnly = false;
            pane.showActiveDocument();
        });
        await editor.focus();
        await page.keyboard.type('if x:');
        await page.keyboard.press('Enter');
        await page.keyboard.type('y');
        await page.keyboard.press('Tab');
        await expect(editor).toHaveValue('if x:\n    y    ');
        await expect(editor).toBeFocused();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Tab');
        await expect(editor).not.toBeFocused();
        expect((await focused(page)).inPane).toBe(true);
        // backwards too
        await editor.focus();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Shift+Tab');
        expect((await focused(page)).role).toBe('tab');
    });

    test('the keyboard help is a modal dialog that returns focus', async ({ page }) => {
        const button = page.getByRole('button', { name: 'Keys' });
        await button.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
        await expect(dialog.getByRole('rowheader', { name: 'F6', exact: true })).toBeVisible();
        // the rest of the page is inert while it is open: Tab can leave the
        // dialog for the browser's own UI, but never reaches the page
        for (let i = 0; i < 3; i += 1) {
            await page.keyboard.press('Tab');
            expect(await page.evaluate(() =>
                document.activeElement === document.body ||
                    !!document.activeElement.closest('dialog'))).toBe(true);
        }
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(button).toBeFocused();
    });

    test('every control of the pane is reachable with Tab', async ({ page }) => {
        // start on the pane's first control and walk forward
        await page.getByRole('separator', { name: 'Resize code pane' }).focus();
        const seen = [];
        for (let i = 0; i < 12; i += 1) {
            const now = await focused(page);
            if (!now || !now.inPane) { break; }
            seen.push(now.id);
            if (now.id === 'cp-textarea') {
                await page.keyboard.press('Escape');
            }
            await page.keyboard.press('Tab');
        }
        expect(seen).toEqual([
            'codepane-splitter',
            'cp-file',              // the toolbar's Tab stop
            'cp-tab-sprite_Sprite', // the selected tab
            'cp-textarea',
            'cp-console-splitter',
            'cp-clear',
            'cp-output',
            'cp-input'
        ]);
    });
});

test.describe('python pane a11y: living next to Snap!\'s accessibility layer', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, SHELL);
    });

    test('keys typed in the pane are not handled by Snap!', async ({ page }) => {
        // give a Snap! control the accessibility focus the way a click does
        // (the focus stays on that morph without moving native focus)
        await snapEval(page, ide => {
            world.setFocus(ide.controlBar.stageSizeButton,
                { viaKeyboard: false, keepNativeFocus: true });
        });
        const small = await ideEval(page, ide => ide.isSmallStage);
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.activeDocument().readOnly = false;
            pane.showActiveDocument();
        });
        const editor = page.getByRole('tabpanel').getByRole('textbox');
        await editor.click();
        // entering the pane releases Snap!'s focus (and its focus ring)
        expect(await page.evaluate(() => world.focusedMorph)).toBeNull();
        await page.keyboard.type('a b');
        await page.keyboard.press('Enter');
        await expect(editor).toHaveValue('a b\n');
        // Space / Enter did not press the Snap! button
        expect(await ideEval(page, ide => ide.isSmallStage)).toBe(small);
    });

    test('Tab moves from Snap!\'s last control into the pane, Shift+Tab back', async ({ page }) => {
        const last = await snapEval(page, () => {
            const stops = world.focusableMorphs(),
                morph = stops[stops.length - 1];
            world.lastInputWasKeyboard = true;
            world.setFocus(morph, { viaKeyboard: true });
            return morph.ariaLabel();
        });
        expect(last).toBeTruthy();
        await page.keyboard.press('Tab');
        expect(await focused(page)).toMatchObject({
            id: 'codepane-splitter', inPane: true
        });
        await page.keyboard.press('Shift+Tab');
        const back = await focused(page);
        expect(back.inPane).toBe(false);
    });

    test('clicking the canvas gives the keyboard back to Snap!', async ({ page }) => {
        await page.getByRole('textbox', { name: 'Python prompt (interactive mode)' }).click();
        expect((await focused(page)).id).toBe('cp-input');
        const stage = await ideEval(page, ide => ({
            x: ide.stage.center().x, y: ide.stage.center().y
        }));
        await page.mouse.click(stage.x, stage.y);
        // Morphic takes the keyboard on its next cycle
        await expect.poll(async () => (await focused(page)).id)
            .toBe('morphic_keyboard');
    });

    test('the canvas is not a silent Tab stop while the pane is docked', async ({ page }) => {
        // accessibility.js hides the canvas from assistive technology; a
        // hidden element must not be in the Tab order (axe: aria-hidden-focus)
        const canvas = page.locator('#world');
        await expect(canvas).toHaveAttribute('aria-hidden', 'true');
        await expect(canvas).toHaveAttribute('tabindex', '-1');
        await page.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(canvas).toHaveAttribute('tabindex', '0'); // as before
    });

    test('a text edit inside the canvas ends when focus moves into the pane', async ({ page }) => {
        await snapEval(page, ide => {
            const sprite = ide.currentSprite,
                block = sprite.blockForSelector('forward', true);
            block.setPosition(sprite.scripts.topLeft().add(new Point(20, 20)));
            sprite.scripts.add(block);
            block.inputs()[0].contents().edit();
        });
        expect(await page.evaluate(() => !!world.cursor)).toBe(true);
        await page.getByRole('textbox', { name: 'Python prompt (interactive mode)' }).focus();
        expect(await page.evaluate(() => !!world.cursor)).toBe(false);
        expect((await focused(page)).id).toBe('cp-input');
    });
});
