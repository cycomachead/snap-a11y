// Snap! + Python: Python drives the Snap! stage.
//
// The `snap` module (sprite commands, reporters, events), Snap!-like
// timing, and turtle graphics drawn on the Snap! stage.

const { test, expect } = require('@playwright/test');
const { loadPython, py, run, setText, newPlainFile } =
    require('../helpers/python');

const sprite = page => py(page, app => {
    const s = app.ide.currentSprite;
    return {
        x: Math.round(s.xPosition()),
        y: Math.round(s.yPosition()),
        direction: Math.round(s.direction()),
        penDown: s.isDown,
        visible: s.isVisible,
        size: s.size
    };
});

// how many pixels of the pen trails are not transparent / match a colour
const trails = (page, rgb) => py(page, (app, color) => {
    const canvas = app.ide.stage.penTrails(),
        data = canvas.getContext('2d')
            .getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 200 && (!color || (
            Math.abs(data[i] - color[0]) < 12 &&
            Math.abs(data[i + 1] - color[1]) < 12 &&
            Math.abs(data[i + 2] - color[2]) < 12))) {
            count += 1;
        }
    }
    return count;
}, rgb || null);

test.describe('python.html: the snap module', () => {
    test('commands act on the sprite, reporters answer from the stage', async ({ page }) => {
        await loadPython(page);
        await setText(page, [
            'from snap import *',
            '',
            'clear()',
            'goto(0, 0)',
            'setheading(90)',
            'pencolor("#ff0000")',
            'pensize(4)',
            'pendown()',
            'forward(100)',
            'right(90)',
            'forward(40)',
            'penup()',
            'print("at", round(x_position()), round(y_position()), direction())',
            'print("down?", is_pen_down(), "edge?", touching("edge"))',
            'print("far", round(distance_to("center"), 1))',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('at 100 -40 180');
        expect(result.output).toContain('down? False edge? False');
        expect(result.output).toContain('far 107.7');
        expect(await sprite(page)).toMatchObject({ x: 100, y: -40, direction: 180 });
        // a red line was drawn on the pen trails
        expect(await trails(page, [255, 0, 0])).toBeGreaterThan(300);
    });

    test('timed blocks take their time; any block can be called by selector', async ({ page }) => {
        await loadPython(page);
        await setText(page, [
            'from snap import *',
            'import time',
            '',
            'goto(0, 0)',
            'start = time.time()',
            'glide(0.4, 60, 30)',
            'say_for("hi", 0.3)',
            'print("took", time.time() - start >= 0.65)',
            'print(position())',
            'print(block("reportJoinWords", ["a", "b", 3]))',
            'print(block("reportListItem", 2, [10, 20, 30]))',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('took True');
        expect(result.output).toMatch(/\[60(\.0+\d*)?, 30(\.0+\d*)?\]|\[59\.9+\d*, (30|29\.9+\d*)/);
        expect(result.output).toContain('ab3');
        expect(result.output).toContain('20');
    });

    test('errors raised by Snap! reach Python as exceptions', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'from snap import *',
            'try:',
            '    sprite("Nobody").forward(10)',
            '    print(sprite("Nobody").x_position())',
            'except SnapError as error:',
            '    print("caught:", error)',
            'forward()',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.output).toContain('caught: there is no sprite named "Nobody"');
        expect(result.error).toMatchObject({
            name: 'TypeError',
            message: 'forward() needs 1 argument but 0 were given',
            line: 7
        });
    });

    test('loops redraw once per iteration like Snap!, warp() does not', async ({ page }) => {
        await loadPython(page);
        await setText(page, [
            'from snap import *',
            'import time',
            '',
            'start = time.time()',
            'for _ in range(30):',
            '    forward(1)',
            'stepped = time.time() - start',
            '',
            'start = time.time()',
            'with warp():',
            '    for _ in range(3000):',
            '        forward(1)',
            '        forward(-1)',
            'warped = time.time() - start',
            '',
            'start = time.time()',
            'total = 0',
            'for i in range(200000):',
            '    total += i',
            'computed = time.time() - start',
            'print("stepped", stepped > 0.25, "warped", warped < 1.5,',
            '      "computed", computed < 1.5, total)',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        // 30 iterations that move the sprite take about 30 frames; pure
        // computation and warped loops are not slowed down
        expect(result.output).toContain(
            'stepped True warped True computed True 19999900000'
        );
    });

    test('event handlers: flag, key, click, broadcast - running interleaved', async ({ page }) => {
        await loadPython(page);
        await setText(page, [
            'from snap import *',
            '',
            'steps = 0',
            '',
            '@when_flag_clicked',
            'def spin():',
            '    while True:',
            '        right(5)',
            '',
            '@when_flag_clicked',
            'def walk():',
            '    global steps',
            '    for _ in range(20):',
            '        forward(1)',
            '        steps += 1',
            '    print("walked", steps)',
            '',
            '@when_key_pressed("space")',
            'def jump():',
            '    print("jump")',
            '    broadcast("landed")',
            '',
            '@when_key_pressed("any key")',
            'def any_key(key):',
            '    print("key:", key)',
            '',
            '@when_clicked',
            'def clicked():',
            '    print("clicked")',
            '',
            '@when_i_receive("landed")',
            'def landed():',
            '    print("landed")',
            ''
        ].join('\n'));
        await py(page, app => { app.run(); });
        const output = page.locator('#console-output');
        // the second flag script finishes although the first never ends
        await expect(output).toContainText('walked 20');
        await expect(page.locator('body')).toHaveAttribute('data-python', 'running');
        const turned = (await sprite(page)).direction;
        expect(turned).not.toBe(90);

        // stage events reach Python - and not the twin Snap! hat blocks
        await py(page, app => {
            app.ide.stage.fireKeyEvent('space');
            app.ide.currentSprite.receiveUserInteraction('clicked');
        });
        await expect(output).toContainText('jump');
        await expect(output).toContainText('landed');
        await expect(output).toContainText('key: space');
        await expect(output).toContainText('clicked');
        expect(await py(page, app => app.ide.stage.threads.processes.length))
            .toBe(0);

        await page.getByRole('button', { name: 'Stop Python' }).click();
        await expect(page.locator('body')).toHaveAttribute('data-python', 'idle');
        // once Python has stopped, Snap! handles its own events again
        await py(page, app => app.ide.stage.fireKeyEvent('space'));
        await expect.poll(() => py(page, app =>
            app.ide.stage.threads.processes.length)).toBeGreaterThan(0);
        await py(page, app => app.ide.stop());
    });

    test('a program with only key handlers keeps listening until stopped', async ({ page }) => {
        await loadPython(page);
        await setText(page, [
            'from snap import *',
            '',
            '@when_key_pressed("right arrow")',
            'def go_right():',
            '    change_x(10)',
            ''
        ].join('\n'));
        await py(page, app => { app.ide.currentSprite.gotoXY(0, 0); app.run(); });
        await expect(page.locator('#run-status'))
            .toHaveText('Running — waiting for events. Stop to end.');
        await py(page, app => app.ide.stage.fireKeyEvent('right arrow'));
        await py(page, app => app.ide.stage.fireKeyEvent('right arrow'));
        await expect.poll(async () => (await sprite(page)).x).toBe(20);
        await py(page, app => app.stop());
    });

    test('other sprites and the stage can be addressed', async ({ page }) => {
        await loadPython(page);
        await py(page, app => app.ide.addNewSprite());
        await py(page, app => app.ide.selectSprite(app.ide.sprites.asArray()[0]));
        await newPlainFile(page, 'main.py', [
            'from snap import *',
            'other = sprite("Sprite(2)")',
            'other.goto(-50, 70)',
            'print(other, round(other.x_position()), stage.width, stage.height)',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain("sprite('Sprite(2)') -50 480 360");
    });
});

test.describe('python.html: turtle graphics on the Snap! stage', () => {
    test('import turtle draws with the sprite', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'star.py', [
            'import turtle',
            '',
            't = turtle.Turtle()',
            't.speed(0)',
            'turtle.bgcolor("lightblue")',
            't.color("navy", "gold")',
            't.pensize(2)',
            't.begin_fill()',
            'for _ in range(5):',
            '    t.forward(120)',
            '    t.right(144)',
            't.end_fill()',
            't.penup()',
            't.goto(-150, 100)',
            't.dot(24, "green")',
            't.write("star", font=("Arial", 14, "bold"))',
            'print(t.position(), round(t.heading()), t.isdown())',
            'print(turtle.window_width(), turtle.window_height())',
            'turtle.done()',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('(-150.00,100.00) 0 False');
        expect(result.output).toContain('480 360');
        expect(await sprite(page)).toMatchObject({ x: -150, y: 100, direction: 90 });
        // gold fill, navy outline, green dot
        expect(await trails(page, [255, 215, 0])).toBeGreaterThan(1500);
        expect(await trails(page, [0, 0, 128])).toBeGreaterThan(300);
        expect(await trails(page, [0, 128, 0])).toBeGreaterThan(300);
        // the stage background was set
        expect(await py(page, app => app.ide.stage.color.toString()))
            .toBe('rgba(173,216,230,1)');
    });

    test('module-level functions, speed() animation and several turtles', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'import time, turtle',
            'from turtle import *',
            '',
            'speed(10)',
            'start = time.time()',
            'forward(100)',
            'left(90)',
            'animated = time.time() - start',
            'circle(20)',
            'second = Turtle()',
            'second.speed(0)',
            'second.color("red")',
            'second.goto(-100, -100)',
            'print(round(xcor()), round(ycor()), heading(), animated > 0.05)',
            'print(len(turtles()), second.distance(0, 0) > 141)',
            'print(xcor(), round(towards(100, 100)))',
            ''
        ].join('\n'));
        const result = await run(page);
        expect(result.error).toBeNull();
        expect(result.output).toContain('100 0 90.0 True');
        expect(result.output).toContain('2 True');
        expect(result.output).toContain('100.0 90');
        // the second turtle is a temporary clone on the stage
        expect(await py(page, app => app.ide.stage.children.filter(
            m => m instanceof SpriteMorph).length)).toBe(2);
        expect(await trails(page, [255, 0, 0])).toBeGreaterThan(50);
    });

    test('turtle key handlers keep the program alive', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py', [
            'import turtle',
            't = turtle.Turtle()',
            't.speed(0)',
            'screen = turtle.Screen()',
            'screen.onkey(lambda: t.forward(30), "Up")',
            'screen.listen()',
            'screen.mainloop()',
            ''
        ].join('\n'));
        await py(page, app => { app.run(); });
        await expect(page.locator('body')).toHaveAttribute('data-python', 'listening');
        await py(page, app => app.ide.stage.fireKeyEvent('up arrow'));
        await expect.poll(async () => (await sprite(page)).x).toBe(30);
        await py(page, app => app.stop());
    });

    test('a bad colour is a Python error with the usual message', async ({ page }) => {
        await loadPython(page);
        await newPlainFile(page, 'main.py',
            'import turtle\nturtle.color("no-such-colour")\n');
        const result = await run(page);
        expect(result.error).toMatchObject({
            name: 'ValueError',
            message: "bad color string: 'no-such-colour'",
            line: 2
        });
    });
});
