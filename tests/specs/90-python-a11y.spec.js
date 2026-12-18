// Accessibility (WCAG 2.0/2.1 A & AA + best-practice via axe-core) and
// keyboard navigation specs for the Snap! + Python Side-by-Side and
// Python-Only development environment.

const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { loadSnap, dismissNagDialogs } = require('../helpers/snap');

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

// Baseline Snap! rule allowlist from 70-axe.spec.js (none needed inside #snap-ext-dock)
const SNAP_HOST_KNOWN_RULES = ['region'];

async function loadPythonPage(page, url = '/python.html') {
    await page.goto(url);
    await page.waitForFunction(() => {
        const ide = typeof world !== 'undefined' && world !== null &&
            world.children.find(m => m instanceof IDE_Morph);
        return Boolean(
            ide &&
            window.SnapPythonIDE &&
            window.SnapPythonIDE.getEditor() &&
            document.getElementById('snap-ext-dock') &&
            !document.getElementById('snap-ext-dock').hidden
        );
    }, null, { timeout: 30000 });
    await dismissNagDialogs(page);
}

async function runAxeOnDock(page) {
    const results = await new AxeBuilder({ page })
        .include('#snap-ext-dock')
        .withTags(WCAG_TAGS)
        .analyze();
    return results.violations.map(v => ({
        rule: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map(n => ({
            target: n.target.join(' '),
            summary: n.failureSummary
        }))
    }));
}

async function runAxeOnWholeBody(page) {
    const results = await new AxeBuilder({ page })
        .include('body')
        .withTags(WCAG_TAGS)
        .analyze();
    return results.violations
        .filter(v => !SNAP_HOST_KNOWN_RULES.includes(v.id))
        .map(v => ({
            rule: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.map(n => n.target.join(' '))
        }));
}

test.describe('Python IDE accessibility (axe-core & keyboard)', () => {
    test('python.html Side-by-Side view has zero axe-core WCAG violations across Dark, Light, and High-Contrast themes', async ({ page }) => {
        await loadPythonPage(page, '/python.html');

        // Confirm real Monaco Editor mounted
        const isMonaco = await page.evaluate(() => window.SnapPythonIDE.getEditor().isMonaco);
        expect(isMonaco).toBe(true);

        // Dark theme (default)
        expect(await runAxeOnDock(page)).toEqual([]);
        expect(await runAxeOnWholeBody(page)).toEqual([]);

        // Light theme
        await page.getByTestId('py-theme-select').selectOption('light');
        expect(await runAxeOnDock(page)).toEqual([]);

        // High-Contrast theme
        await page.getByTestId('py-theme-select').selectOption('hc');
        expect(await runAxeOnDock(page)).toEqual([]);
    });

    test('Python-Only view (with live Stage/Turtle preview) and error/prompt states have zero axe-core violations', async ({ page }) => {
        await loadPythonPage(page, '/python.html?view=python-only');

        await expect(
            page.getByRole('region', { name: 'Snap! Stage and Turtle Preview' })
        ).toBeVisible();

        // Open inline filename form and trigger a syntax diagnostic state
        await page.getByTestId('py-newfile-btn').click();
        await expect(page.getByTestId('py-filename-input')).toBeVisible();
        await page.evaluate(() => {
            window.SnapPythonWorkspace.setSyncStatus(
                false,
                'SyntaxError (line 1): invalid syntax',
                [{ filename: 'sprite.py', line: 1, column: 1, message: 'invalid syntax' }]
            );
        });

        // Full body scan in Python-only mode (including region rule!)
        const bodyResults = await new AxeBuilder({ page })
            .include('body')
            .withTags(WCAG_TAGS)
            .analyze();
        expect(
            bodyResults.violations.map(v => ({
                rule: v.id,
                help: v.help,
                nodes: v.nodes.map(n => n.target.join(' '))
            }))
        ).toEqual([]);
    });

    test('snap.html#python exposes accessible landmarks, splitter, tablist, and REPL roles', async ({ page }) => {
        await loadSnap(page);
        await page.evaluate(() => window.SnapPythonIDE.setMode('split'));
        await page.waitForFunction(() => Boolean(window.SnapPythonIDE.getEditor()));

        await expect(
            page.getByRole('region', { name: 'Python Development Environment' })
        ).toBeVisible();
        await expect(
            page.getByRole('toolbar', { name: 'Python IDE controls' })
        ).toBeVisible();
        await expect(
            page.getByRole('tablist', { name: 'Python project files' })
        ).toBeVisible();
        await expect(
            page.getByRole('log', { name: 'Python console output' })
        ).toBeVisible();
        await expect(
            page.getByRole('textbox', { name: 'Interactive Python REPL input' })
        ).toBeVisible();

        // WAI-ARIA Window Splitter keyboard resizing
        const splitter = page.getByRole('separator', {
            name: 'Resize Snap! and Python editor panes'
        });
        await expect(splitter).toBeVisible();
        const beforeVal = Number(await splitter.getAttribute('aria-valuenow'));
        const beforeCanvasWidth = await page.evaluate(() => world.worldCanvas.width);

        await splitter.focus();
        await page.keyboard.press('ArrowLeft');
        const afterVal = Number(await splitter.getAttribute('aria-valuenow'));
        const afterCanvasWidth = await page.evaluate(() => world.worldCanvas.width);

        expect(afterVal).toBeGreaterThan(beforeVal);
        expect(afterCanvasWidth).toBeLessThan(beforeCanvasWidth);

        expect(await runAxeOnDock(page)).toEqual([]);
    });

    test('keyboard navigation: file tabs support ArrowLeft/ArrowRight and Monaco does not trap Tab focus', async ({ page }) => {
        await loadPythonPage(page, '/python.html');

        // Create a second file via the accessible inline form
        await page.getByTestId('py-newfile-btn').click();
        await page.getByTestId('py-filename-input').fill('helpers.py');
        await page.keyboard.press('Enter');

        const tabs = page.getByRole('tab');
        await expect(tabs).toHaveCount(2);
        await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

        // ArrowLeft on tablist switches back to first tab
        await tabs.nth(1).focus();
        await page.keyboard.press('ArrowLeft');
        await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

        // WCAG 2.1.2 No Keyboard Trap: Tab Moves Focus is enabled by default
        const tabFocusBtn = page.getByTestId('py-tabfocus-btn');
        await expect(tabFocusBtn).toHaveAttribute('aria-pressed', 'true');

        await page.evaluate(() => window.SnapPythonIDE.getEditor().focus());
        await page.keyboard.press('Tab');

        // Focus must have moved out of the Monaco input surface onto a subsequent control inside #snap-ext-dock
        const activeInsideDockNotEditor = await page.evaluate(() => {
            const active = document.activeElement;
            const dock = document.getElementById('snap-ext-dock');
            const mount = document.querySelector('[data-testid="py-editor-mount"]');
            return Boolean(
                active &&
                dock.contains(active) &&
                !mount.contains(active)
            );
        });
        expect(activeInsideDockNotEditor).toBe(true);
    });
});
