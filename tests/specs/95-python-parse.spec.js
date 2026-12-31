// Python -> blocks (libraries/python/parse.js, apply.js, library.js,
// py/_snapparse.py), and the two directions together.
//
// helpers/python-cases.js is the specification of the mapping: its tables
// are run forwards by 93-python-generate.spec.js and backwards here.

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, ideEval, setScripts, generated, generatedGlobal,
    prepareProject, loadRuntime, scriptsXML, applyPython, roundTrip,
    consoleText, axeViolations, answerOnStage
} = require('../helpers/python');
const cases = require('../helpers/python-cases');

const TEXTAREA = { config: { editor: 'textarea' } };
const CLOSED = { config: { view: 'none' }, closed: true };

// a script's statements as the document of a sprite
const asScript = body => '@script\ndef script_1():\n' +
    body.split('\n').map(line => '    ' + line).join('\n') + '\n';
const bodyOf = text => text.replace(/\n$/, '').split('\n').slice(2)
    .map(line => line.replace(/^ {4}/, '')).join('\n');

async function ready(page, options = CLOSED) {
    await loadPython(page, options);
    await loadRuntime(page);
}

// wait until what was typed has become blocks (or has been refused)
function settled(page) {
    return page.waitForFunction(() => {
        const status = window.CodePane.pane.statusText;
        return status !== '' && !/Editing/.test(status);
    }, null, { timeout: 15000 });
}

test.describe('python to blocks: the mapping', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
        await prepareProject(page, {
            variables: cases.VARIABLES,
            blocks: cases.CUSTOM_BLOCKS
        });
    });

    for (const group of ['STATEMENTS', 'EXPRESSIONS', 'SCRIPTS']) {
        test(`the table of ${group.toLowerCase()}, backwards`, async ({ page }) => {
            const results = [];
            for (const [name, xml] of cases[group]) {
                await setScripts(page, xml);
                results.push([name, await roundTrip(page)]);
            }
            results.forEach(([name, result]) => {
                expect(result.errors, name).toBeUndefined();
                // the blocks that the text becomes say the same text ...
                expect(result.textAfter, name).toBe(result.text);
                // ... and are the same blocks, but for the few cases where
                // the text has one spelling for two kinds of blocks
                if (!cases.NORMALIZED.includes(name)) {
                    expect(result.after, name).toEqual(result.before);
                }
            });
        });
    }

    test('what does not come back as the same blocks comes back as equivalent ones', async ({ page }) => {
        const all = cases.STATEMENTS.concat(cases.EXPRESSIONS),
            seen = {};
        for (const name of cases.NORMALIZED) {
            await setScripts(page, all.find(each => each[0] === name)[1]);
            const first = await roundTrip(page),
                second = await roundTrip(page);
            // once normalized, it stays what it is
            expect(second.after, name).toEqual(first.after);
            seen[name] = first.after.join('');
        }
        expect(seen['empty slots become the neutral value of their type'])
            .toBe('<script><block s="forward"><l>0</l></block>' +
                '<block s="bubble"><l></l></block>' +
                '<block s="doWaitUntil"><l><bool>false</bool></l></block>' +
                '<block s="doAddToList"><l></l><block s="reportNewList"><list></list></block></block></script>');
        expect(seen['true and false']).toBe('<block s="reportVariadicAnd"><list>' +
            '<l><bool>true</bool></l><l><bool>false</bool></l></list></block>');
    });

    test('Python as people write it becomes the blocks that mean it', async ({ page }) => {
        const results = [];
        for (const [name, python, xml, back] of cases.PYTHON) {
            await ideEval(page, ide => ide.currentSprite.scripts.children
                .slice().forEach(morph => morph.destroy()));
            const applied = await applyPython(page, asScript(python));
            const blocks = await scriptsXML(page);
            // what the blocks say when asked afresh
            await ideEval(page, ide => ide.currentSprite.scripts.children
                .forEach(morph => window.SnapPython.chunks.delete(morph)));
            results.push([name, applied, blocks,
                `<script>${xml}</script>`, bodyOf(await generated(page)),
                back || python]);
        }
        results.forEach(([name, applied, blocks, xml, text, back]) => {
            expect(applied, name).toEqual({ ok: true, errors: [] });
            expect(blocks, name).toEqual([xml]);
            expect(text, name).toBe(back);
        });
    });

    test('Python that has no blocks is kept, word for word, in "python" blocks', async ({ page }) => {
        const results = [];
        for (const [name, python, xml, back] of cases.RAW) {
            await ideEval(page, ide => ide.currentSprite.scripts.children
                .slice().forEach(morph => morph.destroy()));
            const applied = await applyPython(page, asScript(python));
            const blocks = await scriptsXML(page);
            await ideEval(page, ide => ide.currentSprite.scripts.children
                .forEach(morph => window.SnapPython.chunks.delete(morph)));
            results.push([name, applied, blocks,
                `<script>${xml}</script>`, bodyOf(await generated(page)),
                back || python]);
        }
        results.forEach(([name, applied, blocks, xml, text, back]) => {
            expect(applied, name).toEqual({ ok: true, errors: [] });
            expect(blocks, name).toEqual([xml]);
            expect(text, name).toBe(back);
        });
        // the project now has the library those blocks come from, and its
        // palette category
        const library = await ideEval(page, ide => ({
            blocks: ide.stage.globalBlocks.filter(definition =>
                window.SnapPython.library.isLibraryDefinition(definition))
                .map(definition => definition.blockSpec()),
            category: SpriteMorph.prototype.customCategories.has('Python'),
            inGlobal: window.SnapPython.generate(null, ide).text
        }));
        expect(library.blocks).toEqual(['python %code %group%s%s',
            'python value %code %group%s%s', 'print %mult%s', 'input %s']);
        expect(library.category).toBe(true);
        // ... which is not the user's code
        expect(library.inGlobal).not.toContain('def python');
        expect(library.inGlobal).not.toContain('def print');
    });

    test('decorated functions are scripts under their hat blocks', async ({ page }) => {
        const text = [
            '# moves when the flag is clicked',
            '@when_flag_clicked',
            'def start():',
            '    move(10)',
            '',
            '',
            '@when_key_pressed("space")',
            'def jump():',
            '    change_y(50)',
            '',
            '',
            '@when_i_receive("go")',
            'def go(data):',
            '    say(data)',
            '',
            '',
            '@when(lambda: x_position() > 100)',
            'def far():',
            '    hide()',
            ''
        ].join('\n');
        expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
        expect(await scriptsXML(page)).toEqual([
            '<script><block s="receiveGo"><comment>moves when the flag is clicked</comment></block>' +
                '<block s="forward"><l>10</l></block></script>',
            '<script><block s="receiveKey"><l><option>space</option></l><list></list></block>' +
                '<block s="changeYPosition"><l>50</l></block></script>',
            '<script><block s="receiveMessage"><l>go</l><list><l>data</l></list></block>' +
                '<block s="bubble"><block var="data"/></block></script>',
            '<script><block s="receiveCondition"><block s="reportVariadicGreaterThan"><list>' +
                '<block s="xPosition"></block><l>100</l></list></block></block>' +
                '<block s="hide"></block></script>'
        ]);
        // the functions keep the names they were given
        expect(await generated(page)).toBe(text);
        // one below the other, in the order of the text
        const tops = await ideEval(page, ide => ide.currentSprite.scripts
            .sortedElements().map(morph => morph.top()));
        expect(tops).toEqual(tops.slice().sort((a, b) => a - b));
        expect(new Set(tops).size).toBe(4);
    });

    test('statements at the top level are what the program does when it starts', async ({ page }) => {
        const text = [
            'import random',
            '',
            'score = 0',
            'move(random.randint(1, 6))',
            '',
            '',
            '@when_key_pressed("space")',
            'def on_space():',
            '    say(score)',
            '',
            '',
            'say("ready")',
            ''
        ].join('\n');
        expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
        const blocks = await scriptsXML(page);
        // one green flag script holds them all, Python-only code in place
        expect(blocks).toEqual([
            '<script><block s="receiveGo"></block>' + cases.PY('import random') +
                '<block s="doSetVar"><l>score</l><l>0</l></block>' +
                '<block s="forward">' + cases.PYV('random.randint(1, 6)') + '</block>' +
                '<block s="bubble"><l>ready</l></block></script>',
            '<script><block s="receiveKey"><l><option>space</option></l><list></list></block>' +
                '<block s="bubble"><block var="score"/></block></script>'
        ]);
        // it is written back as statements, not as a function - where
        // they stood, around the function that was between them
        expect(await generated(page)).toBe(text);
        // ... also when the blocks have changed since: then they stand
        // together, where the last of them were
        await ideEval(page, ide => {
            const hat = ide.currentSprite.scripts.sortedElements()[0];
            hat.nextBlock().nextBlock().inputs()[1].setContents(7);
        });
        expect(await generated(page)).toBe('@when_key_pressed("space")\ndef on_space():\n' +
            '    say(score)\n\n\nimport random\nscore = 7\n' +
            'move(random.randint(1, 6))\nsay("ready")\n');
        // while a green flag script made of blocks is a function
        await setScripts(page, cases.B('receiveGo') + cases.B('show'));
        expect(await generated(page)).toBe('@when_flag_clicked\ndef on_flag():\n    show()\n');
    });

    test('variables: assigning makes them, where Python would', async ({ page }) => {
        const text = [
            'total = 0',
            '',
            '',
            '@when_flag_clicked',
            'def count():',
            '    global total, best',
            '    step = 2',
            '    total += step',
            '    best = total',
            '    my.energy = 5',
            '    say(unknown_thing)',
            ''
        ].join('\n');
        expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
        const state = await ideEval(page, ide => ({
            globals: Object.keys(ide.globalVariables.vars).filter(name =>
                !ide.globalVariables.vars[name].isHidden),
            sprite: Object.keys(ide.currentSprite.variables.vars)
        }));
        // module level and "global": global variables
        expect(state.globals).toEqual(expect.arrayContaining(['total', 'best']));
        // a name that is only read is no variable: it is Python's business
        expect(state.globals).not.toContain('unknown_thing');
        expect(state.globals).not.toContain('step');
        expect(state.sprite).toContain('energy');
        const blocks = await scriptsXML(page);
        expect(blocks[1]).toBe('<script><block s="receiveGo"></block>' +
            // assigned in the function: a script variable
            '<block s="doDeclareVariables"><list><l>step</l></list></block>' +
            '<block s="doSetVar"><l>step</l><l>2</l></block>' +
            '<block s="doChangeVar"><l>total</l><block var="step"/></block>' +
            '<block s="doSetVar"><l>best</l><block var="total"/></block>' +
            '<block s="doSetVar"><l>energy</l><l>5</l></block>' +
            '<block s="bubble">' + cases.PYV('unknown_thing') + '</block></script>');
        // the new global variables are in the Global document
        const global = await generatedGlobal(page);
        expect(global).toContain('total = 0\n');
        expect(global).toContain('best = 0\n');
    });

    test('names with spaces are found again', async ({ page }) => {
        // "my list" is a global, "b c" a script variable of this script
        await setScripts(page, cases.B('doDeclareVariables', cases.LIST(cases.L('b c'))) +
            cases.B('doSetVar', cases.L('b c'), cases.V('my list')));
        const text = await generated(page);
        expect(text).toContain('b_c = my_list');
        // edit the text: the names are still the Snap! names
        expect(await applyPython(page, text.replace('b_c = my_list',
            'b_c = my_list\n    say(b_c)'))).toEqual({ ok: true, errors: [] });
        expect(await scriptsXML(page)).toEqual(['<script>' +
            '<block s="doDeclareVariables"><list><l>b c</l></list></block>' +
            '<block s="doSetVar"><l>b c</l><block var="my list"/></block>' +
            '<block s="bubble"><block var="b c"/></block></script>']);
    });

    test('comments stay with their blocks; loose ones become notes', async ({ page }) => {
        const text = [
            '# about this script',
            '@when_flag_clicked',
            'def on_flag():',
            '    # first, move',
            '    # (a little)',
            '    move(10)',
            '    turn_right(15)  # then turn',
            '',
            '',
            '# a note to self',
            '# in two lines',
            '',
            '',
            '@when_key_pressed("a")',
            'def on_a():',
            '    show()',
            ''
        ].join('\n');
        expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
        expect(await scriptsXML(page)).toEqual([
            '<script><block s="receiveGo"><comment>about this script</comment></block>' +
                '<block s="forward"><l>10</l><comment>first, move&#xD;(a little)</comment></block>' +
                '<block s="turn"><l>15</l><comment>then turn</comment></block></script>',
            'NOTE: a note to self\nin two lines',
            '<script><block s="receiveKey"><l><option>a</option></l><list></list></block>' +
                '<block s="show"></block></script>'
        ]);
        // as long as the blocks are not touched the text is the user's own
        expect(await generated(page)).toBe(text);
        // the blocks alone say it in the generator's words
        await ideEval(page, ide => ide.currentSprite.scripts.children
            .forEach(morph => window.SnapPython.chunks.delete(morph)));
        expect(await generated(page)).toBe(text.replace(
            '    turn_right(15)  # then turn', '    # then turn\n    turn_right(15)'));
    });

    test('a whole Python program goes through the blocks and comes back byte for byte', async ({ page }) => {
        const text = [
            '"""A program that is mostly not blocks."""',
            'import math',
            'from dataclasses import dataclass, field',
            'from functools import lru_cache',
            '',
            'GRID = [[0] * 3 for _ in range(3)]',
            '',
            '',
            '@dataclass(order=True)',
            'class Player:',
            '    name: str',
            '    points: int = 0',
            '    tags: list = field(default_factory=list)',
            '',
            '    @property',
            '    def label(self) -> str:',
            '        return f"{self.name}: {self.points:>4}"',
            '',
            '    @staticmethod',
            '    def anonymous():',
            '        return Player("?")',
            '',
            '',
            '@lru_cache(maxsize=None)',
            'def fib(n):',
            '    return n if n < 2 else fib(n - 1) + fib(n - 2)',
            '',
            '',
            'def area(radius: float):',
            '    return math.pi * radius ** 2',
            '',
            '',
            'async def later():',
            '    await something()',
            '',
            '',
            'players = sorted([Player("b", 2), Player("a", 5)], key=lambda p: -p.points)',
            'with open("scores.txt", "w") as out:',
            '    for player in players:',
            '        print(player.label, file=out)',
            'try:',
            '    best, *rest = players',
            'except ValueError:',
            '    best = Player.anonymous()',
            'finally:',
            '    del GRID[0]',
            'squares = {n: n * n for n in range(5) if n % 2}',
            'match best.points:',
            '    case 5:',
            '        say("five")',
            '    case _:',
            '        say("other")',
            '',
            '',
            '@when_key_pressed("space")',
            'def on_space():',
            '    global best',
            '    while True:',
            '        if (n := fib(10)) > 50:',
            '            break',
            '        continue',
            '    say(area(2) if best else None)',
            ''
        ].join('\n');
        expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
        // as long as the blocks are not edited, the text is what was typed
        expect(await generated(page)).toBe(text);
        const state = await ideEval(page, ide => ({
            scripts: ide.currentSprite.scripts.sortedElements().map(morph =>
                morph.selector),
            blocks: ide.currentSprite.customBlocks.map(definition =>
                definition.spec),
            raw: ide.currentSprite.scripts.allChildren().filter(morph =>
                morph.isCustomBlock && morph.blockSpec.indexOf('python') === 0)
                .length
        }));
        // the program is a green flag script and a key script ...
        expect(state.scripts).toEqual(['receiveGo', 'receiveKey']);
        // ... the one function that can be a custom block is one ...
        expect(state.blocks).toEqual(['area %\'radius\'']);
        // ... and the rest is Python, kept in blocks
        expect(state.raw).toBeGreaterThan(10);
        // forget what was typed: the blocks alone give the same program
        // again (laid out the generator's way), and that text is stable
        await ideEval(page, ide => {
            ide.currentSprite.scripts.children.forEach(morph =>
                window.SnapPython.chunks.delete(morph));
            ide.currentSprite.customBlocks.forEach(definition =>
                window.SnapPython.chunks.delete(definition));
        });
        const fromBlocks = await generated(page);
        for (const piece of ['@dataclass(order=True)\nclass Player:\n    name: str\n',
            '    @staticmethod\n    def anonymous():\n        return Player("?")\n',
            '@lru_cache(maxsize=None)\ndef fib(n):\n    return n if n < 2 else fib(n - 1) + fib(n - 2)\n',
            'async def later():\n    await something()\n',
            'match best.points:\n    case 5:\n        say("five")\n    case _:\n        say("other")\n',
            '    while True:\n        if (n := fib(10)) > 50:\n            break\n        continue\n',
            'squares = {n: n * n for n in range(5) if n % 2}\n']) {
            expect(fromBlocks).toContain(piece);
        }
        expect(await applyPython(page, fromBlocks)).toEqual({ ok: true, errors: [] });
        await ideEval(page, ide => {
            ide.currentSprite.scripts.children.forEach(morph =>
                window.SnapPython.chunks.delete(morph));
            ide.currentSprite.customBlocks.forEach(definition =>
                window.SnapPython.chunks.delete(definition));
        });
        expect(await generated(page)).toBe(fromBlocks);
    });

    test('a syntax error is CPython\'s, with its place; the blocks are left alone', async ({ page }) => {
        await setScripts(page, cases.B('receiveGo') + cases.B('show'));
        const before = await scriptsXML(page);
        for (const [text, line, message] of [
            ['@when_flag_clicked\ndef on_flag():\n    move(10\n', 3, 'SyntaxError: \'(\' was never closed'],
            ['def f():\nmove(10)\n', 2, 'IndentationError: expected an indented block after function definition on line 1'],
            ['x = = 3\n', 1, 'SyntaxError: invalid syntax'],
            ['for i in range(3)\n    move(i)\n', 1, 'SyntaxError: expected \':\''],
            ['say("hi)\n', 1, 'SyntaxError: unterminated string literal (detected at line 1)'],
            ['return 5\n', 1, 'SyntaxError: \'return\' outside function']
        ]) {
            const result = await page.evaluate(source =>
                window.SnapPython.parse(source, window.SnapPython.ide.currentSprite)
                    .then(answer => ({
                        ok: answer.ok,
                        errors: answer.errors,
                        hasApply: typeof answer.apply
                    })), text);
            if (message === 'SyntaxError: \'return\' outside function') {
                // found by the compiler, not the parser: it shows on Run
                expect(result.ok, text).toBe(true);
                continue;
            }
            expect(result.ok, text).toBe(false);
            expect(result.hasApply, text).toBe('undefined');
            expect(result.errors.length, text).toBe(1);
            expect(result.errors[0].line, text).toBe(line);
            expect(result.errors[0].message, text).toBe(message);
            expect(result.errors[0].severity).toBe('error');
        }
        expect(await scriptsXML(page)).toEqual(before);
    });
});

test.describe('python to blocks: functions are custom blocks', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
    });

    const definitions = (page, local) => ideEval(page, (ide, isLocal) =>
        (isLocal ? ide.currentSprite.customBlocks :
            ide.stage.globalBlocks.filter(definition =>
                !window.SnapPython.library.isLibraryDefinition(definition)))
            .map(definition => [
                definition.blockSpec(),
                definition.type,
                definition.isGlobal,
                definition.body ? new SnapSerializer()
                    .serialize(definition.body.expression) : ''
            ]), local);

    test('def in the Global document: a block for all sprites', async ({ page }) => {
        const text = [
            'def draw_square(size: float):',
            '    for _ in range(4):',
            '        move(size)',
            '        turn_right(90)',
            '',
            '',
            '# twice as much',
            'def double(n):',
            '    return n * 2',
            '',
            '',
            'def is_big(n) -> bool:',
            '    return n > 100',
            '',
            '',
            'def fact(n: int):',
            '    if n < 2:',
            '        return 1',
            '    return n * fact(n - 1)',
            ''
        ].join('\n');
        expect(await applyPython(page, text, 'global')).toEqual({ ok: true, errors: [] });
        const defs = await definitions(page, false);
        expect(defs.map(each => each.slice(0, 3))).toEqual([
            ['draw square %n', 'command', true],
            ['double %s', 'reporter', true],
            ['is big %s', 'predicate', true],
            ['fact %n', 'reporter', true]
        ]);
        expect(defs[0][3]).toBe('<script><block s="doRepeat"><l>4</l><script>' +
            '<block s="forward"><block var="size"/></block>' +
            '<block s="turn"><l>90</l></block></script></block></script>');
        // recursion: the block calls itself
        expect(defs[3][3]).toContain('<custom-block s="fact %n">');
        const comment = await ideEval(page, ide => ide.stage.globalBlocks
            .find(definition => definition.spec.startsWith('double'))
            .comment.text());
        expect(comment).toBe('twice as much');
        // the Global document is the same text; "int" is Snap!'s number
        expect(await generatedGlobal(page)).toBe(text);
        await ideEval(page, ide => ide.stage.globalBlocks.forEach(definition =>
            window.SnapPython.chunks.delete(definition)));
        expect(await generatedGlobal(page)).toBe(text.replace('n: int', 'n: float'));
        // the blocks are in the palette, and a sprite can use them
        expect(await applyPython(page, 'draw_square(double(25))\n'))
            .toEqual({ ok: true, errors: [] });
        expect(await scriptsXML(page)).toEqual(['<script><block s="receiveGo"></block>' +
            '<custom-block s="draw square %n"><custom-block s="double %s"><l>25</l>' +
            '</custom-block></custom-block></script>']);
        const palette = await ideEval(page, ide => {
            ide.currentSprite.blocksCache = {};
            return ide.currentSprite.freshPalette('other').contents.children
                .filter(morph => morph.isCustomBlock)
                .map(morph => morph.blockSpec);
        });
        expect(palette).toEqual(expect.arrayContaining(['draw square %n', 'double %s']));
    });

    test('def in a sprite\'s document: a block for this sprite only', async ({ page }) => {
        expect(await applyPython(page, [
            'def hop(height):',
            '    change_y(height)',
            '    change_y(-height)',
            '',
            '',
            '@when_flag_clicked',
            'def on_flag():',
            '    hop(10)',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        expect((await definitions(page, true)).map(each => each.slice(0, 3)))
            .toEqual([['hop %s', 'command', false]]);
        expect(await definitions(page, false)).toEqual([]);
        expect(await scriptsXML(page)).toEqual(['<script><block s="receiveGo"></block>' +
            '<custom-block s="hop %s" scope="local"><l>10</l></custom-block></script>']);
    });

    test('editing a function changes its block in place; every use follows', async ({ page }) => {
        await applyPython(page, 'def greet(name):\n    say(name)\n', 'global');
        await applyPython(page, '@when_flag_clicked\ndef on_flag():\n    greet("you")\n');
        const identity = () => ideEval(page, ide => {
            const definition = ide.stage.globalBlocks.find(each =>
                    each.spec.startsWith('greet')),
                use = ide.currentSprite.scripts.sortedElements()[0].nextBlock();
            window.pyTestDefinition = window.pyTestDefinition || definition;
            window.pyTestUse = window.pyTestUse || use;
            return {
                sameDefinition: window.pyTestDefinition === definition,
                sameUse: window.pyTestUse === use,
                usesIt: use.definition === definition,
                spec: definition.spec,
                label: use.blockSpec,
                inputs: use.inputs().map(input => input.evaluate())
            };
        });
        expect(await identity()).toMatchObject({ spec: 'greet %\'name\'', inputs: ['you'] });
        // a new body, a renamed and a new parameter
        expect(await applyPython(page,
            'def greet(who, times: float):\n    for _ in range(times):\n        say(who)\n',
            'global')).toEqual({ ok: true, errors: [] });
        expect(await identity()).toEqual({
            sameDefinition: true,   // the definition is still the same object
            sameUse: true,          // so is the block in the sprite's script
            usesIt: true,
            spec: 'greet %\'who\' %\'times\'',
            label: 'greet %s %n',
            inputs: ['you', 0]     // its input is still there
        });
        // deleting the function deletes the block
        expect(await applyPython(page, '', 'global')).toEqual({ ok: true, errors: [] });
        expect(await definitions(page, false)).toEqual([]);
        // the sprite's text still says greet("you"); when that text is
        // read again, it is a call of something Python has to know
        expect(await generated(page)).toContain('greet("you"');
        await applyPython(page, '@when_flag_clicked\ndef on_flag():\n    greet("you", 1)\n    show()\n');
        expect((await scriptsXML(page))[0]).toContain(cases.PY('greet("you", 1)'));
    });

    test('a function that changes from command to reporter takes its callers along', async ({ page }) => {
        await applyPython(page, [
            'def measure(n):',
            '    say(n)',
            '',
            '',
            '@when_flag_clicked',
            'def on_flag():',
            '    measure(3)',
            ''
        ].join('\n'));
        expect((await scriptsXML(page))[0]).toContain('<custom-block s="measure %s" scope="local"><l>3</l></custom-block>');
        // now it reports; the caller's text is the same, but a command
        // block cannot be a reporter: the call is rebuilt as what it now is
        expect(await applyPython(page, [
            'def measure(n):',
            '    return n * 2',
            '',
            '',
            '@when_flag_clicked',
            'def on_flag():',
            '    measure(3)',
            '    say(measure(4))',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        const state = await ideEval(page, ide => ({
            type: ide.currentSprite.customBlocks[0].type,
            kinds: ide.currentSprite.scripts.sortedElements()[0].allChildren()
                .filter(morph => morph.isCustomBlock)
                .map(morph => morph.constructor.name)
        }));
        expect(state.type).toBe('reporter');
        // (a reporter called as a statement has no block: it is Python -
        // which is handed the function it calls, as a ring)
        expect(state.kinds).toEqual(['CustomCommandBlockMorph',
            'CustomReporterBlockMorph', 'CustomReporterBlockMorph']);
        expect((await scriptsXML(page))[0]).toBe('<script><block s="receiveGo"></block>' +
            cases.PY('measure(3)', ['measure', cases.RING(
                '<custom-block s="measure %s" scope="local"><l></l></custom-block>'
            )]) + '<block s="bubble">' +
            '<custom-block s="measure %s" scope="local"><l>4</l></custom-block></block></script>');
        // and so the statement does what it says when Snap! runs it
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(() => ideEval(page, ide =>
            (ide.currentSprite.talkBubble() ?
                String(ide.currentSprite.talkBubble().contents) : null)),
        { timeout: 15000 }).toBe('8');
    });

    test('functions that cannot be blocks stay Python, and so do their calls', async ({ page }) => {
        const text = [
            'def countdown(n=3, *more, **options):',
            '    return n',
            '',
            '',
            'def squares(limit):',
            '    for i in range(limit):',
            '        yield i * i',
            '',
            '',
            'def first_big(items):',
            '    for item in items:',
            '        if item > 10:',
            '            break',
            '    try:',
            '        return item',
            '    except NameError:',
            '        return None',
            '',
            '',
            'say(countdown())',
            'say(list(squares(4)))',
            'say(first_big([5, 50]))',
            ''
        ].join('\n');
        expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
        expect(await definitions(page, true)).toEqual([]);
        const blocks = await scriptsXML(page);
        expect(blocks.length).toBe(1);
        expect(blocks[0]).toContain(cases.PY('def countdown(n=3, *more, **options):\n    return n'));
        expect(blocks[0]).toContain(cases.PY('def squares(limit):\n    for i in range(limit):\n        yield i * i'));
        expect(blocks[0]).toContain('<block s="bubble">' + cases.PYV('countdown()') + '</block>');
        expect(blocks[0]).toContain('<block s="bubble">' + cases.PYV('first_big([5, 50])') + '</block>');
        expect(blocks[0]).not.toContain('custom-block s="first big');
        // the text is unchanged
        expect(await generated(page)).toBe(text);
    });

    test('Python that has no blocks lives in the Global document as it is', async ({ page }) => {
        const text = [
            'import math',
            'from random import choice',
            '',
            'class Dog:',
            '    sound = "woof"',
            '',
            '# how many there are',
            'count = 3',
            'names = ["a", "b"]',
            '',
            '',
            'def area(r):',
            '    return math.pi * r ** 2',
            ''
        ].join('\n');
        expect(await applyPython(page, text, 'global')).toEqual({ ok: true, errors: [] });
        const state = await ideEval(page, ide => ({
            count: ide.globalVariables.vars.count.value,
            names: ide.globalVariables.vars.names.value.itemsArray(),
            stored: window.SnapPython.store.read(ide),
            hidden: ide.globalVariables.vars.__python__.isHidden
        }));
        expect(state.count).toBe(3);
        expect(state.names).toEqual(['a', 'b']);
        // it travels with the project, in a hidden variable
        expect(state.hidden).toBe(true);
        expect(state.stored).toEqual({
            // what stands together in the text stays together; `order`
            // (where it stood) and `gap` (the empty lines above it) put
            // every piece back in its place
            extras: [{
                text: 'import math\nfrom random import choice\n\n' +
                    'class Dog:\n    sound = "woof"',
                order: 0,
                gap: 0
            }],
            vars: {
                count: { note: 'how many there are', order: 70, gap: 1 },
                names: { order: 101, gap: 0 }
            }
        });
        const body = (await definitions(page, false))[0][3];
        expect(body).toContain(cases.PYV('math.pi'));
        // written back: Python first, then variables, then functions
        expect(await generatedGlobal(page)).toBe([
            'import math',
            'from random import choice',
            '',
            'class Dog:',
            '    sound = "woof"',
            '',
            '# how many there are',
            'count = 3',
            'names = ["a", "b"]',
            '',
            '',
            'def area(r):',
            '    return math.pi * r ** 2',
            ''
        ].join('\n'));
        // a variable that is no longer in the text is deleted, a value
        // that cannot be written down is left as it is
        await ideEval(page, ide => {
            ide.globalVariables.vars.names.value = ide.currentSprite;
        });
        const shown = await generatedGlobal(page);
        expect(shown).toContain('names = 0  # (value not shown)');
        expect(await applyPython(page, shown.replace('# how many there are\ncount = 3\n', ''),
            'global')).toEqual({ ok: true, errors: [] });
        const after = await ideEval(page, ide => ({
            names: Object.keys(ide.globalVariables.vars).filter(name =>
                !ide.globalVariables.vars[name].isHidden),
            isSprite: ide.globalVariables.vars.names.value === ide.currentSprite
        }));
        expect(after).toEqual({ names: ['names'], isSprite: true });
    });
});

test.describe('python to blocks: everything comes back', () => {
    test('the whole palette', async ({ page }) => {
        await ready(page);
        await ideEval(page, ide => {
            const sprite = ide.currentSprite;
            let y = 10;
            Object.keys(SpriteMorph.prototype.blocks).forEach(selector => {
                if (SpriteMorph.prototype.blocks[selector].type === 'ring') { return; }
                const block = sprite.blockForSelector(selector, true);
                block.setPosition(sprite.scripts.topLeft().add(new Point(10, y)));
                y += 60;
                sprite.scripts.add(block);
            });
        });
        const result = await roundTrip(page);
        expect(result.errors).toBeUndefined();
        expect(result.after.length).toBe(result.before.length);
        // every block comes back as a block that says the same text
        expect(result.textAfter).toBe(result.text);
        // and most as the very same block (empty slots are written as the
        // value they stand for, old selectors as their modern twins)
        const same = result.before.filter((xml, i) => xml === result.after[i]).length;
        expect(same).toBeGreaterThan(185);
        // nothing had to stay Python
        expect(result.after.join('')).not.toContain('python %code');
        expect(result.after.join('')).not.toContain('python value %code');
    });

    for (const fixture of ['Snap_v11_Map_Colors', 'manual_cover_scripts',
        'CS10_SP22_Final_Main']) {
        test(`the fixture project ${fixture}`, async ({ page }) => {
            test.setTimeout(180000);
            await loadPython(page, {
                config: { view: 'none' },
                closed: true,
                query: `#open:tests/fixtures/${fixture}.xml`
            });
            await page.waitForFunction(() => {
                const ide = world.children.find(m => m instanceof IDE_Morph);
                return ide && ide.getProjectName() !== '';
            }, null, { timeout: 90000 });
            await loadRuntime(page);
            const result = await page.evaluate(async () => {
                const ide = window.SnapPython.ide,
                    py = window.SnapPython,
                    targets = [null, ide.stage].concat(ide.sprites.asArray()),
                    out = { untouched: [], rebuilt: [], errors: [] };
                for (const target of targets) {
                    const label = target ? target.name : 'Global',
                        defs = () => (target ? target.customBlocks :
                            ide.stage.globalBlocks).slice(),
                        tops = () => (target ? target.scripts.children.slice() : []),
                        bodies = () => defs().map(each =>
                            (each.body ? each.body.expression : null)),
                        text = py.generate(target, ide).text;
                    // 1. the text of a project made of blocks, read back
                    //    in: not one block is touched
                    const before = [defs(), bodies(), tops()];
                    let result = await py.parse(text, target, ide);
                    if (!result.ok) {
                        out.errors.push(label + ': ' + result.errors[0].message);
                        continue;
                    }
                    result.apply();
                    const after = [defs(), bodies(), tops()];
                    out.untouched.push([label, before.every((list, i) =>
                        list.length === after[i].length &&
                            list.every((each, j) => each === after[i][j]))]);
                    // 2. everything built anew from the text alone says
                    //    the same text
                    result = await py.parse(text, target, ide);
                    result.apply({ rebuild: true });
                    if (target) {
                        target.scripts.children.forEach(morph =>
                            py.chunks.delete(morph));
                    }
                    defs().forEach(each => py.chunks.delete(each));
                    out.rebuilt.push([label, py.generate(target, ide).text === text]);
                }
                return out;
            });
            expect(result.errors).toEqual([]);
            expect(result.untouched.length).toBeGreaterThanOrEqual(3);
            result.untouched.forEach(([label, same]) =>
                expect(same, label + ' untouched').toBe(true));
            result.rebuilt.forEach(([label, same]) =>
                expect(same, label + ' rebuilt').toBe(true));
        });
    }
});

test.describe('python to blocks: Snap! runs the blocks that came from Python', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page, TEXTAREA);
    });

    // click the green flag and wait until the scripts have ended
    async function greenFlag(page) {
        await ideEval(page, ide => ide.runScripts());
        await page.waitForFunction(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            return ide.stage.threads.processes.length === 0;
        }, null, { timeout: 15000 });
    }

    test('classes, dictionaries, exceptions: Python code blocks are run by CPython', async ({ page }) => {
        expect(await applyPython(page, [
            'import math',
            '',
            'class Dog:',
            '    def __init__(self, name):',
            '        self.name = name',
            '',
            'rex = Dog("Rex")',
            'print(rex.name, round(math.pi, 2))',
            'names = [n.upper() for n in ["a", "b"]]',
            'ages = {"rex": 3}',
            'print(ages["rex"], names)',
            'total = 0',
            'for i in range(5):',
            '    total += i',
            'print("total", total)',
            'move(total)',
            'try:',
            '    x = 1 / 0',
            'except ZeroDivisionError as e:',
            '    print("oops:", e)',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        await greenFlag(page);
        const output = 'Rex 3.14\n3 [\'A\', \'B\']\ntotal 10\noops: division by zero\n';
        expect(await consoleText(page)).toBe(output);
        const state = () => ideEval(page, ide => ({
            x: Math.round(ide.currentSprite.xPosition()),
            total: ide.globalVariables.vars.total.value,
            names: ide.globalVariables.vars.names.value.itemsArray()
        }));
        expect(await state()).toEqual({ x: 10, total: 10, names: ['A', 'B'] });
        // the same text, run by Python itself (the Run button), does the
        // same - with variables of its own: Snap!'s are not touched
        await ideEval(page, ide => {
            ide.currentSprite.gotoXY(0, 0);
            ide.globalVariables.vars.total.value = 0;
            window.CodePane.pane.clearConsole();
        });
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
        await expect.poll(() => consoleText(page), { timeout: 15000 }).toBe(output);
        await expect.poll(state).toEqual({ x: 10, total: 0, names: ['A', 'B'] });
    });

    test('Python code in a block is handed the variables it names; what it assigns is read back', async ({ page }) => {
        expect(await applyPython(page, [
            'best = 0',
            '',
            '',
            'def longest(words):',
            '    result = ""',
            '    for word in words:',
            '        if len(str(word)) > len(str(result)):',
            '            result = word',
            '    return result',
            '',
            '',
            '@when_flag_clicked',
            'def on_flag():',
            '    global best, names',
            '    words = ["kiwi", "banana", "fig"]',
            '    counts = {}',
            '    for word in words:',
            '        counts[word] = len(word)',
            '    lengths = sorted(counts.values())',
            '    best = lengths[-1]',
            '    words.sort(key=len)',
            '    say(longest(words))',
            '    names = words',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        // a dictionary is not a list: what is done to it stays Python -
        // which gets the dictionary and the word from the script
        const script = (await scriptsXML(page))[1];
        expect(script).toContain(cases.PY('counts[word] = len(word)',
            'counts', 'word'));
        expect(script).toContain('<block s="doSetVar"><l>best</l>' +
            cases.PYV('lengths[-1]', 'lengths') + '</block>');
        expect(script).toContain(cases.PY('words.sort(key=len)', 'words'));
        await greenFlag(page);
        const state = await ideEval(page, ide => ({
            best: ide.globalVariables.vars.best.value,
            names: ide.globalVariables.vars.names.value.itemsArray(),
            said: ide.currentSprite.talkBubble() ?
                ide.currentSprite.talkBubble().contents : null
        }));
        // the dictionary lived in a script variable, sorted() was handed
        // it, and "best = ..." set Snap!'s global variable
        expect(state.best).toBe(6);
        expect(String(state.said)).toBe('banana');
        // words.sort() sorted the list it was handed: the Snap! list
        expect(state.names).toEqual(['fig', 'kiwi', 'banana']);
    });

    test('Python\'s variables and Snap!\'s are two sets', async ({ page }) => {
        expect(await applyPython(page, [
            'count = 1',
            'try:',
            '    count = count + 41',
            '    secret = 7',
            'except ValueError:',
            '    pass',
            'say(count)',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        // count is Snap!'s (a block assigns it): the code is handed it and
        // it is read back. secret is nobody's but Python's
        expect((await scriptsXML(page))[0]).toBe('<script><block s="receiveGo"></block>' +
            '<block s="doSetVar"><l>count</l><l>1</l></block>' +
            cases.PY('try:\n    count = count + 41\n    secret = 7\nexcept ValueError:\n    pass',
                'count') + cases.BACK('count') +
            '<block s="bubble"><block var="count"/></block></script>');
        await greenFlag(page);
        const both = () => page.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph),
                vars = ide.globalVariables.vars,
                python = window.SnapPython.scheduler.python,
                read = name => {
                    const state = {};
                    python.read_name(name, window.SnapPython.library.prelude(), state);
                    return state.error ? 'error' : state.value;
                };
            return {
                snap: Object.keys(vars).filter(name => !vars[name].isHidden)
                    .map(name => name + ' = ' + vars[name].value),
                python: ['count', 'secret'].map(name => name + ' = ' + read(name))
            };
        });
        // (what was typed into the slot is the number 1 for Python)
        expect(await both()).toEqual({
            snap: ['count = 42'],
            python: ['count = 42', 'secret = 7']
        });
        // a block that is handed nothing and read back by nothing changes
        // Python's variable only - and "python value" reports that one
        await setScripts(page, [
            cases.PY('count = 100') + '<block s="bubble">' +
                '<block s="reportJoinWords"><list><block var="count"/><l>/</l>' +
                cases.PYV('count') + '</list></block></block>'
        ]);
        await ideEval(page, ide => ide.stage.threads.startProcess(
            ide.currentSprite.scripts.children.find(morph =>
                morph instanceof BlockMorph),
            ide.currentSprite
        ));
        await expect.poll(() => ideEval(page, ide =>
            (ide.currentSprite.talkBubble() ?
                String(ide.currentSprite.talkBubble().contents) : null)),
        { timeout: 15000 }).toBe('42/100');
        expect(await both()).toEqual({
            snap: ['count = 42'],
            python: ['count = 100', 'secret = 7']
        });
        // in the text that block and that reporter say so
        expect(await generated(page)).toBe('@script\ndef script_1():\n' +
            '    count = 100\n    say(join(count, "/", python_value("count")))\n');
    });

    test('numbers typed into slots are numbers for Python; lists are handed over whole', async ({ page }) => {
        expect(await applyPython(page, [
            'n = 3',
            'sizes = [10, 9, 100]',
            'table = {"next": n + 1, "largest": max(sizes), "order": sorted(sizes)}',
            'say(table["next"])',
            'order = table["order"]',
            'largest = table["largest"]',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        await greenFlag(page);
        expect(await ideEval(page, ide => ({
            said: String(ide.currentSprite.talkBubble().contents),
            order: ide.globalVariables.vars.order.value.itemsArray(),
            largest: ide.globalVariables.vars.largest.value
        }))).toEqual({ said: '4', order: [9, 10, 100], largest: 100 });
    });

    test('the Python of the Global document is there for every script that Snap! runs', async ({ page }) => {
        expect(await applyPython(page, [
            'import math',
            '',
            '',
            'class Circle:',
            '    def __init__(self, r):',
            '        self.r = r',
            '',
            '',
            'def area(r):',
            '    return math.pi * Circle(r).r ** 2',
            ''
        ].join('\n'), 'global')).toEqual({ ok: true, errors: [] });
        expect(await applyPython(page, 'say(round(area(1) * 100))\n'))
            .toEqual({ ok: true, errors: [] });
        // nothing has run Python yet: the block that needs math and
        // Circle finds them, because the Global document's Python is run
        // first
        await greenFlag(page);
        expect(await ideEval(page, ide =>
            String(ide.currentSprite.talkBubble().contents))).toBe('314');
    });

    test('the imports at the top of a sprite\'s document have happened when its scripts run', async ({ page }) => {
        // In Python the top of a file has run before any function is
        // called. As blocks it is a green flag script like the others,
        // and they all start together: the script that needs a module may
        // be running before the one that imports it. (statistics takes a
        // moment to import: the first run is the one that used to fail.)
        await page.evaluate(() => {
            const handle = Process.prototype.handleError;
            window.pyTestErrors = [];
            Process.prototype.handleError = function (error, element) {
                window.pyTestErrors.push(error.message);
                return handle.call(this, error, element);
            };
        });
        expect(await applyPython(page, [
            'import json',
            'import statistics',
            '',
            '',
            '@when_flag_clicked',
            'def go():',
            '    numbers = json.loads("[1, 2, 3, 4]")',
            '    say(statistics.mean(numbers))',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        // two scripts for the one flag: the imports, and the function
        expect((await scriptsXML(page)).filter(xml =>
            xml.includes('receiveGo')).length).toBe(2);
        expect(await page.evaluate(() => window.SnapPython.library.early()))
            .toBe('["import json","import statistics"]');
        const wait = () => page.waitForFunction(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            return !ide.stage.threads.processes.some(p => p.isRunning()) &&
                !window.SnapPython.scheduler.threads.size;
        }, null, { timeout: 30000 });
        for (let run = 0; run < 2; run += 1) {
            await ideEval(page, ide => ide.runScripts());
            await wait();
            expect(await page.evaluate(() => window.pyTestErrors)).toEqual([]);
            expect(await ideEval(page, ide =>
                String(ide.currentSprite.talkBubble().contents))).toBe('2.5');
        }
    });

    test('the Python of the Global document runs once, however many scripts start together', async ({ page }) => {
        // (the class takes its time - the script that runs the document is
        // suspended in the middle of it, and the next one is about to
        // start: it waits)
        expect(await applyPython(page, [
            'import time',
            '',
            '',
            'class Slow:',
            '    time.sleep(0.1)',
            '    print("defined")',
            ''
        ].join('\n'), 'global')).toEqual({ ok: true, errors: [] });
        expect(await applyPython(page, [
            '@when_flag_clicked',
            'def one():',
            '    say(Slow.__name__)',
            '',
            '',
            '@when_flag_clicked',
            'def two():',
            '    print(Slow.__name__)',
            '',
            '',
            '@when_flag_clicked',
            'def three():',
            '    print(Slow.__name__)',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        await greenFlag(page);
        await greenFlag(page);
        expect(await consoleText(page)).toBe(
            'defined\nSlow\nSlow\nSlow\nSlow\n');
        expect(await ideEval(page, ide =>
            String(ide.currentSprite.talkBubble().contents))).toBe('Slow');
    });

    test('a script that waits for a Python block is stepped once a frame: the rest of the frame is Python\'s', async ({ page }) => {
        // Snap! fills what is left of a frame with more steps of the
        // scripts that do not animate anything ("quicksteps"). A script
        // that polls for what Python answers would be stepped thousands
        // of times - for all of the frame's 17 ms, which are the very
        // milliseconds Python needs to come up with the answer.
        await loadRuntime(page);
        expect(await applyPython(page, [
            '@when_flag_clicked',
            'def go():',
            '    total = sum(number % 7 for number in range(300000))',
            '    say(total)',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        await page.evaluate(() => {
            const runStep = Process.prototype.runStep,
                step = StageMorph.prototype.step;
            window.pyTestSteps = { scripts: 0, frames: 0 };
            Process.prototype.runStep = function () {
                window.pyTestSteps.scripts += 1;
                return runStep.apply(this, arguments);
            };
            StageMorph.prototype.step = function () {
                window.pyTestSteps.frames += 1;
                return step.apply(this, arguments);
            };
        });
        await greenFlag(page);
        expect(await ideEval(page, ide =>
            String(ide.currentSprite.talkBubble().contents))).toBe('899997');
        const steps = await page.evaluate(() => window.pyTestSteps);
        expect(steps.frames).toBeGreaterThan(0);
        // (a few steps to get there and to say it, one per frame to wait)
        expect(steps.scripts).toBeLessThan(steps.frames + 20);
    });

    test('what a Python block answers crosses as a value: an iterator is the list of what it yields', async ({ page }) => {
        // "for ... in zip(...)" is a "for each" block, and that wants a
        // list. The iterator is used up in the block's own thread: a
        // generator that waits works, too.
        expect(await applyPython(page, [
            'def countdown(start):',
            '    while start:',
            '        wait(0.05)',
            '        yield start',
            '        start -= 1',
            ''
        ].join('\n'), 'global')).toEqual({ ok: true, errors: [] });
        expect(await applyPython(page, [
            '@when_flag_clicked',
            'def go():',
            '    ages = {"rex": 3, "ada": 5}',
            '    for pair in ages.items():',
            '        print(pair)',
            '    for pair in zip("ab", [1, 2]):',
            '        print(pair)',
            '    for number in countdown(3):',
            '        print(number)',
            '    numbers = enumerate("xy")',
            '    print(numbers)',
            ''
        ].join('\n'))).toEqual({ ok: true, errors: [] });
        expect((await scriptsXML(page)).join('')).toContain('doForEach');
        const errors = [];
        await page.exposeFunction('pyTestError', message => errors.push(message));
        await page.evaluate(() => {
            const handle = Process.prototype.handleError;
            Process.prototype.handleError = function (error, element) {
                window.pyTestError(error.message);
                return handle.call(this, error, element);
            };
        });
        await greenFlag(page);
        expect(errors).toEqual([]);
        expect(await consoleText(page)).toBe([
            "['rex', 3]",
            "['ada', 5]",
            "['a', 1]",
            "['b', 2]",
            '3',
            '2',
            '1',
            "[[0, 'x'], [1, 'y']]",
            ''
        ].join('\n'));
    });

    test('an error in Python code is shown by the block, in Python\'s words', async ({ page }) => {
        // (Snap! shows errors in a bubble at the block, as a picture:
        // listen in on what it is about to show)
        await page.evaluate(() => {
            const handle = Process.prototype.handleError;
            window.pyTestErrors = [];
            Process.prototype.handleError = function (error, element) {
                window.pyTestErrors.push(error.message);
                return handle.call(this, error, element);
            };
        });
        const shown = async text => {
            await page.evaluate(() => { window.pyTestErrors = []; });
            expect(await applyPython(page, text)).toEqual({ ok: true, errors: [] });
            await ideEval(page, ide => ide.runScripts());
            await page.waitForFunction(() => window.pyTestErrors.length > 0,
                null, { timeout: 15000 });
            const hasBubble = await page.evaluate(() => {
                let found = false;
                world.forAllChildren(morph => {
                    found = found || morph instanceof SpeechBubbleMorph;
                });
                return found;
            });
            expect(hasBubble).toBe(true);
            return page.evaluate(() => window.pyTestErrors);
        };
        expect(await shown('value = {}["missing"]\n'))
            .toEqual(['KeyError: \'missing\'']);
        // several lines of code in one block: which one it was
        expect(await shown('try:\n    pass\nfinally:\n    int("x")\n'))
            .toEqual(['ValueError: invalid literal for int() with base 10: \'x\' (line 4)']);
        // nothing after the error has run
        expect(await shown('say(undefined_thing)\nmove(100)\n'))
            .toEqual(['NameError: name \'undefined_thing\' is not defined']);
        expect(await ideEval(page, ide => ide.currentSprite.xPosition())).toBe(0);
        // a name that Snap! has and Python does not - code that was handed
        // nothing: the error says what the matter is
        expect(await shown('score = 5\nsay(python_value("score + 1"))\n'))
            .toEqual(['NameError: name \'score\' is not defined - Snap! has a ' +
                'variable score, Python does not: each keeps its own. Hand it ' +
                'over (with score = ...), or pass it to the function']);
    });

    test('print writes to the console; input asks on the stage, as the ask block it is', async ({ page }) => {
        await applyPython(page, 'name = input("Who are you?")\nprint("Hello,", name)\nprint([1, "two"], True)\n');
        // the text became the ask block and a set to its answer
        expect((await scriptsXML(page)).join('')).toContain(
            '<block s="doAsk"><l>Who are you?</l></block>' +
            '<block s="doSetVar"><l>name</l><block s="getLastAnswer"></block></block>');
        await ideEval(page, ide => ide.runScripts());
        const asked = await answerOnStage(page, 'Ada', 'Who are you?');
        expect(asked).toMatchObject({ bubble: 'Who are you?', name: 'Who are you?' });
        // question and answer are in the console, then what print writes
        await expect.poll(() => consoleText(page), { timeout: 15000 })
            .toBe('Who are you? Ada\nHello, Ada\n[1, \'two\'] True\n');
    });
});

test.describe('python to blocks: the live view', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page, TEXTAREA);
    });

    const editor = page => page.locator('#cp-textarea');
    const status = page => page.locator('#cp-status');

    test('the documents can be edited', async ({ page }) => {
        await expect(editor(page)).not.toHaveAttribute('readonly', /.*/);
        for (const tab of ['Global', 'Stage', 'Sprite']) {
            await press(page.getByRole('tab', { name: tab }));
            await expect(editor(page)).toBeEditable();
        }
    });

    test('typing Python makes blocks', async ({ page }) => {
        await editor(page).click();
        await page.keyboard.type('@when_flag_clicked\ndef on_flag():\nmove(10)\nsay("hi")\n');
        await settled(page);
        await expect(status(page)).toHaveText('Blocks are up to date');
        expect(await scriptsXML(page)).toEqual(['<script><block s="receiveGo"></block>' +
            '<block s="forward"><l>10</l></block>' +
            '<block s="bubble"><l>hi</l></block></script>']);
        // the project knows it has changed
        expect(await ideEval(page, ide => ide.scene.hasUnsavedEdits)).toBe(true);
    });

    test('while the code is not valid the blocks wait, and the error is marked', async ({ page }) => {
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(10)\n');
        await settled(page);
        const before = await scriptsXML(page);
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(10\n');
        await settled(page);
        await expect(status(page)).toHaveText('SyntaxError: \'(\' was never closed');
        expect(await scriptsXML(page)).toEqual(before);
        const marked = await page.evaluate(() => {
            const doc = window.CodePane.pane.document(window.CodePane.pane.activeId);
            return doc.markers.map(marker => [marker.line, marker.message]);
        });
        expect(marked).toEqual([[3, 'SyntaxError: \'(\' was never closed']]);
        // the text is not replaced by what the blocks say
        await ideEval(page, ide => ide.recordUnsavedChanges);
        await expect(editor(page)).toHaveValue(/move\(10\n$/);
        // the pane with an error in it is still accessible
        expect(await axeViolations(page)).toEqual([]);
        // fixing it
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(20)\n');
        await settled(page);
        await expect(status(page)).toHaveText('Blocks are up to date');
        expect((await scriptsXML(page))[0]).toContain('<l>20</l>');
        expect(await page.evaluate(() => window.CodePane.pane
            .document(window.CodePane.pane.activeId).markers.length)).toBe(0);
    });

    test('editing one function leaves the other scripts alone: same blocks, same places, still running', async ({ page }) => {
        await editor(page).fill([
            '@when_flag_clicked',
            'def spin():',
            '    while True:',
            '        turn_right(1)',
            '',
            '',
            '@when_key_pressed("space")',
            'def jump():',
            '    change_y(10)',
            ''
        ].join('\n'));
        await settled(page);
        // drag the first script somewhere else, and start it
        const before = await ideEval(page, ide => {
            const scripts = ide.currentSprite.scripts,
                spin = scripts.sortedElements()[0],
                jump = scripts.sortedElements()[1];
            spin.setPosition(scripts.topLeft().add(new Point(180, 30)));
            jump.setPosition(scripts.topLeft().add(new Point(20, 200)));
            ide.runScripts();
            window.pyTestSpin = spin;
            window.pyTestJump = jump;
            return ide.stage.threads.processes.length;
        });
        expect(before).toBe(1);
        // type into the other function
        await editor(page).click();
        await page.keyboard.press('Control+End');
        await page.keyboard.type('    change_y(-10)\n');
        await settled(page);
        await expect(status(page)).toHaveText('Blocks are up to date');
        const after = await ideEval(page, ide => {
            const scripts = ide.currentSprite.scripts,
                all = scripts.children.filter(morph => morph instanceof BlockMorph),
                spin = all.find(morph => morph.selector === 'receiveGo'),
                jump = all.find(morph => morph.selector === 'receiveKey'),
                position = morph => [morph.left() - scripts.left(),
                    morph.top() - scripts.top()];
            return {
                count: all.length,
                spinIsSame: spin === window.pyTestSpin,
                jumpIsSame: jump === window.pyTestJump,
                spinAt: position(spin),
                jumpAt: position(jump),
                running: ide.stage.threads.processes.filter(process =>
                    process.topBlock === spin && !process.isDead).length,
                jumpBlocks: jump.allChildren().filter(morph =>
                    morph instanceof CommandBlockMorph).length
            };
        });
        expect(after).toEqual({
            count: 2,
            spinIsSame: true,      // untouched: the very same morphs
            jumpIsSame: false,     // rebuilt from its new text ...
            spinAt: [180, 30],
            jumpAt: [20, 200],     // ... where it was
            running: 1,            // and the other script never stopped
            jumpBlocks: 3
        });
        await ideEval(page, ide => ide.stopAllScripts());
    });

    test('editing a block rewrites that function only; the rest of the text stays as it was typed', async ({ page }) => {
        const typed = [
            '@when_flag_clicked',
            'def first():',
            '    move( 10 )',
            '',
            '@when_key_pressed( "space" )',
            'def second():',
            '    turn_right(  15  )   # my way of writing it',
            ''
        ].join('\n');
        await editor(page).fill(typed);
        await settled(page);
        // the text is not tidied up behind the user's back
        await expect(editor(page)).toHaveValue(typed);
        // change the first script's block
        await ideEval(page, ide => {
            const move = ide.currentSprite.scripts.sortedElements()[0].nextBlock();
            move.inputs()[0].setContents(25);
            ide.recordUnsavedChanges();
        });
        await expect(editor(page)).toHaveValue([
            '@when_flag_clicked',
            'def first():',          // the name it was given stays
            '    move(25)',
            '',                      // and so does the one empty line
            '@when_key_pressed( "space" )',
            'def second():',
            '    turn_right(  15  )   # my way of writing it',
            ''
        ].join('\n'));
        await expect(status(page)).not.toHaveText(/Editing/);
    });

    test('a new block in Snap! appears in the text; text for it is typed after it', async ({ page }) => {
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    show()\n');
        await settled(page);
        // drop a script into the scripting area
        await ideEval(page, ide => {
            const sprite = ide.currentSprite,
                hat = sprite.blockForSelector('receiveKey', true),
                block = sprite.blockForSelector('hide', true);
            hat.nextBlock(block);
            hat.setPosition(sprite.scripts.topLeft().add(new Point(20, 300)));
            sprite.scripts.add(hat);
            ide.recordUnsavedChanges();
        });
        await expect(editor(page)).toHaveValue('@when_flag_clicked\ndef on_flag():\n    show()\n\n\n' +
            '@when_key_pressed("space")\ndef on_key_space():\n    hide()\n');
        // and type a third function between the two
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    show()\n\n\n' +
            '@when_i_am("clicked")\ndef poke():\n    say("ouch")\n\n\n' +
            '@when_key_pressed("space")\ndef on_key_space():\n    hide()\n');
        await settled(page);
        const order = await ideEval(page, ide => ide.currentSprite.scripts
            .sortedElements().map(morph => morph.selector));
        // it sits between them in the scripting area, too
        expect(order).toEqual(['receiveGo', 'receiveInteraction', 'receiveKey']);
        const tops = await ideEval(page, ide => ide.currentSprite.scripts
            .sortedElements().map(morph => [morph.top(), morph.bottom()]));
        expect(tops[0][1]).toBeLessThan(tops[1][0]);
        expect(tops[1][1]).toBeLessThan(tops[2][0]);
    });

    test('what is typed for one document shows in the others', async ({ page }) => {
        await editor(page).fill('lives = 3\n\n\ndef lose():\n    global lives\n    lives -= 1\n');
        await settled(page);
        await press(page.getByRole('tab', { name: 'Global' }));
        await expect(editor(page)).toHaveValue('lives = 0\n');
        // a function for everyone, typed into Global
        await editor(page).fill('lives = 5\n\n\ndef reset():\n    global lives\n    lives = 5\n');
        await settled(page);
        await expect(status(page)).toHaveText('Blocks are up to date');
        expect(await ideEval(page, ide => ide.globalVariables.vars.lives.value)).toBe(5);
        await press(page.getByRole('tab', { name: 'Sprite', exact: true }));
        await editor(page).fill('lives = 3\n\n\ndef lose():\n    global lives\n    lives -= 1\n    reset()\n');
        await settled(page);
        const body = await ideEval(page, ide => new SnapSerializer().serialize(
            ide.currentSprite.customBlocks[0].body.expression));
        expect(body).toContain('<custom-block s="reset"></custom-block>');
    });

    test('the cursor in typed text outlines the block it made', async ({ page }) => {
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(10)\n    say(x_position() + 1)\n');
        await settled(page);
        const outlined = async offset => {
            await page.evaluate(at => {
                const editor = window.CodePane.pane.editor,
                    pos = window.CodePane.editor.offsetToPosition(
                        editor.getValue(), at);
                editor.focus();
                editor.setCursor(pos.line, pos.column);
            }, offset);
            return page.waitForFunction(() => {
                const ide = world.children.find(m => m instanceof IDE_Morph);
                const found = [];
                ide.currentSprite.scripts.forAllChildren(morph => {
                    if (morph instanceof BlockMorph && morph.getHighlight &&
                            morph.getHighlight() &&
                            morph.getHighlight().isCodePaneOutline) {
                        found.push(morph.selector);
                    }
                });
                return found.length ? found : null;
            }, null, { timeout: 5000 }).then(handle => handle.jsonValue());
        };
        const text = '@when_flag_clicked\ndef on_flag():\n    move(10)\n    say(x_position() + 1)\n';
        expect(await outlined(text.indexOf('move') + 1)).toEqual(['forward']);
        expect(await outlined(text.indexOf('x_position') + 2)).toEqual(['xPosition']);
        expect(await outlined(text.indexOf(' + ') + 1)).toEqual(['reportVariadicSum']);
    });
});

test.describe('python to blocks: with the Monaco editor', () => {
    test('typing makes blocks; an error is a marker in the editor', async ({ page }) => {
        await ready(page, {});
        await page.locator('#codepane .cp-editor-host').click();
        await page.keyboard.type('@when_flag_clicked\ndef on_flag():\n    move(10)\n');
        await settled(page);
        await expect(page.locator('#cp-status')).toHaveText('Blocks are up to date');
        expect(await scriptsXML(page)).toEqual(['<script><block s="receiveGo"></block>' +
            '<block s="forward"><l>10</l></block></script>']);
        await page.keyboard.type('say("oops\n');
        await settled(page);
        await expect(page.locator('#cp-status')).toHaveText(/SyntaxError: unterminated string literal/);
        const markers = await page.evaluate(() =>
            window.monaco.editor.getModelMarkers({}).map(marker =>
                [marker.startLineNumber, marker.message]));
        expect(markers.length).toBe(1);
        expect(markers[0][0]).toBe(4);
        expect(markers[0][1]).toContain('unterminated string literal');
        expect(await axeViolations(page)).toEqual([]);
    });
});
