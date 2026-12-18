#!/usr/bin/env node
// Regenerate the screenshots in docs/python/manual/images/.
//
//   cd tests && python3 serve.py 8787 &   # or any static server w/ serve.py headers
//   node scripts/screenshots.js [baseURL]
//
// Uses the same CDN disk cache as the test suite.

const path = require('path');
const { chromium } = require('@playwright/test');
const { cacheCdn } = require('../helpers/python');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = path.join(__dirname, '..', '..', 'docs', 'python', 'manual', 'images');

const PROGRAM = `from snap import *

size = 10

def spiral(steps):
    global size
    for i in range(steps):
        move(size)
        turn_right(91)
        size += 3

@when_flag_clicked
def on_green_flag():
    clear()
    go_to(0, 0)
    set_pen_color(rgb(255, 0, 0))
    set_pen_size(2)
    pen_down()
    colors = [n * 7 for n in range(15)]
    for hue in colors:
        set_pen('hue', hue)
        spiral(6)

@when_key_pressed('space')
def on_key_space():
    say(f'size is {size}', 2)
`;

const TURTLE = `import turtle

t = turtle.Turtle()
t.speed(0)
turtle.bgcolor('midnightblue')
colors = ['red', 'orange', 'gold', 'lime', 'deepskyblue', 'violet']
for i in range(120):
    t.pencolor(colors[i % 6])
    t.width(2)
    t.forward(i * 1.5)
    t.left(59)
t.penup()
t.goto(-110, -165)
t.color('white')
t.write('turtle on the Snap! stage', font=('Arial', 14, 'bold'))
t.hideturtle()
`;

async function ready(page, query = '') {
    await page.goto(BASE + '/python.html' + query);
    await page.waitForFunction(() => document.body.dataset.ready === 'true' &&
        window.pythonMode.runtime.state === 'idle', null, { timeout: 180000 });
}

async function setText(page, text) {
    await page.evaluate(text => {
        window.pythonMode.editor.setValue(text);
        window.pythonMode.textChanged();
        return window.pythonMode.syncTextToBlocks();
    }, text);
    await page.waitForTimeout(400);
}

async function run(page) {
    await page.evaluate(() => window.pythonMode.run());
    await page.waitForFunction(() => ['done', 'error', 'listening', 'stopped']
        .includes(window.pythonMode.runtime.state) &&
        !window.pythonMode.renderer.busy, null, { timeout: 60000 });
    await page.waitForTimeout(600);
}

async function tidyScripts(page) {
    await page.evaluate(() => {
        const sprite = window.pythonMode.ide.currentSprite;
        sprite.scripts.cleanUp();
    });
}

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1
    });
    await cacheCdn(context);
    const page = await context.newPage();
    const shot = name => page.screenshot({ path: path.join(OUT, name) });

    await ready(page);
    await setText(page, PROGRAM);
    await tidyScripts(page);
    await run(page);
    await page.evaluate(() => window.pythonMode.console.clear());
    await shot('side-by-side.png');

    await page.evaluate(() => window.pythonMode.setView('blocks'));
    await page.waitForTimeout(500);
    await shot('blocks-only.png');

    await page.evaluate(() => window.pythonMode.setView('python'));
    await setText(page, TURTLE);
    await run(page);
    await shot('python-only-turtle.png');

    await page.evaluate(() => window.pythonMode.setView('split'));
    await setText(page, `from snap import *

def greet(name):
    return f'Hello, {name}!'

class Counter:
    """Classes have no block equivalent (yet):
    they are kept verbatim in a Python code block."""

    def __init__(self):
        self.count = 0

name = input('What is your name? ')
print(greet(name))
squares = [n * n for n in range(1, 6) if n % 2 == 1]
print(squares)
`);
    await tidyScripts(page);
    await page.evaluate(() => window.pythonMode.console.clear());
    await page.evaluate(() => window.pythonMode.run());
    await page.waitForFunction(() =>
        document.getElementById('repl-prompt').textContent === '?');
    await page.keyboard.type('Ada');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.pythonMode.runtime.state === 'done');
    for (const line of ['import statistics', 'statistics.mean(squares)',
        'greet("Snap!")']) {
        await page.fill('#repl-input', line);
        await page.press('#repl-input', 'Enter');
        await page.waitForTimeout(400);
    }
    await shot('opaque-python-and-repl.png');

    await setText(page, 'from snap import *\n\ndef broken(:\n    move(10)\n');
    await page.waitForTimeout(500);
    await shot('syntax-error.png');

    await page.evaluate(() => {
        window.pythonMode.editor.setValue('from snap import *\n\n' +
            'def f(x):\n    return x[3]\n\nprint(f([1, 2]))\n');
        window.pythonMode.textChanged();
        window.pythonMode.console.clear();
    });
    await run(page);
    await shot('traceback.png');

    await page.keyboard.press('Alt+h');
    await page.waitForTimeout(300);
    await shot('help-dialog.png');
    await page.keyboard.press('Escape');

    // snap.html: the menu item
    const snap = await context.newPage();
    await snap.goto(BASE + '/snap.html');
    await snap.waitForFunction(() => {
        const ide = window.world && world.children.find(m => m instanceof IDE_Morph);
        return ide && ide.palette && ide.palette.contents.children.length > 0;
    }, null, { timeout: 60000 });
    await snap.evaluate(() => {
        world.children.filter(m => m instanceof DialogBoxMorph).forEach(d => d.destroy());
        world.children.find(m => m instanceof IDE_Morph).projectMenu();
    });
    await snap.waitForTimeout(400);
    await snap.screenshot({ path: path.join(OUT, 'snap-project-menu.png'),
        clip: { x: 0, y: 0, width: 720, height: 620 } });

    await browser.close();
    console.log('screenshots written to', OUT);
})();
