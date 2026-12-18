// Snap! + Python: the translators.
//
// Table-driven. One page is shared by all cases of a group (loading
// Python takes a few seconds), each case replaces the sprite's program.
//
//   Python -> blocks -> Python   must be stable: translating the generated
//                                text again changes nothing
//   blocks -> Python             for constructs that only blocks can say
//                                (empty slots, implicit ring parameters...)

const { test, expect } = require('@playwright/test');
const { loadPython, py, setText, generated, setScripts, selectors } =
    require('../helpers/python');

const HEADER = 'from snap import *\n';

// source that must come back exactly as written (after the header)
const STABLE = {
    'motion, looks and pen commands': `
forward(10)
right(15)
left(15)
setheading(90)
goto(10, -20)
change_x(5)
sety(0)
say("Hello!")
say_for("Hello!", 2)
think("Hmm...")
set_size(150)
hide()
show()
pendown()
pencolor("#00ff80")
pensize(3)
stamp()
penup()
clear()
`,
    'option slots': `
point_towards("mouse-pointer")
go_to("random position")
set_effect("ghost", 50)
change_effect("color", 25)
go_to_layer("front")
create_clone("myself")
stop("all")
`,
    'reporters in expressions': `
say(x_position() + y_position())
say(direction() * 2)
say(distance_to("mouse-pointer") / 2)
say(mouse_x() - mouse_y())
say(timer() > 10)
say(key_pressed("space") or mouse_down())
say(touching("edge") and not shown())
`,
    'arithmetic and precedence': `
a = 0
b = 0

a = 1 + 2 * 3
a = (1 + 2) * 3
a = 2 ** 3 ** 2
a = (2 ** 3) ** 2
a = 10 - (4 - 3)
a = 10 - 4 - 3
a = 10 / (2 * 5)
a = 7 % 3
a = 7 // 2
a = -b
a = -(a + b)
a = abs(b) + round(b)
a = min(a, b, 3) + max(1, 2)
`,
    'math and random': `
import math
import random

a = 0

a = math.sqrt(16)
a = math.floor(2.5) + math.ceil(2.5)
a = math.sin(math.radians(90))
a = math.degrees(math.atan(1))
a = math.log(10) + math.log10(100) + math.log2(8) + math.exp(1)
a = random.randint(1, 6)
`,
    'comparisons and booleans': `
a = 0
b = 0

a = a == b
a = a != b
a = a < b
a = a <= b
a = a > b
a = a >= b
a = 1 < a < 10
a = a and b
a = a or b and not a
a = (a or b) and a
a = not (a and b)
a = True
a = False
a = a is b
a = a is not b
a = 1 if a > b else 2
`,
    'text': `
a = 0

a = join("hello ", "world")
a = join("score: ", a, "!")
a = len("hello")
a = len(str(a))
a = "hello"[0]
a = str(a)[a - 1]
a = "a b c".split(" ")
a = "a b c".split()
a = "two\\nlines".splitlines()
a = list("abc")
a = "ABC".lower() + "abc".upper()
a = ord("a")
a = chr(65)
a = "it's"
a = 'say "hi"'
a = "tab\\there"
a = "007"
`,
    'lists': `
a = 0
i = 0
items = 0

items = []
items = [1, 2, 3]
items = ["a", [1, 2], True]
a = items[0]
a = items[i]
a = items[i + 1]
a = items[-1]
a = items[1:]
a = items[::-1]
a = [0, *items]
a = [*items, *items]
a = len(items)
a = len(items) == 0
a = 3 in items
a = 3 not in items
a = items.index(3) + 1
a = sorted(items)
a = sum(items)
a = list(range(1, 11))
a = random.choice(items)
items.append(4)
items.insert(0, "first")
items[0] = "new"
items[-1] = "last"
del items[0]
del items[i]
items.pop()
items.clear()
`,
    'control structures': `
a = 0
items = 0

for _ in range(10):
    forward(10)
for i in range(1, 11):
    forward(i)
for i in range(5):
    forward(i)
for i in range(a, a + 5):
    forward(i)
for item in items:
    say(item)
while True:
    right(1)
while a < 10:
    a += 1
while not touching("edge"):
    forward(1)
if a > 1:
    forward(1)
if a > 1:
    forward(1)
else:
    forward(2)
if a > 1:
    forward(1)
elif a > 0:
    forward(2)
elif a == 0:
    forward(3)
else:
    forward(4)
with warp():
    for _ in range(100):
        forward(1)
wait(0.5)
wait_until(lambda: mouse_down())
broadcast("go")
broadcast_and_wait("go")
`,
    'variables': `
high_score = 0
name = "Ada"
scores = [1, 2, 3]
total = 0

total = 5
total += 1
total -= 2
total += high_score
show_variable("total")
hide_variable("total")
`,
    'events as decorated functions': `
@when_flag_clicked
def on_flag_clicked():
    forward(10)


@when_key_pressed("space")
def on_space_pressed():
    change_y(10)


@when_key_pressed("any key")
def on_any_key_pressed(key):
    say(key)


@when_clicked
def on_clicked():
    next_costume()


@when_i_am("mouse-entered")
def on_mouse_entered():
    say("hi")


@when_i_receive("start")
def on_start():
    show()


@when_i_receive("any message")
def on_any_message(message):
    say(message)


@when(lambda: touching("edge"))
def on_condition():
    bounce_off_edge()


@when_i_start_as_a_clone
def on_clone_start():
    hide()
`,
    'locals, globals and returns in event handlers': `
score = 0


@when_flag_clicked
def on_flag_clicked():
    global score
    lives = 3
    score = 0
    while lives > 0:
        lives -= 1
        score += 10
        if score > 100:
            return
    say(join(score, " points"))
`,
    'custom blocks are functions': `
def draw_polygon(sides, size):
    for _ in range(sides):
        forward(size)
        right(360 / sides)


def double(n):
    return n * 2


def factorial(n):
    if n < 2:
        return 1
    return n * factorial(n - 1)


@when_flag_clicked
def on_flag_clicked():
    draw_polygon(double(3), 50)
    say(factorial(5))
`,
    'lambdas and comprehensions': `
a = 0
items = 0
total = 0

a = [x * 2 for x in items]
a = [x for x in items if x > 2]
a = [x * x for x in items if x % 2 == 0]
a = [n + 1 for n in range(1, 11)]
a = [word.upper() for word in "a b".split(" ")]
a = [[x, y] for x in items for y in items] if False else 0
total = reduce(lambda a, b: a + b, items)
a = next((x for x in items if x > 2), "")
a = lambda x: x + 1
a = lambda: 42
a = lambda p, q: p * q
total = a(3, 4)
a = (lambda x: x * 2)(21)
a = list(map(a, items))
`,
    'nested functions are rings in a variable': `
@when_flag_clicked
def on_flag_clicked():
    def side(length):
        forward(length)
        right(90)
    def area(w, h):
        return w * h
    for _ in range(4):
        side(50)
    say(area(3, 4))
    launch(side, 10)
`,
    'comments': `
# comment before a handler
@when_flag_clicked
def on_flag_clicked():
    # go forward
    forward(10)
    # two lines
    # of comment
    right(90)
    if x_position() > 0:
        # nested
        say("right half")
`,
    'python that has no blocks stays python': `
import json
import turtle as t


class Counter:
    """Counts things."""

    def __init__(self):
        self.count = 0

    def increment(self):
        self.count += 1
        return self.count


def safe_divide(a, b):
    try:
        return a / b
    except ZeroDivisionError:
        return None


def greet(name="world", *, punctuation="!"):
    print(f"Hello, {name}{punctuation}")


@when_flag_clicked
def on_flag_clicked():
    counter = Counter()
    data = {"key": [1, 2, 3]}
    for index, value in enumerate(data["key"]):
        print(index, value)
    say(counter.increment())
    forward(len(data["key"]) * 10)
    for n in range(10):
        if n == 3:
            break
        forward(n)
    assert counter.count == 1, "counted once"
    with open("log.txt", "w") as log:
        log.write("done")
    x, y = 1, 2
    say(x + y)
    say(safe_divide(1, 0) is None)
`,
    'blocks without a python name': `
block("doSwitchToScene", "next", [])
say(block("reportAtan2", 1, 2))
block("doSetGlobalFlag", "turbo mode", True)
say(block("reportNewCostumeStretched", "current", 50, 50))
`
};

// what Python is normalized to (input -> expected output)
const NORMALIZED = [
    ['f-strings become join',
        'a = 0\n\nsay(f"total: {a} points")\n',
        'a = 0\n\nsay(join("total: ", a, " points"))\n'],
    ['string concatenation becomes join',
        'a = 0\n\nsay("a" + str(a) + "b")\n',
        'a = 0\n\nsay(join("a", a, "b"))\n'],
    ['turtle-style aliases',
        'fd(10)\nrt(90)\nlt(90)\npu()\npd()\nseth(0)\nsetpos(1, 2)\nht()\nst()\n',
        'forward(10)\nright(90)\nleft(90)\npenup()\npendown()\nsetheading(0)\ngoto(1, 2)\nhide()\nshow()\n'],
    ['colour names and tuples become hex',
        'pencolor("red")\npencolor((0, 128, 255))\n',
        'pencolor("#ff0000")\npencolor("#0080ff")\n'],
    ['time.sleep is wait',
        'import time\n\ntime.sleep(1)\n',
        'wait(1)\n'],
    ['augmented assignments other than += and -=',
        'a = 0\n\na *= 2\na //= 3\n',
        'a = 0\n\na = a * 2\na = a // 3\n'],
    ['redundant parentheses go away',
        'a = 0\n\nwhile not (a > 3):\n    a += 1\n',
        'a = 0\n\nwhile not a > 3:\n    a += 1\n'],
    ['x = ask() is two blocks and back',
        'name = 0\n\nname = ask("Your name?")\nsay(join("Hi ", name))\n',
        'name = 0\n\nname = ask("Your name?")\nsay(join("Hi ", name))\n'],
    ['module docstring and bare strings become comments',
        '"""My program."""\nforward(10)\n',
        '# My program.\nforward(10)\n'],
    ['trailing comments move above their statement',
        'forward(10)  # ten steps\n',
        '# ten steps\nforward(10)\n'],
    ['handler names are regenerated',
        '@when_flag_clicked\ndef my_own_name():\n    forward(1)\n',
        '\n@when_flag_clicked\ndef on_flag_clicked():\n    forward(1)\n'],
    ['import snap as a module',
        'import snap\n\nsnap.forward(10)\nsnap.say(snap.x_position())\n',
        'forward(10)\nsay(x_position())\n']
];

// script XML -> Python, for things that only exist on the blocks side
const FROM_BLOCKS = [
    ['empty slots are None',
        '<script><block s="forward"><l></l></block>' +
            '<block s="doSayFor"><l></l><l>2</l></block></script>',
        'forward(None)\nsay_for(None, 2)\n'],
    ['empty slots of a ring are its implicit parameter',
        '<script><block s="doSetVar"><l>a</l><block s="reportMap">' +
            '<block s="reifyReporter"><autolambda>' +
            '<block s="reportVariadicProduct"><list><l></l><l>2</l></list></block>' +
            '</autolambda><list></list></block>' +
            '<block s="reportNewList"><list><l>1</l><l>2</l></list></block>' +
            '</block></block></script>',
        'a = 0\n\na = [item * 2 for item in [1, 2]]\n'],
    ['combine with two empty slots',
        '<script><block s="doSetVar"><l>a</l><block s="reportCombine">' +
            '<block s="reportNewList"><list><l>1</l><l>2</l></list></block>' +
            '<block s="reifyReporter"><autolambda>' +
            '<block s="reportVariadicSum"><list><l></l><l></l></list></block>' +
            '</autolambda><list></list></block></block></block></script>',
        'from functools import reduce\n\na = 0\n\na = reduce(lambda a_2, b: a_2 + b, [1, 2])\n'],
    ['a command ring is a local function',
        '<script><block s="receiveGo"></block><block s="doRun">' +
            '<block s="reifyScript"><script><block s="forward"><l></l></block>' +
            '<block s="turn"><l>90</l></block></script><list></list></block>' +
            '<list><l>50</l></list></block></script>',
        '\n@when_flag_clicked\ndef on_flag_clicked():\n    def script(value):\n' +
            '        forward(value)\n        right(90)\n    script(50)\n'],
    ['variable names Python cannot spell',
        '<script><block s="receiveGo"></block>' +
            '<block s="doSetVar"><l>high score</l><l>10</l></block>' +
            '<block s="doChangeVar"><l>high score</l><l>1</l></block>' +
            '<block s="bubble"><block var="high score"/></block></script>',
        'high_score = 0\n\n\n@when_flag_clicked\ndef on_flag_clicked():\n' +
            '    global high_score\n    high_score = 10\n    high_score += 1\n' +
            '    say(high_score)\n'],
    ['numbers stay numbers, other text is quoted',
        '<script><block s="bubble"><l>42</l></block>' +
            '<block s="bubble"><l>-1.5</l></block>' +
            '<block s="bubble"><l>007</l></block>' +
            '<block s="bubble"><l>4 2</l></block></script>',
        'say(42)\nsay(-1.5)\nsay("007")\nsay("4 2")\n'],
    ['scripts are ordered top to bottom; free comments go last',
        '<script x="10" y="300"><block s="up"></block></script>' +
            '<comment x="5" y="5" w="90" collapsed="false">a note</comment>' +
            '<script x="10" y="50"><block s="down"></block></script>',
        'pendown()\n\npenup()\n\n# a note\n'],
    ['unknown blocks and hats keep their selector',
        '<script><block s="receiveUserEdit"><l><option>anything</option></l>' +
            '<list></list></block><block s="doPauseAll"></block></script>',
        '\n@hat("receiveUserEdit", "anything", [])\ndef on_event():\n' +
            '    block("doPauseAll")\n']
];

// one worker, in order, and keep going after a failing case
test.describe.configure({ mode: 'default' });

test.describe('python.html: Python -> blocks -> Python is stable', () => {
    let page;

    test.beforeAll(async ({ browser }) => {
        page = await browser.newPage();
        await loadPython(page);
    });

    test.afterAll(async () => {
        await page.close();
    });

    for (const [name, body] of Object.entries(STABLE)) {
        test(name, async () => {
            // imports the case needs go right after the snap import
            let source = body.replace(/^\n/, '');
            const needsRandom = /random\./.test(source) &&
                    !/^import random/m.test(source),
                needsReduce = /reduce\(/.test(source),
                needsMath = /math\./.test(source) &&
                    !/^import math/m.test(source);
            let header = HEADER;
            if (needsMath) {header += 'import math\n'; }
            if (needsRandom) {header += 'import random\n'; }
            if (needsReduce) {header += 'from functools import reduce\n'; }
            const imports = source.match(/^(?:import (?:math|random)\n)+/);
            if (imports) {
                header += imports[0];
                source = source.slice(imports[0].length).replace(/^\n/, '');
            }
            const startsWithFunction = /^(#[^\n]*\n)*(@|def |class )/.test(source);
            const text = header + (startsWithFunction ? '\n\n' : '\n') + source;

            const status = await setText(page, text);
            expect(status).toContain('In sync with the blocks');
            const first = await generated(page);
            expect(first).toBe(text);

            // and again from the generated text
            await setText(page, first);
            expect(await generated(page)).toBe(first);
        });
    }
});

test.describe('python.html: Python is normalized to a canonical form', () => {
    let page;

    test.beforeAll(async ({ browser }) => {
        page = await browser.newPage();
        await loadPython(page);
    });

    test.afterAll(async () => {
        await page.close();
    });

    for (const [name, input, expected] of NORMALIZED) {
        test(name, async () => {
            const status = await setText(page, HEADER + '\n' + input);
            expect(status).toContain('In sync with the blocks');
            const output = await generated(page);
            expect(output).toBe(HEADER + (expected.startsWith('\n') ? '\n' : '\n') +
                expected);
            await setText(page, output);
            expect(await generated(page)).toBe(output);
        });
    }
});

test.describe('python.html: blocks -> Python', () => {
    let page;

    test.beforeAll(async ({ browser }) => {
        page = await browser.newPage();
        await loadPython(page);
    });

    test.afterAll(async () => {
        await page.close();
    });

    for (const [name, xml, expected] of FROM_BLOCKS) {
        test(name, async () => {
            await py(page, app => {
                const vars = app.ide.stage.globalVariables();
                ['a', 'high score'].forEach(v => {
                    if (!vars.vars[v]) {vars.addVar(v, 0); }
                });
            });
            const text = await setScripts(page, xml);
            const body = expected.startsWith('from functools') ?
                expected : '\n' + expected;
            expect(text).toBe(HEADER + body);
        });
    }
});

test.describe('python.html: what Python becomes in Snap!', () => {
    let page;

    test.beforeAll(async ({ browser }) => {
        page = await browser.newPage();
        await loadPython(page);
    });

    test.afterAll(async () => {
        await page.close();
    });

    test('statements become the expected blocks', async () => {
        await setText(page, [
            'from snap import *',
            '',
            '@when_flag_clicked',
            'def start():',
            '    total = 0',
            '    for i in range(1, 4):',
            '        total += i',
            '    squares = [n * n for n in [1, 2, 3] if n > 1]',
            '    if total > 5:',
            '        say(join("sum ", total))',
            ''
        ].join('\n'));
        expect(await selectors(page)).toEqual([
            'receiveGo',
            'doDeclareVariables',
            'doSetVar',
            'doFor',
            'doChangeVar', 'reportGetVar',
            'doSetVar',
            'reportMap', 'reifyReporter', 'reportVariadicProduct',
            'reportGetVar', 'reportGetVar',
            'reportKeep', 'reifyPredicate', 'reportVariadicGreaterThan',
            'reportGetVar', 'reportNewList',
            'doIf', 'reportVariadicGreaterThan', 'reportGetVar',
            'bubble', 'reportJoinWords', 'reportGetVar'
        ]);
    });

    test('def creates a global custom block; removing it removes the block', async () => {
        const defs = () => py(page, app => app.ide.stage.globalBlocks
            .map(def => [def.spec, def.type]));
        await setText(page, [
            'from snap import *',
            '',
            'def draw_square(size):',
            '    for _ in range(4):',
            '        forward(size)',
            '        right(90)',
            '',
            'def twice(n):',
            '    return n * 2',
            '',
            'draw_square(twice(20))',
            ''
        ].join('\n'));
        expect(await defs()).toEqual([
            ["draw square %'size'", 'command'],
            ["twice %'n'", 'reporter']
        ]);
        expect(await selectors(page)).toEqual([
            "custom:draw square %s", "custom:twice %s"
        ]);
        // rename a parameter and drop the other function
        await setText(page, [
            'from snap import *',
            '',
            'def draw_square(length):',
            '    forward(length)',
            '',
            'draw_square(20)',
            ''
        ].join('\n'));
        expect(await defs()).toEqual([["draw square %'length'", 'command']]);
    });

    test('an existing custom block keeps its wording and input types', async () => {
        await py(page, app => {
            const ide = app.ide, serializer = ide.serializer,
                loaded = serializer.loadBlocks(
                    '<blocks app="t" version="2"><block-definition ' +
                    's="jump %&apos;height&apos; steps high" type="command" ' +
                    'category="motion"><header></header><code></code>' +
                    '<translations></translations><inputs>' +
                    '<input type="%n">10</input></inputs><script>' +
                    '<block s="changeYPosition"><block var="height"/></block>' +
                    '</script></block-definition></blocks>', ide.stage);
            ide.stage.globalBlocks = [];
            loaded.global.forEach(def => {
                def.receiver = ide.stage;
                ide.stage.globalBlocks.push(def);
            });
            ide.currentSprite.scripts.children = [];
            ide.recordUnsavedChanges();
        });
        await expect.poll(() => py(page, app => app.editor.getText(app.active)))
            .toContain('def jump_steps_high(height):\n    change_y(height)');
        // edit the body and call it: spec, category and %n slot survive
        await setText(page, [
            'from snap import *',
            '',
            'def jump_steps_high(height):',
            '    change_y(height * 2)',
            '',
            'jump_steps_high(5)',
            ''
        ].join('\n'));
        expect(await py(page, app => app.ide.stage.globalBlocks.map(
            def => [def.spec, def.category])))
            .toEqual([["jump %'height' steps high", 'motion']]);
        expect(await selectors(page)).toEqual(['custom:jump %n steps high']);
    });

    test('top-level constants declare Snap! variables with their values', async () => {
        await setText(page, [
            'from snap import *',
            '',
            'lives = 3',
            'name = "Ada"',
            'levels = [1, 2, [3, 4]]',
            '',
            '@when_flag_clicked',
            'def start():',
            '    global lives',
            '    lives -= 1',
            ''
        ].join('\n'));
        const values = await py(page, app => {
            const vars = app.ide.stage.globalVariables();
            return {
                lives: vars.getVar('lives'),
                name: vars.getVar('name'),
                levels: vars.getVar('levels').toString(),
                isList: vars.getVar('levels') instanceof List
            };
        });
        expect(values).toMatchObject({ lives: 3, name: 'Ada', isList: true });
        // changing the constant in the text changes the Snap! variable
        await setText(page, (await py(page, app =>
            app.editor.getText(app.active))).replace('lives = 3', 'lives = 9'));
        expect(await py(page, app =>
            app.ide.stage.globalVariables().getVar('lives'))).toBe(9);
    });

    test('regions without a blocks counterpart become one Python block', async () => {
        const status = await setText(page, [
            'from snap import *',
            '',
            '@when_flag_clicked',
            'def start():',
            '    forward(10)',
            '    data = {"a": 1}',
            '    for key, value in data.items():',
            '        print(key, value)',
            '    right(90)',
            '    say(data["a"])',
            ''
        ].join('\n'));
        expect(status).toContain('2 parts kept as Python code blocks');
        expect(await selectors(page)).toEqual([
            'receiveGo',
            // data, key and value are script variables too, so that plain
            // values assigned in Python are visible to the blocks
            'doDeclareVariables',
            'forward',
            'custom:Python %code',
            'turn',
            'bubble', 'custom:Python value %code'
        ]);
        const code = await py(page, app => app.ide.currentSprite.scripts
            .children.find(m => m instanceof BlockMorph).allChildren()
            .find(m => m.blockSpec === 'Python %code').inputs()[0].evaluate());
        expect(code).toBe(
            'data = {"a": 1}\nfor key, value in data.items():\n    print(key, value)'
        );
    });
});
