// Blocks -> Python (libraries/python/blockmap.js, generate.js,
// highlight.js).
//
// The case table in helpers/python-cases.js is the specification of the
// mapping; it is shared with the parser tests, which run it backwards.

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, ideEval, setScripts, generated, generatedGlobal,
    prepareProject, pythonSyntaxErrors, functionBody
} = require('../helpers/python');
const cases = require('../helpers/python-cases');

const TEXTAREA = { config: { editor: 'textarea' } };

test.describe('blocks to python: the block map', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, { config: { view: 'none' }, closed: true });
    });

    test('every primitive block has a Python name that is an identifier', async ({ page }) => {
        const bad = await page.evaluate(() => {
            const map = window.SnapPython.blockmap;
            return Object.keys(SpriteMorph.prototype.blocks)
                .map(selector => [selector, map.pyName(selector)])
                .filter(([, name]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
                    map.keywords.has(name));
        });
        expect(bad).toEqual([]);
    });

    test('no two blocks claim the same call', async ({ page }) => {
        // same name, overlapping number of arguments, both commands or both
        // reporters: the parser could not tell them apart
        expect(await page.evaluate(() =>
            window.SnapPython.blockmap.ambiguities())).toEqual([]);
    });

    test('a call is found again by its name and number of arguments', async ({ page }) => {
        const found = await page.evaluate(() => {
            const map = window.SnapPython.blockmap;
            return [
                map.selectorFor('move', 1, true),
                map.selectorFor('go_to', 1, true),
                map.selectorFor('go_to', 2, true),
                map.selectorFor('say', 1, true),
                map.selectorFor('say', 2, true),
                map.selectorFor('broadcast', 1, true),
                map.selectorFor('broadcast', 3, true),
                map.selectorFor('extension', 2, true),
                map.selectorFor('extension', 2, false),
                map.selectorFor('answer', 0, false),
                map.selectorFor('timer', 0, false),
                map.selectorFor('no_such_function', 0, false),
                map.selectorFor('move', 3, true)
            ];
        });
        expect(found).toEqual([
            'forward', 'doGotoObject', 'gotoXY', 'bubble', 'doSayFor',
            'doBroadcast', 'doBroadcast', 'doApplyExtension',
            'reportApplyExtension', 'getLastAnswer', 'getTimer', null, null
        ]);
    });

    test('Snap! names become identifiers, and come back', async ({ page }) => {
        const result = await page.evaluate(() => {
            const map = window.SnapPython.blockmap;
            return {
                ids: ['my score', 'x-vel', '2nd place', 'größe', 'class', 'list',
                    'timer', 'a  b', '$%&', 'Ünïcödé name'].map(name =>
                    map.identifier(name)),
                unique: Array.from(map.uniqueIdentifiers(
                    ['my score', 'my-score', 'my_score']).values()),
                back: [
                    map.snapName('my_score', ['my score', 'other']),
                    map.snapName('timer_', ['timer']),
                    map.snapName('class_', []),
                    map.snapName('brand_new', ['my score'])
                ]
            };
        });
        expect(result.ids).toEqual(['my_score', 'x_vel', '_2nd_place', 'größe',
            'class_', 'list_', 'timer_', 'a_b', '__', 'Ünïcödé_name']);
        expect(result.unique).toEqual(['my_score', 'my_score_2', 'my_score_3']);
        expect(result.back).toEqual(['my score', 'timer', 'class', 'brand_new']);
    });

    test('slots know their kind', async ({ page }) => {
        const kinds = await page.evaluate(() => {
            const map = window.SnapPython.blockmap;
            const of = selector => map.slotsOf(selector).map(slot => slot.kind);
            return {
                forward: of('forward'),
                doFaceTowards: of('doFaceTowards'),
                doSayFor: of('doSayFor'),
                doIf: of('doIf'),
                doFor: of('doFor'),
                reportMap: of('reportMap'),
                setColor: of('setColor'),
                doSetVar: of('doSetVar'),
                reportJoinWords: of('reportJoinWords'),
                doReplaceInList: of('doReplaceInList')
            };
        });
        expect(kinds).toEqual({
            forward: ['number'],
            doFaceTowards: ['option'],
            doSayFor: ['any', 'number'],
            doIf: ['boolean', 'cslot', 'multi'],
            doFor: ['upvar', 'number', 'number', 'cslot'],
            reportMap: ['ring', 'list'],
            setColor: ['color'],
            doSetVar: ['variable', 'any'],
            reportJoinWords: ['multi'],
            doReplaceInList: ['any', 'list', 'any']
        });
    });
});

test.describe('blocks to python: the mapping', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, { config: { view: 'none' }, closed: true });
        await prepareProject(page, {
            variables: cases.VARIABLES,
            blocks: cases.CUSTOM_BLOCKS
        });
    });

    test('statements', async ({ page }) => {
        const results = [];
        for (const [name, xml, python] of cases.STATEMENTS) {
            await setScripts(page, xml);
            results.push([name, functionBody(await generated(page)), python]);
        }
        results.forEach(([name, actual, expected]) =>
            expect(actual, name).toBe(expected));
    });

    test('expressions', async ({ page }) => {
        const results = [];
        for (const [name, xml, python] of cases.EXPRESSIONS) {
            await setScripts(page, xml); // a lone reporter: "return <expr>"
            results.push([name, functionBody(await generated(page)),
                'return ' + python]);
        }
        results.forEach(([name, actual, expected]) =>
            expect(actual, name).toBe(expected));
    });

    test('scripts and their hat blocks', async ({ page }) => {
        const results = [];
        for (const [name, xml, python] of cases.SCRIPTS) {
            await setScripts(page, xml);
            results.push([name, await generated(page), python]);
        }
        results.forEach(([name, actual, expected]) =>
            expect(actual, name).toBe(expected));
    });

    test('several scripts are separate functions with distinct names', async ({ page }) => {
        const { B, L, O, LIST } = cases;
        await setScripts(page, [
            B('receiveGo') + B('forward', L(10)),
            B('receiveGo') + B('turn', L(15)),
            B('forward', L(1)),
            B('receiveKey', O('space'), LIST()) + B('show'),
            B('turn', L(2))
        ]);
        expect(await generated(page)).toBe([
            '@when_flag_clicked\ndef on_flag():\n    move(10)\n',
            '@when_flag_clicked\ndef on_flag_2():\n    turn_right(15)\n',
            '@script\ndef script_1():\n    move(1)\n',
            '@when_key_pressed("space")\ndef on_key_space():\n    show()\n',
            '@script\ndef script_2():\n    turn_right(2)\n'
        ].join('\n\n'));
    });

    test('custom block definitions and global variables are the Global document', async ({ page }) => {
        await ideEval(page, ide => {
            ide.globalVariables.setVar('score', 7);
            ide.globalVariables.setVar('names', new List(['Ada', 'Grace']));
        });
        const text = await generatedGlobal(page);
        expect(text).toBe(
            'score = 7\nnames = ["Ada", "Grace"]\nmy_list = 0\nf = 0\ntimer_ = 0\n\n\n' +
            cases.CUSTOM_BLOCKS_PYTHON);
        // hidden variables (the extension's own) are not shown
        expect(text).not.toContain('__module__');
    });

    test('a sprite\'s own custom blocks are in its document; same names are told apart', async ({ page }) => {
        await ideEval(page, ide => {
            // a sprite-local block with the same label as a global one
            const def = new CustomBlockDefinition('double %\'n\'', ide.currentSprite);
            def.type = 'reporter';
            def.category = 'operators';
            def.isGlobal = false;
            def.body = new Context(null, ide.currentSprite.blockForSelector('doReport', true));
            ide.currentSprite.customBlocks.push(def);
        });
        const text = await generated(page);
        expect(text).toBe('def Sprite_double(n):\n    return ""\n');
        // the global one keeps its plain name
        expect(await generatedGlobal(page)).toContain('def double(n: float):');
    });
});

test.describe('blocks to python: everything generates, and is Python', () => {
    test('the whole palette', async ({ page }) => {
        await loadPython(page, { config: { view: 'none' }, closed: true });
        const result = await ideEval(page, ide => {
            const sprite = ide.currentSprite,
                errors = [];
            let y = 10;
            Object.keys(SpriteMorph.prototype.blocks).forEach(selector => {
                if (SpriteMorph.prototype.blocks[selector].type === 'ring') { return; }
                const block = sprite.blockForSelector(selector, true);
                block.setPosition(sprite.scripts.topLeft().add(new Point(10, y)));
                y += 60;
                sprite.scripts.add(block);
            });
            const out = window.SnapPython.generate(sprite, ide);
            // every block has a range of text, and every range is in the text
            const unmapped = sprite.scripts.children.filter(block =>
                block instanceof BlockMorph &&
                    !out.map.some(mark => mark.block === block))
                .map(block => block.selector);
            out.map.forEach(mark => {
                if (mark.from < 0 || mark.to > out.text.length || mark.from > mark.to) {
                    errors.push('bad range ' + mark.from + '-' + mark.to);
                }
            });
            return {
                text: out.text,
                items: out.items.length,
                blocks: sprite.scripts.children.length,
                unmapped,
                errors
            };
        });
        expect(result.errors).toEqual([]);
        expect(result.unmapped).toEqual([]);
        expect(result.items).toBe(result.blocks);
        expect(await pythonSyntaxErrors(page, { 'palette.py': result.text })).toEqual([]);
    });

    for (const fixture of ['Snap_v11_Map_Colors', 'manual_cover_scripts',
        'CS10_SP22_Final_Main']) {
        test(`the fixture project ${fixture}`, async ({ page }) => {
            test.setTimeout(120000);
            await loadPython(page, {
                config: { view: 'none' },
                closed: true,
                query: `#open:tests/fixtures/${fixture}.xml`
            });
            await page.waitForFunction(() => {
                const ide = world.children.find(m => m instanceof IDE_Morph);
                return ide && ide.getProjectName() !== '';
            }, null, { timeout: 90000 });
            const sources = await ideEval(page, ide => {
                const files = {};
                [null, ide.stage].concat(ide.sprites.asArray()).forEach(target => {
                    files[(target ? target.name : 'Global') + '.py'] =
                        window.SnapPython.generate(target, ide).text;
                });
                return files;
            });
            expect(Object.keys(sources).length).toBeGreaterThanOrEqual(3);
            expect(Object.values(sources).join('').length).toBeGreaterThan(100);
            expect(await pythonSyntaxErrors(page, sources)).toEqual([]);
        });
    }
});

test.describe('blocks to python: the live view', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    const editorText = page =>
        page.evaluate(() => window.CodePane.pane.editor.getValue());

    test('the text follows the blocks: drop, edit a slot, delete', async ({ page }) => {
        expect(await editorText(page)).toBe('');
        // drop a block into the scripting area (what a drag does)
        await ideEval(page, ide => {
            const sprite = ide.currentSprite,
                block = sprite.blockForSelector('forward', true);
            block.setPosition(sprite.scripts.topLeft().add(new Point(20, 20)));
            sprite.scripts.add(block);
            sprite.recordUserEdit('scripts', 'block', 'grabbed');
        });
        await expect.poll(() => editorText(page)).toBe(
            '@script\ndef script_1():\n    move(10)\n');
        // edit its input slot
        await ideEval(page, ide => {
            const block = ide.currentSprite.scripts.children[0];
            block.inputs()[0].setContents(25);
            ide.currentSprite.recordUserEdit('scripts', 'slot', 'edited');
        });
        await expect.poll(() => editorText(page)).toContain('move(25)');
        // put a hat on it
        await ideEval(page, ide => {
            const sprite = ide.currentSprite,
                block = sprite.scripts.children[0],
                hat = sprite.blockForSelector('receiveGo', true);
            hat.setPosition(block.position());
            sprite.scripts.add(hat);
            hat.nextBlock(block);
            sprite.recordUserEdit('scripts', 'block', 'snapped');
        });
        await expect.poll(() => editorText(page)).toBe(
            '@when_flag_clicked\ndef on_flag():\n    move(25)\n');
        // delete everything
        await ideEval(page, ide => {
            ide.currentSprite.scripts.children.slice().forEach(each => each.destroy());
            ide.currentSprite.recordUserEdit('scripts', 'block', 'deleted');
        });
        await expect.poll(() => editorText(page)).toBe('');
    });

    test('each document shows its own target', async ({ page }) => {
        const { B, L } = cases;
        await setScripts(page, B('forward', L(1)));
        await ideEval(page, ide => {
            ide.globalVariables.addVar('score', 3);
            ide.recordUnsavedChanges();
        });
        await expect.poll(() => editorText(page)).toContain('move(1)');
        await press(page.getByRole('tab', { name: 'Global' }));
        await expect.poll(() => editorText(page)).toBe('score = 3\n');
        await press(page.getByRole('tab', { name: 'Stage' }));
        await expect.poll(() => editorText(page)).toBe('');
    });

    test('the text is read-only for a language that cannot be turned into blocks', async ({ page }) => {
        const editor = page.getByRole('tabpanel').getByRole('textbox');
        // Python can (95-python-parse.spec.js) ...
        await expect(editor).not.toHaveAttribute('readonly', /.*/);
        await expect(editor).toHaveAccessibleName('Python code for Sprite');
        // ... a language that only generates text cannot
        await page.evaluate(() => {
            delete window.SnapPython.language.parse;
            window.CodePane.project.refresh(true);
        });
        await expect(editor).toHaveAttribute('readonly', '');
        await expect(editor).toHaveAccessibleName('Python code for Sprite, read only');
    });
});

test.describe('blocks to python: which text is which block', () => {
    const { B, L, V, LIST } = cases;

    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await setScripts(page, B('receiveGo') +
            B('doRepeat', L(4), `<script>${B('forward',
                B('reportVariadicSum', LIST(L(10), B('xPosition'))))}</script>`) +
            B('bubble', L('done')));
        await ideEval(page, ide => ide.recordUnsavedChanges());
        await expect.poll(() => page.evaluate(() =>
            window.CodePane.pane.editor.getValue())).toContain('x_position');
    });

    // the generated text:
    //   @when_flag_clicked
    //   def on_flag():
    //       for _ in range(4):
    //           move(10 + x_position())
    //       say("done")

    test('the source map gives every block its text', async ({ page }) => {
        const marks = await ideEval(page, ide => {
            const out = window.SnapPython.generate(ide.currentSprite, ide);
            const widest = new Map();
            out.map.forEach(mark => {
                const have = widest.get(mark.block);
                if (!have || mark.to - mark.from > have.to - have.from) {
                    widest.set(mark.block, mark);
                }
            });
            return Array.from(widest.entries()).map(([block, mark]) =>
                [block.selector, out.text.slice(mark.from, mark.to)]);
        });
        expect(Object.fromEntries(marks)).toEqual({
            receiveGo: '@when_flag_clicked\ndef on_flag():\n    for _ in range(4):\n' +
                '        move(10 + x_position())\n    say("done")',
            doRepeat: 'for _ in range(4):\n        move(10 + x_position())',
            forward: 'move(10 + x_position())',
            reportVariadicSum: '10 + x_position()',
            xPosition: 'x_position()',
            bubble: 'say("done")'
        });
    });

    test('moving the cursor outlines the innermost block', async ({ page }) => {
        const outlined = () => ideEval(page, ide => {
            const all = [];
            ide.currentSprite.scripts.forAllChildren(morph => {
                if (morph instanceof BlockMorph && morph.getHighlight() &&
                        morph.getHighlight().isCodePaneOutline) {
                    all.push(morph.selector);
                }
            });
            return all;
        });
        const cursorAt = text => page.evaluate(needle => {
            const editor = window.CodePane.pane.editor,
                offset = editor.getValue().indexOf(needle),
                pos = window.CodePane.editor.offsetToPosition(
                    editor.getValue(), offset + 1);
            editor.focus();
            editor.setCursor(pos.line, pos.column);
        }, text);
        expect(await outlined()).toEqual([]);
        await cursorAt('x_position');
        expect(await outlined()).toEqual(['xPosition']);
        await cursorAt('move(');
        expect(await outlined()).toEqual(['forward']);
        await cursorAt('for _ in');
        expect(await outlined()).toEqual(['doRepeat']);
        await cursorAt('say(');
        expect(await outlined()).toEqual(['bubble']);
        // another document: the outline goes away
        await press(page.getByRole('tab', { name: 'Stage' }));
        expect(await outlined()).toEqual([]);
    });

    test('an outline never replaces the glow of a running script', async ({ page }) => {
        await ideEval(page, ide => {
            const hat = ide.currentSprite.scripts.children[0];
            hat.addHighlight(); // what a running script looks like
            window.SnapPython.highlight.outline(hat);
        });
        const state = await ideEval(page, ide => {
            const hat = ide.currentSprite.scripts.children[0];
            return {
                glowing: !!hat.getHighlight(),
                ours: !!hat.getHighlight().isCodePaneOutline
            };
        });
        expect(state).toEqual({ glowing: true, ours: false });
    });

    test('pointing at a block highlights its text', async ({ page }) => {
        const selection = () => page.evaluate(() => {
            const area = document.getElementById('cp-textarea');
            return area.value.slice(area.selectionStart, area.selectionEnd);
        });
        const centerOf = selector => ideEval(page, (ide, sel) => {
            let found = null;
            ide.currentSprite.scripts.forAllChildren(morph => {
                if (morph instanceof BlockMorph && morph.selector === sel) {
                    found = morph;
                }
            });
            // a point on the block itself, left of its inputs
            return { x: found.left() + 6, y: found.top() + found.height() / 2 };
        }, selector);
        let point = await centerOf('bubble');
        await page.mouse.move(point.x, point.y);
        await page.mouse.move(point.x + 1, point.y);
        await expect.poll(selection).toBe('say("done")');
        point = await centerOf('xPosition');
        await page.mouse.move(point.x, point.y);
        await expect.poll(selection).toBe('x_position()');
    });

    test('moving Snap!\'s keyboard focus onto a block highlights its text', async ({ page }) => {
        const selection = () => page.evaluate(() => {
            const area = document.getElementById('cp-textarea');
            return area.value.slice(area.selectionStart, area.selectionEnd);
        });
        // the accessible scripting area's "current item"
        await ideEval(page, ide => {
            const hat = ide.currentSprite.scripts.children[0];
            ide.scriptsSetCurrent(hat.nextBlock());
        });
        await expect.poll(selection).toBe(
            'for _ in range(4):\n        move(10 + x_position())');
        await ideEval(page, ide => {
            const hat = ide.currentSprite.scripts.children[0];
            ide.scriptsSetCurrent(hat.nextBlock().nextBlock());
        });
        await expect.poll(selection).toBe('say("done")');
    });
});
