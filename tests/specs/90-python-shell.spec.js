// Snap! + Python: the page shell (python.html).
//
// The contract is docs/python/plans/01-shell-and-editor.md: landmarks,
// views, keyboard model, and that stock Snap! runs embedded in the page.

const { test, expect } = require('@playwright/test');
const { loadPython, py } = require('../helpers/python');

test.describe('python.html: page shell', () => {
    test('loads Snap!, the editor and Python', async ({ page }) => {
        await loadPython(page);
        await expect(page).toHaveTitle(/Snap.*Python/);
        expect(await page.locator('html').getAttribute('lang')).toBe('en');
        await expect(page.getByRole('heading', { level: 1 }))
            .toHaveText('Snap! + Python');

        const state = await py(page, app => ({
            ide: app.ide instanceof IDE_Morph,
            sprite: app.ide.currentSprite.name,
            editor: app.editor.kind,
            python: app.runtime.state,
            version: app.runtime.info.version,
            language: app.language.id,
            files: app.files.map(file => [file.name, file.sprite])
        }));
        expect(state.ide).toBe(true);
        expect(state.editor).toBe('monaco');
        expect(state.python).toBe('idle');
        expect(state.version).toMatch(/^3\.\d+/);
        expect(state.language).toBe('python');
        // every sprite gets a linked file named after it
        expect(state.files).toEqual([['Sprite.py', 'Sprite']]);
        await expect(page.locator('#run-status')).toContainText('is ready');
    });

    test('exposes landmarks, labelled regions and skip links', async ({ page }) => {
        await loadPython(page);
        await expect(page.getByRole('banner')).toBeVisible();
        await expect(page.getByRole('main')).toBeVisible();
        for (const name of ['Snap! blocks', 'Python editor', 'Console']) {
            await expect(page.getByRole('region', { name })).toBeVisible();
        }
        await expect(page.getByRole('toolbar', { name: 'Run' })).toBeVisible();
        await expect(page.getByRole('toolbar', { name: 'Files' })).toBeVisible();
        await expect(page.getByRole('log', { name: 'Program output' }))
            .toBeAttached();
        await expect(page.locator('#run-status')).toHaveAttribute('role', 'status');
        const links = page.getByRole('navigation', { name: 'Skip links' })
            .getByRole('link');
        await expect(links).toHaveCount(3);
    });

    test("Snap!'s accessibility overlay lives inside the blocks landmark", async ({ page }) => {
        await loadPython(page);
        const parents = await page.evaluate(() => [
            world.a11yRoot.parentNode.id,
            world.keyboardHandler.parentNode.id
        ]);
        expect(parents).toEqual(['blocks-pane', 'blocks-pane']);
        // ... and still lines up with the canvas it describes
        const boxes = await page.evaluate(() => {
            const box = el => {
                const r = el.getBoundingClientRect();
                return [r.left, r.top, r.width, r.height].map(Math.round);
            };
            return [box(world.a11yRoot), box(world.worldCanvas)];
        });
        expect(boxes[0]).toEqual(boxes[1]);
        // Snap!'s own controls are reachable as real buttons
        await expect(
            page.getByRole('region', { name: 'Snap! blocks' })
                .getByRole('button', { name: 'Green flag' })
        ).toBeAttached();
    });

    test('the Snap! world fills its pane and follows the splitter', async ({ page }) => {
        await loadPython(page);
        const sizes = () => page.evaluate(() => {
            const pane = document.getElementById('blocks-pane');
            return {
                pane: [pane.clientWidth, pane.clientHeight],
                world: [world.width(), world.height()],
                ide: [
                    world.children.find(m => m instanceof IDE_Morph).width(),
                    world.children.find(m => m instanceof IDE_Morph).height()
                ]
            };
        });
        let s = await sizes();
        expect(s.world).toEqual(s.pane);
        expect(s.ide).toEqual(s.pane);

        // the splitter is a keyboard-operable ARIA separator
        const splitter = page.getByRole('separator', {
            name: 'Resize blocks and Python panes'
        });
        const before = +(await splitter.getAttribute('aria-valuenow'));
        await splitter.focus();
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        const after = +(await splitter.getAttribute('aria-valuenow'));
        expect(after).toBe(before - 4);
        await expect.poll(async () => (await sizes()).world[0])
            .toBeLessThan(s.world[0]);
        s = await sizes();
        expect(s.world).toEqual(s.pane);
        await page.keyboard.press('Home');
        expect(await splitter.getAttribute('aria-valuenow')).toBe('15');
    });

    test('three views: side by side, Python only, blocks only', async ({ page }) => {
        await loadPython(page);
        const view = page.getByRole('group', { name: 'View' });
        await expect(view.getByRole('radio', { name: 'Side by side' }))
            .toBeChecked();

        await view.getByRole('radio', { name: 'Python only' }).check();
        await expect(page.locator('body')).toHaveAttribute('data-view', 'python');
        // the stage stays (Snap!'s presentation mode), the editor too
        expect(await py(page, app => app.ide.isAppMode)).toBe(true);
        await expect(page.getByRole('region', { name: 'Python editor' }))
            .toBeVisible();
        await expect(page.locator('#run-status'))
            .toHaveText('Python only, with the stage');

        await view.getByRole('radio', { name: 'Blocks only' }).check();
        expect(await py(page, app => app.ide.isAppMode)).toBe(false);
        await expect(page.getByRole('region', { name: 'Python editor' }))
            .toBeHidden();
        await expect(page.getByRole('region', { name: 'Console' })).toBeHidden();
        const widths = await page.evaluate(() => [
            document.getElementById('blocks-pane').clientWidth,
            document.getElementById('app-main').clientWidth
        ]);
        expect(widths[0]).toBe(widths[1]);

        await view.getByRole('radio', { name: 'Side by side' }).check();
        await expect(page.getByRole('region', { name: 'Console' })).toBeVisible();
    });

    test('?view= selects the initial view', async ({ page }) => {
        await loadPython(page, { view: 'python' });
        await expect(page.locator('body')).toHaveAttribute('data-view', 'python');
        await expect(page.getByRole('radio', { name: 'Python only' }))
            .toBeChecked();
        expect(await py(page, app => app.ide.isAppMode)).toBe(true);
    });

    test('Tab starts at the skip links; F6 cycles the panes', async ({ page }) => {
        await loadPython(page);
        await page.keyboard.press('Tab');
        await expect(page.getByRole('link', { name: 'Skip to Python editor' }))
            .toBeFocused();
        await page.keyboard.press('Enter');
        const inPane = id => page.evaluate(
            paneId => document.getElementById(paneId)
                .contains(document.activeElement),
            id
        );
        expect(await inPane('editor-pane')).toBe(true);

        await page.keyboard.press('F6');
        await expect(page.locator('#console-input')).toBeFocused();
        await page.keyboard.press('F6');
        expect(await inPane('blocks-pane')).toBe(true);
        await page.keyboard.press('F6');
        expect(await inPane('editor-pane')).toBe(true);
        await page.keyboard.press('Shift+F6');
        expect(await inPane('blocks-pane')).toBe(true);
    });

    test("keys typed in the editor do not operate Snap!", async ({ page }) => {
        await loadPython(page);
        // give Snap! a focused morph, the way a keyboard user would have
        await page.getByRole('link', { name: 'Skip to Snap! blocks' }).focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => !!world.focusedMorph);
        expect(focused).toBe(true);
        const dialogs = () => page.evaluate(() => world.children.filter(
            m => m instanceof DialogBoxMorph || m instanceof MenuMorph
        ).length);
        const before = await dialogs();

        await py(page, app => app.editor.focus());
        await page.keyboard.type('x = 1 + 2\n', { delay: 20 });
        expect(await py(page, app => app.editor.getText(app.active)))
            .toContain('x = 1 + 2\n');
        // Enter and Space were not forwarded to the focused Snap! button
        expect(await dialogs()).toBe(before);
    });

    test('file tabs: new, switch with arrow keys, rename, delete', async ({ page }) => {
        await loadPython(page);
        const answers = ['notes.py', 'renamed.py'];
        page.on('dialog', dialog => dialog.type() === 'prompt' ?
            dialog.accept(answers.shift()) : dialog.accept());

        await page.getByRole('button', { name: 'New file' }).click();
        const tabs = page.getByRole('tablist', { name: 'Files' });
        await expect(tabs.getByRole('tab')).toHaveCount(2);
        await expect(tabs.getByRole('tab', { name: 'notes.py' }))
            .toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#sync-status'))
            .toHaveText('Plain Python file, not linked to blocks');

        await tabs.getByRole('tab', { name: 'notes.py' }).focus();
        await page.keyboard.press('ArrowLeft');
        await expect(tabs.getByRole('tab', { name: /Sprite\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
        await expect(tabs.getByRole('tab', { name: /Sprite\.py/ })).toBeFocused();
        // a sprite's file cannot be removed
        await page.keyboard.press('Delete');
        await expect(tabs.getByRole('tab')).toHaveCount(2);
        await expect(page.locator('#run-status')).toContainText('cannot be removed');

        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('F2');
        await expect(tabs.getByRole('tab', { name: 'renamed.py' })).toBeVisible();
        await tabs.getByRole('tab', { name: 'renamed.py' }).focus();
        await page.keyboard.press('Delete');
        await expect(tabs.getByRole('tab')).toHaveCount(1);
    });

    test('the help dialog is modal and returns focus', async ({ page }) => {
        await loadPython(page);
        const button = page.getByRole('button', { name: 'Help' });
        await button.click();
        const dialog = page.getByRole('dialog', {
            name: 'Keyboard and screen reader help'
        });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('table')).toContainText('F6');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(button).toBeFocused();
    });

    test('falls back to a plain textarea when Monaco cannot be loaded', async ({ page }) => {
        await loadPython(page, { config: { monacoURL: '/tests/no-such-dir' } });
        expect(await py(page, app => app.editor.kind)).toBe('textarea');
        const area = page.locator('#editor textarea');
        await expect(area).toHaveAttribute('aria-label', /Python editor/);
        await area.fill('print(6 * 7)\n');
        await page.keyboard.press('Control+Enter');
        await expect(page.locator('#console-output')).toContainText('42');
    });
});
