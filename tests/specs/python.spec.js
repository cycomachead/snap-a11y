const {test, expect} = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

test.beforeEach(async ({page}) => {
    await page.route(/^https:/, route => route.abort());
    await page.goto('/python/');
    await expect(page.locator('#status')).toHaveText('Ready', {timeout: 20000});
    page.on('dialog', dialog => dialog.accept());
});

async function execute(page, button) {
    await page.locator('#' + button).click();
    await expect(page.locator('#status')).toHaveText('Ready');
}

for (const mode of ['split', 'Python only', 'narrow']) {
    test('axe checks the Python workspace in ' + mode, async ({page}) => {
        if (mode === 'Python only') await page.click('#view');
        if (mode === 'narrow') await page.setViewportSize({width: 360, height: 720});
        await execute(page, 'run');
        const {violations} = await new AxeBuilder({page}).exclude('iframe').analyze();
        expect(violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
        expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    });
}

test('keyboard run, turtle rendering, interactive namespace and Tab escape', async ({page}) => {
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', {name: 'Skip to Python source'})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#editor')).toBeFocused();
    await page.keyboard.press('Control+Enter');
    await expect(page.getByRole('img')).toHaveAccessibleName(/4 lines/);
    expect(await page.locator('canvas').evaluate(canvas =>
        canvas.getContext('2d').getImageData(250, 180, 1, 1).data[3])).toBe(255);
    await page.keyboard.press('Tab');
    await expect(page.locator('#clear')).toBeFocused();
    await page.fill('#prompt', 'double(squares[-1])');
    await page.press('#prompt', 'Enter');
    await expect(page.locator('#output')).toContainText('\n50');
});

test('editable reporters and nested commands survive Snap XML', async ({page}) => {
    await execute(page, 'blocks');
    const snap = page.frames()[1];
    await snap.evaluate(() => {
        const ide = world.children.find(child => child instanceof IDE_Morph);
        const list = ide.currentSprite.scripts.sortedElements()[0].nextBlock();
        list.inputs()[1].inputs()[0].setContents('n ** 3');
        list.nextBlock().inputs()[1].inputs()[1].setContents('n * 3');
        ide.loadProjectXML(ide.getProjectXML());
    });
    await expect.poll(() => snap.evaluate(() =>
        world.children.find(child => child instanceof IDE_Morph).currentSprite.scripts.sortedElements()[0]?.selector)).toBe('pyCode');
    await execute(page, 'source');
    await expect(page.locator('#editor')).toHaveValue(/n \*\* 3.*lambda n: n \* 3.*turtle.right\(90\)/s);
    await execute(page, 'run');
    await expect(page.locator('#output')).toContainText('125]');
});

test('green flag, messages, classes and decorators round-trip', async ({page}) => {
    await page.fill('#editor', `import snap
class Example:
    @staticmethod
    def value():
        return 42

@snap.when('green flag')
def on_green_flag():
    snap.broadcast('hello')

@snap.when('hello')
def on_message():
    print(Example.value())
`);
    await execute(page, 'blocks');
    expect(await page.frames()[1].evaluate(() =>
        world.children.find(child => child instanceof IDE_Morph).currentSprite.scripts.sortedElements().map(b => b.selector)
    )).toEqual(['pyCode', 'receiveGo', 'receiveMessage']);
    await execute(page, 'source');
    await execute(page, 'run');
    await expect(page.locator('#output')).toContainText('42');
    await page.click('#clear');
    await page.frames()[1].evaluate(() => world.children.find(child => child instanceof IDE_Morph).runScripts());
    await expect(page.locator('#output')).toContainText('42');
    await expect(page.locator('#status')).toHaveText('Ready');
    await page.click('#clear');
    await page.frames()[1].evaluate(() => world.children.find(child => child instanceof IDE_Morph).broadcast('hello'));
    await expect(page.locator('#output')).toContainText('42');
});

test('open modules, run the stdlib and download the active file', async ({page}) => {
    const source = 'import helper, statistics\nprint(statistics.mean(helper.data))';
    await page.setInputFiles('#open', [
        {name: 'example.py', mimeType: 'text/plain', buffer: Buffer.from(source)},
        {name: 'helper.py', mimeType: 'text/plain', buffer: Buffer.from('data = [6, 7]')}
    ]);
    await expect(page.locator('#editor')).toHaveValue(source);
    await execute(page, 'run');
    await expect(page.locator('#output')).toContainText('6.5');
    const download = page.waitForEvent('download');
    await page.click('#save');
    expect((await download).suggestedFilename()).toBe('example.py');
});

test('diagnostics preserve blocks and reset recovers from an infinite loop', async ({page}) => {
    await execute(page, 'blocks');
    await page.fill('#editor', 'if :');
    await page.click('#blocks');
    await expect(page.locator('#output')).toContainText('SyntaxError');
    await execute(page, 'source');
    await expect(page.locator('#editor')).toHaveValue(/lambda/);
    await page.fill('#editor', '1 / 0');
    await page.click('#run');
    await expect(page.locator('#output')).toContainText('ZeroDivisionError');
    await expect(page.locator('#output')).toContainText('File "main.py", line 1');
    await page.fill('#editor', 'while True: pass');
    await page.click('#run');
    await page.click('#reset');
    await expect(page.locator('#status')).toHaveText('Ready', {timeout: 15000});
});

test('native comparisons and arithmetic round-trip and unsupported blocks preserve text', async ({page}) => {
    await page.fill('#editor', 'x = (3 + 2) * 4\nif x > 10:\n    print(x - 2)');
    await execute(page, 'blocks');
    await execute(page, 'source');
    await execute(page, 'run');
    await expect(page.locator('#output')).toContainText('18');
    const text = await page.locator('#editor').inputValue();
    await page.frames()[1].evaluate(() => {
        const ide = world.children.find(child => child instanceof IDE_Morph);
        const sprite = ide.currentSprite;
        sprite.scripts.add(sprite.blockForSelector('doForever'));
    });
    await page.click('#source');
    await expect(page.locator('#output')).toContainText('Unsupported block');
    await expect(page.locator('#editor')).toHaveValue(text);
});

test('start with a native Snap! script and a reusable Control palette', async ({page}) => {
    const template = await page.frames()[1].evaluate(() => {
        const ide = world.children.find(child => child instanceof IDE_Morph);
        const sprite = ide.currentSprite;
        const hat = sprite.blockForSelector('receiveGo');
        const move = sprite.blockForSelector('forward', true);
        move.inputs()[0].setContents(35);
        hat.nextBlock(move);
        sprite.scripts.add(hat);
        const item = sprite.blockTemplates('control').find(block => block?.selector === 'pyLambda');
        return [item.isTemplate, item.isDraggable];
    });
    expect(template).toEqual([true, false]);
    await execute(page, 'source');
    await expect(page.locator('#editor')).toHaveValue(/import snap, turtle.*turtle.forward\(35\)/s);
    await execute(page, 'run');
    await expect(page.getByRole('img')).toHaveAccessibleName(/ending at 35, 0/);
});
