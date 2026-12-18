// Snap! + Python: running Python in the browser.
//
// "Python must behave like Python": real CPython (Pyodide) in a worker,
// real tracebacks, the standard library, input(), an interactive console.

const path = require('path');
const { test, expect } = require('@playwright/test');
const { loadPython, py, run, newPlainFile, consoleText } =
    require('../helpers/python');

test.describe('python.html: the Python runtime', () => {
    test('runs a program and shows its output', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'import sys',
            'print("hello", "world", sep=", ")',
            'print("no newline", end="")',
            'print(" - continued")',
            'print("to stderr", file=sys.stderr)',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('hello, world');
        expect(result.output).toContain('no newline - continued');
        await expect(page.locator('#console-output .stderr'))
            .toHaveText('to stderr');
        await expect(page.locator('#run-status')).toHaveText('Finished main.py');
    });

    test('runs with Ctrl+Enter from the editor', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', 'print(sum(range(101)))\n');
        await py(page, app => app.editor.focus());
        await page.keyboard.press('Control+Enter');
        await expect(page.locator('#console-output')).toContainText('5050');
    });

    test('uncaught exceptions show the real CPython traceback', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'def average(values):',
            '    return sum(values) / len(values)',
            '',
            'print(average([]))',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toMatchObject({
            name: 'ZeroDivisionError',
            message: 'division by zero',
            file: 'main.py',
            line: 2
        });
        // exactly what python3 prints - without the runner's own frames
        expect(result.error.traceback).toBe([
            'Traceback (most recent call last):',
            '  File "main.py", line 4, in <module>',
            '    print(average([]))',
            '          ~~~~~~~^^^^',
            '  File "main.py", line 2, in average',
            '    return sum(values) / len(values)',
            '           ~~~~~~~~~~~~^~~~~~~~~~~~~',
            'ZeroDivisionError: division by zero',
            ''
        ].join('\n'));
        await expect(page.locator('#run-status'))
            .toHaveText('ZeroDivisionError on line 2: division by zero');
        // the line is marked in the editor
        expect(await py(page, app => app.editor.getMarkers('main.py')))
            .toMatchObject([{ line: 2, message: /ZeroDivisionError/ }]);

        // a traceback frame is a button that moves the editor there
        await page.locator('#console-output .traceback-link').first().click();
        expect(await py(page, app => app.editor.instance.getPosition().lineNumber))
            .toBe(4);
    });

    test('syntax errors are reported with line and column', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', 'print("ok")\nif True\n    pass\n');
        const result = await run(page);
        expect(result.error).toMatchObject({
            name: 'SyntaxError',
            message: "expected ':'",
            file: 'main.py',
            line: 2
        });
        expect(result.output).toContain('SyntaxError: expected \':\'');
        expect(result.output).not.toContain('ok'); // nothing ran
    });

    test('the standard library is available', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'import collections, dataclasses, datetime, decimal, fractions',
            'import functools, itertools, json, math, random, re, statistics',
            'import string, textwrap, typing, unittest, csv, io, os, pathlib',
            '',
            '@dataclasses.dataclass',
            'class Point:',
            '    x: int',
            '    y: int',
            '',
            'print(json.dumps(dataclasses.asdict(Point(1, 2))))',
            'print(collections.Counter("mississippi").most_common(2))',
            'print(fractions.Fraction(1, 3) + fractions.Fraction(1, 6))',
            'print(statistics.median([5, 1, 3]))',
            'print(re.sub(r"(\\w+) (\\w+)", r"\\2 \\1", "hello world"))',
            'print(list(itertools.permutations("ab")))',
            'pathlib.Path("out.txt").write_text("written")',
            'print(open("out.txt").read(), sorted(os.listdir("."))[:1])',
            'print(datetime.date(2026, 12, 18).isoformat())',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('{"x": 1, "y": 2}');
        expect(result.output).toContain("[('i', 4), ('s', 4)]");
        expect(result.output).toContain('1/2');
        expect(result.output).toContain('world hello');
        expect(result.output).toContain("[('a', 'b'), ('b', 'a')]");
        expect(result.output).toContain('written');
        expect(result.output).toContain('2026-12-18');
    });

    test('input() asks in the console and waits for the answer', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'name = input("What is your name? ")',
            'age = int(input("And your age? "))',
            'print(f"{name} will be {age + 1}")',
            ''
        ].join('\n'));
        const finished = py(page, app => app.run());
        const prompt = page.locator('#console-prompt');
        const input = page.locator('#console-input');
        await expect(prompt).toHaveText('What is your name? ');
        await expect(input).toBeFocused();
        await expect(input).toHaveAttribute('aria-label',
            'The program asks: What is your name? ');
        await expect(page.locator('#run-status'))
            .toHaveText('The program is waiting for input');
        await page.keyboard.type('Ada');
        await page.keyboard.press('Enter');
        await expect(prompt).toHaveText('And your age? ');
        await page.keyboard.type('36');
        await page.keyboard.press('Enter');
        await finished;
        await expect(page.locator('#console-output'))
            .toContainText('Ada will be 37');
        await expect(prompt).toHaveText('>>>');
        expect(await consoleText(page)).toContain('What is your name? Ada');
    });

    test('the console is an interactive Python prompt', async ({ page }) => {
        await loadPython(page);
        const input = page.locator('#console-input');
        const output = page.locator('#console-output');
        const enter = async text => {
            await input.fill(text);
            await input.press('Enter');
        };
        await enter('x = 6 * 7');
        await enter('x');
        await expect(output.locator('.result')).toHaveText('42');

        // a compound statement continues until an empty line
        await enter('def double(n):');
        await expect(page.locator('#console-prompt')).toHaveText('...');
        await enter('    return n * 2');
        await enter('');
        await expect(page.locator('#console-prompt')).toHaveText('>>>');
        await enter('double(x)');
        await expect(output.locator('.result').last()).toHaveText('84');

        // errors are real tracebacks, the session survives
        await enter('1 / 0');
        await expect(output).toContainText('ZeroDivisionError: division by zero');
        await expect(output).toContainText('File "<console>", line 1');
        await enter('import math; math.factorial(5)');
        await expect(output.locator('.result').last()).toHaveText('120');

        // history
        await input.press('ArrowUp');
        await expect(input).toHaveValue('import math; math.factorial(5)');
        await input.press('ArrowUp');
        await expect(input).toHaveValue('1 / 0');
        await input.press('ArrowDown');
        await input.press('ArrowDown');
        await expect(input).toHaveValue('');
    });

    test('the console sees the variables of the program that just ran', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', 'answer = 41 + 1\n');
        await run(page);
        await page.locator('#console-input').fill('answer');
        await page.locator('#console-input').press('Enter');
        await expect(page.locator('#console-output .result')).toHaveText('42');
    });

    test('multi-file projects: files import each other', async ({ page }) => {
        await loadPython(page);
        await py(page, app => {
            app.addFile('geometry.py',
                'import math\n\ndef area(r):\n    return math.pi * r * r\n');
            app.addFile('main.py',
                'import geometry\nfrom geometry import area\n' +
                'print(round(area(1), 3), geometry.__name__)\n',
                { activate: true });
        });
        let result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('3.142 geometry');

        // edits to an imported file take effect on the next run
        await py(page, app => {
            app.editor.setText('geometry.py', 'def area(r):\n    return 0\n');
        });
        await py(page, app => app.console.clear());
        result = await run(page);
        expect(result.output).toContain('0 geometry');

        // errors in an imported file name that file
        await py(page, app => {
            app.editor.setText('geometry.py',
                'def area(r):\n    return undefined_name\n');
        });
        result = await run(page);
        expect(result.error).toMatchObject({
            name: 'NameError', file: 'geometry.py', line: 2
        });
        await expect(page.locator('#run-status'))
            .toContainText('NameError on line 2 of geometry.py');
    });

    test('opens .py files from disk, several at once', async ({ page }) => {
        await loadPython(page);
        await page.locator('#open-input').setInputFiles([
            path.join(__dirname, '../fixtures/python/shapes.py'),
            path.join(__dirname, '../fixtures/python/hello.py')
        ]);
        const tabs = page.getByRole('tablist', { name: 'Files' });
        await expect(tabs.getByRole('tab', { name: 'shapes.py' })).toBeVisible();
        await expect(tabs.getByRole('tab', { name: 'hello.py' }))
            .toHaveAttribute('aria-selected', 'true');
        const result = await run(page);
        expect(result.output).toContain('area 12.57');
    });

    test('Stop ends a program that is waiting, without a restart', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py',
            'import time\nprint("start")\ntime.sleep(60)\nprint("never")\n');
        const finished = py(page, app => app.run());
        await expect(page.locator('#console-output')).toContainText('start');
        await expect(page.getByRole('button', { name: 'Stop Python' })).toBeEnabled();
        await page.getByRole('button', { name: 'Stop Python' }).click();
        expect(await finished).toMatchObject({ stopped: true });
        await expect(page.locator('#run-status')).toHaveText('Stopped');
        const text = await consoleText(page);
        expect(text).not.toContain('never');
        expect(text).not.toContain('Python was restarted');
        await expect(page.getByRole('button', { name: 'Stop Python' })).toBeDisabled();
    });

    test('Stop ends a busy loop by restarting Python', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py',
            'print("spinning")\nwhile True:\n    pass\n');
        const finished = py(page, app => app.run());
        // (wait until the loop is really running: a Stop that arrives
        // before the program has started simply cancels the start)
        await expect(page.locator('#console-output')).toContainText('spinning');
        await page.keyboard.press('Control+.');
        expect(await finished).toMatchObject({ stopped: true });
        await expect(page.locator('#console-output'))
            .toContainText('Python was restarted');
        // and it works again afterwards
        await py(page, app => app.editor.setText('main.py', 'print("back")\n'));
        const result = await run(page, { timeout: 40000 });
        expect(result.output).toContain('back');
    });

    test('a flood of output neither freezes the page nor is lost at the end', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py',
            'for i in range(20000):\n    print("line", i)\nprint("done")\n');
        const result = await run(page, { timeout: 40000 });
        expect(result.error).toBeNull();
        expect(result.output.endsWith('done')).toBe(true);
        // the log keeps a bounded number of lines
        expect(await page.locator('#console-output > div').count())
            .toBeLessThanOrEqual(2000);
    });
});
