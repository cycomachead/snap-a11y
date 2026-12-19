// The Python code pane, step 2: the Monaco editor (and its fallback).
//
// Monaco is served from tests/node_modules (the version pinned in
// package.json, which a test in 90-python-pane ties to the version the
// extension pins).

const { test, expect } = require('@playwright/test');
const {
    loadPython, ideEval, axeViolations, focused, setBrightTheme
} = require('../helpers/python');

const editorBox = page => page.getByRole('tabpanel').getByRole('textbox');
// Monaco's text box is a 1px input element; a user clicks on the text area
const clickEditor = page => page.locator('#codepane .cp-editor-host')
    .click({ position: { x: 120, y: 60 } });
const value = page => page.evaluate(() => window.CodePane.pane.editor.getValue());

// make sure the active document is editable and put text into it
const edit = (page, text = '') => page.evaluate(src => {
    const pane = window.CodePane.pane;
    pane.activeDocument().readOnly = false;
    pane.showActiveDocument();
    pane.setText(pane.activeId, src);
}, text);

test.describe('python editor: Monaco', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page);
    });

    test('is loaded from the configured location, lazily and once', async ({ page }) => {
        expect(await page.evaluate(() => window.CodePane.pane.editor.kind)).toBe('monaco');
        const sources = await page.evaluate(() =>
            Array.from(document.scripts).map(s => s.src)
                .filter(src => src.includes('monaco-editor')));
        expect(sources.length).toBeGreaterThan(0);
        expect(sources.every(src =>
            src.includes('/tests/node_modules/monaco-editor/min/vs/'))).toBe(true);
        expect(sources.filter(src => src.endsWith('/loader.js')).length).toBe(1);
    });

    test('is a text box named after the language and the document', async ({ page }) => {
        const box = editorBox(page);
        await expect(box).toHaveAccessibleName('Python code for Sprite');
        // a document that cannot be edited says so in its name
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.activeDocument().readOnly = true;
            pane.showActiveDocument();
        });
        await expect(box).toHaveAccessibleName('Python code for Sprite, read only');
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.activeDocument().readOnly = false;
            pane.showActiveDocument();
        });
        await expect(box).toHaveAccessibleName('Python code for Sprite');
        await expect(box).toHaveAccessibleDescription(
            'Press Escape, then Tab, to leave the editor.');
        await expect(box).toHaveAttribute('aria-multiline', 'true');
        await page.getByRole('tab', { name: 'Stage' }).click();
        await expect(editorBox(page)).toHaveAccessibleName(/^Python code for Stage/);
        await expect(editorBox(page)).toHaveAccessibleDescription(/Escape, then Tab/);
    });

    test('line breaks are single characters whatever the platform', async ({ page }) => {
        // the suite runs with a Windows user agent, where Monaco defaults
        // to CRLF; offsets into the text must not depend on that
        await edit(page);
        await clickEditor(page);
        await page.keyboard.type('a');
        await page.keyboard.press('Enter');
        await page.keyboard.type('b');
        expect(await value(page)).toBe('a\nb');
        expect(await page.evaluate(() => window.CodePane.pane.editor.getCursor()))
            .toEqual({ line: 2, column: 2, offset: 3 });
    });

    test('typing reaches the document, programmatic changes reach the editor', async ({ page }) => {
        await edit(page);
        const edits = await page.evaluateHandle(() => {
            const seen = [];
            window.CodePane.pane.on('edit', (doc, text) => seen.push([doc.id, text]));
            return seen;
        });
        await clickEditor(page);
        await page.keyboard.type('x = 1');
        expect(await value(page)).toBe('x = 1');
        expect(await page.evaluate(() => window.CodePane.pane.getText())).toBe('x = 1');
        expect((await edits.jsonValue()).pop()).toEqual(['sprite:Sprite', 'x = 1']);
        // a programmatic change shows up but is not reported as a user edit
        const count = (await edits.jsonValue()).length;
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setText(pane.activeId, 'y = 2\n');
        });
        expect(await value(page)).toBe('y = 2\n');
        expect((await edits.jsonValue()).length).toBe(count);
    });

    test('colours Python syntax', async ({ page }) => {
        await edit(page, 'def f(x):\n    return "a" + str(x)  # comment\n');
        // keywords, strings and comments get different token classes
        await expect.poll(() => page.evaluate(() => {
            const classes = new Set();
            document.querySelectorAll('#codepane .view-line span span')
                .forEach(span => classes.add(span.className));
            return classes.size;
        })).toBeGreaterThanOrEqual(3);
    });

    test('Enter keeps the indentation and indents after a colon', async ({ page }) => {
        await edit(page);
        await clickEditor(page);
        await page.keyboard.type('for i in range(3):');
        await page.keyboard.press('Enter');
        await page.keyboard.type('print(i)');
        await page.keyboard.press('Enter');
        await page.keyboard.type('pass');
        expect(await value(page)).toBe(
            'for i in range(3):\n    print(i)\n    pass');
    });

    test('Tab indents; Escape then Tab / Shift+Tab leaves the editor', async ({ page }) => {
        await edit(page);
        await clickEditor(page);
        await page.keyboard.press('Tab');
        await page.keyboard.type('x');
        expect(await value(page)).toBe('    x');
        expect(await page.evaluate(() => window.CodePane.pane.editor.hasFocus())).toBe(true);

        await page.keyboard.press('Escape');
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => window.CodePane.pane.editor.hasFocus())).toBe(false);
        expect((await focused(page)).id).toBe('cp-console-splitter');
        expect(await value(page)).toBe('    x'); // no stray indentation

        await clickEditor(page);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Shift+Tab');
        expect((await focused(page)).role).toBe('tab');
        // typing anything else cancels the pending Escape
        await clickEditor(page);
        await page.keyboard.press('Escape');
        await page.keyboard.type('y');
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => window.CodePane.pane.editor.hasFocus())).toBe(true);
    });

    test('F6 moves between Snap!, the editor and the console', async ({ page }) => {
        await clickEditor(page);
        await page.keyboard.press('F6');
        expect((await focused(page)).id).toBe('cp-input');
        await page.keyboard.press('Shift+F6');
        expect(await page.evaluate(() => window.CodePane.pane.editor.hasFocus())).toBe(true);
        await page.keyboard.press('Shift+F6');
        expect((await focused(page)).inPane).toBe(false);
        await page.keyboard.press('F6');
        expect(await page.evaluate(() => window.CodePane.pane.editor.hasFocus())).toBe(true);
    });

    test('a regenerated text is one undo step; another document starts fresh', async ({ page }) => {
        await edit(page);
        await clickEditor(page);
        await page.keyboard.type('mine');
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setText(pane.activeId, 'generated');
        });
        expect(await value(page)).toBe('generated');
        await page.keyboard.press('ControlOrMeta+z');
        expect(await value(page)).toBe('mine');
        // switching documents must not leave the other document's text in
        // the undo history
        await page.getByRole('tab', { name: 'Stage' }).click();
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.activeDocument().readOnly = false;
            pane.showActiveDocument();
        });
        const stageText = await value(page);
        await clickEditor(page);
        await page.keyboard.press('ControlOrMeta+z');
        expect(await value(page)).toBe(stageText);
    });

    test('problems are marked in the text and can be stepped through', async ({ page }) => {
        await edit(page, 'x = (1 +\nprint(x)\n');
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setMarkers(pane.activeId, [{
                line: 1, column: 5, endLine: 1, endColumn: 6,
                message: "'(' was never closed", severity: 'error'
            }]);
        });
        const markers = () => page.evaluate(() =>
            window.monaco.editor.getModelMarkers({ owner: 'codepane' })
                .map(m => [m.startLineNumber, m.startColumn, m.message]));
        expect(await markers()).toEqual([[1, 5, "'(' was never closed"]]);
        await expect(page.locator('#codepane .squiggly-error')).toHaveCount(1);
        // F8 shows the problem next to the code, in a named region
        await clickEditor(page);
        await page.keyboard.press('F8');
        await expect(page.locator('#codepane .peekview-widget'))
            .toContainText("'(' was never closed");
        await page.keyboard.press('Escape');
        // markers go away with the document
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setMarkers(pane.activeId, []);
        });
        expect(await markers()).toEqual([]);
    });

    test('the text of a block can be highlighted', async ({ page }) => {
        await edit(page, 'move(10)\nturn_right(15)\n');
        await page.evaluate(() =>
            window.CodePane.pane.editor.highlight({ from: 9, to: 23 }));
        const mark = page.locator('#codepane .cp-block-highlight');
        await expect(mark).toHaveCount(1);
        await page.evaluate(() => window.CodePane.pane.editor.highlight(null));
        await expect(mark).toHaveCount(0);
    });

    test('follows Snap!\'s bright / dark theme', async ({ page }) => {
        const theme = () => page.evaluate(() =>
            document.querySelector('#codepane .monaco-editor').classList
                .contains('vs-dark') ? 'dark' : 'bright');
        expect(await theme()).toBe('dark');
        await setBrightTheme(page);
        await expect.poll(theme).toBe('bright');
    });

    test('leaves no AMD flag behind for other libraries to trip over', async ({ page }) => {
        // UMD libraries check `define.amd`; with it set they would register
        // as AMD modules instead of creating their globals
        expect(await page.evaluate(() => !!(window.define && window.define.amd))).toBe(false);
        await page.addScriptTag({
            content: `(function (root, factory) {
                if (typeof define === 'function' && define.amd) { define([], factory); }
                else { root.SomeUmdLibrary = factory(); }
            }(window, function () { return { loaded: true }; }));`
        });
        expect(await page.evaluate(() => window.SomeUmdLibrary)).toEqual({ loaded: true });
        // Monaco still loads its lazy parts afterwards (language switch)
        await page.evaluate(() => window.CodePane.pane.editor.setLanguage('javascript'));
        await edit(page, 'const x = 1;');
        await expect.poll(() => page.evaluate(() =>
            window.monaco.editor.tokenize('const x = 1;', 'javascript')[0].length))
            .toBeGreaterThan(1);
    });

    test('axe: no violations in the pane with Monaco, dark and bright', async ({ page }) => {
        await edit(page, 'def fib(n):\n    return n if n < 2 else fib(n - 1) + fib(n - 2)\n');
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setMarkers(pane.activeId, [
                { line: 2, column: 5, message: 'a problem', severity: 'warning' }
            ]);
        });
        expect(await axeViolations(page)).toEqual([]);
        await setBrightTheme(page);
        await expect(page.locator('#codepane .monaco-editor')).not.toHaveClass(/vs-dark/);
        expect(await axeViolations(page)).toEqual([]);
        // and while the editor has focus
        await clickEditor(page);
        expect(await axeViolations(page)).toEqual([]);
    });
});

test.describe('python editor: fallback', () => {
    test('an unreachable Monaco gives the plain text editor, and says so', async ({ page }) => {
        await loadPython(page, { config: { monacoURL: '/no/such/place/vs' } });
        expect(await page.evaluate(() => window.CodePane.pane.editor.kind)).toBe('textarea');
        await expect(page.locator('#codepane').getByRole('status'))
            .toContainText('Using the plain text editor');
        // fully usable
        await edit(page);
        await clickEditor(page);
        await page.keyboard.type('x = 1');
        expect(await value(page)).toBe('x = 1');
        await expect(editorBox(page)).toHaveAccessibleName(/^Python code for Sprite/);
        expect(await axeViolations(page)).toEqual([]);
    });

    test('the plain text editor can be asked for', async ({ page }) => {
        await loadPython(page, { query: '?editor=textarea' });
        expect(await page.evaluate(() => window.CodePane.pane.editor.kind)).toBe('textarea');
        const requested = await page.evaluate(() =>
            Array.from(document.scripts).some(s => s.src.includes('monaco-editor')));
        expect(requested).toBe(false);
        expect(await ideEval(page, () => window.CodePane.editor.fellBackFrom || null)).toBeNull();
    });
});
