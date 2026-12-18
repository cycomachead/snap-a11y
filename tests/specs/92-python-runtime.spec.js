// Running Python: real CPython (Pyodide) in a worker, turtle graphics on the
// Snap! stage, input(), the REPL, Stop, and events (docs/python/plans/02-runtime.md)

const { test, expect } = require('@playwright/test');
const { loadPythonMode, setPython, runProgram, consoleText, waitForRuntime } =
    require('../helpers/python');

test.describe('Python runtime @python', () => {
    test.describe.configure({ mode: 'serial', timeout: 180000 });

    let page;

    test.beforeAll(async ({ browser }) => {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        page = await context.newPage();
        await loadPythonMode(page);
    });

    test.afterAll(async () => {
        await page.context().close();
    });

    test.beforeEach(async () => {
        await page.evaluate(() => window.pythonMode.console.clear());
    });

    test('the page is cross-origin isolated (SharedArrayBuffer available)', async () => {
        expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
        expect(await page.evaluate(() => window.pythonMode.runtime.hasSync)).toBe(true);
    });

    test('print and the standard library', async () => {
        await setPython(page, [
            'import collections, dataclasses, fractions, itertools, json, re, statistics',
            'print(collections.Counter("hello").most_common(1))',
            'print(fractions.Fraction(1, 3) + fractions.Fraction(1, 6))',
            'print(statistics.median([3, 1, 2]), json.dumps({"a": [1, 2]}))',
            'print(list(itertools.permutations("ab")), re.findall(r"\\d+", "a1b22"))',
            '@dataclasses.dataclass',
            'class P:',
            '    x: int',
            'print(P(3))',
            ''
        ].join('\n'));
        await runProgram(page);
        const out = await consoleText(page);
        expect(out).toContain("[('l', 2)]");
        expect(out).toContain('1/2');
        expect(out).toContain('2 {"a": [1, 2]}');
        expect(out).toContain("[('a', 'b'), ('b', 'a')] ['1', '22']");
        expect(out).toContain('P(x=3)');
    });

    test('errors are real CPython tracebacks', async () => {
        await setPython(page, 'def f(x):\n    return x[3]\n\nf([1])\n');
        await runProgram(page);
        const out = await consoleText(page);
        expect(out).toContain('Traceback (most recent call last):\n' +
            '  File "Sprite.py", line 4, in <module>');
        expect(out).toContain('  File "Sprite.py", line 2, in f');
        expect(out).toContain('IndexError: list index out of range');
        expect(out).not.toContain('_snap_runner');
        await expect(page.locator('#status')).toContainText('error');
    });

    test('the snap module drives the sprite', async () => {
        await setPython(page, 'from snap import *\ngo_to(0, 0)\npoint_in_direction(90)\nmove(50)\n' +
            'turn_left(90)\nmove(20)\nprint(x_position(), y_position(), direction())\n');
        await runProgram(page);
        expect(await consoleText(page)).toContain('50 20 0');
        await expect.poll(() => page.evaluate(() => {
            const s = window.pythonMode.ide.currentSprite;
            return [Math.round(s.xPosition()), Math.round(s.yPosition()), s.heading];
        })).toEqual([50, 20, 0]);
    });

    test('turtle graphics draw on the Snap! stage', async () => {
        await setPython(page, [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            't.pencolor("red")',
            'for _ in range(4):',
            '    t.forward(100)',
            '    t.left(90)',
            't.goto(30, 40)',
            'print(t.pos(), t.heading())',
            ''
        ].join('\n'));
        await runProgram(page);
        expect(await consoleText(page)).toContain('(30.00,40.00) 0.0');
        await expect.poll(() => page.evaluate(() => {
            const s = window.pythonMode.ide.currentSprite;
            return [Math.round(s.xPosition()), Math.round(s.yPosition()), s.heading,
                s.color.r, s.isDown];
        })).toEqual([30, 40, 90, 255, true]);
        // something red was drawn on the pen trails
        const red = await page.evaluate(() => {
            const ctx = window.pythonMode.ide.stage.penTrails().getContext('2d'),
                data = ctx.getImageData(0, 0, 480, 360).data;
            let count = 0;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i] > 200 && data[i + 1] < 60 && data[i + 3] > 0) { count += 1; }
            }
            return count;
        });
        expect(red).toBeGreaterThan(300);
    });

    test('extra turtles are temporary sprites', async () => {
        await setPython(page, 'import turtle\na = turtle.Turtle()\nb = turtle.Turtle()\n' +
            'b.speed(0)\nb.forward(60)\n');
        await runProgram(page);
        await expect.poll(() => page.evaluate(() =>
            window.pythonMode.ide.stage.children.filter(m => m.pythonTurtleId)
                .map(m => [m.pythonTurtleId, Math.round(m.xPosition()), m.isTemporary])
        )).toEqual([['turtle-1', 60, true]]);
    });

    test('input() asks in the console', async () => {
        await setPython(page, 'name = input("Your name? ")\nprint("Hello,", name)\n');
        await page.evaluate(() => window.pythonMode.run());
        const box = page.getByRole('textbox', { name: /Program input: Your name\?/ });
        await expect(box).toBeFocused({ timeout: 30000 });
        await page.keyboard.type('Ada');
        await page.keyboard.press('Enter');
        await waitForRuntime(page, ['done']);
        await expect.poll(() => consoleText(page)).toContain('Your name? Ada\nHello, Ada');
    });

    test('Stop interrupts an endless loop with KeyboardInterrupt', async () => {
        await setPython(page, 'n = 0\nwhile True:\n    n += 1\n');
        await page.evaluate(() => window.pythonMode.run());
        await waitForRuntime(page, ['running']);
        await page.waitForTimeout(500);
        await page.keyboard.press('Shift+F5');
        await waitForRuntime(page, ['stopped'], 10000);
        await expect.poll(() => consoleText(page)).toContain('KeyboardInterrupt');
    });

    test('the REPL shares the last program\'s globals', async () => {
        await setPython(page, 'secret = 6 * 7\n');
        await runProgram(page);
        const shell = page.getByRole('textbox', { name: /Python shell/ });
        await shell.fill('secret + 1');
        await shell.press('Enter');
        await expect.poll(() => consoleText(page)).toContain('>>> secret + 1\n43');
        await shell.fill('for i in range(2):');
        await shell.press('Enter');
        await expect(page.getByRole('textbox', { name: /continue the statement/ })).toBeVisible();
        await shell.fill('    print(i * 10)');
        await shell.press('Enter');
        await shell.fill('');
        await shell.press('Enter');
        await expect.poll(() => consoleText(page)).toContain('0\n10\n');
        await shell.fill('undefined_name');
        await shell.press('Enter');
        await expect.poll(() => consoleText(page)).toContain(
            'File "<stdin>", line 1, in <module>\nNameError');
    });

    test('event handlers keep listening: keys and Snap! broadcasts', async () => {
        await setPython(page, [
            'from snap import *',
            '',
            '@when_flag_clicked',
            'def on_green_flag():',
            '    print("started")',
            '',
            "@when_key_pressed('space')",
            'def on_key_space():',
            '    print("space!")',
            '',
            "@when_i_receive('ping')",
            'def on_message_ping():',
            '    print("pong")',
            ''
        ].join('\n'));
        await runProgram(page);
        await waitForRuntime(page, ['listening']);
        expect(await consoleText(page)).toContain('started');
        await page.evaluate(() => window.pythonMode.ide.stage.fireKeyEvent('space'));
        await expect.poll(() => consoleText(page)).toContain('space!');
        await page.evaluate(() => window.pythonMode.ide.broadcast('ping'));
        await expect.poll(() => consoleText(page)).toContain('pong');
        await page.locator('#stop-button').click();
        await waitForRuntime(page, ['done', 'stopped', 'idle']);
    });

    test('Python broadcasts start Snap! scripts', async () => {
        await page.evaluate(() => {
            const ide = window.pythonMode.ide,
                stage = ide.stage;
            stage.pythonGotIt = false;
            ide.addMessageListener('hello snap', () => { stage.pythonGotIt = true; });
        });
        await setPython(page, 'from snap import *\nbroadcast("hello snap")\n');
        await runProgram(page);
        await expect.poll(() => page.evaluate(() =>
            window.pythonMode.ide.stage.pythonGotIt)).toBe(true);
    });

    test('Snap!\'s "console log" block prints into the Python console', async () => {
        await page.evaluate(() => {
            const sprite = window.pythonMode.ide.currentSprite,
                block = sprite.blockForSelector('log', true);
            block.inputs()[0].inputs()[0].setContents('from blocks');
            sprite.scripts.add(block);
            block.mouseClickLeft();
        });
        await expect.poll(() => consoleText(page)).toContain('from blocks');
    });

    test('extension primitives run Python from blocks (py_eval)', async () => {
        await setPython(page, 'items = [1, 2, 3]\n');
        await runProgram(page);
        const value = await page.evaluate(() => new Promise(resolve => {
            const ide = window.pythonMode.ide,
                sprite = ide.currentSprite,
                block = sprite.blockForSelector('reportApplyExtension', true);
            block.inputs()[0].setContents('py_eval(expression)');
            const args = block.inputs()[1];
            if (!args.inputs().length) { args.addInput(); }
            args.inputs()[0].setContents('sum(items) * 2');
            sprite.scripts.add(block);
            ide.stage.threads.startProcess(block, sprite, false, false,
                result => resolve(result));
        }));
        expect(value).toBe(12);
    });
});

test.describe('Python runtime without cross-origin isolation @python', () => {
    test('Stop restarts the worker and input() explains the problem', async ({ page }) => {
        test.setTimeout(240000);
        await loadPythonMode(page, { query: '?isolate=0' });
        expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
        await setPython(page, 'name = input("x? ")\n');
        await runProgram(page);
        expect(await consoleText(page)).toContain('cross-origin isolated');
        await setPython(page, 'while True:\n    pass\n');
        await page.evaluate(() => window.pythonMode.run());
        await waitForRuntime(page, ['running']);
        await page.locator('#stop-button').click();
        await expect.poll(() => consoleText(page), { timeout: 30000 })
            .toContain('Python was restarted');
        await waitForRuntime(page, ['idle']);
        await setPython(page, 'print("alive")\n');
        await runProgram(page);
        expect(await consoleText(page)).toContain('alive');
    });
});
