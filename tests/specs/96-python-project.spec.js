// Snap! + Python: Python files are part of the Snap! project.
//
// They travel in a hidden global variable, so every way Snap! stores a
// project (cloud, local storage, exported XML, #open:) carries them, and
// stock Snap! keeps them intact.

const { test, expect } = require('@playwright/test');
const { loadPython, py, setText, run } = require('../helpers/python');
const { loadSnap } = require('../helpers/snap');

const MINE = [
    'from snap import *',
    '',
    '# formatted my way',
    '@when_flag_clicked',
    'def begin():',
    '    forward( 25 )',
    ''
].join('\n');

async function buildProject(page) {
    await setText(page, MINE);
    await py(page, app => {
        app.addFile('helpers.py', 'def triple(n):\n    return n * 3\n');
        app.addFile('main.py', 'import helpers\nprint(helpers.triple(14))\n');
        app.project.flush();
    });
    return page.evaluate(() => {
        window.SnapPython.app.project.flush();
        return window.SnapPython.app.ide.getProjectXML();
    });
}

test.describe('python.html: projects', () => {
    test('a fresh project stores nothing extra', async ({ page }) => {
        await loadPython(page);
        const xml = await py(page, app => {
            app.project.flush();
            return app.ide.getProjectXML();
        });
        expect(xml).not.toContain('__python_files__');
        expect(await py(page, app => app.ide.hasUnsavedEdits())).toBe(false);
    });

    test('files are saved inside the project XML and restored from it', async ({ page }) => {
        await loadPython(page);
        const xml = await buildProject(page);
        expect(xml).toMatch(/<variable name="__python_files__" hidden="true">/);
        // hidden: not offered in the variables palette
        expect(await py(page, app => app.ide.stage.globalVariables().names()))
            .not.toContain('__python_files__');

        // start over, then open the saved project
        await py(page, app => app.ide.newProject());
        await expect.poll(() => py(page, app => app.files.map(f => f.name)))
            .toEqual(['Sprite.py']);
        expect(await py(page, app => app.editor.getText('Sprite.py')))
            .toBe('from snap import *\n');

        await py(page, (app, project) => app.ide.loadProjectXML(project), xml);
        await expect.poll(() => py(page, app => app.files.map(f => f.name)))
            .toEqual(['Sprite.py', 'helpers.py', 'main.py']);
        // the linked file comes back as the user wrote it, and in sync
        expect(await py(page, app => app.editor.getText('Sprite.py'))).toBe(MINE);
        await expect(page.locator('#sync-status'))
            .toHaveText('In sync with the blocks of Sprite');
        expect(await py(page, app => app.ide.hasUnsavedEdits())).toBe(false);

        // the plain files still work together
        await py(page, app => app.activate('main.py'));
        const result = await run(page);
        expect(result.output).toContain('42');
    });

    test('if the blocks were changed elsewhere, the blocks win', async ({ page }) => {
        await loadPython(page);
        let xml = await buildProject(page);
        // what stock Snap! would do: edit a block, keep the variable
        xml = xml.replace('<block s="forward"><l>25</l></block>',
            '<block s="forward"><l>99</l></block>');
        expect(xml).toContain('<l>99</l>');
        await py(page, (app, project) => app.ide.loadProjectXML(project), xml);
        await expect.poll(() => py(page, app => app.editor.getText('Sprite.py')))
            .toContain('forward(99)');
        expect(await py(page, app => app.editor.getText('Sprite.py')))
            .not.toContain('forward( 25 )');
        // plain files are untouched
        expect(await py(page, app => app.editor.getText('helpers.py')))
            .toContain('def triple(n):');
    });

    test('stock Snap! opens such a project and keeps the Python files', async ({ page, context }) => {
        await loadPython(page);
        const xml = await buildProject(page);

        const snapPage = await context.newPage();
        await loadSnap(snapPage);
        const resaved = await snapPage.evaluate(project => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            ide.loadProjectXML(project);
            return new Promise(resolve => setTimeout(() => resolve({
                xml: ide.getProjectXML(),
                scripts: ide.currentSprite.scripts.children
                    .filter(m => m instanceof BlockMorph).length,
                visible: ide.stage.globalVariables().names()
            }), 800));
        }, xml);
        expect(resaved.scripts).toBe(1);
        expect(resaved.visible).not.toContain('__python_files__');
        expect(resaved.xml).toContain('__python_files__');
        await snapPage.close();

        // and back in python.html nothing was lost
        await py(page, (app, project) => app.ide.loadProjectXML(project),
            resaved.xml);
        await expect.poll(() => py(page, app => app.files.map(f => f.name)))
            .toEqual(['Sprite.py', 'helpers.py', 'main.py']);
        expect(await py(page, app => app.editor.getText('Sprite.py'))).toBe(MINE);
    });

    test('opening an ordinary Snap! project gives each sprite a file', async ({ page }) => {
        // the same #open: URLs as snap.html
        await loadPython(page, {
            hash: '#open:tests/fixtures/Snap_v11_Map_Colors.xml'
        });
        await expect.poll(
            () => py(page, app => app.ide.getProjectName()),
            { timeout: 30000 }
        ).toBe('Snap! v11 Map Colors');
        await expect.poll(() => py(page, app => app.files
            .filter(f => f.sprite).map(f => f.sprite).sort()))
            .toEqual(['Map Colors', 'Report Scripts']);
        // real-world scripts translate without throwing, and the result
        // is valid Python
        const texts = await py(page, app => app.files
            .map(f => app.editor.getText(f.name)));
        for (const text of texts) {
            expect(text.startsWith('from snap import *\n')).toBe(true);
            const parsed = await py(page, (app, src) => app.runtime.parse(src), text);
            expect(parsed.error).toBeUndefined();
        }
    });

    test('.py files dropped on the page open in the editor', async ({ page }) => {
        await loadPython(page);
        await py(page, app => app.ide.droppedText(
            'print("from a drop")\n', 'dropped.py', 'text/x-python'));
        await expect(page.getByRole('tab', { name: 'dropped.py' }))
            .toHaveAttribute('aria-selected', 'true');
        // a file named like a sprite's file replaces that sprite's program
        await py(page, app => app.ide.droppedText(
            'from snap import *\n\nforward(123)\n', 'Sprite.py', ''));
        await expect.poll(() => py(page, app => app.ide.currentSprite.scripts
            .children.filter(m => m instanceof BlockMorph).length)).toBe(1);
        // other dropped text still goes to Snap!
        expect(await py(page, app => app.files.map(f => f.name)))
            .toEqual(['Sprite.py', 'dropped.py']);
    });

    test('?py=<url> opens a Python file', async ({ page }) => {
        await loadPython(page, { query: 'py=tests/fixtures/python/hello.py' });
        await expect(page.getByRole('tab', { name: 'hello.py' }))
            .toHaveAttribute('aria-selected', 'true');
        const result = await run(page);
        expect(result.output).toContain('area 12.57');
    });

    test('Download saves the active file', async ({ page }) => {
        await loadPython(page);
        await setText(page, MINE);
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'Download' }).click()
        ]);
        expect(download.suggestedFilename()).toBe('Sprite.py');
    });
});
