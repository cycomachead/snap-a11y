// The Python runtime (libraries/python/runtime.js, scheduler.js, bridge.js,
// py/_snaprt.py, py/snap.py): CPython in the browser, driving Snap!.
//
// Starting Python takes a couple of seconds, so the tests of one group
// share a page; each test starts from a stopped program, an empty console
// and a sprite in the middle of the stage.

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, loadRuntime, ideEval, runPython, programState, resetSprite,
    spriteState, runState, setScripts, generated, prepareProject,
    axeViolations, watchForeignHosts, snapOwnHosts
} = require('../helpers/python');
const cases = require('../helpers/python-cases');

const TEXTAREA = { editor: 'textarea', preload: false };

// one page for all tests of a describe block
function sharedPage(config = TEXTAREA) {
    const shared = {};
    test.describe.configure({ mode: 'serial' });
    test.beforeAll(async ({ browser }) => {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        shared.page = await context.newPage();
        await loadPython(shared.page, { config });
        await loadRuntime(shared.page);
    });
    test.afterAll(async () => {
        await shared.page.context().close();
    });
    test.beforeEach(async () => {
        await shared.page.evaluate(() =>
            window.SnapPython.runtime.stop(true).then(() => true));
        await resetSprite(shared.page);
    });
    return shared;
}

const frames = page => page.evaluate(() => window.SnapPython.scheduler.frames);

test.describe('python runtime: loading', () => {
    test('Python comes from the local install, only when needed, and nothing from elsewhere', async ({ page, browser }) => {
        const requests = [];
        const hosts = watchForeignHosts(page);
        page.on('request', request => requests.push(request.url()));
        await loadPython(page, { config: TEXTAREA });
        expect(requests.filter(url => /pyodide/.test(url))).toEqual([]);
        expect(await runState(page)).toBe('idle');

        await loadRuntime(page);
        const pyodide = requests.filter(url => /pyodide/.test(url));
        expect(pyodide.length).toBeGreaterThan(2);
        expect(pyodide.every(url =>
            url.includes('/libraries/python/vendor/pyodide/'))).toBe(true);
        // it is the installed version, and it is real CPython
        const info = await page.evaluate(() => ({
            pyodide: window.SnapPython.runtime.pyodide.version,
            manifest: window.SnapPython.runtime.manifest,
            python: window.SnapPython.runtime.pythonVersion,
            implementation: window.SnapPython.runtime.pyodide.runPython(
                'import platform; platform.python_implementation()')
        }));
        expect(info.pyodide).toBe(info.manifest.pyodide);
        expect(info.python).toBe(info.manifest.python);
        expect(info.implementation).toBe('CPython');
        await expect(page.locator('#codepane').getByRole('status'))
            .toHaveText(`Python ${info.python} is ready`);

        // a package that was installed with it is loaded from the same
        // folder when a program imports it
        await runPython(page, 'import numpy\nprint(numpy.arange(4).sum())');
        await expect(page.locator('#cp-output')).toContainText('6');
        expect(requests.filter(url => /numpy/.test(url)).every(url =>
            url.includes('/libraries/python/vendor/pyodide/'))).toBe(true);
        expect(requests.filter(url => /numpy/.test(url)).length).toBe(1);

        // no request went to a server that plain Snap! does not talk to
        const own = await snapOwnHosts(browser);
        expect(hosts().filter(host => !own.includes(host))).toEqual([]);
    });

    test('a package that is not installed is named, with the way to install it', async ({ page }) => {
        await loadPython(page, { config: TEXTAREA });
        await loadRuntime(page);
        // (scipy is part of the Pyodide distribution, but not of the install)
        await page.evaluate(src => {
            const pane = window.CodePane.pane;
            pane.setText(pane.activeId, src);
            return window.SnapPython.runtime.run();
        }, 'import scipy\nprint("never")');
        const status = page.locator('#codepane').getByRole('status');
        await expect(status).toContainText('scipy is not installed on this site');
        await expect(status).toContainText('libraries/python/package.json');
        await expect(page.locator('#cp-output')).not.toContainText('never');
        expect(await runState(page)).toBe('idle');
        // the console says the same
        expect(await page.evaluate(() =>
            window.SnapPython.runtime.evaluate('import scipy')
                .then(result => result.error))).toContain('scipy is not installed');
    });

    test('the pane starts loading Python in the background when it opens', async ({ page }) => {
        await loadPython(page, { config: { editor: 'textarea' } });
        await page.waitForFunction(
            () => !!window.SnapPython.runtime.python, null, { timeout: 30000 });
        expect(await runState(page)).toBe('idle');
    });

    test('a missing install is reported with the way to install, and can be retried', async ({ page }) => {
        await loadPython(page, {
            config: { ...TEXTAREA, pyodideURL: '/no/such/place/' }
        });
        const outcome = await page.evaluate(() =>
            window.SnapPython.runtime.load().then(() => 'loaded', () => 'failed'));
        expect(outcome).toBe('failed');
        const status = page.locator('#codepane').getByRole('status');
        await expect(status).toContainText('Python could not be loaded');
        // it says what to do about it - and stays readable in the console
        await expect(status).toContainText('Python is not installed on this site');
        await expect(status).toContainText('npm ci (in libraries/python)');
        await expect(page.locator('#cp-output'))
            .toContainText('npm ci (in libraries/python)');
        expect(await page.evaluate(() =>
            window.SnapPython.runtime.loading)).toBeNull();
    });
});

test.describe('python runtime: the pane', () => {
    const shared = sharedPage();

    test('Run and Stop are in the toolbar; Stop is unavailable while nothing runs', async () => {
        const { page } = shared;
        // (Snap!'s own toolbar has a Stop button, too)
        const toolbar = page.getByRole('toolbar', { name: 'Code pane' });
        const run = toolbar.getByRole('button', { name: 'Run', exact: true });
        const stop = toolbar.getByRole('button', { name: 'Stop', exact: true });
        await expect(run).toBeVisible();
        await expect(stop).toBeVisible();
        await expect(stop).toHaveAttribute('aria-disabled', 'true');
        // a program that waits for an event keeps Stop available
        await runPython(page, '@when_key_pressed("space")\ndef f():\n    pass\n');
        await expect(stop).not.toHaveAttribute('aria-disabled', 'true');
        await press(stop);
        await expect(stop).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#codepane').getByRole('status')).toHaveText('Stopped');
    });

    test('the Run button and Ctrl+Enter in the editor run the program', async () => {
        const { page } = shared;
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.clearConsole();
            pane.documents.forEach(doc => pane.setText(doc.id, ''));
            pane.setText('sprite:Sprite', 'print("via the button")\n');
        });
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run', exact: true }));
        const log = page.getByRole('log', { name: 'Console output' });
        await expect(log).toHaveText('via the button\n');
        await page.evaluate(() => window.CodePane.pane.clearConsole());
        await page.getByRole('tabpanel').getByRole('textbox').focus();
        await page.keyboard.press('Control+Enter');
        await expect(log).toHaveText('via the button\n');
    });

    test('Ctrl+. stops', async () => {
        const { page } = shared;
        await runPython(page, 'while True:\n    pass\n', { wait: false });
        await expect.poll(() => runState(page)).toBe('running');
        await page.getByRole('textbox', { name: 'Python prompt (interactive mode)' }).focus();
        await page.keyboard.press('Control+.');
        await expect.poll(() => runState(page)).toBe('idle');
    });

    test('axe: no violations with output and an error on show', async () => {
        const { page } = shared;
        await runPython(page, 'print("fine")\nprint(1 / 0)\n');
        expect(await axeViolations(page)).toEqual([]);
    });
});

test.describe('python runtime: Python behaves like Python', () => {
    const shared = sharedPage();

    test('print writes to the console, exactly', async () => {
        const result = await runPython(shared.page, [
            'print("hello", "world", sep=", ")',
            'print("no newline", end="")',
            'print("!")',
            'print("ünïcödé ✓ 日本語")',
            'import sys',
            'print("to stderr", file=sys.stderr)',
            'sys.stdout.write("written\\n")'
        ].join('\n') + '\n');
        expect(result.out).toBe(
            'hello, world\nno newline!\nünïcödé ✓ 日本語\nto stderr\nwritten\n');
        expect(result.status).toBe('Finished');
        expect(await shared.page.locator('.cp-stream-err').textContent())
            .toBe('to stderr\n');
    });

    test('the language is all there', async () => {
        const result = await runPython(shared.page, `
from dataclasses import dataclass
from functools import lru_cache, wraps
import contextlib

@dataclass
class Point:
    x: float
    y: float
    def __add__(self, other):
        return Point(self.x + other.x, self.y + other.y)

class Animal:
    def __init__(self, name): self.name = name
    def speak(self): return f"{self.name} makes a sound"

class Dog(Animal):
    def speak(self): return super().speak() + ": woof"

def twice(function):
    @wraps(function)
    def wrapper(*args, **kwargs):
        return function(function(*args, **kwargs))
    return wrapper

@twice
def add_one(n): return n + 1

@lru_cache
def fib(n): return n if n < 2 else fib(n - 1) + fib(n - 2)

def countdown(n):
    while n:
        yield n
        n -= 1

@contextlib.contextmanager
def tag(name):
    print(f"<{name}>", end="")
    yield
    print(f"</{name}>")

print(Point(1, 2) + Point(3, 4))
print(Dog("Rex").speak())
print(add_one(1), fib(50), list(countdown(3)))
with tag("b"):
    print("bold", end="")
try:
    {}["missing"]
except KeyError as error:
    print("caught", repr(error))
match [1, 2, 3]:
    case [first, *rest]:
        print(first, rest)
if (n := len("walrus")) > 5:
    print(n, {k: v for k, v in zip("ab", range(2))}, {x % 3 for x in range(9)})
print(sorted({"b": 1, "a": 2}.items(), key=lambda kv: kv[1]))
`);
        expect(result.out).toBe([
            'Point(x=4, y=6)',
            'Rex makes a sound: woof',
            '3 12586269025 [3, 2, 1]',
            '<b>bold</b>',
            "caught KeyError('missing')",
            '1 [2, 3]',
            "6 {'a': 0, 'b': 1} {0, 1, 2}",
            "[('b', 1), ('a', 2)]",
            ''
        ].join('\n'));
    });

    test('the standard library is there, and runs in the browser', async () => {
        const { page } = shared;
        const requests = [];
        const listener = request => requests.push(request.url());
        page.on('request', listener);
        const modules = ['math', 'cmath', 'random', 'statistics', 'decimal',
            'fractions', 'itertools', 'functools', 'operator', 'collections',
            'heapq', 'bisect', 'array', 'copy', 'enum', 'dataclasses',
            'typing', 'string', 're', 'textwrap', 'difflib', 'unicodedata',
            'json', 'csv', 'io', 'base64', 'hashlib', 'zlib', 'struct',
            'datetime', 'calendar', 'time', 'abc', 'contextlib', 'inspect',
            'ast', 'tokenize', 'dis', 'pprint', 'traceback', 'types',
            'weakref', 'uuid', 'secrets', 'html', 'urllib.parse', 'pathlib',
            'os', 'sys', 'glob', 'fnmatch', 'tempfile', 'shutil', 'zipfile',
            'gzip', 'pickle', 'shelve', 'argparse', 'logging', 'unittest',
            'doctest', 'timeit', 'queue', 'asyncio', 'graphlib', 'numbers',
            'locale', 'codecs', 'colorsys', 'keyword', 'symtable'];
        const result = await runPython(page, `
import importlib
missing = []
for name in ${JSON.stringify(modules)}:
    try:
        importlib.import_module(name)
    except Exception as error:
        missing.append(f"{name}: {error!r}")
print(missing)

import random, statistics, json, re, datetime, itertools, collections
import decimal, fractions, hashlib, base64, io, csv, textwrap, pathlib
random.seed(42)
print(random.randint(1, 100), statistics.mean([1, 2, 3, 4]))
print(json.dumps({"a": [1, 2, {"b": None}]}, sort_keys=True))
print(re.findall(r"\\b\\w{5}\\b", "hello there world"))
print(datetime.date(2026, 12, 18).strftime("%A %d %B %Y"))
print(list(itertools.permutations("abc", 2))[:3])
print(collections.Counter("mississippi").most_common(2))
print(decimal.Decimal("0.1") + decimal.Decimal("0.2"), fractions.Fraction(1, 3) * 3)
print(hashlib.sha256(b"snap").hexdigest()[:16], base64.b64encode(b"snap").decode())
rows = list(csv.reader(io.StringIO("a,b\\n1,2\\n")))
print(rows, textwrap.shorten("the quick brown fox", width=12))
path = pathlib.Path("notes.txt")
path.write_text("saved in the browser")
print(path.read_text(), path.exists())
`);
        page.off('request', listener);
        expect(result.out).toBe([
            '[]',
            '82 2.5',
            '{"a": [1, 2, {"b": null}]}',
            "['hello', 'there', 'world']",
            'Friday 18 December 2026',
            "[('a', 'b'), ('a', 'c'), ('b', 'a')]",
            "[('i', 4), ('s', 4)]",
            '0.3 1',
            '1c27324f013705cb c25hcA==',
            "[['a', 'b'], ['1', '2']] the [...]",
            'saved in the browser True',
            ''
        ].join('\n'));
        // nothing was sent anywhere to be executed
        expect(requests.filter(url => !url.startsWith('http://127.0.0.1')))
            .toEqual([]);
    });

    test('an uncaught exception shows the traceback CPython prints', async () => {
        const result = await runPython(shared.page,
            'def ratio(a, b):\n    return a / b\n\nprint("before")\n' +
            'print(ratio(1, 0))\nprint("after")\n');
        expect(result.out).toBe([
            'before',
            'Traceback (most recent call last):',
            '  File "Sprite.py", line 5, in <module>',
            '    print(ratio(1, 0))',
            '          ~~~~~^^^^^^',
            '  File "Sprite.py", line 2, in ratio',
            '    return a / b',
            '           ~~^~~',
            'ZeroDivisionError: division by zero',
            ''
        ].join('\n'));
        expect(result.status).toBe('ZeroDivisionError: division by zero');
        // announced to screen readers, with the line
        await expect(shared.page.getByRole('alert'))
            .toHaveText('ZeroDivisionError: division by zero, line 2');
        expect(result.markers).toEqual({
            'sprite:Sprite': [[2, 'ZeroDivisionError: division by zero']]
        });
        expect(result.state).toBe('idle');
        // the traceback is on the error stream, the output before it is not
        expect(await shared.page.locator('.cp-stream-out').first().textContent())
            .toBe('before\n');
        expect(await shared.page.locator('.cp-stream-err').first().textContent())
            .toContain('Traceback (most recent call last):');
    });

    test('the helpful parts of CPython\'s messages are kept', async () => {
        const result = await runPython(shared.page,
            'score = 3\nprint(scor)\n');
        expect(result.out).toContain(
            "NameError: name 'scor' is not defined. Did you mean: 'score'?");
        const other = await runPython(shared.page,
            'import math\nmath.sqroot(2)\n');
        expect(other.out).toContain(
            "AttributeError: module 'math' has no attribute 'sqroot'");
    });

    test('a syntax error is reported before anything runs', async () => {
        const result = await runPython(shared.page,
            'print("must not appear")\nx = (1 +\nprint(x)\n');
        expect(result.started).toBe(false);
        expect(result.out).toBe([
            '  File "Sprite.py", line 2',
            '    x = (1 +',
            '        ^',
            "SyntaxError: '(' was never closed",
            ''
        ].join('\n'));
        expect(result.markers).toEqual({
            'sprite:Sprite': [[2, "SyntaxError: '(' was never closed"]]
        });
        expect(result.status).toBe("SyntaxError: '(' was never closed");
        // indentation errors are syntax errors, too
        const indent = await runPython(shared.page,
            'if True:\nprint("oops")\n');
        expect(indent.out).toContain(
            "IndentationError: expected an indented block after 'if' statement on line 1");
    });

    test('an error in another document shows that document', async () => {
        const result = await runPython(shared.page, 'print("sprite")\n', {
            stage: 'print("stage")\nundefined_name\n'
        });
        expect(result.out).toContain('File "Stage.py", line 2, in <module>');
        expect(result.out).not.toContain('sprite\n'); // the stage runs first
        expect(result.active).toBe('stage');
        expect(result.markers).toEqual({
            stage: [[2, "NameError: name 'undefined_name' is not defined"]]
        });
        // the next run clears the marker
        const again = await runPython(shared.page, 'print("ok")\n');
        expect(again.markers).toEqual({});
    });

    test('errors of Snap! blocks are Python exceptions', async () => {
        const result = await runPython(shared.page, `
try:
    move(1, 2, 3)
except TypeError as error:
    print("TypeError:", error)
try:
    go_to()
except TypeError as error:
    print("TypeError:", error)
try:
    letter(1, [1, 2])
    Sprite("nobody")
except SnapError as error:
    print("SnapError:", error)
print(move.__doc__)
print(say.__doc__)
`);
        expect(result.out).toBe([
            'TypeError: move() takes 1 argument but 3 were given',
            'TypeError: go_to() takes from 1 to 2 arguments but 0 were given',
            "SnapError: there is no sprite named 'nobody'",
            'Snap! block: move %n steps',
            'Snap! block: say %s for %n secs / say %s',
            ''
        ].join('\n'));
    });

    test('exit() ends the program without an error', async () => {
        const result = await runPython(shared.page,
            'print("one")\nexit()\nprint("two")\n');
        expect(result.out).toBe('one\n');
        await expect.poll(() => runState(shared.page)).toBe('idle');
        expect((await programState(shared.page)).markers).toEqual({});
    });

    test('every run starts with a fresh namespace', async () => {
        await runPython(shared.page, 'leftover = 1\n');
        const result = await runPython(shared.page,
            'print("leftover" in globals())\n');
        expect(result.out).toBe('False\n');
    });
});

test.describe('python runtime: scheduling', () => {
    const shared = sharedPage();

    test('a loop that moves the sprite runs one iteration per frame', async () => {
        const { page } = shared;
        const before = await frames(page);
        const result = await runPython(page,
            'for i in range(40):\n    move(2)\n    turn_right(1)\nprint("done")\n');
        const used = await frames(page) - before;
        expect(result.out).toBe('done\n');
        expect(used).toBeGreaterThanOrEqual(40);
        expect(used).toBeLessThan(60);
    });

    test('a loop that only computes runs at full speed', async () => {
        const { page } = shared;
        const before = await frames(page);
        const result = await runPython(page,
            'total = 0\nfor i in range(400000):\n    total += i\nprint(total)\n');
        expect(result.out).toBe('79999800000\n');
        expect(await frames(page) - before).toBeLessThan(40);
    });

    test('a time slice starts when the thread really runs, however long the frame before it took', async () => {
        const { page } = shared;
        // The browser continues a suspended Python stack in a task of its
        // own, after the callbacks of the frame - and those take the whole
        // frame while Snap! is busy with scripts of its own (here: a
        // callback that takes 25 ms). A slice counted from the moment the
        // scheduler asks for the thread would be over before it began,
        // and Python would crawl.
        await page.evaluate(() => {
            const busy = () => {
                const end = performance.now() + 25;
                while (performance.now() < end) { /* a busy frame */ }
                window.pyTestBusy = window.requestAnimationFrame(busy);
            };
            window.pyTestBusy = window.requestAnimationFrame(busy);
        });
        try {
            const result = await runPython(page, `
import js
left = []
for _ in range(6):
    wait(0.03)
    left.append(js.SnapPython.scheduler.deadline - js.performance.now())
print([5 < each <= 12.5 for each in left])
`);
            expect(result.out).toBe('[True, True, True, True, True, True]\n');
        } finally {
            await page.evaluate(() =>
                window.cancelAnimationFrame(window.pyTestBusy));
        }
    });

    test('warp() switches the frame sync off', async () => {
        const { page } = shared;
        const before = await frames(page);
        const result = await runPython(page,
            'with warp():\n    for i in range(300):\n        move(1)\nprint(x_position())\n');
        expect(Number(result.out)).toBeCloseTo(300, 5);
        expect(await frames(page) - before).toBeLessThan(15);
    });

    test('scripts run side by side', async () => {
        const result = await runPython(shared.page, `
log = []

@when_flag_clicked
def first():
    for i in range(3):
        log.append(f"a{i}")
        move(1)

@when_flag_clicked
def second():
    for i in range(3):
        log.append(f"b{i}")
        turn_right(1)

@when_flag_clicked
def report():
    wait(0.3)
    print(" ".join(log))
`);
        expect(result.out).toBe('a0 b0 a1 b1 a2 b2\n');
    });

    test('wait() pauses one script while the others go on', async () => {
        const result = await runPython(shared.page, `
import time
ticks = 0

@when_flag_clicked
def waiter():
    start = time.time()
    wait(0.3)
    print(time.time() - start >= 0.3, ticks > 5)

@when_flag_clicked
def ticker():
    global ticks
    for i in range(30):
        ticks += 1
        move(0)
`);
        expect(result.out).toBe('True True\n');
    });

    test('time.sleep() and long computations do not freeze the page', async () => {
        const { page } = shared;
        // a timer in the page keeps firing while Python is busy
        const ticks = page.evaluate(() => new Promise(resolve => {
            let count = 0;
            const timer = window.setInterval(() => { count += 1; }, 10);
            window.setTimeout(() => {
                window.clearInterval(timer);
                resolve(count);
            }, 400);
        }));
        await runPython(page,
            'n = 0\nwhile True:\n    n += 1\n', { wait: false });
        expect(await ticks).toBeGreaterThan(12);
        expect(await runState(page)).toBe('running');
    });

    test('Stop ends a loop that never yields', async () => {
        const { page } = shared;
        await runPython(page, 'n = 0\nwhile True:\n    n += 1\n', { wait: false });
        await expect.poll(() => runState(page)).toBe('running');
        await page.evaluate(() => window.SnapPython.runtime.stop().then(() => true));
        const state = await programState(page);
        expect(state.state).toBe('idle');
        expect(state.threads).toBe(0);
        expect(state.status).toBe('Stopped');
        expect(state.out).toBe(''); // being stopped is not an error
    });

    test('Snap!\'s stop sign stops Python as well', async () => {
        const { page } = shared;
        await runPython(page, 'while True:\n    move(1)\n', { wait: false });
        await expect.poll(() => runState(page)).toBe('running');
        await ideEval(page, ide => ide.stopAllScripts());
        await expect.poll(() => runState(page)).toBe('idle');
        const x = (await spriteState(page)).x;
        await page.waitForTimeout(200);
        expect((await spriteState(page)).x).toBe(x); // it really stopped
    });

    test('finally blocks run when a script is stopped', async () => {
        const { page } = shared;
        await runPython(page,
            'print("started")\ntry:\n    while True:\n        wait(0.05)\n' +
            'finally:\n    print("cleaned up")\n',
            { wait: false });
        // (a script that has not started yet when Stop comes never runs)
        await expect.poll(async () => (await programState(page)).out)
            .toBe('started\n');
        await page.evaluate(() => window.SnapPython.runtime.stop().then(() => true));
        expect((await programState(page)).out).toBe('started\ncleaned up\n');
    });

    test('a script that swallows the interruption is parked, the page lives on', async () => {
        const { page } = shared;
        await runPython(page,
            'while True:\n    try:\n        while True:\n            pass\n' +
            '    except BaseException:\n        pass\n', { wait: false });
        await expect.poll(() => runState(page)).toBe('running');
        await page.evaluate(() => window.SnapPython.runtime.stop().then(() => true));
        expect(await runState(page)).toBe('idle');
        // and Python still works
        const result = await runPython(page, 'print("alive")\n');
        expect(result.out).toBe('alive\n');
    });

    test('running again restarts the program', async () => {
        const { page } = shared;
        await runPython(page, 'while True:\n    move(1)\n', { wait: false });
        await expect.poll(() => runState(page)).toBe('running');
        const result = await runPython(page, 'print("second")\n');
        expect(result.out).toBe('second\n');
        expect(result.threads).toBe(0);
    });

    test('a library is imported in one go: Stop waits for the import to end', async () => {
        const { page } = shared;
        // A script that is stopped half way through an import leaves a
        // module that is half there - and a package with compiled parts
        // (pandas) cannot be imported a second time. The test brings a
        // library of its own that presses Stop while it is imported.
        await runPython(page, [
            'import os, sys, _snaprt',
            'os.makedirs("/tmp/lib", exist_ok=True)',
            'with open("/tmp/lib/slowlib.py", "w") as file:',
            '    file.write("""',
            'import sys, js, _snaprt',
            'INSIDE = _snaprt._interruptible(sys._getframe())',
            'js.SnapPython.runtime.stop()',
            'for _ in range(300000):',
            '    pass',
            'DONE = True',
            '""")',
            'sys.path.append("/tmp/lib")',
            'print(_snaprt._interruptible(sys._getframe()))',
            'import slowlib',
            'while True:',
            '    pass',
            ''
        ].join('\n'), { wait: false });
        await expect.poll(async () => (await programState(page)).out)
            .toBe('True\n'); // the user's own code can be interrupted
        await expect.poll(() => runState(page)).toBe('idle');
        const stopped = await programState(page);
        expect(stopped.status).toBe('Stopped');
        expect(stopped.threads).toBe(0);
        expect(stopped.out).toBe('True\n'); // the stop came: no error
        // the library is whole: it was not to be interrupted, and was not
        const again = await runPython(page,
            'import slowlib\nprint(slowlib.INSIDE, slowlib.DONE)\n');
        expect(again.out).toBe('False True\n');
        expect(again.status).toBe('Finished');
    });

    test('the project\'s own files are the user\'s code: a loop at the top of one can be stopped', async () => {
        const { page } = shared;
        await page.evaluate(() => window.CodePane.project.addFile(
            'forever.py', 'n = 0\nwhile True:\n    n += 1\n'));
        try {
            await runPython(page, 'import forever\n', { wait: false });
            await expect.poll(() => runState(page)).toBe('running');
            await page.evaluate(() =>
                window.SnapPython.runtime.stop().then(() => true));
            const state = await programState(page);
            expect(state.state).toBe('idle');
            expect(state.threads).toBe(0);
            expect(state.status).toBe('Stopped');
            expect(state.out).toBe('');
        } finally {
            await page.evaluate(() =>
                window.CodePane.project.removeFile('forever.py'));
        }
    });
});

test.describe('python runtime: the stage', () => {
    const shared = sharedPage();

    test('there is a function for every block, and none shadows a builtin', async () => {
        const result = await shared.page.evaluate(() => {
            const names = Array.from(window.SnapPython.blockmap.calls().keys());
            const check = window.SnapPython.runtime.pyodide.runPython(`
import builtins, snap
def _check(names):
    missing = [n for n in names if not hasattr(snap, n) and not hasattr(builtins, n)]
    shadowing = [n for n in snap.__all__ if hasattr(builtins, n)]
    return [missing, shadowing, len(snap.__all__)]
_check
`);
            const answer = check(names).toJs();
            check.destroy();
            return { missing: answer[0], shadowing: answer[1], count: answer[2] };
        });
        expect(result.missing).toEqual([]);
        expect(result.shadowing).toEqual([]);
        expect(result.count).toBeGreaterThan(200);
    });

    test('everything the generator writes is defined', async () => {
        // the names the generated code of the whole case table refers to
        const { page } = shared;
        await prepareProject(page, {
            variables: cases.VARIABLES,
            blocks: cases.CUSTOM_BLOCKS
        });
        const sources = [];
        for (const [, xml] of cases.STATEMENTS.concat(cases.EXPRESSIONS, cases.SCRIPTS)) {
            await setScripts(page, xml);
            sources.push(await generated(page));
        }
        const undefinedNames = await page.evaluate(texts => {
            const check = window.SnapPython.runtime.pyodide.runPython(`
import ast, builtins, snap
def _undefined(source, known):
    tree = ast.parse(source)
    assigned = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and not isinstance(n.ctx, ast.Load)}
    assigned |= {a.arg for n in ast.walk(tree) if isinstance(n, ast.arguments) for a in n.args}
    assigned |= {n.name for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
    used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}
    return sorted(n for n in used - assigned
                  if not hasattr(snap, n) and not hasattr(builtins, n) and n not in known)
_undefined
`);
            const known = ['score', 'names', 'my_list', 'f', 'timer_', 'jump_steps',
                'double', 'is_even', 'greet_times', 'fib'];
            const found = new Set();
            texts.forEach(text =>
                check(text, known).toJs().forEach(name => found.add(name)));
            check.destroy();
            return Array.from(found);
        }, sources);
        expect(undefinedNames).toEqual([]);
        await setScripts(page, '');
    });

    test('Python moves the sprite exactly like the blocks do', async () => {
        const { page } = shared;
        const { B, L, S } = cases;
        const script = B('down') + B('doRepeat', L(5), S(
            B('forward', L(30)), B('turn', L(72)))) +
            B('gotoXY', L(-40), L(25)) + B('setHeading', L(45)) +
            B('forward', L(10)) + B('changeXPosition', L(3)) + B('setYPosition', L(7));
        // with Snap!'s evaluator ...
        await setScripts(page, script);
        await ideEval(page, ide => {
            const sprite = ide.currentSprite;
            invoke(sprite.scripts.children[0], null, sprite, 5000);
        });
        const byBlocks = await spriteState(page);
        const trails = () => ideEval(page, ide =>
            ide.stage.penTrails().getContext('2d')
                .getImageData(0, 0, 480, 360).data.filter(v => v > 0).length);
        const inkByBlocks = await trails();
        expect(inkByBlocks).toBeGreaterThan(0);
        // ... and with Python, from the text the generator wrote for it
        await resetSprite(page);
        const text = (await generated(page)).replace('@script\ndef script_1():',
            '@when_flag_clicked\ndef go():');
        await runPython(page, text);
        expect(await spriteState(page)).toEqual(byBlocks);
        expect(await trails()).toBe(inkByBlocks);
        await setScripts(page, '');
    });

    test('looks, pen and sensing work through the bridge', async () => {
        const result = await runPython(shared.page, `
say("Hello!")
set_pen_color(rgb(255, 0, 0))
set_pen_size(5)
set_size(50)
hide()
print(shown(), size(), pen_attribute("size"), is_pen_down())
show()
point_towards("center")
print(shown(), key_pressed("space"), mouse_down(), touching("edge"))
print(isinstance(timer(), (int, float)), isinstance(mouse_x(), (int, float)), current("year") > 2000)
print(my_attribute("name"), attribute_of("x position", "Sprite"))
`);
        expect(result.out).toBe([
            'False 50 5 False',
            'True False False False',
            // (the timer counts tenths of a second: now and then it is a
            // whole number, which is an int in Python)
            'True True True',
            'Sprite 0',
            ''
        ].join('\n'));
        expect(await ideEval(shared.page, ide =>
            ide.currentSprite.talkBubble().contentsMorph !== undefined)).toBe(true);
    });

    test('blocks that take time make the script wait for them', async () => {
        const result = await runPython(shared.page, `
import time
start = time.time()
say("for a moment", 0.2)
glide(0.2, 60, 0)
think("hmm", 0.1)
print(x_position(), 0.5 <= time.time() - start < 2)
`);
        expect(result.out).toBe('60 True\n');
    });

    test('lists, texts and numbers cross over as Python values', async () => {
        const result = await runPython(shared.page, `
print(split("a b c", " "), numbers(1, 4), numbers(3, 1))
print(letter(1, "snap"), join("a", 1, 2.0, True), pick_random(7, 7))
print(reshape([1, 2, 3, 4], 2, 2), list_attribute("reverse", [1, [2, 3]]))
print(is_a(5, "number"), is_a([1], "list"), type_of("x"))
print(combine([1, 2, 3, 4], lambda a, b: a * b), find_first(lambda n: n > 2, [1, 3, 5]))
print(index_of("b", ["a", "b"]), item_of("last", [1, 2, 3]), is_empty([]))
print(map_over(lambda n, i: n * i, [5, 6]), keep_from(lambda n: n % 2, [1, 2, 3]))
print(sqrt(16), round(sin(90), 6), round(atan(1), 6), ln(1), sign(-3), ceiling(1.2))
`);
        expect(result.out).toBe([
            "['a', 'b', 'c'] [1, 2, 3, 4] [3, 2, 1]",
            's a12true 7',
            '[[1, 2], [3, 4]] [[2, 3], 1]',
            'True True text',
            '24 3',
            '2 3 True',
            '[5, 12] [1, 3]',
            '4.0 1.0 45.0 0.0 -1 2',
            ''
        ].join('\n'));
    });

    test('an iterator crosses over as the list of what it yields', async () => {
        // (Snap! has lists: what zip(), a generator or the items of a
        // dictionary are for Python is a list for a block)
        const { page } = shared;
        const said = () => ideEval(page, ide => {
            const contents = ide.currentSprite.talkBubble().contents,
                plain = list => list.itemsArray().map(item =>
                    (item instanceof List ? plain(item) : item));
            return contents instanceof List ? plain(contents) : String(contents);
        });
        await runPython(page, 'say(zip("ab", [1, 2]))\n');
        expect(await said()).toEqual([['a', 1], ['b', 2]]);
        await runPython(page, 'say(number * number for number in range(4))\n');
        expect(await said()).toEqual([0, 1, 4, 9]);
        await runPython(page, 'say({"x": 1, "y": 2}.items())\n');
        expect(await said()).toEqual([['x', 1], ['y', 2]]);
    });

    test('Python has its own variables: a run sees none of Snap!\'s, and changes none', async () => {
        const { page } = shared;
        const names = () => ideEval(page, ide => ({
            globals: Object.keys(ide.globalVariables.vars).sort(),
            own: Object.keys(ide.currentSprite.variables.vars).sort()
        }));
        await ideEval(page, ide => {
            ide.currentSprite.variables.addVar('lives', 3);
            ide.globalVariables.addVar('score', 1);
            ide.globalVariables.addVar('high score', 10);
        });
        const before = await names();
        const result = await runPython(page, `
score = 100
my.lives = 9
my.energy = 5            # a new one
try:
    print(high_score)
except NameError as error:
    print(error)
print(score, my.lives, my.energy)
`);
        expect(result.out).toBe("name 'high_score' is not defined\n100 9 5\n");
        // Snap!'s variables have the values they had, and there are no
        // new ones
        expect(await ideEval(page, ide => ({
            score: ide.globalVariables.getVar('score'),
            high: ide.globalVariables.getVar('high score'),
            lives: ide.currentSprite.variables.getVar('lives')
        }))).toEqual({ score: 1, high: 10, lives: 3 });
        expect(await names()).toEqual(before);
        expect(before.own).toEqual(['lives']);
    });

    test('snap_variables is the way across, in both directions', async () => {
        const { page } = shared;
        const result = await runPython(page, `
print(snap_variables["score"], snap_variables["high score"], snap_variables["lives"])
print("lives" in snap_variables, "nope" in snap_variables,
      [name for name in sorted(snap_variables)       # they can be listed
       if name in ("high score", "lives", "score", "nope")])
snap_variables["score"] += 41
snap_variables["lives"] = 2          # the sprite's own: it is found first
snap_variables["brand new"] = [1, "two"]
try:
    snap_variables["nope"]
except KeyError as error:
    print("KeyError", error)
copy = snap_variables["brand new"]
copy.append(3)                       # a list comes as a copy
print(copy, snap_variables["brand new"], snap_variables.get("nope", "-"))
`);
        expect(result.out).toBe([
            '1 10 3',
            "True False ['high score', 'lives', 'score']",
            "KeyError 'nope'",
            "[1, 'two', 3] [1, 'two'] -",
            ''
        ].join('\n'));
        expect(await ideEval(page, ide => ({
            score: ide.globalVariables.getVar('score'),
            lives: ide.currentSprite.variables.getVar('lives'),
            fresh: ide.globalVariables.getVar('brand new').itemsArray(),
            own: Object.keys(ide.currentSprite.variables.vars)
        }))).toEqual({ score: 42, lives: 2, fresh: [1, 'two'], own: ['lives'] });
        await ideEval(page, ide => {
            ide.globalVariables.deleteVar('brand new');
            ide.globalVariables.deleteVar('score');
            ide.globalVariables.deleteVar('high score');
            ide.currentSprite.variables.deleteVar('lives');
            ide.flushBlocksCache('variables');
            ide.refreshPalette();
        });
    });

    test('my.<name> is the sprite\'s, in Python; a clone starts with a copy', async () => {
        const result = await runPython(shared.page, `
my.kind = "original"
my.count = 1

@when_i_start_as_a_clone
def born():
    my.count += 1
    my.kind = "clone"
    print("clone:", my.kind, my.count)
    delete_this_clone()

@when_flag_clicked
def go():
    create_clone("myself")
    wait(0.2)
    print("me:", my.kind, my.count, dir(my))
    try:
        my.nothing
    except AttributeError as error:
        print(error)
`, { stage: 'my.kind = "stage"\nprint("stage:", my.kind)\n' });
        expect(result.out).toBe([
            'stage: stage',
            'clone: clone 2',
            "me: original 1 ['count', 'kind']",
            "this sprite has no variable named 'nothing' yet (my.nothing = ... makes it)",
            ''
        ].join('\n'));
    });

    test('the variable blocks are about Python\'s variables; show_variable puts a watcher on the stage', async () => {
        const { page } = shared;
        const watchers = () => ideEval(page, ide => ide.stage.children
            .filter(morph => morph instanceof WatcherMorph && morph.isVisible)
            .map(morph => {
                const value = morph.currentValue;
                return morph.labelText + ': ' + (value instanceof List ?
                    '[' + value.itemsArray().join(', ') + ']' : value);
            }).sort());
        const name = await ideEval(page, ide => ide.currentSprite.name);
        const snapNames = () => ideEval(page, ide => ({
            globals: Object.keys(ide.globalVariables.vars).sort(),
            own: Object.keys(ide.currentSprite.variables.vars).sort()
        }));
        const before = await snapNames();
        await runPython(page, `
score = 1
items = [1]
my.lives = 3
set_variable("score", 5)
change_variable("score", 2)
change_variable("lives", -1)         # the sprite's own, as it has one
set_variable("brand new", "x")       # a new global of the program
show_variable("score")
show_variable("lives")
show_variable("items")
print(score, my.lives, brand_new)

@when_i_receive("more")
def more():
    global score
    score += 1
    items.append(score)
    show_variable("brand new")
    hide_variable("lives")
`, { wait: false });
        await expect.poll(() => runState(page)).toBe('listening');
        expect((await programState(page)).out).toBe('7 2 x\n');
        // the watchers show Python's variables ...
        await expect.poll(watchers).toEqual(
            [name + ' lives: 2', 'items: [1]', 'score: 7']
        );
        // ... and follow them, a list that is changed in place included
        await ideEval(page, ide => ide.broadcast('more'));
        await expect.poll(watchers).toEqual(
            ['brand new: x', 'items: [1, 8]', 'score: 8']
        );
        // Snap! has no such variables: nothing was made, and the watchers
        // are no part of the project
        expect(await snapNames()).toEqual(before);
        expect(before.globals).not.toContain('score');
        expect(before.own).toEqual([]);
        expect(await ideEval(page, ide => /<watcher/.test(ide.getProjectXML())))
            .toBe(false);
        // a new run starts without them
        await runPython(page, 'print("again")\n');
        expect(await watchers()).toEqual([]);
    });

    test('python(code, name=value) and python_value: a python block with inputs, as text', async () => {
        const result = await runPython(shared.page, `
total = 10
python("total += n", n=5)                    # what the code assigns is Python's
print(total, python_value("n * 2", n=total))
names = ["kiwi", "fig"]
python("these.sort(key=len)", these=names)   # an object is handed over as it is
print(names, python_value("len(word)", word="banana"))
python("x = 1", **{"my.lives": 3})           # a name that is no identifier
print(my.lives, x)

def scale(n):
    factor = 3
    return python_value("n * factor", n=n, factor=factor)

print(scale(2))
python("def later(): return n", n=7)         # a function keeps what was handed
print(later())
try:
    python_value("n")                        # ... and nobody else has it
except NameError as error:
    print(error)
try:
    python("pass", **{"not a name": 1})
except SnapError as error:
    print(error)
`);
        expect(result.out).toBe([
            '15 30',
            "['fig', 'kiwi'] 6",
            '3 1',
            '6',
            '7',
            "name 'n' is not defined",
            "'not a name' is not a name that Python can use",
            ''
        ].join('\n'));
    });

    test('sprites are objects; tell and ask_for talk to another sprite', async () => {
        const { page } = shared;
        await ideEval(page, ide => {
            ide.addNewSprite();
            ide.currentSprite.setName('Other');
            ide.selectSprite(ide.sprites.asArray()[0]);
        });
        const result = await runPython(page, `
other = Sprite("Other")
other.go_to(100, 50)
other.say("hi")
tell("Other", lambda: change_x(5))
print(other.name, other.x_position(), ask_for(other, lambda: y_position()))
print(x_position(), other == Sprite("Other"), get_object("Other"))
`);
        expect(result.out).toBe("Other 105 50\n0 True Sprite('Other')\n");
        await ideEval(page, ide => ide.removeSprite(
            ide.sprites.asArray().find(each => each.name === 'Other')));
    });
});

test.describe('python runtime: events', () => {
    const shared = sharedPage();

    test('the documents run first, then the green flag handlers of every sprite', async () => {
        const { page } = shared;
        await ideEval(page, ide => {
            ide.addNewSprite();
            ide.currentSprite.setName('Second');
            ide.currentSprite.gotoXY(0, 0);
            ide.selectSprite(ide.sprites.asArray()[0]);
        });
        await page.evaluate(() => window.CodePane.project.refresh(true));
        const result = await runPython(page, `
print("Sprite document")

@when_flag_clicked
def go():
    print("flag in", my_attribute("name"))
    change_x(10)
`, {
            global: 'print("Global document")\n',
            stage: 'print("Stage document")\n',
            docs: {
                'sprite:Second': 'print("Second document")\n\n' +
                    '@when_flag_clicked\ndef go():\n' +
                    '    print("flag in", my_attribute("name"))\n    change_y(-10)\n'
            }
        });
        expect(result.out).toBe([
            'Global document', 'Stage document', 'Sprite document',
            'Second document', 'flag in Sprite', 'flag in Second', ''
        ].join('\n'));
        expect(await ideEval(page, ide => ide.sprites.asArray().map(each =>
            [each.name, each.xPosition(), each.yPosition()])))
            .toEqual([['Sprite', 10, 0], ['Second', 0, -10]]);
        await ideEval(page, ide => ide.removeSprite(
            ide.sprites.asArray().find(each => each.name === 'Second')));
    });

    test('keys', async () => {
        const { page } = shared;
        const result = await runPython(page, `
@when_key_pressed("space")
def on_space():
    print("space")

@when_key_pressed("any key")
def on_any(key):
    print("any:", key)
`);
        expect(result.state).toBe('listening');
        expect(result.status).toBe('Waiting for events — Stop ends the program');
        await ideEval(page, ide => ide.stage.fireKeyEvent('space'));
        await ideEval(page, ide => ide.stage.fireKeyEvent('a'));
        await expect.poll(async () => (await programState(page)).out)
            .toBe('space\nany: space\nany: a\n');
    });

    test('a real key press on the stage reaches Python', async () => {
        const { page } = shared;
        await runPython(page,
            '@when_key_pressed("right arrow")\ndef go():\n    change_x(25)\n');
        const stage = await ideEval(page, ide => ({
            x: ide.stage.center().x, y: ide.stage.center().y
        }));
        await page.mouse.click(stage.x + 60, stage.y + 40); // give Snap! the keyboard
        await expect.poll(() => page.evaluate(() =>
            document.activeElement.id)).toBe('morphic_keyboard');
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await spriteState(page)).x).toBe(25);
    });

    test('so does a key press with the keyboard on the Stage region', async () => {
        // The Stage is a stop of the Tab ring: whoever has the keyboard
        // there - with a screen reader, or without a mouse - plays the
        // project (src/stage-accessibility.js passes the keys on). That
        // holds for a Python program as it does for scripts.
        const { page } = shared;
        await runPython(page, [
            '@when_key_pressed("right arrow")',
            'def go():',
            '    change_x(25)',
            '',
            '@when_key_pressed("space")',
            'def say_so():',
            '    print("space")',
            ''
        ].join('\n'));
        const stage = page.getByRole('region', { name: 'Stage' });
        await stage.focus();
        await expect(stage).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await spriteState(page)).x).toBe(25);
        await page.keyboard.press('Space');
        await expect.poll(async () => (await programState(page)).out).toBe('space\n');
        // the keyboard is still there, and Tab takes it on
        await expect(stage).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(stage).not.toBeFocused();
    });

    test('a sprite with a click handler is a button on the Stage, and pressing it starts the handler', async () => {
        // (the stage finds what can be clicked in the blocks - and the
        // blocks are there for the text that was typed)
        const { page } = shared;
        await press(page.getByRole('tab', { name: 'Sprite', exact: true }));
        await page.locator('#cp-textarea').fill(
            '@when_i_am("clicked")\ndef on_click():\n    print("clicked")\n'
        );
        await page.waitForFunction(() =>
            /up to date/.test(window.CodePane.pane.statusText), null, { timeout: 15000 });
        await page.evaluate(() => {
            window.CodePane.pane.clearConsole();
            return window.SnapPython.runtime.run().then(() => true);
        });
        await expect.poll(() => runState(page)).toBe('listening');
        const button = page.getByRole('region', { name: 'Stage' })
            .getByRole('button', { name: 'Sprite' });
        await button.focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await programState(page)).out).toBe('clicked\n');
        await button.dispatchEvent('click'); // what a screen reader's click is
        await expect.poll(async () => (await programState(page)).out)
            .toBe('clicked\nclicked\n');
        await page.evaluate(() => window.SnapPython.runtime.stop(true).then(() => true));
        await page.locator('#cp-textarea').fill('');
        await page.waitForFunction(() =>
            /up to date/.test(window.CodePane.pane.statusText), null, { timeout: 15000 });
        await setScripts(page, []);
    });

    test('clicks belong to the sprite that was clicked', async () => {
        const { page } = shared;
        await runPython(page,
            '@when_i_am("clicked")\ndef on_click():\n    print("clicked", my_attribute("name"))\n',
            { stage: '@when_i_am("clicked")\ndef on_stage():\n    print("stage clicked")\n' });
        await ideEval(page, ide => ide.currentSprite.mouseClickLeft());
        await expect.poll(async () => (await programState(page)).out)
            .toBe('clicked Sprite\n');
        await ideEval(page, ide => ide.stage.mouseClickLeft());
        await expect.poll(async () => (await programState(page)).out)
            .toBe('clicked Sprite\nstage clicked\n');
    });

    test('messages, with data, and broadcast_and_wait', async () => {
        const result = await runPython(shared.page, `
@when_i_receive("ping")
def on_ping(data):
    wait(0.1)
    print("ping", data)

@when_i_receive("any message")
def on_any(message):
    print("any:", message)

@when_flag_clicked
def go():
    broadcast_and_wait("ping", "all", 7)
    print("after ping")
    broadcast("pong")
    wait(0.1)
    stop("all")
`);
        expect(result.out).toBe(
            'any: [\'ping\', 7]\nping 7\nafter ping\nany: pong\n');
    });

    test('a message broadcast by blocks reaches Python', async () => {
        const { page } = shared;
        await runPython(page,
            '@when_i_receive("from blocks")\ndef got():\n    print("got it")\n');
        await ideEval(page, ide => ide.broadcast('from blocks'));
        await expect.poll(async () => (await programState(page)).out)
            .toBe('got it\n');
    });

    test('clones start their own scripts and can delete themselves', async () => {
        const { page } = shared;
        const result = await runPython(page, `
count = 0

@when_i_start_as_a_clone
def born():
    global count
    count += 1
    change_x(10 * count)
    wait(0.1)
    delete_this_clone()
    print("never printed")

@when_flag_clicked
def go():
    for i in range(3):
        create_clone("myself")
    wait(0.05)
    print("clones:", len(my_attribute("clones")), "me at", x_position())
    wait(0.3)
    print("left:", len(my_attribute("clones")), count)
`);
        expect(result.out).toBe('clones: 3 me at 0\nleft: 0 3\n');
    });

    test('when(condition) fires while its condition holds', async () => {
        const result = await runPython(shared.page, `
hits = 0

@when(lambda: x_position() > 50)
def over():
    global hits
    hits += 1
    go_to(0, 0)

@when_flag_clicked
def go():
    for i in range(12):
        change_x(10)
        wait(0.02)
    print(hits >= 1)
    stop("all")
`);
        expect(result.out).toBe('True\n');
    });

    test('while a Python program is live, Snap!\'s hat blocks keep quiet', async () => {
        const { page } = shared;
        const { B, L, O, LIST } = cases;
        // the same script as blocks: "when space key pressed: change x by 10"
        await setScripts(page,
            B('receiveKey', O('space'), LIST()) + B('changeXPosition', L(10)));
        const press = async () => {
            await ideEval(page, ide => ide.stage.fireKeyEvent('space'));
            await page.waitForTimeout(150);
            return (await spriteState(page)).x;
        };
        // no Python program: the blocks answer
        expect(await press()).toBe(10);
        // the Python program answers instead - once, not twice
        await runPython(page, await generated(page));
        expect(await runState(page)).toBe('listening');
        expect(await press()).toBe(20);
        // stopped: the blocks answer again
        await page.evaluate(() => window.SnapPython.runtime.stop().then(() => true));
        expect(await press()).toBe(30);
        await setScripts(page, '');
    });

    test('a program without handlers ends by itself; one with handlers listens', async () => {
        const { page } = shared;
        expect((await runPython(page, 'x = 1\n')).state).toBe('idle');
        expect((await runPython(page,
            '@when_flag_clicked\ndef go():\n    pass\n')).state).toBe('idle');
        expect((await runPython(page,
            '@when_i_receive("x")\ndef go():\n    pass\n')).state).toBe('listening');
    });
});

test.describe('python runtime: a browser that cannot suspend Python', () => {
    const shared = sharedPage({ ...TEXTAREA, forceBlocking: true });

    test('programs still run, one script after the other', async () => {
        const { page } = shared;
        expect(await page.evaluate(() =>
            window.SnapPython.scheduler.canSuspend)).toBe(false);
        const result = await runPython(page, `
import time
log = []

@when_flag_clicked
def first():
    for i in range(3):
        log.append(f"a{i}")
        move(10)

@when_flag_clicked
def second():
    start = time.perf_counter()
    wait(0.1)
    log.append(time.perf_counter() - start >= 0.1)
    print(log, x_position())
`);
        expect(result.out).toBe("['a0', 'a1', 'a2', True] 30\n");
        expect(result.state).toBe('idle');
    });

    test('errors are reported the same way', async () => {
        const result = await runPython(shared.page, 'print(1 / 0)\n');
        expect(result.out).toContain('ZeroDivisionError: division by zero');
        expect(result.markers).toEqual({
            'sprite:Sprite': [[1, 'ZeroDivisionError: division by zero']]
        });
    });

    test('what needs to wait for Snap! says that it cannot', async () => {
        const result = await runPython(shared.page, 'say("hi", 1)\n');
        expect(result.out).toContain('SnapError: this needs to wait');
    });
});
