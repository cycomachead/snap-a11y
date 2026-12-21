// Makes the pictures of the manual (docs/python/manual/images) by driving
// the real page - so they show what the code does today.
//
//   npm run docs:screenshots

const path = require('path');
const { test } = require('@playwright/test');
const {
    press,
    loadPython, loadRuntime, ideEval, setBrightTheme, stageQuestion,
    answerOnStage, pythonQuestion
} = require('../helpers/python');
const examples = require('../helpers/python-examples');

const IMAGES = path.join(__dirname, '..', '..', 'docs', 'python', 'manual',
    'images');
// (the mouse is parked where nothing lights up under it, and the help
// bubble of the last button it was over is given time to go away)
async function shot(page, name) {
    const size = page.viewportSize();
    await page.mouse.move(1, size.height - 2);
    await page.waitForFunction(() => !world.children.some(morph =>
        morph instanceof SpeechBubbleMorph));
    await page.screenshot({ path: path.join(IMAGES, name + '.png') });
}

// put text into the sprite's document and let it become blocks
async function type(page, text, id) {
    await page.evaluate(([source, docId]) => {
        const ide = window.SnapPython.ide,
            doc = docId || 'sprite:' + ide.currentSprite.name;
        return window.CodePane.project.openInto(doc, source);
    }, [text, id || null]);
}

async function run(page) {
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
    await page.waitForFunction(() => {
        const runtime = window.SnapPython.runtime;
        return ['idle', 'listening'].includes(runtime.state) &&
            !window.SnapPython.scheduler.threads.size &&
            window.CodePane.pane.statusText !== 'Running…';
    }, null, { timeout: 60000 });
}

test.beforeEach(async ({ page }) => {
    await loadPython(page);
    await loadRuntime(page);
});

test('overview', async ({ page }) => {
    await type(page, [
        '@when_flag_clicked',
        'def square():',
        '    clear()',
        '    set_pen_color(rgb(220, 20, 60))',
        '    set_pen_size(3)',
        '    pen_down()',
        '    for _ in range(4):',
        '        move(100)',
        '        turn_right(90)',
        '',
        '',
        '@when_key_pressed("space")',
        'def jump():',
        '    change_y(40)',
        '    wait(0.2)',
        '    change_y(-40)',
        ''
    ].join('\n'));
    await ideEval(page, ide => {
        ide.currentSprite.gotoXY(-50, 50);
    });
    await run(page);
    await page.locator('#codepane .cp-editor-host').click({ position: { x: 200, y: 150 } });
    await page.waitForTimeout(400);
    await shot(page, 'overview');
});

test('python blocks', async ({ page }) => {
    await type(page, [
        'import random',
        '',
        'class Dice:',
        '    def __init__(self, sides=6):',
        '        self.sides = sides',
        '',
        '    def roll(self):',
        '        return random.randint(1, self.sides)',
        '',
        'dice = Dice()',
        'total = 0',
        'for _ in range(3):',
        '    total += dice.roll()',
        'say(f"You rolled {total}")',
        ''
    ].join('\n'));
    await page.waitForTimeout(400);
    await shot(page, 'python-blocks');
});

test('console', async ({ page }) => {
    await type(page, [
        'def area(width, height):',
        '    return width * height',
        '',
        'name = input("What is your name? ")',
        'print("Hello,", name)',
        ''
    ].join('\n'));
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
    // (input() asks on the stage; the log has question and answer)
    await answerOnStage(page, 'Ada', 'What is your name? ');
    await page.waitForFunction(() =>
        window.SnapPython.runtime.state === 'idle');
    const enter = async text => {
        await page.getByRole('textbox', { name: 'Python prompt (interactive mode)' }).click();
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
            window.SnapPython.runtime.state === 'idle' &&
                !window.SnapPython.scheduler.threads.size);
    };
    await enter('2 + 2');
    await enter('area(3, 4)');
    await enter('name.upper()');
    await enter('[n * n for n in range(6)]');
    await page.evaluate(() => window.CodePane.pane.setConsoleShare(0.45));
    await page.waitForTimeout(300);
    await shot(page, 'console');
});

test('input', async ({ page }) => {
    // a program waiting at input(): the question is on the stage
    await type(page, [
        'name = input("What is your name?")',
        'say(f"Hello, {name}!", 2)',
        ''
    ].join('\n'));
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
    await page.waitForFunction(() =>
        window.SnapPython.ide.stage.children.some(morph =>
            morph instanceof StagePrompterMorph));
    await page.waitForFunction(() => /stage/.test(
        window.CodePane.pane.statusText));
    if (!(await stageQuestion(page)).hasKeyboard) {
        throw new Error('the answer field does not have the keyboard');
    }
    await page.keyboard.type('Ada');
    await page.waitForTimeout(400);
    await shot(page, 'input');
    await page.keyboard.press('Enter');
});

test('error', async ({ page }) => {
    await type(page, [
        'def average(numbers):',
        '    return sum(numbers) / len(numbers)',
        '',
        'scores = []',
        'print("average:", average(scores))',
        ''
    ].join('\n'));
    await run(page);
    await page.evaluate(() => window.CodePane.pane.setConsoleShare(0.4));
    await page.waitForTimeout(400);
    await shot(page, 'error');
});

test('turtle', async ({ page }) => {
    await type(page, [
        'import turtle',
        '',
        'screen = turtle.Screen()',
        'screen.bgcolor("midnightblue")',
        '',
        't = turtle.Turtle()',
        't.speed(0)',
        't.pensize(2)',
        '',
        'colors = ["gold", "orange", "tomato",',
        '          "orchid", "deepskyblue", "limegreen"]',
        'for i in range(12):',
        '    t.color("white", colors[i % 6])',
        '    t.begin_fill()',
        '    t.circle(90, 60)',
        '    t.left(120)',
        '    t.circle(90, 60)',
        '    t.left(120)',
        '    t.end_fill()',
        '    t.left(30)',
        't.hideturtle()',
        ''
    ].join('\n'));
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Code only' }));
    await run(page);
    await page.waitForTimeout(400);
    await shot(page, 'turtle');
    await ideEval(page, ide => ide.stage.setColor(new Color(255, 255, 255)));
});

test('files', async ({ page }) => {
    await type(page, [
        'import helpers',
        '',
        'with open("words.txt") as file:',
        '    words = file.read().split()',
        'say(helpers.longest(words))',
        ''
    ].join('\n'));
    await page.evaluate(() => {
        const project = window.CodePane.project;
        project.addFile('helpers.py',
            'def longest(words):\n    return max(words, key=len)\n',
            { activate: false });
        project.addFile('words.txt', 'kiwi banana fig\n', { activate: false });
    });
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'File' }));
    await page.waitForTimeout(300);
    await shot(page, 'files');
});

test('bright theme, docked below', async ({ page }) => {
    await setBrightTheme(page, true);
    await type(page, [
        '@when_flag_clicked',
        'def on_flag():',
        '    for size in range(10, 110, 10):',
        '        move(size)',
        '        turn_right(90)',
        ''
    ].join('\n'));
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Dock below' }));
    await page.waitForTimeout(600);
    await shot(page, 'bright');
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Dock below' }));
    await setBrightTheme(page, false);
});

// the examples (what they fetch is answered from tests/fixtures/web) /////

async function example(page, id) {
    await examples.routeWeb(page);
    await page.evaluate(which => window.SnapPython.examples.open(which), id);
    await page.waitForFunction(which =>
        window.SnapPython.examples.current === which &&
            !/Editing|Converting/.test(window.CodePane.pane.statusText), id);
}

function ended(page) {
    return page.waitForFunction(() => {
        const ide = window.SnapPython.ide,
            runtime = window.SnapPython.runtime;
        return ['idle', 'listening'].includes(runtime.state) &&
            !window.SnapPython.scheduler.threads.size &&
            !/Running|Loading/.test(window.CodePane.pane.statusText) &&
            !ide.stage.threads.processes.some(each => each.isRunning());
    }, null, { timeout: 120000 });
}

test('example: weather', async ({ page }) => {
    await example(page, 'weather');
    // the green flag: Snap! runs the blocks
    await ideEval(page, ide => ide.runScripts());
    await page.waitForTimeout(300);
    await ended(page);
    await page.waitForTimeout(400);
    await shot(page, 'example-weather');
});

test('example: penguins', async ({ page }) => {
    await example(page, 'penguins');
    await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Code only' }));
    await run(page);
    await ended(page);
    await page.evaluate(() => window.CodePane.pane.setConsoleShare(0.3));
    await page.waitForTimeout(400);
    await shot(page, 'example-penguins');
});

test('example: planets', async ({ page }) => {
    test.setTimeout(180000);
    await example(page, 'planets');
    await run(page);
    await ended(page);
    await page.evaluate(() => window.CodePane.pane.setConsoleShare(0.4));
    await page.waitForTimeout(400);
    await shot(page, 'example-planets');
});

test('a project that was opened asks before its Python runs', async ({ page }) => {
    const fs = require('fs');
    await ideEval(page, (ide, xml) => ide.openProjectString(xml),
        fs.readFileSync(examples.builtPath('weather'), 'utf8'));
    await page.waitForFunction(() =>
        window.SnapPython.ide.getProjectName() === 'Weather' &&
            !/Editing|Converting/.test(window.CodePane.pane.statusText));
    await examples.routeWeb(page);
    await ideEval(page, ide => ide.runScripts());
    await pythonQuestion(page).waitFor();
    await page.waitForTimeout(400);
    await shot(page, 'run-python');
    await press(pythonQuestion(page).getByRole('button', { name: 'No' }));
});
