"""Snap! blocks (XML written by Snap! itself) → Python."""

from snap_python import script_to_python, to_python
from helpers import body


def py(script_xml):
    return body(script_to_python(script_xml)).strip()


def test_simple_script():
    assert py('<script><block s="forward"><l>10</l></block>'
              '<block s="turn"><l>15</l></block></script>') == \
        'move(10)\nturn_right(15)'


def test_hat_script_becomes_decorated_function():
    out = py('<script x="1" y="1"><block s="receiveGo"></block>'
             '<block s="bubble"><l>Hello!</l></block></script>')
    assert out == "@when_flag_clicked\ndef on_green_flag():\n    say('Hello!')"


def test_duplicate_handlers_get_unique_names():
    out = py('<script x="1" y="1"><block s="receiveGo"></block></script>'
             '<script x="1" y="50"><block s="receiveGo"></block></script>')
    assert 'def on_green_flag():' in out and 'def on_green_flag_2():' in out


def test_scripts_are_ordered_top_to_bottom():
    out = py('<script x="0" y="100"><block s="forward"><l>2</l></block>'
             '</script><script x="0" y="10"><block s="forward"><l>1</l>'
             '</block></script>')
    assert out == 'move(1)\n\nmove(2)'


def test_variadic_if_with_else_if_pairs():
    out = py('<script><block s="doIf"><block var="a"/><script>'
             '<block s="forward"><l>1</l></block></script><list>'
             '<block var="b"/><script><block s="forward"><l>2</l></block>'
             '</script></list></block></script>')
    assert out == 'if a:\n    move(1)\nelif b:\n    move(2)'


def test_implicit_ring_parameters_fill_empty_slots():
    out = py('<script><block s="doSetVar"><l>y</l><block s="reportMap">'
             '<block s="reifyReporter"><autolambda>'
             '<block s="reportVariadicProduct"><list><l></l><l>10</l></list>'
             '</block></autolambda><list></list></block><block var="xs"/>'
             '</block></block></script>')
    assert out == 'y = [item * 10 for item in xs]'


def test_combine_with_empty_slots():
    out = py('<script><block s="doSetVar"><l>s</l><block s="reportCombine">'
             '<block var="xs"/><block s="reifyReporter"><autolambda>'
             '<block s="reportVariadicSum"><list><l></l><l></l></list>'
             '</block></autolambda><list></list></block></block></block>'
             '</script>')
    assert out == 's = functools.reduce(lambda a, b: a + b, xs)'


def test_unmapped_primitive_with_simple_inputs_uses_block():
    out = py('<script><block s="doSetVideoTransparency"><l>50</l></block>'
             '</script>')
    assert out == "block('doSetVideoTransparency', 50)"


def test_unmapped_structure_is_kept_as_snap_xml():
    xml = ('<block s="doTellTo"><l>Sprite</l><block s="reifyScript">'
           '<script></script><list></list></block><list></list></block>')
    out = py('<script>' + xml + '</script>')
    assert out.startswith("snap_xml('<block s=\"doTellTo\">")


def test_non_identifier_variable_names():
    out = py('<script><block s="say"><block var="my var"/></block></script>')
    assert "variable('my var')" in out


def test_custom_block_names_from_specs():
    bundle = ('<python-bundle><blocks><block-definition '
              's="draw star of size %&apos;n&apos;" type="command">'
              '<inputs><input type="%n"></input></inputs><script>'
              '<block s="forward"><block var="n"/></block></script>'
              '</block-definition></blocks><scripts><script>'
              '<custom-block s="draw star of size %n"><l>5</l></custom-block>'
              '</script></scripts></python-bundle>')
    out = body(to_python(bundle))
    assert 'def draw_star_of_size(n):\n    move(n)' in out
    assert 'draw_star_of_size(5)' in out


def test_lone_reporter_is_kept():
    assert py('<script><block s="xPosition"/></script>') == 'x_position()'


def test_newlines_in_python_code_blocks():
    out = py('<script><custom-block s="python %mlt">'
             '<l>class A:&#xD;    pass</l></custom-block></script>')
    assert out == 'class A:\n    pass'
