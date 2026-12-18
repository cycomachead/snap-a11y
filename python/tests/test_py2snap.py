"""Python → Snap! blocks."""

import xml.etree.ElementTree as ET

import pytest

from snap_python import to_blocks
from helpers import blocks, dedent, scripts_xml, selectors


def test_syntax_error_is_reported_with_cpythons_message():
    result = to_blocks('def f(:\n    pass\n')
    assert not result.ok
    [diag] = result.diagnostics
    assert diag.severity == 'error'
    assert diag.message.startswith('SyntaxError: ')
    assert diag.line == 1


def test_indentation_error_kind_is_kept():
    result = to_blocks('if True:\nmove(1)\n')
    assert not result.ok
    assert result.diagnostics[0].message.startswith('IndentationError')


def test_motion_primitives():
    xml = scripts_xml('move(10)\nturn_right(15)\ngo_to(0, -20)\n')
    assert '<block s="forward"><l>10</l></block>' in xml
    assert '<block s="turn"><l>15</l></block>' in xml
    assert '<block s="gotoXY"><l>0</l><l>-20</l></block>' in xml


def test_arity_overloading_selects_say_for():
    assert selectors('say("hi")\nsay("hi", 2)\n') == ['bubble', 'doSayFor']


def test_broadcast_gets_hidden_receivers_slot():
    xml = scripts_xml('broadcast("go")\n')
    assert '<block s="doBroadcast"><l>go</l><list /></block>' in xml


def test_dropdown_options():
    xml = scripts_xml('set_effect("ghost", 50)\n')
    assert '<l><option>ghost</option></l>' in xml


def test_colors():
    xml = scripts_xml('set_pen_color(rgb(255, 0, 0))\n')
    assert '<color>255,0,0,1</color>' in xml


def test_events_become_hat_blocks():
    src = '''
    @when_flag_clicked
    def start():
        move(1)

    @when_key_pressed("space")
    def jump():
        change_y_by(10)

    @when_i_receive("go")
    def go():
        pass

    @when_i_start_as_clone
    def cloned():
        hide()
    '''
    sels = selectors(src)
    for hat in ('receiveGo', 'receiveKey', 'receiveMessage',
                'receiveOnClone'):
        assert hat in sels
    assert '<l><option>space</option></l>' in scripts_xml(src)


def test_event_handler_locals_become_script_variables():
    xml = scripts_xml('''
    @when_flag_clicked
    def start():
        n = 3
        move(n)
    ''')
    assert '<block s="doDeclareVariables"><list><l>n</l></list></block>' \
        in xml


def test_global_statement_makes_sprite_variable():
    result = blocks('''
    @when_flag_clicked
    def start():
        global score
        score = 1
    ''')
    root = ET.fromstring(result.xml)
    assert [v.attrib['name'] for v in root.find('variables')] == ['score']
    assert 'doDeclareVariables' not in result.xml


def test_prologue_literals_become_variable_declarations():
    root = ET.fromstring(blocks('x = 5\nname = "Ada"\nitems = []\n').xml)
    variables = {v.attrib['name']: v for v in root.find('variables')}
    assert variables['x'].find('l').text == '5'
    assert variables['name'].find('l').text == 'Ada'
    assert variables['items'].find('list') is not None
    assert len(root.find('scripts')) == 0


def test_def_becomes_custom_block():
    result = blocks('''
    def square(size):
        for _ in range(4):
            move(size)
            turn_right(90)

    square(10)
    ''')
    root = ET.fromstring(result.xml)
    [definition] = root.find('blocks')
    assert definition.attrib['s'] == "square %'size'"
    assert definition.attrib['type'] == 'command'
    assert ('<custom-block s="square %s" scope="local"><l>10</l>'
            '</custom-block>') in \
        scripts_xml('''
        def square(size):
            move(size)
        square(10)
        ''')


def test_def_with_return_is_a_reporter():
    root = ET.fromstring(blocks('def f(x):\n    return x * 2\n').xml)
    assert root.find('blocks')[0].attrib['type'] == 'reporter'


def test_control_structures():
    sels = selectors('''
    while True:
        move(1)
    while x < 3:
        x += 1
    for _ in range(4):
        pass
    for i in range(1, 11):
        pass
    for item in items:
        pass
    if a:
        pass
    else:
        pass
    ''')
    for sel in ('doForever', 'doUntil', 'doRepeat', 'doFor', 'doForEach',
                'doIfElse'):
        assert sel in sels


def test_for_range_is_inclusive_in_snap():
    xml = scripts_xml('for i in range(1, 11):\n    pass\n')
    assert '<block s="doFor"><l>i</l><l>1</l><l>10</l>' in xml
    xml = scripts_xml('for i in range(n):\n    pass\n')
    assert ('<l>0</l><block s="reportDifference"><block var="n" />'
            '<l>1</l></block>') in xml


def test_indexing_is_shifted_and_folded():
    xml = scripts_xml('x = a[0]\ny = a[i]\nz = a[i - 1]\nw = a[-1]\n')
    assert '<block s="reportListItem"><l>1</l><block var="a" />' in xml
    assert ('<block s="reportListItem"><block s="reportVariadicSum"><list>'
            '<block var="i" /><l>1</l></list></block>') in xml
    assert '<block s="reportListItem"><block var="i" /><block var="a" />' \
        in xml
    assert '<l><option>last</option></l>' in xml


def test_list_comprehensions_map_and_keep():
    assert selectors('x = [n * 2 for n in xs]\n')[:3] == [
        'doSetVar', 'reportMap', 'reifyReporter']
    sels = selectors('x = [n for n in xs if n > 2]\n')
    assert 'reportKeep' in sels and 'reportMap' not in sels
    sels = selectors('x = [n * n for n in xs if n > 2]\n')
    assert 'reportKeep' in sels and 'reportMap' in sels


def test_lambda_becomes_ring_with_formal_parameters():
    xml = scripts_xml('f = lambda a, b: a + b\n')
    assert '<block s="reifyReporter"><autolambda>' in xml
    assert '<list><l>a</l><l>b</l></list></block>' in xml


def test_predicate_lambda_uses_predicate_ring():
    assert 'reifyPredicate' in selectors('f = lambda a: a > 1\n')


def test_reduce_becomes_combine():
    sels = selectors('import functools\n'
                     's = functools.reduce(lambda a, b: a + b, xs)\n')
    assert 'reportCombine' in sels


def test_string_concatenation_becomes_join():
    assert 'reportJoinWords' in selectors('s = "a" + name\n')
    assert 'reportJoinWords' in selectors('s = f"Hi {name}!"\n')
    assert 'reportVariadicSum' in selectors('s = a + b\n')


def test_comparisons_are_variadic():
    xml = scripts_xml('ok = 1 < x < 10\n')
    assert ('<block s="reportVariadicLessThan"><list><l>1</l>'
            '<block var="x" /><l>10</l></list></block>') in xml


def test_input_assignment_becomes_ask_and_answer():
    assert selectors('name = input("Name?")\n') == [
        'doAsk', 'doSetVar', 'reportLastAnswer']


def test_print_becomes_console_log():
    xml = scripts_xml('print("a", 1)\n')
    assert '<block s="log"><list><l>a</l><l>1</l></list></block>' in xml


def test_list_methods():
    sels = selectors('xs.append(1)\nxs.insert(0, 2)\nxs.pop()\n'
                     'del xs[0]\nxs[1] = 5\n')
    assert sels.count('doDeleteFromList') == 2
    assert {'doAddToList', 'doInsertInList', 'doReplaceInList'} <= set(sels)


def test_math_and_random():
    sels = selectors('import math, random\n'
                     'a = math.sqrt(2)\nb = random.randint(1, 6)\n'
                     'c = math.sin(math.radians(30))\nd = abs(-3)\n'
                     'e = 7 // 2\n')
    assert sels.count('reportMonadic') == 4
    assert 'reportRandom' in sels


def test_turtle_aliases_after_star_import():
    xml = scripts_xml('from turtle import *\nforward(100)\nright(90)\n')
    # the import itself is kept verbatim, the calls become blocks
    assert '<custom-block s="python %mlt"><l>from turtle import *</l>' in xml
    assert '<block s="forward"><l>100</l></block>' in xml
    assert '<block s="turn"><l>90</l></block>' in xml


def test_turtle_module_functions():
    sels = selectors('import turtle\nturtle.forward(50)\n')
    assert 'forward' in sels


def test_warp():
    assert 'doWarp' in selectors('with warp():\n    move(1)\n')


class TestOpaqueFallbacks:

    def test_class_is_kept_verbatim(self):
        src = dedent('''
        class Point:
            """A point."""
            def __init__(self, x):
                self.x = x  # keep me
        ''')
        result = to_blocks(src)
        assert result.opaque == 1
        assert '# keep me' in result.xml
        assert 'python %mlt' in result.xml
        # the helper definitions ship with the bundle when used
        assert 'py_exec(code)' in result.xml

    def test_unknown_expression_is_kept(self):
        result = to_blocks('x = {"a": 1}\n')
        assert 'python expression %s' in result.xml

    def test_other_decorators_are_kept(self):
        result = to_blocks(dedent('''
        @functools.cache
        def fib(n):
            return n
        '''))
        assert result.opaque == 1
        assert '@functools.cache' in result.xml

    def test_try_and_with(self):
        result = to_blocks(dedent('''
        try:
            move(1)
        except Exception as e:
            print(e)
        '''))
        assert result.opaque == 1


@pytest.mark.parametrize('src', [
    'snap_xml(\'<block s="doStamp"/>\')\n',
    'block("doStamp")\n',
])
def test_explicit_snap_fallbacks(src):
    assert 'doStamp' in blocks(src).xml


def test_blank_lines_split_scripts():
    assert blocks('move(1)\nmove(2)\n\nmove(3)\n').scripts == 2


def test_scripts_are_laid_out_vertically():
    root = ET.fromstring(blocks('move(1)\n\nmove(2)\n').xml)
    ys = [float(s.attrib['y']) for s in root.find('scripts')]
    assert ys == sorted(ys) and len(set(ys)) == 2


def test_global_variables_are_not_shadowed():
    root = ET.fromstring(to_blocks('score = 0\nscore = 1\n',
                                   global_vars=['score']).xml)
    assert len(root.find('variables')) == 0


def test_known_global_custom_blocks_are_called():
    result = to_blocks('draw_star(5)\n',
                       known_blocks=[('draw star %n', 'command')])
    assert '<custom-block s="draw star %n"><l>5</l></custom-block>' in \
        result.xml


def test_existing_local_block_specs_are_preserved():
    result = to_blocks(
        'def draw_square_of_size(s):\n    move(s)\n\ndraw_square_of_size(5)\n',
        known_blocks=[{'spec': 'draw square of size %n', 'type': 'command',
                       'definition': "draw square of size %'n'",
                       'local': True, 'types': ['%n']}])
    assert "s=\"draw square of size %&apos;s&apos;\"" in result.xml
    assert '<input type="%n">' in result.xml
    assert '<custom-block s="draw square of size %n" scope="local">' in \
        result.xml


def test_calling_a_local_variable_inside_an_event_handler():
    sels = selectors('''
    @when_flag_clicked
    def go():
        add = lambda a, b: a + b
        print(add(1, 2))
    ''')
    assert 'evaluate' in sels
    assert 'python expression %s' not in sels
