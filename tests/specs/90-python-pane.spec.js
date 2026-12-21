// The Python code pane, step 1: loading, layout and document tabs.
//
// The pane is a morph docked next to the IDE in Snap!'s world (dock.js,
// morphs.js), opened by the Python extension (libraries/python/init.js).
// These tests cover the three ways in, that the main Snap! page is left
// alone, and the geometry of IDE and pane.

const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loadSnap, snapEval } = require('../helpers/snap');
const {
    press,
    VENDOR, watchForeignHosts, snapOwnHosts, configurePython, waitForPane,
    loadPython, ideEval, layout
} = require('../helpers/python');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const scriptSources = html =>
    [...html.matchAll(/<script src="([^"]+)"><\/script>/g)]
        .filter(match => !html.slice(0, match.index).endsWith('<!-- '))
        .map(match => match[1]);

test.describe('python pane: packaging', () => {
    test('python.html is snap.html plus the extension', () => {
        const snap = scriptSources(read('snap.html'));
        const python = scriptSources(read('python.html'));
        expect(python.filter(src => src.startsWith('src/'))).toEqual(
            snap.filter(src => src.startsWith('src/')));
        expect(python.filter(src => !src.startsWith('src/'))).toEqual(
            [expect.stringMatching(/^libraries\/python\/init\.js/)]);
    });

    test('the library entry points at the extension', () => {
        const libraries = JSON.parse(read('libraries/LIBRARIES.json'));
        const entry = libraries.find(each => each.fileName === 'python.xml');
        expect(entry).toBeTruthy();
        expect(entry.name).toMatch(/Python/);
        expect(read('libraries/python.xml')).toContain(
            '<variable name="__module__python__" hidden="true">' +
            '<l>libraries/python/init.js</l>');
    });

    test('third-party components are installed locally, at pinned versions', async ({ page }) => {
        await loadPython(page, { config: { view: 'none' }, closed: true });
        const config = await page.evaluate(() => window.SnapPython.config);
        const origin = new URL(page.url()).origin;
        // the defaults are folders of this site
        expect(config.pyodideURL).toBe(`${origin}${VENDOR}/pyodide/`);
        expect(config.monacoURL).toBe(`${origin}${VENDOR}/monaco/vs`);
        // one manifest pins exact versions ...
        const pkg = JSON.parse(read('libraries/python/package.json'));
        Object.values(pkg.dependencies).forEach(version =>
            expect(version).toMatch(/^\d+\.\d+\.\d+$/));
        expect(pkg.scripts.postinstall).toBe('node tools/vendor.js');
        // ... and what is installed is what it names
        const manifest = JSON.parse(read('libraries/python/vendor/manifest.json'));
        expect(manifest.pyodide).toBe(pkg.dependencies.pyodide);
        expect(manifest.monaco).toBe(pkg.dependencies['monaco-editor']);
        const installed = manifest.packages.map(each => each.name);
        pkg.snapPython.packages.forEach(name => expect(installed).toContain(name));
        // nothing in what the page loads names a CDN
        const sources = ['python.html', 'libraries/python.xml']
            .concat(fs.readdirSync(path.join(ROOT, 'libraries/python'))
                .filter(name => name.endsWith('.js'))
                .map(name => 'libraries/python/' + name))
            .concat(fs.readdirSync(path.join(ROOT, 'libraries/codepane'))
                .map(name => 'libraries/codepane/' + name));
        sources.forEach(file =>
            expect(read(file), file).not.toMatch(/jsdelivr|unpkg|cdnjs|cdn\./i));
        // and the folder is not committed
        expect(read('.gitignore')).toContain('/libraries/python/vendor/');
    });

    test('opening the pane, with its editor, asks no server that Snap! itself does not ask', async ({ page, browser }) => {
        const hosts = watchForeignHosts(page);
        await loadPython(page);
        expect(await page.evaluate(() => window.CodePane.pane.editor.kind)).toBe('monaco');
        await page.waitForTimeout(1500);
        const own = await snapOwnHosts(browser);
        expect(hosts().filter(host => !own.includes(host))).toEqual([]);
    });

    test('every file of the extension is in the offline (service worker) cache list', () => {
        const sw = read('sw.js');
        const files = ['libraries/python.xml', 'python.html']
            .concat(fs.readdirSync(path.join(ROOT, 'libraries/codepane'))
                .map(name => 'libraries/codepane/' + name))
            .concat(fs.readdirSync(path.join(ROOT, 'libraries/python'), {
                recursive: true,
                withFileTypes: true
            }).filter(entry => entry.isFile()).map(entry => path.relative(
                ROOT, path.join(entry.parentPath || entry.path, entry.name)))
                // what "npm ci" installs is not precached (see sw.js), and
                // the tools and the sources the examples are built from
                // are not part of the page
                .filter(file => !/^libraries\/python\/(node_modules|vendor|tools|examples\/src)\//
                    .test(file) && !/package(-lock)?\.json$/.test(file)));
        const missing = files.filter(file => !sw.includes(`'${file}'`));
        expect(missing).toEqual([]);
        // ... but what a page fetched of it is kept for offline use
        expect(sw).toContain("'/libraries/python/vendor/'");
    });
});

test.describe('python pane: the main Snap! page is left alone', () => {
    test('snap.html loads nothing of the extension', async ({ page }) => {
        const requests = [];
        page.on('request', request => requests.push(request.url()));
        await loadSnap(page);
        expect(await page.evaluate(() => ({
            python: typeof window.SnapPython,
            pane: typeof window.CodePane,
            element: !!document.getElementById('codepane')
        }))).toEqual({ python: 'undefined', pane: 'undefined', element: false });
        expect(requests.filter(url =>
            /libraries\/(python|codepane)|pyodide|monaco/.test(url))).toEqual([]);
        // the canvas still fills the window
        const box = await layout(page);
        expect(box.canvas.width).toBe(box.window.width);
        expect(box.canvas.height).toBe(box.window.height);
    });
});

test.describe('python pane: ways in', () => {
    test('python.html opens Snap! with the pane docked on the right', async ({ page }) => {
        await loadPython(page);
        const box = await layout(page);
        // the world goes on filling the window, as Snap! made it ...
        expect(box.canvas).toEqual({
            left: 0, top: 0, width: box.window.width, height: box.window.height
        });
        expect(box.world).toEqual(box.window);
        expect(box.a11yRoot).toEqual(box.canvas);
        // ... the IDE and the pane share it
        expect(box.ide.left).toBe(0);
        expect(box.ide.width + box.pane.width).toBe(box.window.width);
        expect(box.pane.left).toBe(box.ide.width);
        expect(box.pane.height).toBe(box.window.height);
        expect(box.ide.height).toBe(box.window.height);
        // the pane is a morph of the world's, right in front of the IDE,
        // and its element in the page is where it is drawn
        expect(box.order[box.order.indexOf('IDE_Morph') + 1]).toBe('CodePaneMorph');
        expect(box.pane).toEqual(box.paneMorph);
        await expect(page.getByRole('region', { name: 'Code', exact: true })).toBeVisible();
    });

    test('python.html?view=code shows the stage and the code only', async ({ page }) => {
        await loadPython(page, { query: '?view=code' });
        expect(await ideEval(page, ide => ide.isAppMode)).toBe(true);
        const box = await layout(page);
        expect(box.pane.width).toBeGreaterThan(box.ide.width);
        expect(box.ide.width + box.pane.width).toBe(box.window.width);
        await expect(page.getByRole('button', { name: 'Code only' }))
            .toHaveAttribute('aria-pressed', 'true');
    });

    test('importing the Python library into snap.html opens the pane', async ({ page }) => {
        await configurePython(page);
        await loadSnap(page);
        expect(await page.evaluate(() => typeof window.SnapPython)).toBe('undefined');
        // what the Libraries dialog does when "Import" is pressed
        await snapEval(page, ide => ide.getURL(
            ide.resourceURL('libraries', 'python.xml'),
            xml => ide.droppedText(xml, 'Python (side by side)', '')
        ));
        await waitForPane(page);
        await expect(page.getByRole('region', { name: 'Code', exact: true })).toBeVisible();
        // the autoload variable is in the project, hidden from the palette
        expect(await snapEval(page, ide => {
            const v = ide.globalVariables.vars.__module__python__;
            return v && { value: v.value, hidden: v.isHidden };
        })).toEqual({ value: 'libraries/python/init.js', hidden: true });
    });

    test('a project saved with the pane brings the pane back when opened in snap.html', async ({ page, context }) => {
        await loadPython(page);
        const xml = await ideEval(page, ide => ide.getProjectXML());
        expect(xml).toContain('__module__python__');

        const other = await context.newPage();
        await configurePython(other);
        await loadSnap(other);
        await snapEval(other, (ide, project) => ide.loadProjectXML(project), xml);
        await waitForPane(other);
        await expect(other.getByRole('region', { name: 'Code', exact: true })).toBeVisible();
        await other.close();
    });

    test('with view "none" the extension loads but stays out of the way', async ({ page }) => {
        await loadPython(page, { config: { view: 'none' }, closed: true });
        await expect(page.locator('#codepane')).toHaveCount(0);
        const box = await layout(page);
        expect(box.ide.width).toBe(box.window.width);
        expect(box.order).not.toContain('CodePaneMorph');
        // it can be opened from the settings menu's project submenu
        const item = await ideEval(page, ide => {
            const menu = ide.projectSettingsMenu(),
                entry = menu.items.find(each => Array.isArray(each[0]) &&
                    each[0][1] === 'Python code pane');
            entry[1]();
            return !!entry;
        });
        expect(item).toBe(true);
        await waitForPane(page);
        await expect(page.locator('#codepane')).toBeVisible();
    });
});

test.describe('python pane: layout', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, { config: { editor: 'textarea' } });
    });

    test('closing the pane gives the whole window back to Snap!', async ({ page }) => {
        await press(page.getByRole('button', { name: 'Close', exact: true }));
        await expect(page.locator('#codepane')).toHaveCount(0);
        const box = await layout(page);
        expect(box.ide).toEqual({
            left: 0, top: 0, width: box.window.width, height: box.window.height
        });
        expect(box.order).not.toContain('CodePaneMorph');
        // nothing of it is left in the page
        await expect(page.locator('#cp-panel, #cp-console-text, #cp-input')).toHaveCount(0);
        // and the settings menu shows it unchecked
        expect(await ideEval(page, () => window.CodePane.pane.isOpen())).toBe(false);
    });

    test('the window can be resized with the pane open', async ({ page }) => {
        await page.setViewportSize({ width: 1000, height: 600 });
        // the layout follows on the browser's resize event
        await expect.poll(async () => {
            const now = await layout(page);
            return now.ide.width + now.pane.width;
        }).toBe(1000);
        const box = await layout(page);
        expect(box.world).toEqual({ width: 1000, height: 600 });
        expect(box.pane.height).toBe(600);
        expect(box.pane.left).toBe(box.ide.width);
        expect(box.pane).toEqual(box.paneMorph);
    });

    test('the pane can be docked below instead', async ({ page }) => {
        await press(page.getByRole('button', { name: 'Dock below' }));
        const box = await layout(page);
        expect(box.ide.width).toBe(box.window.width);
        expect(box.pane.width).toBe(box.window.width);
        expect(box.ide.height + box.pane.height).toBe(box.window.height);
        expect(box.pane.top).toBe(box.ide.height);
        await expect(page.getByRole('button', { name: 'Dock below' }))
            .toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#codepane-splitter'))
            .toHaveAttribute('aria-orientation', 'horizontal');
    });

    test('dragging the splitter resizes world and pane', async ({ page }) => {
        const before = await layout(page);
        const handle = await page.locator('#codepane-splitter').boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
        await page.mouse.down();
        await page.mouse.move(handle.x - 150, handle.y + 200, { steps: 5 });
        await page.mouse.up();
        const after = await layout(page);
        expect(after.pane.width).toBeGreaterThan(before.pane.width + 100);
        expect(after.ide.width + after.pane.width).toBe(after.window.width);
        expect(after.pane).toEqual(after.paneMorph);
        // the editor - real HTML in a hole of the pane - has moved with it
        const hole = await page.evaluate(() => {
            const m = window.CodePane.pane.morph.editorHole,
                box = document.getElementById('cp-panel').getBoundingClientRect();
            return {
                morph: [m.left(), m.top(), m.width(), m.height()].map(Math.round),
                element: [box.left, box.top, box.width, box.height].map(Math.round)
            };
        });
        expect(hole.element).toEqual(hole.morph);
    });

    test('"Code only" puts Snap! into presentation mode and "Blocks and code" back', async ({ page }) => {
        const split = await layout(page);
        await press(page.getByRole('button', { name: 'Code only' }));
        expect(await ideEval(page, ide => ide.isAppMode)).toBe(true);
        expect((await layout(page)).pane.width).toBeGreaterThan(split.pane.width);
        await press(page.getByRole('button', { name: 'Blocks and code' }));
        expect(await ideEval(page, ide => ide.isAppMode)).toBe(false);
        expect((await layout(page)).pane.width).toBe(split.pane.width);
    });

    test('the stage makes room for the scripts while the pane is open, closing restores it', async ({ page }) => {
        const stage = () => ideEval(page, ide => ({
            ratio: ide.stageRatio,
            small: ide.isSmallStage,
            share: ide.stage.width() / ide.width(),
            stage: ide.stage.width(),
            scripts: ide.spriteEditor.width()
        }));
        const open = await stage();
        expect(open.small).toBe(true);
        expect(open.share).toBeLessThanOrEqual(0.31);
        // the scripting area is the widest of Snap!'s three columns
        expect(open.scripts).toBeGreaterThan(open.stage);
        await press(page.getByRole('button', { name: 'Close', exact: true }));
        expect(await stage()).toMatchObject({ ratio: 1, small: false });
    });

    test('the layout is remembered', async ({ page }) => {
        await page.evaluate(() => window.CodePane.dock.resize(420, true));
        await page.reload();
        await waitForPane(page);
        expect(await page.evaluate(() => window.CodePane.dock.size)).toBe(420);
    });
});

test.describe('python pane: documents', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, { config: { editor: 'textarea' } });
    });

    const tabs = page => page.getByRole('tab').allTextContents();
    const selected = page =>
        page.getByRole('tab', { selected: true }).textContent();

    test('there is a tab for the global scope, the stage and each sprite', async ({ page }) => {
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite']);
        expect(await selected(page)).toBe('Sprite');
    });

    test('adding, renaming and removing sprites updates the tabs', async ({ page }) => {
        await ideEval(page, ide => ide.addNewSprite());
        await expect.poll(() => tabs(page)).toEqual(
            ['Global', 'Stage', 'Sprite', 'Sprite(2)']);
        await expect.poll(() => selected(page)).toBe('Sprite(2)');
        await ideEval(page, ide => {
            ide.currentSprite.setName('Turtle');
            ide.recordUnsavedChanges();
        });
        await expect.poll(() => tabs(page)).toEqual(
            ['Global', 'Stage', 'Sprite', 'Turtle']);
        await ideEval(page, ide => ide.removeSprite(ide.currentSprite));
        await expect.poll(() => tabs(page)).toEqual(['Global', 'Stage', 'Sprite']);
    });

    test('selecting a sprite in Snap! selects its tab, and the other way round', async ({ page }) => {
        await ideEval(page, ide => ide.addNewSprite());
        await expect.poll(() => selected(page)).toBe('Sprite(2)');
        await ideEval(page, ide => ide.selectSprite(ide.stage));
        await expect.poll(() => selected(page)).toBe('Stage');
        await press(page.getByRole('tab', { name: 'Sprite', exact: true }));
        expect(await ideEval(page, ide => ide.currentSprite.name)).toBe('Sprite');
        // the global scope has no sprite: Snap! keeps its selection
        await press(page.getByRole('tab', { name: 'Global' }));
        expect(await selected(page)).toBe('Global');
        expect(await ideEval(page, ide => ide.currentSprite.name)).toBe('Sprite');
    });

    test('opening another project replaces the documents', async ({ page }) => {
        // the fixture is a cloud export (<snapdata>), which droppedText opens
        await ideEval(page, ide => ide.droppedText(
            ide.getURL('tests/fixtures/Snap_v11_Map_Colors.xml'),
            'Snap_v11_Map_Colors.xml', ''));
        await expect.poll(() => tabs(page), { timeout: 15000 }).toEqual(
            ['Global', 'Stage', 'Map Colors', 'Report Scripts']);
        // the pane is still docked after the project switch (which clears
        // the world of everything else that is next to the IDE)
        const box = await layout(page);
        expect(box.order).toContain('CodePaneMorph');
        expect(box.ide.width + box.pane.width).toBe(box.window.width);
    });
});
