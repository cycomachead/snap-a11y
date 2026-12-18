// End-to-end functional test suite for the Snap! + Python Side-by-Side prototype:
//   - Non-intrusive Snap! UI & Project Settings integration
//   - Bidirectional editing (events, blocks, custom functions, lambdas, list comprehensions)
//   - Special handling for full OOP classes & custom decorators
//   - Client-side Pyodide execution (Python stdlib, real tracebacks, interactive REPL)
//   - Python turtle graphics rendering directly onto the Snap! stage
//   - Multi-file *.py project open/import & Snap!Cloud XML project persistence

const { test, expect } = require('@playwright/test');
const { loadSnap, snapEval, dismissNagDialogs } = require('../helpers/snap');

async function loadPythonIDE(page, url = '/python.html') {
    await page.goto(url);
    await page.waitForFunction(() => {
        const ide = typeof world !== 'undefined' && world !== null &&
            world.children.find(m => m instanceof IDE_Morph);
        return Boolean(
            ide &&
            window.SnapPythonIDE &&
            window.SnapPythonIDE.getEditor() &&
            window.SnapPythonRuntime
        );
    }, null, { timeout: 30000 });
    await dismissNagDialogs(page);
}

test.describe('Snap! + Python Side-by-Side Prototype', () => {
    test('snap.html starts unaltered by default and toggles Side-by-Side and Python-Only from Project Settings', async ({ page }) => {
        await loadSnap(page);

        const initial = await snapEval(page, ide => {
            const labels = ide.projectSettingsMenu().items.map(item =>
                Array.isArray(item[0]) ? item[0][1].trim() : item[0]
            );
            const dock = document.getElementById('snap-ext-dock');
            return {
                mode: SnapExtensions.dock.getMode(),
                dockMounted: Boolean(dock && !dock.hidden),
                hasSideBySideMenu: labels.includes('Python Side-by-Side'),
                hasPythonOnlyMenu: labels.includes('Python-only View'),
                fullWidth: world.worldCanvas.width === window.innerWidth
            };
        });

        expect(initial).toEqual({
            mode: 'snap',
            dockMounted: false,
            hasSideBySideMenu: true,
            hasPythonOnlyMenu: true,
            fullWidth: true
        });

        // Switch to Side-by-Side -> Python-Only -> back to Snap!
        await page.evaluate(() => window.SnapPythonIDE.setMode('split'));
        await expect(page.locator('#snap-ext-dock')).toBeVisible();
        const splitWidth = await page.evaluate(() => world.worldCanvas.width);
        const vpWidth = await page.evaluate(() => window.innerWidth);
        expect(splitWidth).toBeLessThan(vpWidth);

        await page.getByTestId('py-view-code').click();
        expect(await page.evaluate(() => SnapExtensions.dock.getMode())).toBe('code');
        await expect(page.getByTestId('py-stage-canvas')).toBeVisible();

        await page.getByTestId('py-view-snap').click();
        expect(await page.evaluate(() => SnapExtensions.dock.getMode())).toBe('snap');
        await expect(page.locator('#snap-ext-dock')).toBeHidden();
    });

    test('bidirectional sync: Python <-> Snap! blocks for events, lambdas, list comprehensions, and custom defs', async ({ page }) => {
        await loadPythonIDE(page);

        const pythonSource = [
            'import snap',
            'import turtle',
            '',
            'def double_plus(n):',
            '    return (n * 2) + 1',
            '',
            '@snap.when_flag_clicked',
            'def on_start():',
            '    nums = [1, 2, 3, 4]',
            '    evens = [x for x in nums if (x % 2) == 0]',
            '    mapped = [double_plus(x) for x in evens]',
            '    combine_fn = lambda a, b: a + b',
            '    total = combine_fn(mapped[0], mapped[1])',
            '    snap.say(total)'
        ].join('\n');

        // Set editor code & sync to Snap! blocks
        await page.evaluate(code => {
            window.SnapPythonIDE.getEditor().setValue(code);
            const active = window.SnapPythonWorkspace.getActiveEntry();
            active.content = code;
            window.SnapPythonWorkspace.syncPythonToBlocksNow(active.name);
        }, pythonSource);

        // Inspect materialized Snap! blocks AND execute the Snap! script natively in Snap!
        const snapInspection = await snapEval(page, async ide => {
            const sp = ide.currentSprite;
            const topBlocks = sp.scripts.children.filter(m => m instanceof BlockMorph);
            const selectors = [];
            topBlocks.forEach(top => {
                top.allChildren().forEach(m => {
                    if (m instanceof BlockMorph && m.selector) {
                        selectors.push(m.selector);
                    }
                });
            });
            const hasCustomDef = ide.stage.globalBlocks.some(
                d => d.blockSpec && d.blockSpec() === 'double_plus %s'
            );

            // Execute the generated Snap! script directly via Snap!'s own ThreadManager!
            let finished = false;
            ide.stage.threads.startProcess(topBlocks[0], sp, false, false, () => {
                finished = true;
            });
            for (let i = 0; i < 60 && !finished; i += 1) {
                world.doOneCycle();
                await new Promise(r => setTimeout(r, 15));
            }
            const bubble = sp.talkBubble();
            return {
                topSelector: topBlocks[0] && topBlocks[0].selector,
                hasCustomDef,
                hasMap: selectors.includes('reportMap'),
                hasKeep: selectors.includes('reportKeep'),
                hasRing: selectors.includes('reifyReporter'),
                hasEvaluate: selectors.includes('evaluate'),
                bubbleData: bubble ? String(bubble.data) : null
            };
        });

        expect(snapInspection.topSelector).toBe('receiveGo');
        expect(snapInspection.hasCustomDef).toBe(true);
        expect(snapInspection.hasMap).toBe(true);
        expect(snapInspection.hasKeep).toBe(true);
        expect(snapInspection.hasRing).toBe(true);
        expect(snapInspection.hasEvaluate).toBe(true);
        // evens = [2, 4] -> mapped = [5, 9] -> combine_fn(5, 9) = 14!
        expect(snapInspection.bubbleData).toBe('14');

        // Cursor-to-block live highlight check
        const highlighted = await page.evaluate(() => {
            const bm = window.SnapPythonWorkspace.highlightBlockForLine(10, false);
            return bm ? bm.selector : null;
        });
        expect(highlighted).toBeTruthy();

        // Reverse direction (Snap! Blocks -> Python): add a new block in Snap! and verify editor updates
        await snapEval(page, ide => {
            const sp = ide.currentSprite;
            const fwd = sp.blockForSelector('forward', true);
            fwd.inputs()[0].setContents(75);
            fwd.setPosition(sp.scripts.topLeft().add(new Point(30, 340)));
            sp.scripts.add(fwd);
            sp.recordUserEdit('scripts');
        });

        const updatedCode = await page.evaluate(() => window.SnapPythonIDE.getEditor().getValue());
        expect(updatedCode).toContain('turtle.forward(75)');
    });

    test('OOP classes and custom decorators round-trip through Snap! Python blocks and execute in Pyodide', async ({ page }) => {
        test.setTimeout(90000);
        await loadPythonIDE(page);

        const oopCode = [
            'def shout_decorator(fn):',
            '    def wrapper(*args):',
            '        return str(fn(*args)).upper() + "!"',
            '    return wrapper',
            '',
            'class Robot(object):',
            '    def __init__(self, name, step):',
            '        self.name = name',
            '        self.step = step',
            '    def status(self):',
            '        return f"{self.name}:{self.step}"',
            '',
            '@shout_decorator',
            'def announce_robot(label):',
            '    return f"ready-{label}"',
            '',
            'bot = Robot("SnapBot", 42)',
            'print(bot.status(), announce_robot("go"))'
        ].join('\n');

        // Sync OOP + decorator Python -> Snap! blocks -> back to Python
        const roundTripped = await page.evaluate(code => {
            window.SnapPythonIDE.getEditor().setValue(code);
            const active = window.SnapPythonWorkspace.getActiveEntry();
            active.content = code;
            window.SnapPythonWorkspace.syncPythonToBlocksNow(active.name);
            const ide = window.SnapPythonWorkspace.ide;
            window.SnapPythonWorkspace.refreshFromSnapSprite(ide.currentSprite);
            return window.SnapPythonIDE.getEditor().getValue();
        }, oopCode);

        expect(roundTripped).toContain('class Robot(object):');
        expect(roundTripped).toContain('@shout_decorator');

        // Click Run to execute via in-browser Pyodide
        await page.getByTestId('py-run-btn').click();
        await expect(page.getByTestId('py-console-log')).toContainText(
            'SnapBot:42 READY-GO!',
            { timeout: 45000 }
        );
    });

    test('Pyodide stdlib, turtle graphics on Snap! stage, real Python error tracebacks, and interactive REPL', async ({ page }) => {
        test.setTimeout(90000);
        await loadPythonIDE(page);

        // 1. Run Python stdlib + turtle drawing onto Snap! Stage
        const turtleStdlibCode = [
            'import json',
            'import statistics',
            'from fractions import Fraction',
            'import turtle',
            '',
            'turtle.clear()',
            'turtle.pencolor("#e61919")',
            'turtle.fillcolor("#1e64eb")',
            'turtle.pensize(4)',
            'turtle.pendown()',
            'turtle.begin_fill()',
            'for _ in range(4):',
            '    turtle.forward(90)',
            '    turtle.right(90)',
            'turtle.end_fill()',
            '',
            'summary = json.dumps({',
            '    "mean": statistics.mean([10, 20, 30]),',
            '    "frac": str(Fraction(1, 3) + Fraction(1, 6))',
            '})',
            'print("STDLIB_OK:", summary)'
        ].join('\n');

        await page.evaluate(code => {
            window.SnapPythonIDE.getEditor().setValue(code);
        }, turtleStdlibCode);
        await page.getByTestId('py-run-btn').click();

        await expect(page.getByTestId('py-console-log')).toContainText(
            'STDLIB_OK: {"mean": 20, "frac": "1/2"}',
            { timeout: 45000 }
        );

        // Verify non-transparent pixels were actually drawn onto Snap!'s stage.penTrails()!
        const drawnPixels = await snapEval(page, ide => {
            const trails = ide.stage.penTrails();
            const data = trails.getContext('2d')
                .getImageData(0, 0, trails.width, trails.height).data;
            let nonEmpty = 0;
            for (let i = 3; i < data.length; i += 4) {
                if (data[i] > 0) {
                    nonEmpty += 1;
                }
            }
            return nonEmpty;
        });
        expect(drawnPixels).toBeGreaterThan(500);

        // 2. Real Python error traceback & clickable line jump
        const brokenCode = [
            'def compute_ratio(a, b):',
            '    return a / b',
            '',
            'print(compute_ratio(10, 0))'
        ].join('\n');

        await page.evaluate(code => {
            window.SnapPythonIDE.getEditor().setValue(code);
        }, brokenCode);
        await page.getByTestId('py-run-btn').click();

        await expect(page.getByTestId('py-console-log')).toContainText('Traceback (most recent call last):');
        await expect(page.getByTestId('py-console-log')).toContainText('ZeroDivisionError: division by zero');
        await expect(page.locator('.snap-py-err-jump').first()).toBeVisible();

        // 3. Interactive Python REPL (single-line expression + multi-line compound block)
        const replInput = page.getByTestId('py-repl-input');
        await replInput.fill('[n ** 3 for n in range(4)]');
        await replInput.press('Enter');
        await expect(page.getByTestId('py-console-log')).toContainText('[0, 1, 8, 27]');

        await replInput.fill('def repl_add(x, y):');
        await replInput.press('Enter');
        await expect(page.locator('.snap-py-repl-prompt')).toHaveText('...');

        await replInput.fill('    return x + y');
        await replInput.press('Enter');
        await replInput.fill('');
        await replInput.press('Enter');
        await expect(page.locator('.snap-py-repl-prompt')).toHaveText('>>>');

        await replInput.fill('repl_add(19, 23)');
        await replInput.press('Enter');
        await expect(page.getByTestId('py-console-log')).toContainText('42');
    });

    test('multi-file *.py project upload, cross-file imports, and Snap!Cloud XML project round-trip', async ({ page }) => {
        test.setTimeout(90000);
        await loadPythonIDE(page);

        // Upload a 2-file Python project via the file input
        await page.getByTestId('py-file-input').setInputFiles([
            {
                name: 'math_utils.py',
                mimeType: 'text/x-python',
                buffer: Buffer.from(
                    'def hyp_sq(a, b):\n    return (a * a) + (b * b)\n',
                    'utf8'
                )
            },
            {
                name: 'main.py',
                mimeType: 'text/x-python',
                buffer: Buffer.from(
                    'from math_utils import hyp_sq\nprint("MULTI_FILE_RESULT:", hyp_sq(3, 4))\n',
                    'utf8'
                )
            }
        ]);

        // Verify tabs in tablist and run main.py with cross-file import
        await expect(page.getByRole('tab', { name: /math_utils\.py/ })).toBeVisible();
        await expect(page.getByRole('tab', { name: /main\.py/ })).toBeVisible();

        await page.getByTestId('py-run-btn').click();
        await expect(page.getByTestId('py-console-log')).toContainText(
            'MULTI_FILE_RESULT: 25',
            { timeout: 45000 }
        );

        // Serialize project via ide.getProjectXML() (used by Snap!Cloud saveProject)
        const serializedXML = await snapEval(page, ide => ide.getProjectXML());
        expect(serializedXML).toContain('<python-workspace');
        expect(serializedXML).toContain('name="math_utils.py"');
        expect(serializedXML).toContain('name="main.py"');
        expect(serializedXML).toContain('pythonmode="split"');

        // Reset to a fresh new project, then reload the serialized XML via ide.loadProjectXML()
        await snapEval(page, ide => ide.newProject());
        const afterNewCount = await page.evaluate(() => window.SnapPythonWorkspace.getFileList().length);
        expect(afterNewCount).toBe(1);

        await snapEval(page, (ide, xml) => ide.loadProjectXML(xml), serializedXML);
        await page.waitForFunction(() =>
            window.SnapPythonWorkspace.files.has('math_utils.py') &&
            window.SnapPythonWorkspace.files.has('main.py')
        );

        const restoredFiles = await page.evaluate(() => ({
            names: window.SnapPythonWorkspace.getFileList().map(f => f.name),
            mainContent: window.SnapPythonWorkspace.files.get('main.py').content,
            mode: SnapExtensions.dock.getMode()
        }));
        expect(restoredFiles.names).toEqual(expect.arrayContaining(['math_utils.py', 'main.py']));
        expect(restoredFiles.mainContent).toContain('from math_utils import hyp_sq');
        expect(restoredFiles.mode).toBe('split');
    });
});
