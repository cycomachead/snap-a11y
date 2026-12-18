"""The browser runtime's Python modules, exercised under plain CPython.

_snap_bridge falls back to a page-less mode outside Pyodide; we capture
the render commands it would send.
"""

import json
import math
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'py',
                                'runtime'))

import _snap_bridge  # noqa: E402
import _snap_runner  # noqa: E402
import snap  # noqa: E402
import turtle  # noqa: E402

assert turtle.__file__.endswith(os.path.join('runtime', 'turtle.py'))


@pytest.fixture
def commands(monkeypatch):
    sent = []

    def flush():
        sent.extend(_snap_bridge._queue)
        _snap_bridge._queue.clear()

    monkeypatch.setattr(_snap_bridge, 'flush', flush)
    monkeypatch.setattr(_snap_bridge, 'sleep', lambda seconds: flush())
    snap._reset({'sprite': {'x': 0, 'y': 0, 'heading': 90}})
    turtle._reset()
    yield sent
    flush()


def run(source, capsys, name='Main.py', **files):
    files[name] = source
    state = _snap_runner.run(json.dumps(files), name, '{}')
    out = capsys.readouterr()
    return state, out.out, out.err


# -- snap module -------------------------------------------------------------

def test_move_and_turn_update_the_model(commands):
    snap.point_in_direction(0)
    snap.move(10)
    snap.turn_right(90)
    snap.move(5)
    assert snap.position() == [5, 10]
    assert snap.direction() == 90
    _snap_bridge.flush()
    states = [c for c in commands if c['op'] == 'state']
    assert states[-1]['x'] == 5 and states[-1]['y'] == 10


def test_glide_animates(commands):
    snap.glide(0.5, 100, 0)
    _snap_bridge.flush()
    assert commands[-1]['dur'] == 500


def test_say_and_pen(commands):
    snap.say('Hi')
    snap.pen_down()
    snap.set_pen_color(snap.rgb(255, 0, 0))
    _snap_bridge.flush()
    ops = [c['op'] for c in commands]
    assert ops[:1] == ['say'] and 'pencolor' in ops
    assert snap.is_pen_down()


def test_set_pen_hue_uses_snap_scale(commands):
    snap.set_pen_color(snap.rgb(255, 0, 0))
    snap.set_pen('hue', 33.3333)
    r, g, b = snap._current().pen_rgb
    assert g > r and g > b


def test_index_of_is_one_based():
    assert snap.index_of('b', ['a', 'b']) == 2
    assert snap.index_of('z', ['a']) == 0


def test_stop_this_script_ends_only_the_handler(commands):
    log = []

    @snap.when_i_receive('go')
    def handler():
        log.append(1)
        snap.stop('this script')
        log.append(2)  # pragma: no cover

    assert snap._dispatch('message', 'go') == 1
    assert log == [1]


def test_event_matching(commands):
    log = []
    snap.when_key_pressed('space')(lambda: log.append('space'))
    snap.when_key_pressed('any key')(lambda: log.append('any'))
    snap._dispatch('key', 'a')
    snap._dispatch('key', 'space')
    assert log == ['any', 'space', 'any']


def test_sensing_without_page_explains(commands):
    with pytest.raises(RuntimeError, match='needs the Snap! page'):
        snap.mouse_x()


# -- turtle ----------------------------------------------------------------------

def test_turtle_standard_mode(commands):
    t = turtle.Turtle()
    t.speed(0)
    t.forward(100)
    t.left(90)
    t.forward(50)
    assert t.pos() == (100.0, 50.0)
    assert t.heading() == 90.0
    _snap_bridge.flush()
    last = [c for c in commands if c['op'] == 'state'][-1]
    # Snap!'s direction: 0 = north, clockwise; turtle's 90 (north) = Snap! 0
    assert last['heading'] == 0


def test_turtle_logo_mode(commands):
    turtle.mode('logo')
    t = turtle.Turtle()
    assert t.heading() == 0
    t.right(90)
    t.forward(10)
    assert t.pos() == (10.0, 0.0)
    assert t.heading() == 90


def test_turtle_circle_returns_home(commands):
    t = turtle.Turtle()
    t.speed(0)
    t.circle(50)
    x, y = t.pos()
    assert abs(x) < 1e-6 and abs(y) < 1e-6
    assert abs(t.heading()) < 1e-6 or abs(t.heading() - 360) < 1e-6


def test_turtle_towards_distance_and_radians(commands):
    t = turtle.Turtle()
    assert t.towards(0, 10) == 90
    assert t.distance(3, 4) == 5
    t.radians()
    t.left(math.pi / 2)
    assert abs(t.heading() - math.pi / 2) < 1e-9


def test_turtle_fill_and_dot_commands(commands):
    t = turtle.Turtle()
    t.speed(0)
    t.color('red', 'yellow')
    t.begin_fill()
    for _ in range(3):
        t.forward(10)
        t.left(120)
    t.end_fill()
    t.dot(10)
    _snap_bridge.flush()
    ops = [c['op'] for c in commands]
    assert 'fill' in ops and 'polyline' in ops and 'dot' in ops
    fill = [c for c in commands if c['op'] == 'fill'][0]
    assert fill['color'] == 'yellow' and len(fill['points']) == 4


def test_turtle_speed_sets_durations(commands):
    t = turtle.Turtle()
    t.speed(1)
    t.forward(60)
    _snap_bridge.flush()
    assert [c for c in commands if c['op'] == 'state'][-1]['dur'] == 1000


def test_turtle_colormode(commands):
    turtle.colormode(255)
    t = turtle.Turtle()
    t.pencolor(255, 0, 0)
    assert t.pencolor() == (255, 0, 0)
    turtle.colormode(1.0)
    with pytest.raises(turtle.TurtleGraphicsError):
        t.pencolor(255, 0, 0)


def test_module_functions_drive_the_default_turtle(commands):
    turtle.forward(30)
    assert turtle.position() == (30.0, 0.0)
    assert turtle.getturtle() is turtle._turtle()


def test_extra_turtles_are_new_sprites(commands):
    turtle.Turtle()
    turtle.Turtle()
    _snap_bridge.flush()
    assert [c['id'] for c in commands if c['op'] == 'new'] == ['turtle-1']


def test_onkey_dispatch(commands):
    log = []
    turtle.onkey(lambda: log.append('up'), 'Up')
    assert turtle._has_listeners()
    turtle._dispatch_key('up arrow')
    assert log == ['up']


# -- runner -------------------------------------------------------------------------

def test_runner_runs_main_and_imports_modules(commands, capsys):
    state, out, err = run('import helpers\nprint(helpers.double(21))\n',
                          capsys, **{'helpers.py': 'def double(x):\n'
                                     '    return 2 * x\n'})
    assert state == 'done'
    assert out == '42\n' and err == ''


def test_runner_traceback_looks_like_cpython(commands, capsys):
    state, out, err = run('def f():\n    return 1 / 0\n\nf()\n', capsys)
    assert state == 'error'
    assert err.startswith('Traceback (most recent call last):\n'
                          '  File "Main.py", line 4, in <module>')
    assert '_snap_runner' not in err
    assert err.rstrip().endswith('ZeroDivisionError: division by zero')


def test_runner_syntax_error(commands, capsys):
    state, out, err = run('print(1\n', capsys)
    assert state == 'error'
    assert 'SyntaxError' in err and 'Main.py' in err


def test_runner_flag_handlers_and_listening(commands, capsys):
    state, out, _ = run('from snap import *\n'
                        '@when_flag_clicked\n'
                        'def go():\n    print("flag")\n'
                        '@when_key_pressed("space")\n'
                        'def key():\n    print("key")\n', capsys)
    assert state == 'listening' and out == 'flag\n'
    assert _snap_runner.dispatch('key', '{"key": "space"}') == 'listening'
    assert capsys.readouterr().out == 'key\n'


def test_runner_stop_all(commands, capsys):
    state, out, _ = run('from snap import *\nprint(1)\nstop("all")\n'
                        'print(2)\n', capsys)
    assert state == 'stopped' and out == '1\n'


def test_repl_shares_the_program_namespace(commands, capsys):
    run('x = 20\n', capsys)
    assert _snap_runner.repl('x + 1') is False
    assert capsys.readouterr().out == '21\n'
    assert _snap_runner.repl('def g():') is True
    assert _snap_runner.repl('    return x') is True
    assert _snap_runner.repl('') is False
    _snap_runner.repl('g()')
    assert capsys.readouterr().out == '20\n'


def test_repl_traceback_is_clean(commands, capsys):
    run('', capsys)
    _snap_runner.repl('nope')
    err = capsys.readouterr().err
    assert err.startswith('Traceback (most recent call last):\n'
                          '  File "<stdin>", line 1, in <module>')
    assert 'code.py' not in err


def test_evaluate_for_extension_primitives(commands, capsys):
    run('items = [1, 2, 3]\n', capsys)
    assert json.loads(_snap_runner.evaluate('sum(items)', 'eval')) == \
        {'value': 6}
    assert json.loads(_snap_runner.evaluate('{"a": (1, 2)}', 'eval')) == \
        {'value': [['a', [1, 2]]]}
    assert 'NameError' in json.loads(
        _snap_runner.evaluate('missing', 'eval'))['error']


def test_sprite_variables_are_published(commands, capsys):
    _snap_runner.run(json.dumps({'M.py': 'score = 7\nname = "x"\n'}), 'M.py',
                     json.dumps({'spriteVars': ['score', 'other']}))
    _snap_bridge.flush()
    published = [c for c in commands if c['op'] == 'vars']
    assert published[-1]['values'] == {'score': 7}
