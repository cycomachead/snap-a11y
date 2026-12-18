// python.html: page structure, accessibility (axe) and keyboard access.
//
// The Python mode is a second page that embeds the complete Snap! IDE next
// to a code editor and a console (docs/python/). These tests hold it to the
// same bar as the rest of the fork: landmarks, names, a working keyboard
// model, and no axe-core violations in any of its views.

const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { loadPythonMode, runProgram, setPython } = require('../helpers/python');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function axeViolations(page) {
    const results = await new AxeBuilder({ page })
        .include('body')
        .withTags(TAGS)
        .analyze();
    return results.violations.map(v => ({
        rule: v.id,
        impact: v.impact,
        nodes: v.nodes.map(n => n.target.join(' '))
    }));
}

test.describe('Python mode page @python', () => {
    test.describe.configure({ mode: 'serial', timeout: 180000 });

    /** @type {import('@playwright/test').Page} */
    let page;

    test.beforeAll(async ({ browser }) => {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        page = await context.newPage();
        await loadPythonMode(page);
    });

    test.afterAll(async () => {
        await page.context().close();
    });

    test('has a title, a heading and landmarks', async () => {
        await expect(page).toHaveTitle(/Python/);
        await expect(page.getByRole('heading', { level: 1 })).toContainText('Python');
        await expect(page.getByRole('banner')).toBeVisible();
        await expect(page.getByRole('main')).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Files' })).toBeVisible();
        await expect(page.getByRole('region', { name: /Python editor/ })).toBeVisible();
        await expect(page.getByRole('region', { name: /Snap! blocks/ })).toBeAttached();
        await expect(page.getByRole('region', { name: 'Console' })).toBeVisible();
        await expect(page.getByRole('contentinfo')).toBeVisible();
    });

    test('toolbar buttons are named and announce their shortcuts', async () => {
        const toolbar = page.getByRole('toolbar', { name: 'Python mode' });
        await expect(toolbar).toBeVisible();
        for (const name of ['Run', 'Stop', 'Python to blocks', 'Blocks to Python',
            'Auto sync', 'Open .py…', 'Save .py', 'Help']) {
            await expect(toolbar.getByRole('button', { name, exact: false }).first())
                .toBeVisible();
        }
        await expect(toolbar.getByRole('button', { name: /Run/ }))
            .toHaveAttribute('aria-keyshortcuts', /F5/);
        await expect(toolbar.getByRole('button', { name: 'Auto sync' }))
            .toHaveAttribute('aria-pressed', 'true');
    });

    test('the toolbar is one Tab stop with arrow-key navigation', async () => {
        const run = page.locator('#run-button');
        await run.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#stop-button')).toBeFocused({ timeout: 1000 })
            .catch(async () => {
                // Stop is disabled while nothing runs: focus skips it
                await expect(page.getByRole('button', { name: 'Python to blocks' }))
                    .toBeFocused();
            });
        const tabbable = await page.evaluate(() => Array.from(
            document.querySelectorAll('.toolbar button')).filter(b => b.tabIndex === 0).length);
        expect(tabbable).toBe(1);
    });

    test('the editor, the output log and the shell input are labelled', async () => {
        await expect(page.getByRole('log', { name: 'Console' })).toBeAttached();
        await expect(page.getByRole('textbox', { name: /Python shell/ })).toBeVisible();
        await expect(page.locator('#status')).toHaveAttribute('role', 'status');
        // Monaco (or the fallback text area) exposes a named text box
        await expect(page.getByRole('textbox', { name: /Python code/ }).first())
            .toBeAttached();
    });

    test('files are a tab list; the sprite module is selected', async () => {
        const tabs = page.getByRole('tablist', { name: 'Files' });
        await expect(tabs.getByRole('tab', { name: /Sprite\.py/ }))
            .toHaveAttribute('aria-selected', 'true');
    });

    test('Snap!\'s own DOM lives inside the blocks landmark', async () => {
        const inside = await page.evaluate(() => {
            const region = document.getElementById('blocks-region');
            return {
                keyboard: region.contains(world.keyboardHandler),
                overlay: region.contains(world.a11yRoot)
            };
        });
        expect(inside).toEqual({ keyboard: true, overlay: true });
    });

    for (const view of ['split', 'python', 'blocks']) {
        test(`axe: no violations in the "${view}" view`, async () => {
            await page.evaluate(v => window.pythonMode.setView(v), view);
            await page.waitForTimeout(400);
            expect(await axeViolations(page)).toEqual([]);
        });
    }

    test('axe: no violations with program output and an error', async () => {
        await page.evaluate(() => window.pythonMode.setView('split'));
        await setPython(page, 'print("hello")\nprint(1 / 0)\n');
        await runProgram(page);
        await expect(page.getByRole('log')).toContainText('ZeroDivisionError');
        expect(await axeViolations(page)).toEqual([]);
    });

    test('axe: no violations with a syntax error listed under the editor', async () => {
        await setPython(page, 'def broken(:\n    pass\n');
        await expect(page.locator('#problems li')).toHaveCount(1);
        expect(await axeViolations(page)).toEqual([]);
    });

    test('the help dialog is a modal dialog and closes with Escape', async () => {
        await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
        await page.keyboard.press('Alt+h');
        const dialog = page.getByRole('dialog', { name: 'Python mode help' });
        await expect(dialog).toBeVisible();
        expect(await axeViolations(page)).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    });

    test('Alt+1/2/3 switch views; Python only shows the stage', async () => {
        await page.locator('#run-button').focus();
        await page.keyboard.press('Alt+2');
        await expect(page.locator('body')).toHaveAttribute('data-view', 'python');
        expect(await page.evaluate(() => window.pythonMode.ide.isAppMode)).toBe(true);
        await expect(page.getByRole('radio', { name: 'Python only' })).toBeChecked();
        await page.keyboard.press('Alt+3');
        await expect(page.locator('body')).toHaveAttribute('data-view', 'blocks');
        await expect(page.getByRole('region', { name: /Python editor/ })).toBeHidden();
        await page.keyboard.press('Alt+1');
        await expect(page.locator('body')).toHaveAttribute('data-view', 'split');
        expect(await page.evaluate(() => window.pythonMode.ide.isAppMode)).toBe(false);
    });

    test('F6 cycles toolbar → files → editor → blocks → console', async () => {
        await page.locator('#run-button').focus();
        const where = () => page.evaluate(() => {
            const a = document.activeElement;
            for (const id of ['file-tabs', 'editor-region', 'blocks-region', 'console-region']) {
                if (document.getElementById(id).contains(a)) { return id; }
            }
            return a.closest('.toolbar') ? 'toolbar' : a.tagName;
        });
        const seen = [];
        for (let i = 0; i < 5; i += 1) {
            await page.keyboard.press('F6');
            await page.waitForTimeout(100);
            seen.push(await where());
        }
        expect(seen).toEqual(['file-tabs', 'editor-region', 'blocks-region',
            'console-region', 'toolbar']);
    });

    test('typing in the editor never reaches Snap!\'s keyboard handling', async () => {
        await page.evaluate(() => window.pythonMode.editor.focus());
        const before = await page.evaluate(() => world.focusedMorph &&
            world.focusedMorph.constructor.name);
        await page.keyboard.press('Tab');
        // Monaco keeps Tab for indentation; focus must still be in the editor
        const inEditor = await page.evaluate(() =>
            document.getElementById('editor-region').contains(document.activeElement));
        expect(inEditor).toBe(true);
        const after = await page.evaluate(() => world.focusedMorph &&
            world.focusedMorph.constructor.name);
        expect(after).toBe(before);
    });
});

test.describe('Python mode without Monaco @python', () => {
    test('falls back to an accessible text area', async ({ page }) => {
        test.setTimeout(180000);
        await loadPythonMode(page, { query: '?editor=textarea', runtime: false });
        const area = page.getByRole('textbox', { name: /Python code/ });
        await expect(area).toBeVisible();
        await expect(area).toHaveValue(/from snap import/);
        expect(await axeViolations(page)).toEqual([]);
    });
});
