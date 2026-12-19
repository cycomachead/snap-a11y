// Python's turtle module on the Snap! stage (libraries/python/py/turtle.py,
// libraries/python/turtle.js).
//
// A turtle is a sprite and draws with Snap!'s pen, so the tests look at
// both: where the sprite is, and what is on the stage's pen trails.

const { test, expect } = require('@playwright/test');
const {
    loadPython, loadRuntime, ideEval, runPython, resetSprite, spriteState,
    runState, consoleText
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
            window.SnapPython.runtime.stop().then(() => {
                window.CodePane.pane.clearConsole();
                return true;
            }));
        await resetSprite(shared.page);
    });
    return shared;
}

// the colour on the pen trails at a point of the stage (x right, y up,
// origin in the middle), as [r, g, b, a]
function pixel(page, x, y) {
    return ideEval(page, (ide, at) => {
        const stage = ide.stage,
            data = stage.penTrails().getContext('2d').getImageData(
                Math.round(stage.dimensions.x / 2 + at[0]),
                Math.round(stage.dimensions.y / 2 - at[1]),
                1,
                1
            ).data;
        return Array.from(data);
    }, [x, y]);
}

// every sprite on the stage: [name, temporary?, x, y, Snap! direction]
function sprites(page) {
    return ideEval(page, ide => ide.stage.children
        .filter(morph => morph instanceof SpriteMorph)
        .map(sprite => [
            sprite.isTemporary,
            Math.round(sprite.xPosition()),
            Math.round(sprite.yPosition()),
            Math.round(sprite.direction())
        ]));
}

const BLACK = [0, 0, 0];
const NOTHING = [0, 0, 0, 0];

// a line that is one pixel wide lies between two rows of pixels, covering
// half of each: its colour is there, half transparent
async function expectInk(page, x, y, rgb) {
    const found = await pixel(page, x, y);
    expect(found.slice(0, 3), `colour at ${x}, ${y}`).toEqual(rgb);
    expect(found[3], `ink at ${x}, ${y}`).toBeGreaterThan(100);
}

test.describe('python turtle: drawing', () => {
    const shared = sharedPage();

    test('import turtle: a square, drawn by the sprite with Snap!\'s pen', async () => {
        const page = shared.page;
        // the sprite is somewhere else, as a project leaves it
        await ideEval(page, ide => {
            ide.currentSprite.gotoXY(-100, 70);
            ide.currentSprite.setHeading(0);
        });
        const result = await runPython(page, [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            'print(t.position(), t.heading(), t.isdown())',
            'for _ in range(4):',
            '    t.forward(100)',
            '    t.left(90)',
            'print(t.position(), t.heading())',
            ''
        ].join('\n'));
        expect(result.markers).toEqual({});
        // a new turtle is at home, pointing east, pen down - and comes
        // back there after four sides
        expect(result.out).toBe('(0.00,0.00) 0 True\n(0.00,0.00) 0\n');
        // it is the sprite itself (no second one), pointing east in
        // Snap!'s terms, pen down
        expect(await sprites(page)).toEqual([[false, 0, 0, 90]]);
        expect(await ideEval(page, ide => ide.currentSprite.isDown)).toBe(true);
        // the four sides are on the pen trails
        await expectInk(page, 50, 0, BLACK);
        await expectInk(page, 100, 50, BLACK);
        await expectInk(page, 50, 100, BLACK);
        await expectInk(page, 0, 50, BLACK);
        expect(await pixel(page, 50, 50)).toEqual(NOTHING);
        expect(await pixel(page, 150, 0)).toEqual(NOTHING);
        // ... where Snap!'s "clear" block finds them
        await ideEval(page, ide => ide.currentSprite.clear());
        expect(await pixel(page, 50, 0)).toEqual(NOTHING);
    });

    test('a new run starts on an empty stage', async () => {
        const page = shared.page;
        await runPython(page, 'import turtle\nturtle.speed(0)\nturtle.forward(100)\n');
        await expectInk(page, 50, 0, BLACK);
        await runPython(page, 'import turtle\nturtle.speed(0)\nturtle.left(90)\nturtle.forward(100)\n');
        expect(await pixel(page, 50, 0)).toEqual(NOTHING);
        await expectInk(page, 0, 50, BLACK);
    });

    test('angles are turtle angles: 0 is east, left is counter-clockwise', async () => {
        const page = shared.page;
        const result = await runPython(page, [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            't.left(90)',
            'print(t.heading())',
            't.forward(50)',
            'print(t.position())',
            't.setheading(180)',
            't.forward(30)',
            'print(t.position(), t.heading())',
            't.right(45)',
            'print(t.heading())',
            'print(round(t.towards(0, 0)), round(t.distance(0, 0), 2))',
            't.home()',
            'print(t.position(), t.heading())',
            '# as in Logo (and Snap!): 0 is north, angles go clockwise',
            'turtle.mode("logo")',
            'print(t.heading())',
            't.right(90)',
            't.forward(10)',
            'print(t.position(), t.heading())',
            ''
        ].join('\n'));
        expect(result.out).toBe([
            '90',
            '(0.00,50.00)',
            '(-30.00,50.00) 180',
            '135',
            '301 58.31',
            '(0.00,0.00) 0',
            '0',
            '(10.00,0.00) 90',
            ''
        ].join('\n'));
        // heading 90 in logo mode is east: Snap!'s 90
        expect((await spriteState(page)).direction).toBe(90);
    });

    test('the pen: up and down, size, colours by name, hex and numbers', async () => {
        const page = shared.page;
        const result = await runPython(page, [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            't.pensize(6)',
            't.pencolor("red")',
            't.forward(40)',                 // red from 0 to 40
            't.penup()',
            't.forward(40)',                 // nothing from 40 to 80
            't.pendown()',
            't.pencolor("#00ff00")',
            't.forward(40)',                 // green from 80 to 120
            't.pencolor(0, 0, 1)',
            't.forward(40)',                 // blue from 120 to 160
            'turtle.colormode(255)',
            't.pencolor((255, 165, 0))',
            't.forward(40)',                 // orange from 160 to 200
            'print(t.pensize(), t.isdown(), t.pencolor())',
            'turtle.colormode(1.0)',
            'print(t.pencolor())',
            't.color("navy", "gold")',
            'print(t.color())',
            ''
        ].join('\n'));
        expect(result.out).toBe('6 True (255, 165, 0)\norange\n(\'navy\', \'gold\')\n');
        expect(await pixel(page, 20, 0)).toEqual([255, 0, 0, 255]);
        expect(await pixel(page, 20, 2)).toEqual([255, 0, 0, 255]); // 6 wide
        expect(await pixel(page, 60, 0)).toEqual(NOTHING);
        expect(await pixel(page, 100, 0)).toEqual([0, 255, 0, 255]);
        expect(await pixel(page, 140, 0)).toEqual([0, 0, 255, 255]);
        expect(await pixel(page, 180, 0)).toEqual([255, 165, 0, 255]);
        // the sprite has the colour of its pen, as a turtle does
        expect(await ideEval(page, ide => ide.currentSprite.color.toString()))
            .toBe('rgba(0,0,128,1)');
    });

    test('a shape between begin_fill and end_fill is filled; its outline stays', async () => {
        const page = shared.page;
        const result = await runPython(page, [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            't.pensize(4)',
            't.color("crimson", "gold")',
            'print(t.filling())',
            't.begin_fill()',
            'print(t.filling())',
            'for _ in range(4):',
            '    t.forward(80)',
            '    t.left(90)',
            't.end_fill()',
            'print(t.filling())',
            ''
        ].join('\n'));
        expect(result.out).toBe('False\nTrue\nFalse\n');
        const gold = [255, 215, 0, 255],
            crimson = [220, 20, 60, 255];
        expect(await pixel(page, 40, 40)).toEqual(gold);
        expect(await pixel(page, 10, 70)).toEqual(gold);
        expect(await pixel(page, 40, 0)).toEqual(crimson);
        expect(await pixel(page, 80, 40)).toEqual(crimson);
        expect(await pixel(page, 40, 90)).toEqual(NOTHING);
    });

    test('circle, dot, write and the background', async () => {
        const page = shared.page;
        const result = await runPython(page, [
            'import turtle',
            'screen = turtle.Screen()',
            'screen.bgcolor("lightblue")',
            't = turtle.Turtle()',
            't.speed(0)',
            't.circle(50)',
            'print(t.position(), t.heading())',
            't.penup()',
            't.goto(-100, -100)',
            't.dot(30, "green")',
            't.goto(-150, 100)',
            't.color("black")',
            't.write("Hello", font=("Arial", 20, "bold"))',
            'print(screen.bgcolor())',
            ''
        ].join('\n'));
        // all the way round: back where it started
        expect(result.out).toBe('(0.00,0.00) 0\n' +
            '(0.6784313725490196, 0.8470588235294118, 0.9019607843137255)\n');
        // the circle's centre is to the left of the turtle: 50 up
        await expectInk(page, 0, 100, BLACK);
        await expectInk(page, -50, 50, BLACK);
        await expectInk(page, 50, 50, BLACK);
        expect(await pixel(page, 0, 50)).toEqual(NOTHING);
        // the dot
        expect(await pixel(page, -100, -100)).toEqual([0, 128, 0, 255]);
        expect(await pixel(page, -100, -90)).toEqual([0, 128, 0, 255]);
        expect(await pixel(page, -100, -80)).toEqual(NOTHING);
        // the text: something black above the baseline, right of the point
        const inked = await ideEval(page, ide => {
            const stage = ide.stage,
                data = stage.penTrails().getContext('2d').getImageData(
                    stage.dimensions.x / 2 - 150,
                    stage.dimensions.y / 2 - 100 - 26,
                    80,
                    26
                ).data;
            let count = 0;
            for (let i = 3; i < data.length; i += 4) {
                if (data[i] > 128) { count += 1; }
            }
            return count;
        });
        expect(inked).toBeGreaterThan(100);
        // the background is the stage's own colour
        expect(await ideEval(page, ide => ide.stage.color.toString()))
            .toBe('rgba(173,216,230,1)');
        await ideEval(page, ide => {
            ide.stage.setColor(new Color(255, 255, 255));
        });
    });

    test('the functions of the module move a turtle of their own', async () => {
        const page = shared.page;
        const result = await runPython(page, [
            'from turtle import *',
            'speed("fastest")',
            'color("blue")',
            'forward(60)',
            'right(90)',
            'backward(20)',
            'print(pos(), heading(), xcor(), ycor())',
            'stamp()',
            'hideturtle()',
            'print(isvisible())',
            'done()',
            ''
        ].join('\n'));
        expect(result.out).toBe('(60.00,20.00) 270 60 20\nFalse\n');
        await expectInk(page, 30, 0, [0, 0, 255]);
        expect(await ideEval(page, ide => ide.currentSprite.isVisible)).toBe(false);
        // the stamp is still there
        expect((await pixel(page, 60, 22))[3]).toBeGreaterThan(0);
        expect(await runState(page)).toBe('idle');
    });

    test('a wrong colour is an error in turtle\'s words', async () => {
        const page = shared.page;
        const result = await runPython(page, 'import turtle\nturtle.color("no such colour")\n');
        expect(result.out).toContain('turtle.TurtleGraphicsError: bad color string: no such colour');
        expect(result.markers).toEqual({
            'sprite:Sprite': [[2, 'turtle.TurtleGraphicsError: bad color string: no such colour']]
        });
    });
});

test.describe('python turtle: more than one, and in time', () => {
    const shared = sharedPage();

    test('every further Turtle() is a turtle of its own, until Stop', async () => {
        const page = shared.page;
        const result = await runPython(page, [
            'import turtle',
            'a = turtle.Turtle()',
            'b = turtle.Turtle()',
            'c = b.clone()',
            'for t in (a, b, c):',
            '    t.speed(0)',
            'a.forward(50)',
            'b.left(90)',
            'b.forward(60)',
            'c.color("red")',
            'c.back(70)',
            'print(len(turtle.turtles()), a.position(), b.position(), c.position())',
            'print(a.distance(b), b.towards(a))',
            ''
        ].join('\n'));
        expect(result.out).toBe('3 (50.00,0.00) (0.00,60.00) (-70.00,0.00)\n' +
            '78.10249675906654 309.8055710922652\n');
        // the first is the sprite, the others are temporary sprites
        expect(await sprites(page)).toEqual([
            [false, 50, 0, 90],
            [true, 0, 60, 0],
            [true, -70, 0, 90]
        ]);
        await expectInk(page, -40, 0, [255, 0, 0]);
        // they are not sprites of the project
        expect(await ideEval(page, ide => ide.sprites.asArray().length)).toBe(1);
        // the next run starts with the one turtle again
        await runPython(page, 'import turtle\nturtle.forward(10)\n');
        expect(await sprites(page)).toEqual([[false, 10, 0, 90]]);
    });

    test('in the stage\'s document every turtle is a temporary sprite', async () => {
        const page = shared.page;
        const result = await runPython(page, '', {
            stage: 'import turtle\nt = turtle.Turtle()\nt.speed(0)\nt.forward(40)\nprint(t.xcor())\n'
        });
        expect(result.out).toBe('40\n');
        expect(await sprites(page)).toEqual([[false, 0, 0, 90], [true, 40, 0, 90]]);
    });

    test('a turtle takes its time; speed(0) and tracer(0) do not', async () => {
        const page = shared.page;
        const frames = async source => {
            const before = await page.evaluate(() => window.SnapPython.scheduler.frames);
            await runPython(page, source);
            return (await page.evaluate(() => window.SnapPython.scheduler.frames)) - before;
        };
        // 300 pixels at the default speed 3 (15 pixels per frame)
        const slow = await frames('import turtle\nturtle.forward(300)\n');
        expect(slow).toBeGreaterThanOrEqual(20);
        expect(slow).toBeLessThan(40);
        await expectInk(page, 200, 0, BLACK);
        // speed 10: 50 pixels per frame
        const fast = await frames('import turtle\nturtle.speed(10)\nturtle.forward(300)\n');
        expect(fast).toBeGreaterThanOrEqual(6);
        expect(fast).toBeLessThan(slow);
        const instant = await frames('import turtle\nturtle.speed(0)\nturtle.forward(300)\n');
        expect(instant).toBeLessThan(6);
        // tracer(0): nothing is shown until update()
        const traced = await frames([
            'import turtle',
            'turtle.tracer(0)',
            'for _ in range(36):',
            '    turtle.forward(100)',
            '    turtle.left(170)',
            'turtle.update()',
            ''
        ].join('\n'));
        expect(traced).toBeLessThan(8);
    });

    test('a turtle program can be stopped while it draws', async () => {
        const page = shared.page;
        await runPython(page, [
            'import turtle',
            'other = turtle.Turtle()',
            'while True:',
            '    turtle.forward(5)',
            '    turtle.left(5)',
            ''
        ].join('\n'), { wait: false });
        await expect.poll(() => runState(page)).toBe('running');
        await expect.poll(async () => (await sprites(page)).length).toBe(2);
        await page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Stop' }).click();
        await expect.poll(() => runState(page)).toBe('idle');
        // Stop takes the extra turtle away, as Snap!'s stop sign takes clones
        expect((await sprites(page)).length).toBe(1);
        const there = await sprites(page);
        await page.waitForTimeout(200);
        expect(await sprites(page)).toEqual(there);
    });
});

test.describe('python turtle: keys, clicks, questions', () => {
    const shared = sharedPage();

    test('onkey steers the turtle; the program listens until it is stopped', async () => {
        const page = shared.page;
        await runPython(page, [
            'import turtle',
            'screen = turtle.Screen()',
            't = turtle.Turtle()',
            't.speed(0)',
            '',
            'def up():',
            '    t.setheading(90)',
            '    t.forward(20)',
            '',
            'def right():',
            '    t.setheading(0)',
            '    t.forward(20)',
            '',
            'screen.onkey(up, "Up")',
            'screen.onkey(right, "Right")',
            'screen.onkey(lambda: print("space!"), "space")',
            'screen.listen()',
            'turtle.mainloop()',
            'print("mainloop returned")',
            ''
        ].join('\n'), { wait: false });
        await expect.poll(() => runState(page)).toBe('listening');
        await ideEval(page, ide => ide.stage.fireKeyEvent('up arrow', true));
        await expect.poll(() => spriteState(page)).toEqual({ x: 0, y: 20, direction: 0 });
        await ideEval(page, ide => {
            ide.stage.fireKeyEvent('right arrow', true);
            ide.stage.fireKeyEvent('space', true);
        });
        await expect.poll(() => spriteState(page)).toEqual({ x: 20, y: 20, direction: 90 });
        await expect.poll(() => consoleText(page)).toBe('mainloop returned\nspace!\n');
        // taking a key back
        await page.evaluate(() => window.SnapPython.runtime.evaluate(
            'screen.onkey(None, "Up")').then(() => true));
        await ideEval(page, ide => ide.stage.fireKeyEvent('up arrow', true));
        await page.waitForTimeout(200);
        expect(await spriteState(page)).toEqual({ x: 20, y: 20, direction: 90 });
    });

    test('clicks on a turtle and on the screen; ontimer', async () => {
        const page = shared.page;
        await runPython(page, [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            't.onclick(lambda x, y: print("turtle clicked"))',
            'turtle.onscreenclick(lambda x, y: print("screen clicked", type(x).__name__))',
            'turtle.ontimer(lambda: print("timer"), 50)',
            'print("set up")',
            ''
        ].join('\n'), { wait: false });
        await expect.poll(() => consoleText(page)).toBe('set up\ntimer\n');
        await ideEval(page, ide => {
            ide.currentSprite.receiveUserInteraction('clicked', true, true);
        });
        await expect.poll(() => consoleText(page)).toBe('set up\ntimer\nturtle clicked\n');
        await ideEval(page, ide => {
            ide.stage.receiveUserInteraction('clicked', true, true);
        });
        await expect.poll(() => consoleText(page))
            .toMatch(/^set up\ntimer\nturtle clicked\nscreen clicked (int|float)\n$/);
    });

    test('textinput and numinput ask in the console', async () => {
        const page = shared.page;
        await runPython(page, [
            'import turtle',
            'name = turtle.textinput("Name", "What is your name?")',
            'sides = turtle.numinput("Sides", "How many sides?", minval=3)',
            'print(name, sides)',
            ''
        ].join('\n'), { wait: false });
        const answer = async text => {
            await expect.poll(() => page.evaluate(() =>
                window.CodePane.pane.questions.length)).toBe(1);
            await page.evaluate(value => {
                window.CodePane.pane.answer(value);
            }, text);
        };
        await answer('Ada');
        await answer('two');
        await answer('2');
        await answer('5');
        await expect.poll(() => consoleText(page)).toBe([
            'What is your name? Ada',
            'How many sides? two',
            'Not a number, try again.',
            'How many sides? 2',
            'The allowed minimum value is 3. Try again.',
            'How many sides? 5',
            'Ada 5.0',
            ''
        ].join('\n'));
    });

    test('the turtle is there at the prompt, too', async () => {
        const page = shared.page;
        const enter = source => page.evaluate(text =>
            window.SnapPython.runtime.evaluate(text).then(() => true), source);
        await enter('import turtle');
        await enter('turtle.speed(0)');
        await enter('turtle.forward(30)');
        await enter('turtle.left(90)');
        expect(await spriteState(page)).toEqual({ x: 30, y: 0, direction: 0 });
        await expectInk(page, 15, 0, BLACK);
    });
});
