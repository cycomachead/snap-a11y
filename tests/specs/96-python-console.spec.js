// The interactive console (libraries/codepane/pane.js + project.js,
// libraries/python/runtime.js, py/_snaprt.py): a Python prompt in the pane,
// and input() for programs.
//
// Starting Python takes a couple of seconds, so the tests of one group
// share a page; each test starts from a stopped program, an empty console
// and a sprite in the middle of the stage.

const { test, expect } = require('@playwright/test');
const {
    loadPython, loadRuntime, ideEval, resetSprite, spriteState, runState,
    consoleText, axeViolations
} = require('../helpers/python');

const TEXTAREA = { editor: 'textarea', preload: false };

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
            window.SnapPython.runtime.stop(true).then(() => {
                const pane = window.CodePane.pane;
                pane.clearConsole();
                pane.input.value = '';
                pane.setPrompt('>>>');
                pane.documents.forEach(doc => pane.setText(doc.id, ''));
                return true;
            }));
        await resetSprite(shared.page);
    });
    return shared;
}

const input = page => page.getByRole('textbox', { name: 'Console input' });
const log = page => page.getByRole('log', { name: 'Console output' });
const prompt = page => page.locator('#codepane .cp-prompt');

// what was entered has run (or was refused), and nothing is running
function settled(page) {
    return page.waitForFunction(() => {
        const runtime = window.SnapPython.runtime;
        return runtime.state !== 'running' && runtime.state !== 'loading' &&
            !window.SnapPython.scheduler.threads.size;
    }, null, { timeout: 20000 });
}

// type a line at the prompt and press Enter
async function enter(page, text, wait = true) {
    await input(page).click();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    if (wait) {
        // the input line is cleared at once; the echo comes with the run
        await expect.poll(() => consoleText(page), { timeout: 20000 })
            .toContain(text.split('\n')[0]);
        await settled(page);
    }
}

test.describe('python console: the prompt', () => {
    const shared = sharedPage();

    test('is a labelled input line under a log', async () => {
        const page = shared.page;
        await expect(input(page)).toBeVisible();
        await expect(input(page)).toHaveAccessibleDescription(
            'Enter runs the input, Shift+Enter adds a line, Up and Down recall earlier input.');
        await expect(log(page)).toBeVisible();
        await expect(prompt(page)).toHaveText('>>>');
        // the log is a live region: what is printed is announced
        await expect(log(page)).toHaveAttribute('role', 'log');
    });

    test('Enter runs Python and shows the value', async () => {
        const page = shared.page;
        await enter(page, '2 + 2');
        await expect(input(page)).toHaveValue('');
        expect(await consoleText(page)).toBe('>>> 2 + 2\n4\n');
        expect(await runState(page)).toBe('idle');
        // the value of an expression is shown as its repr, None not at all
        await enter(page, '"it\'s"');
        await enter(page, 'None');
        await enter(page, 'print("printed")');
        await enter(page, '[1, "a", 2.5]');
        expect(await consoleText(page)).toBe([
            '>>> 2 + 2', '4',
            '>>> "it\'s"', '"it\'s"',
            '>>> None',
            '>>> print("printed")', 'printed',
            '>>> [1, "a", 2.5]', '[1, \'a\', 2.5]',
            ''
        ].join('\n'));
        // input is shown as input, results as output
        const streams = await page.evaluate(() =>
            Array.from(window.CodePane.pane.output.children).slice(0, 2)
                .map(node => node.dataset.stream));
        expect(streams).toEqual(['in', 'out']);
    });

    test('what is defined stays; _ is the last value', async () => {
        const page = shared.page;
        await enter(page, 'x = 5');
        await enter(page, 'x * 2');
        await enter(page, '_ + 1');
        await enter(page, 'import math');
        await enter(page, 'math.floor(_ / 2)');
        expect(await consoleText(page)).toBe([
            '>>> x = 5',
            '>>> x * 2', '10',
            '>>> _ + 1', '11',
            '>>> import math',
            '>>> math.floor(_ / 2)', '5',
            ''
        ].join('\n'));
    });

    test('a statement that is not complete is continued; an empty line ends it', async () => {
        const page = shared.page;
        await enter(page, 'for i in range(3):', false);
        // it comes back into the input line, indented for its body
        await expect(input(page)).toHaveValue('for i in range(3):\n    ');
        await expect(prompt(page)).toHaveText('...');
        expect(await consoleText(page)).toBe('');
        await page.keyboard.type('print(i * i)');
        await page.keyboard.press('Enter');
        await expect(input(page)).toHaveValue('for i in range(3):\n    print(i * i)\n    ');
        await page.keyboard.press('Enter');
        await expect(input(page)).toHaveValue('');
        await settled(page);
        await expect(prompt(page)).toHaveText('>>>');
        expect(await consoleText(page)).toBe([
            '>>> for i in range(3):',
            '...     print(i * i)',
            '0', '1', '4',
            ''
        ].join('\n'));
        // an open bracket is not complete either
        await enter(page, 'total = (1 +', false);
        await expect(input(page)).toHaveValue('total = (1 +\n');
        await page.keyboard.type('2)');
        await page.keyboard.press('Enter');
        await settled(page);
        await enter(page, 'total');
        expect(await consoleText(page)).toContain('>>> total = (1 +\n... 2)\n>>> total\n3\n');
    });

    test('Shift+Enter adds a line; several statements at once are run in turn', async () => {
        const page = shared.page;
        await input(page).click();
        await page.keyboard.type('a = 2');
        await page.keyboard.press('Shift+Enter');
        await page.keyboard.type('b = 3');
        await page.keyboard.press('Shift+Enter');
        await page.keyboard.type('print(a * b)');
        await expect(input(page)).toHaveValue('a = 2\nb = 3\nprint(a * b)');
        await page.keyboard.press('Enter');
        await expect.poll(() => consoleText(page)).toContain('6\n');
        await settled(page);
        expect(await consoleText(page)).toBe('>>> a = 2\n... b = 3\n... print(a * b)\n6\n');
    });

    test('errors are Python\'s, as its own prompt shows them', async () => {
        const page = shared.page;
        await enter(page, 'x = = 2');
        expect(await consoleText(page)).toBe([
            '>>> x = = 2',
            '  File "<console>", line 1',
            '    x = = 2',
            '        ^',
            'SyntaxError: invalid syntax',
            ''
        ].join('\n'));
        await expect(page.locator('#cp-status')).toHaveText('SyntaxError: invalid syntax');
        await expect(page.locator('#cp-alert')).toHaveText('SyntaxError: invalid syntax');
        await page.evaluate(() => window.CodePane.pane.clearConsole());
        await enter(page, 'int("seven")');
        expect(await consoleText(page)).toBe([
            '>>> int("seven")',
            'Traceback (most recent call last):',
            '  File "<console>", line 1, in <module>',
            '    int("seven")',
            '    ~~~^^^^^^^^^',
            'ValueError: invalid literal for int() with base 10: \'seven\'',
            ''
        ].join('\n'));
        await expect(page.locator('#cp-status'))
            .toHaveText('ValueError: invalid literal for int() with base 10: \'seven\'');
        // an error at the prompt is not an error in a document
        expect(await page.evaluate(() => window.CodePane.pane.documents
            .some(doc => doc.markers && doc.markers.length))).toBe(false);
        expect(await runState(page)).toBe('idle');
        // the next thing that works clears the message
        await enter(page, '1 + 1');
        await expect(page.locator('#cp-status')).toHaveText('Ready');
    });

    test('earlier input comes back with Up and Down; Ctrl+L clears the log', async () => {
        const page = shared.page;
        await enter(page, 'first = 1');
        await enter(page, 'second = 2');
        await input(page).click();
        await page.keyboard.type('draft');
        await page.keyboard.press('ArrowUp');
        await expect(input(page)).toHaveValue('second = 2');
        await page.keyboard.press('ArrowUp');
        await expect(input(page)).toHaveValue('first = 1');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(input(page)).toHaveValue('draft');
        expect(await consoleText(page)).not.toBe('');
        await page.keyboard.press('Control+l');
        expect(await consoleText(page)).toBe('');
        await expect(input(page)).toBeFocused();
    });
});

test.describe('python console: the project', () => {
    const shared = sharedPage();

    test('the Snap! blocks are functions here, and act on the sprite that is showing', async () => {
        const page = shared.page;
        await enter(page, 'move(40)');
        await enter(page, 'turn_right(90)');
        await enter(page, 'direction()');
        expect(await spriteState(page)).toEqual({ x: 40, y: 0, direction: 180 });
        expect(await consoleText(page)).toContain('>>> direction()\n180\n');
        await enter(page, 'my.kind = "first"');
        // another sprite, another document: that one moves
        await ideEval(page, ide => {
            ide.addNewSprite();
            ide.currentSprite.setName('Other');
            ide.currentSprite.gotoXY(0, 0);
            ide.currentSprite.setHeading(90);
        });
        await expect(page.getByRole('tab', { name: 'Other' }))
            .toHaveAttribute('aria-selected', 'true');
        await enter(page, 'move(7)');
        await enter(page, 'my_attribute("name")');
        const positions = await ideEval(page, ide => ide.sprites.asArray()
            .map(sprite => [sprite.name, Math.round(sprite.xPosition())]));
        expect(positions).toEqual([['Sprite', 40], ['Other', 7]]);
        expect(await consoleText(page)).toContain('>>> my_attribute("name")\n\'Other\'\n');
        // ... and my.<name> is that sprite's
        await enter(page, 'my.kind = "second"');
        await enter(page, 'my.kind, ask_for("Sprite", lambda: my.kind)');
        expect(await consoleText(page)).toContain("\n('second', 'first')\n");
        await ideEval(page, ide => {
            ide.removeSprite(ide.currentSprite);
        });
    });

    test('the console has Python\'s variables; Snap!\'s are reached through snap_variables', async () => {
        const page = shared.page;
        await ideEval(page, ide => {
            ide.globalVariables.addVar('score', 7);
            ide.globalVariables.addVar('high scores', new List([3, 9]));
        });
        await enter(page, 'score');
        await enter(page, 'score = 20');
        await enter(page, 'score + snap_variables["score"]');
        await enter(page, 'snap_variables["high scores"]');
        await enter(page, 'snap_variables["score"] = score * 2');
        const text = await consoleText(page);
        // Snap!'s score is not Python's: the name is not defined at first
        expect(text).toContain('>>> score\nTraceback (most recent call last):\n');
        expect(text).toContain('NameError: name \'score\' is not defined\n');
        expect(text.slice(text.indexOf('>>> score = 20'))).toBe([
            '>>> score = 20',
            '>>> score + snap_variables["score"]', '27',
            '>>> snap_variables["high scores"]', '[3, 9]',
            '>>> snap_variables["score"] = score * 2',
            ''
        ].join('\n'));
        // assigning at the prompt left Snap!'s variable alone; the last
        // line set it
        expect(await ideEval(page, ide => ({
            score: ide.globalVariables.vars.score.value,
            high: ide.globalVariables.vars['high scores'].value.itemsArray()
        }))).toEqual({ score: 40, high: [3, 9] });
        await ideEval(page, ide => {
            ide.globalVariables.deleteVar('score');
            ide.globalVariables.deleteVar('high scores');
        });
        await page.evaluate(() => window.CodePane.pane.clearConsole());
    });

    test('the Python of the Global document is there at the prompt', async () => {
        const page = shared.page;
        await page.evaluate(() => {
            window.SnapPython.runtime.stop();
            window.SnapPython.scheduler.python.new_namespace();
        });
        expect(await page.evaluate(async () => {
            const result = await window.SnapPython.parse(
                'import math\n\n\nclass Dog:\n    sound = "woof"\n',
                null,
                window.SnapPython.ide
            );
            if (result.ok) { result.apply(); }
            return result.ok;
        })).toBe(true);
        await enter(page, 'round(math.pi, 2), Dog.sound');
        expect(await consoleText(page))
            .toBe('>>> round(math.pi, 2), Dog.sound\n(3.14, \'woof\')\n');
        await page.evaluate(async () => {
            const result = await window.SnapPython.parse('', null,
                window.SnapPython.ide);
            if (result.ok) { result.apply(); }
            window.CodePane.pane.clearConsole();
        });
    });

    test('after a run, what the program defined can be looked at and called', async () => {
        const page = shared.page;
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setText('sprite:Sprite', [
                'greeting = "hello"',
                '',
                'def shout(text):',
                '    return text.upper() + "!"',
                '',
                'print("program ran")',
                ''
            ].join('\n'));
        });
        await page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Run' }).click();
        await expect.poll(() => consoleText(page)).toContain('program ran\n');
        await settled(page);
        await enter(page, 'shout(greeting)');
        await enter(page, 'greeting = "bye"');
        await enter(page, 'shout(greeting)');
        expect(await consoleText(page)).toBe([
            'program ran',
            '>>> shout(greeting)', '\'HELLO!\'',
            '>>> greeting = "bye"',
            '>>> shout(greeting)', '\'BYE!\'',
            ''
        ].join('\n'));
    });

    test('the console also works while a program is waiting for events', async () => {
        const page = shared.page;
        await page.evaluate(() => {
            window.CodePane.pane.setText('sprite:Sprite', [
                'presses = 0',
                '',
                '@when_key_pressed("space")',
                'def on_space():',
                '    global presses',
                '    presses += 1',
                ''
            ].join('\n'));
        });
        await page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Run' }).click();
        await expect.poll(() => runState(page)).toBe('listening');
        await ideEval(page, ide => ide.stage.fireKeyEvent('space', true));
        await enter(page, 'presses', false);
        await expect.poll(() => consoleText(page)).toBe('>>> presses\n1\n');
        // the program goes on listening
        expect(await runState(page)).toBe('listening');
    });

    test('what takes time takes time, and Stop ends it', async () => {
        const page = shared.page;
        await enter(page, 'wait(0.3); print("after the wait")', false);
        await expect.poll(() => runState(page)).toBe('running');
        await expect.poll(() => consoleText(page), { timeout: 10000 })
            .toContain('after the wait\n');
        await settled(page);
        // something that would never end
        await enter(page, 'while True: move(1)', false);
        // (a compound statement on one line wants its empty line)
        await expect(input(page)).toHaveValue('while True: move(1)\n');
        await page.keyboard.press('Enter');
        await expect.poll(() => runState(page)).toBe('running');
        await expect.poll(async () => (await spriteState(page)).x)
            .toBeGreaterThan(2);
        await page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Stop' }).click();
        await settled(page);
        expect(await runState(page)).toBe('idle');
        const x = (await spriteState(page)).x;
        await page.waitForTimeout(200);
        expect((await spriteState(page)).x).toBe(x);
        // and the prompt is there for the next input
        await enter(page, '"still here"');
        expect(await consoleText(page)).toContain('\'still here\'\n');
    });
});

test.describe('python console: input()', () => {
    const shared = sharedPage();

    test('a program that asks is answered in the console', async () => {
        const page = shared.page;
        await page.evaluate(() => {
            window.CodePane.pane.setText('sprite:Sprite', [
                'name = input("Who are you? ")',
                'age = int(input("How old? "))',
                'print(f"{name} will be {age + 1}")',
                ''
            ].join('\n'));
        });
        const run = page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Run' });
        await run.focus();
        await page.keyboard.press('Enter');
        // the question is in the log (which announces it), the prompt
        // shows that an answer is wanted, and the keyboard is there
        await expect.poll(() => consoleText(page)).toBe('Who are you? ');
        await expect(prompt(page)).toHaveText('?');
        const answer = page.getByRole('textbox', { name: 'Answer for the program' });
        await expect(answer).toBeFocused();
        expect(await runState(page)).toBe('running');
        await page.keyboard.type('Ada');
        await page.keyboard.press('Enter');
        await expect.poll(() => consoleText(page)).toBe('Who are you? Ada\nHow old? ');
        await page.keyboard.type('36');
        await page.keyboard.press('Enter');
        await expect.poll(() => consoleText(page))
            .toBe('Who are you? Ada\nHow old? 36\nAda will be 37\n');
        await settled(page);
        await expect(prompt(page)).toHaveText('>>>');
        await expect(input(page)).toBeVisible();
        // an answer is not Python: it is not in the history of the prompt
        await input(page).click();
        await page.keyboard.press('ArrowUp');
        await expect(input(page)).toHaveValue('');
    });

    test('whoever is working in Snap! is not pulled away by a question', async () => {
        const page = shared.page;
        await page.evaluate(() => {
            window.CodePane.pane.setText('sprite:Sprite', 'input("Ready? ")\nprint("go")\n');
        });
        // start the program from Snap!'s side of the window
        await page.mouse.click(300, 300);
        await expect.poll(() => page.evaluate(() =>
            !!document.activeElement.closest('#codepane'))).toBe(false);
        const before = await page.evaluate(() => document.activeElement.id);
        await page.evaluate(() => window.SnapPython.runtime.run().then(() => true));
        await expect.poll(() => consoleText(page)).toBe('Ready? ');
        expect(await page.evaluate(() => document.activeElement.id)).toBe(before);
        await expect(prompt(page)).toHaveText('?');
        // the question can still be answered
        await page.getByRole('textbox', { name: 'Answer for the program' }).click();
        await page.keyboard.type('yes');
        await page.keyboard.press('Enter');
        await expect.poll(() => consoleText(page)).toBe('Ready? yes\ngo\n');
    });

    test('Stop withdraws the question', async () => {
        const page = shared.page;
        await page.evaluate(() => {
            window.CodePane.pane.setText('sprite:Sprite',
                'try:\n    input("Never answered: ")\nfinally:\n    print("cleaned up")\n');
            return window.SnapPython.runtime.run().then(() => true);
        });
        await expect(prompt(page)).toHaveText('?');
        await page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Stop' }).click();
        await settled(page);
        await expect(prompt(page)).toHaveText('>>>');
        expect(await runState(page)).toBe('idle');
        expect(await consoleText(page)).toContain('cleaned up\n');
        // what is typed now is Python again
        await enter(page, '1 + 1');
        expect(await consoleText(page)).toContain('>>> 1 + 1\n2\n');
    });

    test('input() at the prompt', async () => {
        const page = shared.page;
        await enter(page, 'colour = input("Favourite colour? ")', false);
        await expect(prompt(page)).toHaveText('?');
        await page.keyboard.type('green');
        await page.keyboard.press('Enter');
        await settled(page);
        await enter(page, 'colour.upper()');
        expect(await consoleText(page)).toBe([
            '>>> colour = input("Favourite colour? ")',
            'Favourite colour? green',
            '>>> colour.upper()',
            '\'GREEN\'',
            ''
        ].join('\n'));
    });

    test('the pane is accessible with output, an error and a question showing', async () => {
        const page = shared.page;
        await enter(page, 'print("some output")');
        await enter(page, 'undefined_name');
        await enter(page, 'input("A question? ")', false);
        await expect(prompt(page)).toHaveText('?');
        expect(await axeViolations(page)).toEqual([]);
        // the console's parts in the accessibility tree
        await expect(page.locator('#cp-console')).toMatchAriaSnapshot(`
            - region "Console":
              - button "Clear"
              - log "Console output"
              - textbox "Answer for the program"
        `);
        await page.keyboard.type('fine');
        await page.keyboard.press('Enter');
        await settled(page);
    });
});

test.describe('python console: without stack switching', () => {
    const shared = sharedPage({ ...TEXTAREA, forceBlocking: true });

    test('the prompt works, and input() asks with the browser\'s own dialog', async () => {
        const page = shared.page;
        await enter(page, '6 * 7');
        expect(await consoleText(page)).toBe('>>> 6 * 7\n42\n');
        const questions = [];
        page.on('dialog', dialog => {
            questions.push([dialog.type(), dialog.message()]);
            dialog.accept('Grace');
        });
        await enter(page, 'who = input("Who? ")');
        await enter(page, 'who');
        expect(questions).toEqual([['prompt', 'Who? ']]);
        expect(await consoleText(page)).toContain('Who? Grace\n>>> who\n\'Grace\'\n');
    });
});
