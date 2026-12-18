// Snap! + Python: automated WCAG scanning of python.html with axe-core.
//
// Unlike snap.html (see 70-axe.spec.js) this page has real DOM around the
// canvas - toolbar, editor, console - so axe has plenty to check. There is
// no allowlist: the page is expected to be clean in every view and state.
//
// Notes
// - as in 70-axe.spec.js the scan starts at <body>: with Snap! on the page
//   axe's default document context fails to resolve. <html>-level rules
//   (lang, title) are asserted in 90-python-shell.spec.js instead.
// - Monaco renders its text on absolutely positioned layers; axe reports
//   those nodes as "incomplete" for color-contrast (it cannot determine the
//   background), which is not a violation. Monaco's own themes are AA.

const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { loadPython, setText, run, py, newPlainFile } = require('../helpers/python');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa',
    'best-practice'];

async function scan(page) {
    const results = await new AxeBuilder({ page })
        .include('body')
        .withTags(TAGS)
        .analyze();
    return results.violations.map(v => ({
        rule: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map(n => n.target.join(' '))
    }));
}

const PROGRAM = [
    'from snap import *',
    '',
    '@when_flag_clicked',
    'def start():',
    '    for _ in range(4):',
    '        forward(50)',
    '        right(90)',
    '    print("drawn")',
    ''
].join('\n');

test.describe('python.html: axe-core scan', () => {
    for (const view of ['split', 'python', 'blocks']) {
        test(`no WCAG violations in the "${view}" view`, async ({ page }) => {
            await loadPython(page, { view });
            expect(await scan(page)).toEqual([]);
        });
    }

    for (const scheme of ['light', 'dark']) {
        test(`no violations with a program, output and an error (${scheme})`, async ({ page }) => {
            await page.emulateMedia({ colorScheme: scheme });
            await loadPython(page);
            await setText(page, PROGRAM);
            await run(page);
            // a second file with an error: traceback, marker, status
            await newPlainFile(page, 'broken.py', 'print("before")\nvalue = 1 / 0\n');
            const result = await run(page);
            expect(result.error.name).toBe('ZeroDivisionError');
            await expect(page.locator('#console-output .traceback-link'))
                .toBeVisible();
            expect(await scan(page)).toEqual([]);
        });
    }

    test('no violations while the program waits for input()', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'ask.py', 'name = input("Your name? ")\n');
        await py(page, app => { app.run(); });
        await expect(page.locator('#console-prompt')).toHaveText('Your name? ');
        expect(await scan(page)).toEqual([]);
        await py(page, app => app.stop());
    });

    test('no violations with a syntax error shown and the help dialog open', async ({ page }) => {
        await loadPython(page);
        const status = await setText(page, 'from snap import *\nforward(10\n');
        expect(status).toContain('blocks not updated');
        await page.getByRole('button', { name: 'Help' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        expect(await scan(page)).toEqual([]);
    });

    test('no violations with the textarea fallback editor', async ({ page }) => {
        await loadPython(page, { config: { monacoURL: '/tests/no-such-dir' } });
        expect(await scan(page)).toEqual([]);
    });

    test('text and controls meet AA contrast in forced high contrast too', async ({ page }) => {
        await page.emulateMedia({ forcedColors: 'active' });
        await loadPython(page);
        expect(await scan(page)).toEqual([]);
        expect(await py(page, app => app.editor.instance._themeService
            .getColorTheme().themeName)).toMatch(/^hc-/);
    });
});
