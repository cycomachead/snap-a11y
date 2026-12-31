// Blocks <-> Python: the table of cases.
//
// Each case is a script (Snap! XML) and the Python it stands for. The
// generator tests (93) check blocks -> text, the parser tests check
// text -> blocks, and the round-trip tests check that going there and back
// changes nothing. Keeping one table for all three is the point.
//
// Builders for the XML, so the cases stay readable:
//   B('forward', L(10))            <block s="forward"><l>10</l></block>
//   V('score')                     a variable getter
//   O('mouse-pointer')             an option picked from a slot's menu
//   LIST(a, b)                     the inputs of a variadic slot
//   S(a, b)                        a script (C-slot body)
//   RING(body, 'x')  /  PRED(...)  reporter / predicate ring with parameters
//   CMD([a, b], 'x')               command ring

const B = (selector, ...kids) => `<block s="${selector}">${kids.join('')}</block>`;
const L = value => `<l>${String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</l>`;
const E = '<l></l>'; // an empty slot
const O = value => `<l><option>${value}</option></l>`;
const BOOL = value => `<l><bool>${value}</bool></l>`;
const V = name => `<block var="${name}"/>`;
const LIST = (...kids) => `<list>${kids.join('')}</list>`;
const S = (...blocks) => `<script>${blocks.join('')}</script>`;
const COLOR = rgba => `<color>${rgba}</color>`;
const RING = (body, ...params) => B('reifyReporter',
    body ? `<autolambda>${body}</autolambda>` : '<autolambda></autolambda>',
    LIST(...params.map(L)));
const PRED = (body, ...params) => B('reifyPredicate',
    body ? `<autolambda>${body}</autolambda>` : '<autolambda></autolambda>',
    LIST(...params.map(L)));
const CMD = (blocks, ...params) => B('reifyScript',
    S(...blocks), LIST(...params.map(L)));
const CUSTOM = (spec, ...kids) =>
    `<custom-block s="${spec}">${kids.join('')}</custom-block>`;
const COMMENT = text => `<comment w="90" collapsed="false">${text}</comment>`;

const sum = (...kids) => B('reportVariadicSum', LIST(...kids));
const product = (...kids) => B('reportVariadicProduct', LIST(...kids));
const less = (...kids) => B('reportVariadicLessThan', LIST(...kids));
const greater = (...kids) => B('reportVariadicGreaterThan', LIST(...kids));
const equals = (...kids) => B('reportVariadicEquals', LIST(...kids));
const and = (...kids) => B('reportVariadicAnd', LIST(...kids));
const or = (...kids) => B('reportVariadicOr', LIST(...kids));
const not = kid => B('reportNot', kid);
const list = (...kids) => B('reportNewList', LIST(...kids));
const move = n => B('forward', typeof n === 'string' && n.startsWith('<') ? n : L(n));
const setVar = (name, value) => B('doSetVar', L(name), value);
const report = value => B('doReport', value);

// The variables the cases assume. `global` ones exist in the project,
// `sprite` ones belong to the current sprite; everything else a script
// uses is declared by the script itself.
const VARIABLES = {
    global: ['score', 'names', 'my list', 'f', 'timer'],
    sprite: ['lives']
};

// Custom blocks the cases assume (a blocks library, loaded before).
const CUSTOM_BLOCKS = `<blocks app="Snap! 12" version="2">
<block-definition s="jump %'height' steps" type="command" category="motion"><header></header><code></code><translations></translations><inputs><input type="%n">10</input></inputs><script>${B('changeYPosition', V('height'))}${B('doWait', L(0.2))}${B('changeYPosition', B('reportMonadic', O('neg'), V('height')))}</script></block-definition>
<block-definition s="double %'n'" type="reporter" category="operators"><header></header><code></code><translations></translations><inputs><input type="%n"></input></inputs><script>${report(product(V('n'), L(2)))}</script></block-definition>
<block-definition s="is %'n' even?" type="predicate" category="operators"><header></header><code></code><translations></translations><inputs><input type="%n"></input></inputs><script>${report(equals(B('reportModulus', V('n'), L(2)), L(0)))}</script></block-definition>
<block-definition s="greet %'who' %'times' times" type="command" category="looks"><comment w="120" collapsed="false">Says hello.</comment><header></header><code></code><translations></translations><inputs><input type="%txt">world</input><input type="%s"></input></inputs><script>${B('doRepeat', V('times'), S(B('bubble', B('reportJoinWords', LIST(L('Hello, '), V('who'))))))}</script></block-definition>
<block-definition s="fib %'n'" type="reporter" category="operators"><header></header><code></code><translations></translations><inputs><input type="%n"></input></inputs><script>${B('doIfElse', less(V('n'), L(2)), S(report(V('n'))), S(report(sum(CUSTOM('fib %n', B('reportDifference', V('n'), L(1))), CUSTOM('fib %n', B('reportDifference', V('n'), L(2)))))))}</script></block-definition>
</blocks>`;

// what the custom blocks above look like in the Global document
const CUSTOM_BLOCKS_PYTHON = `def jump_steps(height: float):
    change_y(height)
    wait(0.2)
    change_y(-height)


def double(n: float):
    return n * 2


def is_even(n: float) -> bool:
    return n % 2 == 0


# Says hello.
def greet_times(who: str, times):
    for _ in range(times):
        say(f"Hello, {who}")


def fib(n: float):
    if n < 2:
        return n
    else:
        return fib(n - 1) + fib(n - 2)
`;

// [name, script XML (the blocks of ONE script), Python body of the function]
// The Python is the body of the generated function, dedented; scripts are
// hat-less command scripts unless the case says otherwise (see `SCRIPTS`).
const STATEMENTS = [
    // plain calls
    ['a command', move(10), 'move(10)'],
    ['two blocks share a name, told apart by their inputs',
        B('gotoXY', L(0), L(0)) + B('doGotoObject', O('random position')) +
            B('bubble', L('Hello!')) + B('doSayFor', L('Hello!'), L(2)),
        'go_to(0, 0)\ngo_to("random position")\nsay("Hello!")\nsay("Hello!", 2)'],
    ['options are strings', B('doFaceTowards', O('mouse-pointer')) +
            B('setEffect', O('ghost'), L(50)),
        'point_towards("mouse-pointer")\nset_effect("ghost", 50)'],
    ['a colour', B('setColor', COLOR('145,26,68,1')) +
            B('setColor', COLOR('0,0,255,0.5')),
        'set_pen_color(rgb(145, 26, 68))\nset_pen_color(rgba(0, 0, 255, 0.5))'],
    ['a variadic tail is spread out', B('doBroadcast', L('go'), LIST()) +
            B('doBroadcast', L('go'), LIST(O('all'), L(5))),
        'broadcast("go")\nbroadcast("go", "all", 5)'],
    ['a reporter as an input', move(B('xPosition')), 'move(x_position())'],

    // questions: the "ask" block is Python's input()
    ['ask is input(); answer() has what was entered',
        B('doAsk', L('Ready?')) + B('bubble', B('getLastAnswer')),
        'input("Ready?")\nsay(answer())'],
    ['ask, then set a variable to the answer: one assignment',
        B('doAsk', L('What is your name?')) +
            setVar('score', B('getLastAnswer')) +
            B('doAsk', B('reportJoinWords', LIST(L('And you, '), V('score')))) +
            B('doSetVar', L('lives'), B('getLastAnswer')),
        'global score\nscore = input("What is your name?")\n' +
            'my.lives = input(f"And you, {score}")'],
    ['a set that does not directly follow its ask stands by itself',
        B('doAsk', L('n?')) + move(1) + setVar('score', B('getLastAnswer')),
        'global score\ninput("n?")\nmove(1)\nscore = answer()'],
    ['a list for a question offers choices; without a question nothing is asked',
        B('doAsk', V('names')) + B('doAsk', E),
        'input(names)\nask("")'],

    // literals
    ['numbers stay numbers, text in a number slot is text',
        move(1.5) + move(-3) + move('1e3') + move('abc'),
        'move(1.5)\nmove(-3)\nmove(1e3)\nmove("abc")'],
    ['numeric text in an "any" slot is a number, in a text slot it is text',
        B('bubble', L(5)) + B('write', L(5), L(12)),
        'say(5)\nwrite("5", 12)'],
    ['text is quoted and escaped', B('bubble', L('say "hi"\\now')),
        'say("say \\"hi\\"\\\\now")'],
    ['empty slots become the neutral value of their type',
        move('') + B('bubble', E) + B('doWaitUntil', E) +
            B('doAddToList', E, '<l/>'),
        'move(0)\nsay("")\nwait_until(lambda: False)\n[].append("")'],
    ['booleans', B('doSetGlobalFlag', O('turbo mode'), BOOL(true)),
        'set_setting("turbo mode", True)'],

    // variables
    ['setting and changing a global variable',
        setVar('score', L(0)) + B('doChangeVar', L('score'), L(1)),
        'global score\nscore = 0\nscore += 1'],
    ['names that are not identifiers are mangled',
        setVar('my list', list(L(1))) + B('doAddToList', L(2), V('my list')),
        'global my_list\nmy_list = [1]\nmy_list.append(2)'],
    ['a global variable named like a function gets an underscore',
        setVar('timer', B('getTimer')), 'global timer_\ntimer_ = timer()'],
    ['a sprite\'s own variable', setVar('lives', L(3)) +
            B('bubble', V('lives')),
        'my.lives = 3\nsay(my.lives)'],
    ['script variables are just local variables',
        B('doDeclareVariables', LIST(L('a'), L('b c'))) + setVar('a', L(1)) +
            setVar('b c', sum(V('a'), L(1))),
        'a = 1\nb_c = a + 1'],
    ['a script variable that is never set starts as 0',
        B('doDeclareVariables', LIST(L('a'))) + B('bubble', V('a')),
        'a = 0\nsay(a)'],
    ['a local variable may be called like a function the script does not use',
        B('doDeclareVariables', LIST(L('size'))) + setVar('size', L(3)) +
            move(V('size')),
        'size = 3\nmove(size)'],
    ['...but not like one it does use',
        B('doDeclareVariables', LIST(L('size'))) + setVar('size', B('getScale')),
        'size_ = size()'],
    ['computed variable names fall back to a call',
        B('doSetVar', B('reportJoinWords', LIST(L('a'), L('b'))), L(1)),
        'set_variable(join("a", "b"), 1)'],

    // control
    ['if', B('doIf', B('reportMouseDown'), S(move(10)), LIST()),
        'if mouse_down():\n    move(10)'],
    ['if / elif / else is the variadic if block',
        B('doIf', less(V('score'), L(3)), S(B('hide')), LIST(
            greater(V('score'), L(9)), S(B('show')),
            BOOL(true), S(B('bubble', L('?'))))),
        'if score < 3:\n    hide()\nelif score > 9:\n    show()\nelse:\n    say("?")'],
    ['if / else is the if-else block, and stays nested',
        B('doIfElse', B('reportMouseDown'), S(move(1)),
            S(B('doIfElse', B('reportShown'), S(move(2)), S(move(3))))),
        'if mouse_down():\n    move(1)\nelse:\n    if shown():\n        move(2)\n' +
            '    else:\n        move(3)'],
    ['an empty C-slot is pass', B('doIf', B('reportMouseDown'), S(), LIST()),
        'if mouse_down():\n    pass'],
    ['repeat', B('doRepeat', L(4), S(move(100), B('turn', L(90)))),
        'for _ in range(4):\n    move(100)\n    turn_right(90)'],
    ['forever', B('doForever', S(B('doWearNextCostume'))),
        'while True:\n    next_costume()'],
    ['repeat until', B('doUntil', B('reportTouchingObject', O('edge')), S(move(1))),
        'while not touching("edge"):\n    move(1)'],
    ['repeat until with a compound condition',
        B('doUntil', or(B('reportMouseDown'), B('reportShown')), S(move(1))),
        'while not (mouse_down() or shown()):\n    move(1)'],
    ['for counts up to and including its end',
        B('doFor', L('i'), L(1), L(10), S(B('bubble', V('i')))),
        'for i in range(1, 11):\n    say(i)'],
    ['for with a computed end',
        B('doFor', L('i'), L(0), V('score'), S(move(V('i')))),
        'for i in range(score + 1):\n    move(i)'],
    ['for each', B('doForEach', L('item'), V('names'), S(B('bubble', V('item')))),
        'for item in names:\n    say(item)'],
    ['wait until re-evaluates its condition',
        B('doWaitUntil', B('reportKeyPressed', O('space'))),
        'wait_until(lambda: key_pressed("space"))'],
    ['warp', B('doWarp', S(move(10))), 'with warp():\n    move(10)'],
    ['stop', B('doStopThis', O('this script')), 'stop("this script")'],

    // lists
    ['list commands',
        B('doAddToList', L('x'), V('names')) +
            B('doInsertInList', L('y'), L(1), V('names')) +
            B('doReplaceInList', L(2), V('names'), L('z')) +
            B('doDeleteFromList', L(1), V('names')),
        'names.append("x")\nnames.insert(0, "y")\nnames[1] = "z"\ndel names[0]'],
    ['list commands with options',
        B('doDeleteFromList', O('last'), V('names')) +
            B('doDeleteFromList', O('all'), V('names')) +
            B('doReplaceInList', O('last'), V('names'), L('z')) +
            B('doInsertInList', L('y'), O('random'), V('names')),
        'names.pop()\nnames.clear()\nnames[-1] = "z"\ninsert_in("y", "random", names)'],
    ['an index that is computed is shifted',
        B('doReplaceInList', V('score'), V('names'), L(0)) +
            B('doDeleteFromList', sum(V('score'), L(1)), V('names')),
        'names[score - 1] = 0\ndel names[score]'],

    // calling functions that are values
    ['running a ring that is held in a variable',
        B('doRun', V('f'), LIST(L(1), L(2))), 'f(1, 2)'],
    ['running a ring written in place',
        B('doRun', CMD([move(10)]), LIST()), 'run(lambda: move(10))'],
    ['a command ring with a parameter',
        setVar('f', CMD([move(V('n'))], 'n')),
        'global f\nf = lambda n: move(n)'],
    ['a command ring of several blocks becomes a nested function',
        B('doRun', CMD([move(10), B('turn', L(90))]), LIST()),
        'def _ring1():\n    move(10)\n    turn_right(90)\nrun(_ring1)'],
    ['a nested function that sets an outer variable says so',
        B('doDeclareVariables', LIST(L('n'))) + setVar('n', L(0)) +
            B('fork', CMD([setVar('n', L(1)), setVar('score', L(2))]), LIST()),
        'n = 0\ndef _ring1():\n    global score\n    nonlocal n\n    n = 1\n' +
            '    score = 2\nlaunch(_ring1)'],
    ['tell', B('doTellTo', L('Sprite(2)'), CMD([B('hide')]), LIST()),
        'tell("Sprite(2)", lambda: hide())'],

    // custom blocks
    ['calling custom blocks', CUSTOM('jump %n steps', L(20)) +
            CUSTOM('greet %txt %s times', L('you'), L(2)),
        'jump_steps(20)\ngreet_times("you", 2)'],

    // comments
    ['a comment on a block', B('forward', L(10), COMMENT('one step&#xD;at a time')),
        '# one step\n# at a time\nmove(10)']
];

// [name, reporter XML, Python expression]
const EXPRESSIONS = [
    // arithmetic and precedence
    ['sum', sum(L(1), L(2)), '1 + 2'],
    ['a sum of three', sum(L(1), L(2), L(3)), '1 + 2 + 3'],
    ['difference binds to the left', B('reportDifference',
        B('reportDifference', L(1), L(2)), L(3)), '1 - 2 - 3'],
    ['...and needs parentheses on the right', B('reportDifference', L(1),
        B('reportDifference', L(2), L(3))), '1 - (2 - 3)'],
    ['product of sums', product(sum(L(1), L(2)), sum(L(3), L(4))),
        '(1 + 2) * (3 + 4)'],
    ['sum of products', sum(product(L(1), L(2)), product(L(3), L(4))),
        '1 * 2 + 3 * 4'],
    ['a nested sum on the right keeps its parentheses',
        sum(L(1), sum(L(2), L(3))), '1 + (2 + 3)'],
    ['quotient and modulus', B('reportQuotient', B('reportModulus', V('score'), L(7)), L(2)),
        'score % 7 / 2'],
    ['power is right-associative', B('reportPower', L(2), B('reportPower', L(3), L(2))),
        '2 ** 3 ** 2'],
    ['...so a power on the left needs parentheses',
        B('reportPower', B('reportPower', L(2), L(3)), L(2)), '(2 ** 3) ** 2'],
    ['a negative base needs parentheses', B('reportPower', L(-2), L(2)), '(-2) ** 2'],
    ['negation', B('reportMonadic', O('neg'), sum(V('score'), L(1))), '-(score + 1)'],
    ['functions of a number', sum(B('reportMonadic', O('sqrt'), L(16)),
        B('reportMonadic', O('abs'), L(-3)), B('reportRound', L(2.5))),
        'sqrt(16) + abs(-3) + round(2.5)'],
    ['powers of ten and two', sum(B('reportMonadic', O('10^'), L(2)),
        B('reportMonadic', O('e^'), L(1))), '10 ** 2 + exp(1)'],
    ['min and max', B('reportVariadicMax', LIST(L(1), B('reportVariadicMin', LIST(L(2), L(3))))),
        'max(1, min(2, 3))'],
    ['random', B('reportRandom', L(1), L(6)), 'pick_random(1, 6)'],

    // comparison and logic
    ['comparison', less(V('score'), L(10)), 'score < 10'],
    ['a chain of comparisons', less(L(0), V('score'), L(10)), '0 < score < 10'],
    ['a comparison of comparisons keeps its parentheses',
        equals(less(L(1), L(2)), B('reportBoolean', BOOL(true))), '(1 < 2) == True'],
    ['equal, not equal, identical', and(equals(L(1), L(1)),
        B('reportVariadicNotEquals', LIST(L(1), L(2))),
        B('reportVariadicIsIdentical', LIST(V('names'), V('names')))),
        '1 == 1 and 1 != 2 and names is names'],
    ['and / or / not', or(and(B('reportMouseDown'), not(B('reportShown'))),
        B('reportKeyPressed', O('space'))),
        'mouse_down() and not shown() or key_pressed("space")'],
    ['or inside and needs parentheses, or inside or keeps them',
        and(or(B('reportMouseDown'), B('reportShown')),
            or(B('reportShown'), or(B('reportMouseDown'), B('reportShown')))),
        '(mouse_down() or shown()) and (shown() or (mouse_down() or shown()))'],
    ['not of a comparison needs no parentheses', not(equals(V('score'), L(0))),
        'not score == 0'],
    ['not of a conjunction does', not(and(B('reportMouseDown'), B('reportShown'))),
        'not (mouse_down() and shown())'],
    ['true and false', and(B('reportBoolean', BOOL(true)), B('reportBoolean', BOOL(false))),
        'True and False'],
    ['a conditional expression', B('reportIfElse', greater(V('score'), L(0)), L('yes'), L('no')),
        '"yes" if score > 0 else "no"'],
    ['nested conditional expressions', B('reportIfElse', B('reportMouseDown'), L(1),
        B('reportIfElse', B('reportShown'), L(2), L(3))),
        '1 if mouse_down() else 2 if shown() else 3'],

    // text
    ['join with a computed part is an f-string',
        B('reportJoinWords', LIST(L('score: '), V('score'))), 'f"score: {score}"'],
    ['join of literal texts stays a call',
        B('reportJoinWords', LIST(L('hello '), L('world'))), 'join("hello ", "world")'],
    ['join of computed parts only is an f-string, too',
        B('reportJoinWords', LIST(V('score'), V('names'))), 'f"{score}{names}"'],
    ['text with braces or quotes stays a call',
        B('reportJoinWords', LIST(L('{'), V('score'))), 'join("{", score)'],
    ['length, case, codes', sum(
        B('reportTextAttribute', O('length'), L('world')),
        B('reportTextAttribute', O('length'), V('score')),
        B('reportUnicode', L('a'))),
        'len("world") + len(str(score)) + ord("a")'],
    ['upper and lower case', B('reportJoinWords', LIST(
        B('reportTextAttribute', O('upper case'), L('a')),
        B('reportTextAttribute', O('lower case'), V('names')))),
        'join("a".upper(), str(names).lower())'],
    ['letter and split', B('reportLetter', L(1), B('reportTextSplit', L('a b'), L(' '))),
        'letter(1, split("a b", " "))'],

    // lists
    ['a list', list(L(1), L('two'), list()), '[1, "two", []]'],
    ['item 1 is index 0', B('reportListItem', L(1), V('names')), 'names[0]'],
    ['the last item', B('reportListItem', O('last'), V('names')), 'names[-1]'],
    ['a computed index is shifted', B('reportListItem', V('score'), V('names')),
        'names[score - 1]'],
    ['...and an index of i + 1 is just i',
        B('reportListItem', sum(V('score'), L(1)), V('names')), 'names[score]'],
    ['a random item has no index', B('reportListItem', O('random'), V('names')),
        'item_of("random", names)'],
    ['length, contains, all but first',
        and(greater(B('reportListAttribute', O('length'), V('names')), L(0)),
            B('reportListContainsItem', B('reportCDR', V('names')), L('x'))),
        'len(names) > 0 and "x" in names[1:]'],
    ['in front of', B('reportCONS', L(0), V('names')), '[0, *names]'],
    ['append', B('reportConcatenatedLists', LIST(V('names'), list(L(1)))),
        '[*names, *[1]]'],
    ['numbers from 1 to 10', B('reportNumbers', L(1), L(10)), 'list(range(1, 11))'],
    ['numbers up to a variable', B('reportNumbers', L(1), V('score')),
        'list(range(1, score + 1))'],
    ['other list attributes are calls', B('reportListAttribute', O('reverse'), V('names')),
        'list_attribute("reverse", names)'],
    ['index of, is empty', and(B('reportListIsEmpty', V('names')),
        equals(B('reportListIndex', L('x'), V('names')), L(0))),
        'is_empty(names) and index_of("x", names) == 0'],

    // rings and higher order functions
    ['a reporter ring is a lambda', RING(product(V('x'), L(2)), 'x'),
        'lambda x: x * 2'],
    ['an empty slot is the implicit parameter', RING(product(E, L(2))),
        'lambda _: _ * 2'],
    ['a ring without parameters or empty slots', RING(B('xPosition')),
        'lambda: x_position()'],
    ['an empty ring', RING(''), 'lambda: None'],
    ['map is a list comprehension', B('reportMap', RING(product(V('x'), V('x')), 'x'), V('names')),
        '[x * x for x in names]'],
    ['map with an implicit parameter', B('reportMap', RING(product(E, L(2))), V('names')),
        '[_ * 2 for _ in names]'],
    ['keep is a comprehension with a condition',
        B('reportKeep', PRED(greater(V('n'), L(3)), 'n'), V('names')),
        '[n for n in names if n > 3]'],
    ['map over keep with the same parameter is one comprehension',
        B('reportMap', RING(product(V('n'), L(2)), 'n'),
            B('reportKeep', PRED(greater(V('n'), L(3)), 'n'), V('names'))),
        '[n * 2 for n in names if n > 3]'],
    ['map over keep with different parameters is not',
        B('reportMap', RING(product(V('a'), L(2)), 'a'),
            B('reportKeep', PRED(greater(V('b'), L(3)), 'b'), V('names'))),
        '[a * 2 for a in [b for b in names if b > 3]]'],
    ['map with a function held in a variable', B('reportMap', V('f'), V('names')),
        'list(map(f, names))'],
    ['keep with a function held in a variable', B('reportKeep', V('f'), V('names')),
        'list(filter(f, names))'],
    ['combine', B('reportCombine', V('names'), RING(sum(V('a'), V('b')), 'a', 'b')),
        'combine(names, lambda a, b: a + b)'],
    ['calling a function held in a variable', B('evaluate', V('f'), LIST(L(3))), 'f(3)'],
    ['calling a ring written in place',
        B('evaluate', RING(sum(V('x'), L(1)), 'x'), LIST(L(3))),
        'call(lambda x: x + 1, 3)'],
    ['a lambda inside an operator keeps its parentheses',
        equals(RING(B('xPosition')), V('f')), '(lambda: x_position()) == f'],
    ['sum of a list (the "input list" form)',
        B('reportVariadicSum', V('names')), 'sum(names)'],
    ['join of a list', B('reportJoinWords', V('names')), 'join(*names)'],
    ['a list made from a list, append of a list of lists',
        B('reportConcatenatedLists', B('reportNewList', V('names'))),
        'concatenate(*list(names))'],
    ['calling with the arguments in a list', B('evaluate', V('f'), V('names')),
        'f(*names)'],

    // custom reporters
    ['custom reporters and predicates',
        B('reportIfElse', CUSTOM('is %n even?', V('score')),
            CUSTOM('double %n', V('score')), CUSTOM('fib %n', L(10))),
        'double(score) if is_even(score) else fib(10)']
];

// whole scripts: [name, script XML incl. hat, Python incl. decorator]
const SCRIPTS = [
    ['green flag', B('receiveGo') + move(10),
        '@when_flag_clicked\ndef on_flag():\n    move(10)\n'],
    ['key pressed', B('receiveKey', O('space'), LIST()) + B('show'),
        '@when_key_pressed("space")\ndef on_key_space():\n    show()\n'],
    ['key pressed, with the key as a parameter',
        B('receiveKey', O('any key'), LIST(L('key'))) + B('bubble', V('key')),
        '@when_key_pressed("any key")\ndef on_key(key):\n    say(key)\n'],
    ['clicked', B('receiveInteraction', O('clicked')) + B('hide'),
        '@when_i_am("clicked")\ndef on_clicked():\n    hide()\n'],
    ['message', B('receiveMessage', L('go'), LIST()) + move(1),
        '@when_i_receive("go")\ndef on_receive_go():\n    move(1)\n'],
    ['message with its data',
        B('receiveMessage', O('any message'), LIST(L('data'))) + B('bubble', V('data')),
        '@when_i_receive("any message")\ndef on_receive(data):\n    say(data)\n'],
    ['a condition', B('receiveCondition', greater(B('xPosition'), L(100))) + B('hide'),
        '@when(lambda: x_position() > 100)\ndef on_condition():\n    hide()\n'],
    ['starting as a clone', B('receiveOnClone') + B('show'),
        '@when_i_start_as_a_clone\ndef on_clone():\n    show()\n'],
    ['a hat without a script', B('receiveGo'),
        '@when_flag_clicked\ndef on_flag():\n    pass\n'],
    ['a script without a hat', move(10),
        '@script\ndef script_1():\n    move(10)\n'],
    ['a lone reporter', sum(L(1), L(2)),
        '@script\ndef script_1():\n    return 1 + 2\n']
];

// ---------------------------------------------------------------------
// The other direction, for what the table above cannot say.
//
// Blocks -> text -> blocks is not always the identity: the text has one
// spelling for things blocks tell apart. These cases of the tables above
// come back as different (equivalent) blocks; going round once more
// changes nothing further.
const NORMALIZED = [
    // an empty slot is written as the value it stands for
    'empty slots become the neutral value of their type',
    // a variable that is declared and never set is given its value 0
    'a script variable that is never set starts as 0',
    // 10 ^ x of the "sqrt of" block and the power block are both 10 ** x
    'powers of ten and two',
    // <true> as a block and as a slot's own value are both True
    'true and false'
];

// text as Snap! stores it inside XML
const TEXT = value => String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;').replace(/\n/g, '&#xD;').replace(/~/g, '&#126;');
// The blocks of the Python library: code that has no block of its own.
// Python has its own variables: what the code uses of Snap!'s is handed to
// it by the block - "with name = value". A pair is a variable under its
// own name ('n') or [name, the block in the value slot].
const WITH = pairs => LIST(...pairs.map(pair =>
    (typeof pair === 'string' ? L(pair) + V(pair) : L(pair[0]) + pair[1])));
const PY = (code, ...pairs) =>
    `<custom-block s="python %code %group%s%s"><l>${TEXT(code)}</l>${WITH(pairs)}</custom-block>`;
const PYV = (code, ...pairs) =>
    `<custom-block s="python value %code %group%s%s"><l>${TEXT(code)}</l>${WITH(pairs)}</custom-block>`;
// ... and what it assigns is read back: set n to (python value <n>)
const BACK = (name, id) => B('doSetVar', L(name), PYV(id || name));
const PRINT = (...kids) => `<custom-block s="print %mult%s">${LIST(...kids)}</custom-block>`;
const INPUT = kid => `<custom-block s="input %s">${kid}</custom-block>`;
const declare = (...names) => B('doDeclareVariables', LIST(...names.map(L)));
const say = kid => B('bubble', kid);
const change = (name, value) => B('doChangeVar', L(name), value);

// Python as people write it: [name, statements (the body of a script),
// the script's blocks, what those blocks generate (if not the same text)]
const PYTHON = [
    ['augmented assignment',
        'global score\nscore += 1\nscore -= 2\nscore *= 3',
        change('score', L(1)) + change('score', L(-2)) +
            setVar('score', product(V('score'), L(3))),
        'global score\nscore += 1\nscore -= 2\nscore = score * 3'],
    ['subtracting something computed',
        'global score\nscore -= double(2)',
        change('score', B('reportMonadic', O('neg'), CUSTOM('double %n', L(2))))],
    ['range counts from 0 and stops before its end',
        'for i in range(5):\n    move(i)\nfor j in range(2, score):\n    move(j)',
        B('doFor', L('i'), L(0), L(4), S(move(V('i')))) +
            B('doFor', L('j'), L(2), B('reportDifference', V('score'), L(1)),
                S(move(V('j'))))],
    ['while is "repeat until not"',
        'global score\nwhile score < 10:\n    score += 1',
        B('doUntil', not(less(V('score'), L(10))), S(change('score', L(1))))],
    ['elif chains are one block, an if inside else is nested',
        'if score > 3:\n    show()\nelif score > 1:\n    hide()\nelse:\n    say("no")\n' +
            'if score > 3:\n    show()\nelse:\n    if score > 1:\n        hide()',
        B('doIf', greater(V('score'), L(3)), S(B('show')),
            LIST(greater(V('score'), L(1)), S(B('hide')),
                BOOL(true), S(say(L('no'))))) +
            B('doIfElse', greater(V('score'), L(3)), S(B('show')),
                S(B('doIf', greater(V('score'), L(1)), S(B('hide')), LIST())))],
    ['a conditional expression, an f-string',
        'say("big" if score > 3 else f"only {score} points")',
        say(B('reportIfElse', greater(V('score'), L(3)), L('big'),
            B('reportJoinWords', LIST(L('only '), V('score'), L(' points')))))],
    ['list syntax, counting from 0',
        'global names\nsay(len(names))\nsay(names[0])\nsay(names[-1])\nsay(names[1:])\n' +
            'names.append(3)\ndel names[0]\nnames[1] = "x"\nsay(3 in names)\nsay(3 not in names)',
        say(B('reportListAttribute', O('length'), V('names'))) +
            say(B('reportListItem', L(1), V('names'))) +
            say(B('reportListItem', O('last'), V('names'))) +
            say(B('reportCDR', V('names'))) +
            B('doAddToList', L(3), V('names')) +
            B('doDeleteFromList', L(1), V('names')) +
            B('doReplaceInList', L(2), V('names'), L('x')) +
            say(B('reportListContainsItem', V('names'), L(3))) +
            say(not(B('reportListContainsItem', V('names'), L(3)))),
        'say(len(names))\nsay(names[0])\nsay(names[-1])\nsay(names[1:])\n' +
            'names.append(3)\ndel names[0]\nnames[1] = "x"\nsay(3 in names)\nsay(3 not in names)'],
    ['lambda is a ring, a comprehension is map and keep',
        'f = lambda x: x * 2\nsay(f(4))\nsay([n + 1 for n in names if n > 2])',
        declare('f') + setVar('f', RING(product(V('x'), L(2)), 'x')) +
            say(B('evaluate', V('f'), LIST(L(4)))) +
            say(B('reportMap', RING(sum(V('n'), L(1)), 'n'),
                B('reportKeep', PRED(greater(V('n'), L(2)), 'n'), V('names'))))],
    ['numbers are written the way Snap! reads them',
        'move(1_000)\nmove(0x10)\nmove(1.50)\nmove(-2.5e3)',
        move(1000) + move(16) + move('1.50') + move('-2.5e3'),
        'move(1000)\nmove(16)\nmove(1.50)\nmove(-2.5e3)'],
    ['comparisons in a row',
        'say(1 < score < 10)\nsay(1 < score <= 10)',
        say(less(L(1), V('score'), L(10))) +
            say(and(less(L(1), V('score')),
                B('reportVariadicLessThanOrEquals', LIST(V('score'), L(10))))),
        'say(1 < score < 10)\nsay(1 < score and score <= 10)'],
    ['arithmetic that takes two blocks, or none',
        'say(7 // 2)\nsay(-score)\nsay(+score)',
        say(B('reportMonadic', O('floor'), B('reportQuotient', L(7), L(2)))) +
            say(B('reportMonadic', O('neg'), V('score'))) + say(V('score')),
        'say(floor(7 / 2))\nsay(-score)\nsay(score)'],
    ['a def inside a function is a function in a variable',
        'def twice(n):\n    return n * 2\nsay(twice(4))',
        declare('twice') +
            setVar('twice', CMD([report(product(V('n'), L(2)))], 'n')) +
            say(B('evaluate', V('twice'), LIST(L(4))))],
    ['return leaves the script',
        'if score > 3:\n    return\nmove(1)',
        B('doIf', greater(V('score'), L(3)),
            S(B('doStopThis', O('this script'))), LIST()) + move(1),
        'if score > 3:\n    stop("this script")\nmove(1)'],
    ['the sprite\'s own variables, existing and new',
        'my.lives = 3\nmy.lives += 1\nsay(my.lives)\nmy.speed = 2',
        setVar('lives', L(3)) + change('lives', L(1)) + say(V('lives')) +
            setVar('speed', L(2))],
    ['custom blocks are called by their names',
        'jump_steps(20)\nsay(double(4))\nif is_even(score):\n    greet_times("you", 2)\nsay(fib(10))',
        CUSTOM('jump %n steps', L(20)) + say(CUSTOM('double %n', L(4))) +
            B('doIf', CUSTOM('is %n even?', V('score')),
                S(CUSTOM('greet %txt %s times', L('you'), L(2))), LIST()) +
            say(CUSTOM('fib %n', L(10)))],
    ['options and messages',
        'point_towards("mouse-pointer")\ngo_to("random position")\nbroadcast("go")\nstop("all")',
        B('doFaceTowards', O('mouse-pointer')) +
            B('doGotoObject', O('random position')) +
            B('doBroadcast', L('go'), LIST()) + B('doStopThis', O('all'))],
    ['pass is no block, None is an empty slot',
        'if score > 1:\n    pass\nsay(None)',
        B('doIf', greater(V('score'), L(1)), S(), LIST()) + say(E),
        'if score > 1:\n    pass\nsay("")'],
    ['functions of several values, or of a list of them',
        'say(sum(names))\nsay(max(1, 2, 3))\nsay(max(names))',
        say(B('reportVariadicSum', V('names'))) +
            say(B('reportVariadicMax', LIST(L(1), L(2), L(3)))) +
            say(B('reportVariadicMax', V('names')))],
    ['print is a block of the Python library; input is ask',
        'print("score", score)\nname = input("name?")\nprint()',
        declare('name') + PRINT(L('score'), V('score')) +
            B('doAsk', L('name?')) + setVar('name', B('getLastAnswer')) +
            PRINT()],
    ['input inside an expression is the library\'s reporter; ask() is still read',
        'say(join("Hello ", input("name?")))\nname = input()\nask("Ready?")\nsay(answer())',
        declare('name') +
            say(B('reportJoinWords', LIST(L('Hello '), INPUT(L('name?'))))) +
            setVar('name', INPUT(E)) + B('doAsk', L('Ready?')) +
            say(B('getLastAnswer')),
        'say(join("Hello ", input("name?")))\nname = input("")\ninput("Ready?")\nsay(answer())'],
    ['wait until, warp',
        'wait_until(lambda: score > 3)\nwith warp():\n    move(1)',
        B('doWaitUntil', greater(V('score'), L(3))) +
            B('doWarp', S(move(1)))]
];

// Python that has no blocks stays Python, inside a block:
// [name, statements, the script's blocks]. The blocks always generate
// the very same text again.
//
// The code runs in Python, which has its own variables. So the blocks
// say what crosses: what the code uses of Snap!'s is handed to it (the
// pairs after the code), what it assigns is read back (BACK). The text
// shows neither - it is just the code.
const RAW = [
    ['import', 'import math\nsay(math.pi)',
        PY('import math') + say(PYV('math.pi'))],
    ['a dictionary', 'd = {"a": 1}\nd["b"] = 2\nsay(d["a"])',
        declare('d') + setVar('d', PYV('{"a": 1}')) + PY('d["b"] = 2', 'd') +
            say(PYV('d["a"]', 'd'))],
    ['try and except, as a whole',
        'try:\n    move(1 / 0)\nexcept ZeroDivisionError as e:\n    print("oops", e)\nmove(1)',
        PY('try:\n    move(1 / 0)\nexcept ZeroDivisionError as e:\n    print("oops", e)') +
            move(1)],
    ['a loop that is left early stays Python as a whole',
        'for n in names:\n    if n == "x":\n        break\n    say(n)\nsay("done")',
        declare('n') +
            PY('for n in names:\n    if n == "x":\n        break\n    say(n)', 'n', 'names') +
            BACK('n') + say(L('done'))],
    ['a call with keyword arguments', 'say(sorted(names, key=len))',
        say(PYV('sorted(names, key=len)', 'names'))],
    ['a method of some object', 'say(", ".join(names))\nnames.sort()',
        say(PYV('", ".join(names)', 'names')) + PY('names.sort()', 'names')],
    ['a function nobody knows', 'frobnicate(3)\nsay(frobnicate(4) + 1)',
        PY('frobnicate(3)') + say(sum(PYV('frobnicate(4)'), L(1)))],
    ['slices, sets, tuples', 'say(names[1:3])\nsay({1, 2})\nsay((1, 2))',
        say(PYV('names[1:3]', 'names')) + say(PYV('{1, 2}')) + say(PYV('(1, 2)'))],
    ['a class, used', 'class Dog:\n    def speak(self):\n        return "woof"\nsay(Dog().speak())',
        declare('Dog') + PY('class Dog:\n    def speak(self):\n        return "woof"', 'Dog') +
            BACK('Dog') + say(PYV('Dog().speak()', 'Dog'))],
    ['with, assert, raise',
        'with open("f.txt") as f:\n    say(f.read())\nassert score > 0, "no score"\nraise ValueError("bad")',
        declare('f') + PY('with open("f.txt") as f:\n    say(f.read())', 'f') + BACK('f') +
            PY('assert score > 0, "no score"', 'score') + PY('raise ValueError("bad")')],
    ['formats and conversions in an f-string', 'say(f"{score:.2f} of {names!r}")',
        say(PYV('f"{score:.2f} of {names!r}"', 'score', 'names'))],
    ['a multi-line expression is put on one line',
        'say(sorted(\n    names,\n    reverse=True\n))',
        say(PYV('sorted(names, reverse=True)', 'names')),
        'say(sorted(names, reverse=True))'],

    // what crosses
    ['a variable the code assigns is handed over, and read back',
        'global score\ntry:\n    score = int("x")\nexcept ValueError:\n    score = -1\nsay(score)',
        PY('try:\n    score = int("x")\nexcept ValueError:\n    score = -1', 'score') +
            BACK('score') + say(V('score'))],
    ['the sprite\'s own variables are my.<name> on both sides',
        'try:\n    my.lives = int("3")\nexcept ValueError:\n    pass\nsay(my.lives)',
        PY('try:\n    my.lives = int("3")\nexcept ValueError:\n    pass', ['my.lives', V('lives')]) +
            BACK('lives', 'my.lives') + say(V('lives'))],
    ['a function of the document is handed over as a ring',
        'say(sorted(names, key=double))',
        say(PYV('sorted(names, key=double)', 'names',
            ['double', RING(CUSTOM('double %n', E))]))],
    ['the parameter of a ring is handed over like a variable',
        'say([x for x in names if isinstance(x, str)])',
        say(B('reportKeep', PRED(PYV('isinstance(x, str)', 'x'), 'x'), V('names')))],
    ['the unnamed input of a ring is the empty slot it always is',
        'say([{"n": _} for _ in names])',
        say(B('reportMap', RING(PYV('{"n": _}', ['_', E])), V('names')))],
    ['a name that only a function\'s body uses is looked up by Python, later',
        'def later(k=1):\n    return score + k\nsay(later())',
        declare('later') + PY('def later(k=1):\n    return score + k', 'later') +
            BACK('later') + say(B('evaluate', V('later'), LIST()))],
    ['what is deleted is what it was, for Snap!',
        'x = 1\ndel x',
        declare('x') + setVar('x', L(1)) + PY('del x', 'x') + BACK('x')],

    // handing over something else than the variable of the same name is
    // not what the text of the code says: such a block is written as the
    // call it is
    ['a value under another name', 'python("n = n + 1", n=score * 2)',
        PY('n = n + 1', ['n', product(V('score'), L(2))])],
    ['... also for an expression', 'say(python_value("n * 2", n=score + 1))',
        say(PYV('n * 2', ['n', sum(V('score'), L(1))]))],
    ['a name that is no identifier', 'python("x = 1", **{"a b": score})',
        PY('x = 1', ['a b', V('score')])],
    ['Python\'s own variable of a name that Snap! has, too',
        'say(python_value("score"))',
        say(PYV('score'))]
];

module.exports = {
    B, L, E, O, BOOL, V, LIST, S, COLOR, RING, PRED, CMD, CUSTOM, COMMENT,
    TEXT, PY, PYV, BACK, PRINT, INPUT,
    VARIABLES, CUSTOM_BLOCKS, CUSTOM_BLOCKS_PYTHON,
    STATEMENTS, EXPRESSIONS, SCRIPTS, NORMALIZED, PYTHON, RAW
};
