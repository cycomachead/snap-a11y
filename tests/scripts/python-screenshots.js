#!/usr/bin/env node
// Regenerates the screenshots used by docs/python/*.md.
//
//     cd tests && node scripts/python-screenshots.js
//
// Starts its own static server on the repository root, drives python.html
// with Playwright and writes PNGs to docs/python/images/.

const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('@playwright/test');
const { loadPython, py, setText, run, newPlainFile } =
    require('../helpers/python');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'python', 'images');
const PORT = 8791;

const SQUARE = `from snap import *

@when_flag_clicked
def start():
    clear()
    pendown()
    pencolor("#0b5cad")
    pensize(3)
    for _ in range(4):
        forward(100)
        right(90)
    say("A square!")
`;

const STAR = `import turtle

t = turtle.Turtle()
t.speed(0)
turtle.bgcolor("lightblue")
t.color("navy", "gold")
t.pensize(2)

t.begin_fill()
for _ in range(5):
    t.forward(120)
    t.right(144)
t.end_fill()

turtle.done()
`;

const MIXED = `from snap import *

@when_flag_clicked
def start():
    forward(10)
    data = {"a": 1, "b": 2}
    for key, value in data.items():
        print(key, value)
    right(90)
    say(data["a"])
`;

const BROKEN = `def average(values):
    return sum(values) / len(values)

print(average([3, 4, 5]))
print(average([]))
`;

async function shots(browser, baseURL) {
    const fresh = async (options = {}) => {
        const context = await browser.newContext({
            baseURL,
            viewport: { width: 1280, height: 760 },
            deviceScaleFactor: 2,
            serviceWorkers: 'block',
            colorScheme: 'light'
        });
        const page = await context.newPage();
        await loadPython(page, options);
        return page;
    };
    const save = (target, name) =>
        target.screenshot({ path: path.join(OUT, name) });
    let page;

    // 1. a new project
    page = await fresh();
    await save(page, 'empty.png');

    // 2. the same program on both sides, after Run
    await setText(page, SQUARE);
    await py(page, app => {
        app.ide.currentSprite.gotoXY(-50, 50);
        app.ide.currentSprite.setHeading(90);
    });
    await run(page);
    await page.waitForTimeout(300);
    await save(page, 'side-by-side.png');
    await page.close();

    // 3. Python that has no blocks
    page = await fresh();
    await setText(page, MIXED);
    await page.waitForTimeout(300);
    const clip = await py(page, app => {
        const pane = document.getElementById('blocks-pane')
                .getBoundingClientRect(),
            scripts = app.ide.currentSprite.scripts,
            blocks = scripts.children.filter(m => m instanceof BlockMorph),
            bounds = blocks.reduce((box, m) => box.merge(m.fullBounds()),
                blocks[0].fullBounds()).expandBy(16);
        return {
            x: pane.left + bounds.left(),
            y: pane.top + bounds.top(),
            width: bounds.width(),
            height: bounds.height()
        };
    });
    await page.screenshot({
        path: path.join(OUT, 'python-blocks.png'),
        clip
    });
    await page.close();

    // 4. Python only, with a turtle drawing
    page = await fresh({ view: 'python' });
    await newPlainFile(page, 'star.py', STAR);
    await run(page);
    await page.waitForTimeout(400);
    await save(page, 'python-only.png');
    const stage = await py(page, app => {
        const pane = document.getElementById('blocks-pane')
                .getBoundingClientRect(),
            bounds = app.ide.stage.bounds;
        return {
            x: pane.left + bounds.left(),
            y: pane.top + bounds.top(),
            width: bounds.width(),
            height: bounds.height()
        };
    });
    await page.screenshot({ path: path.join(OUT, 'turtle.png'), clip: stage });
    await page.close();

    // 5. an error: traceback, marker, status
    page = await fresh();
    await newPlainFile(page, 'main.py', BROKEN);
    await run(page);
    await page.waitForTimeout(300);
    await save(page.locator('#text-pane'), 'error.png');
    await page.close();
}

(async () => {
    const server = spawn('python3', [
        '-m', 'http.server', String(PORT), '--bind', '127.0.0.1',
        '--directory', ROOT
    ], { stdio: 'ignore' });
    const browser = await chromium.launch();
    try {
        await new Promise(resolve => setTimeout(resolve, 800));
        await shots(browser, `http://127.0.0.1:${PORT}`);
        console.log('screenshots written to docs/python/images/');
    } finally {
        await browser.close();
        server.kill();
    }
})().catch(err => {
    console.error(err);
    process.exit(1);
});
