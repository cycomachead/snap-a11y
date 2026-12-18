"""snap — Snap!'s blocks as Python functions.

``from snap import *`` gives a Python program the vocabulary that the
Snap! ⇄ Python translator uses: one function per block (``move(10)``,
``turn_right(15)``, ``say("Hi", 2)``, ``pen_down()``…) and decorators for
hat blocks (``@when_flag_clicked``, ``@when_key_pressed("space")``,
``@when_i_receive("go")``…).

The functions drive the sprite whose module is running. The sprite's state
(position, direction, pen, size, …) is mirrored here, so reporters such as
``x_position()`` answer immediately and exactly; drawing commands are sent
to the page, where the real Snap! sprite performs them on the stage.

This is real Python: a ``while True:`` loop without ``wait()`` keeps
running until you press Stop (which raises ``KeyboardInterrupt``), and
event handlers run one at a time, after the main program finished.
"""

import colorsys
import math
import random as _random
import time as _time

import _snap_bridge as _bridge

__all__ = [
    # motion
    'move', 'turn_right', 'turn_left', 'point_in_direction',
    'point_towards', 'go_to', 'go_to_object', 'glide', 'change_x_by',
    'set_x', 'change_y_by', 'set_y', 'if_on_edge_bounce', 'x_position',
    'y_position', 'direction', 'position',
    # looks
    'say', 'think', 'switch_to_costume', 'next_costume', 'costume_number',
    'change_effect', 'set_effect', 'effect', 'clear_graphic_effects',
    'change_size_by', 'set_size', 'size', 'show', 'hide', 'is_shown',
    'go_to_layer', 'go_back_layers',
    # pen
    'clear', 'pen_down', 'pen_up', 'is_pen_down', 'set_pen_color', 'set_pen',
    'change_pen', 'change_pen_size_by', 'set_pen_size', 'stamp', 'fill',
    'write', 'set_background_color', 'rgb',
    # control
    'broadcast', 'broadcast_and_wait', 'message', 'wait', 'wait_until',
    'stop', 'create_clone', 'delete_this_clone', 'warp',
    # sensing
    'ask', 'answer', 'mouse_x', 'mouse_y', 'is_mouse_down',
    'is_key_pressed', 'is_touching', 'reset_timer', 'timer', 'current',
    # variables & lists
    'show_variable', 'hide_variable', 'variable', 'index_of', 'show_table',
    # events
    'when_flag_clicked', 'when_key_pressed', 'when_i_am', 'when_clicked',
    'when_i_receive', 'when_i_start_as_clone', 'when',
    # escape hatches
    'block', 'snap_xml', 'extension', 'python_expression',
]


class StopScript(Exception):
    """Raised by ``stop("this script")`` to end the current handler."""


class StopAll(SystemExit):
    """Raised by ``stop("all")``: ends the program like Snap!'s stop sign."""


# --------------------------------------------------------------------------
# the sprite model

class SpriteModel:
    """What Python knows about a Snap! sprite. Changes are mirrored to the
    page as render commands."""

    def __init__(self, sprite_id='default', state=None):
        self.id = sprite_id
        state = state or {}
        self.x = float(state.get('x', 0))
        self.y = float(state.get('y', 0))
        self.heading = float(state.get('heading', 90))  # Snap!: 0 = up, cw
        self.pen_is_down = bool(state.get('penDown', False))
        self.pen_rgb = tuple(state.get('color', (0, 0, 255)))[:3]
        self.pen_alpha = 1.0
        self.pen_size = float(state.get('penSize', 1))
        self.scale = float(state.get('scale', 100))
        self.visible = bool(state.get('visible', True))
        self.costume = int(state.get('costume', 0))
        self.costumes = list(state.get('costumes', []))
        self.effects = {}

    # -- rendering ---------------------------------------------------------

    def send(self, op, **data):
        data['op'] = op
        data['id'] = self.id
        _bridge.post(data)

    def sync(self, duration=0, **extra):
        self.send('state', x=self.x, y=self.y, heading=self.heading,
                  pen=self.pen_is_down, dur=duration, **extra)

    # -- motion ------------------------------------------------------------

    def move_to(self, x, y, duration=0):
        self.x, self.y = float(x), float(y)
        self.sync(duration)
        if duration:
            _bridge.sleep(duration / 1000)

    def forward(self, steps, duration=0):
        rad = math.radians(self.heading)
        self.move_to(self.x + steps * math.sin(rad),
                     self.y + steps * math.cos(rad), duration)

    def set_heading(self, degrees, duration=0):
        degrees = float(degrees) % 360
        if degrees > 180:
            degrees -= 360
        self.heading = degrees
        self.sync(duration)
        if duration:
            _bridge.sleep(duration / 1000)


_stage = {'width': 480, 'height': 360}
_sprite = SpriteModel()
_handlers = []  # (kind, key, function)
_timer_start = _time.monotonic()
_answer = ''
_last_message = ''


def _reset(context=None):
    """Called by the runner before each run."""
    global _sprite, _timer_start, _answer, _last_message
    context = context or {}
    _stage.update(context.get('stage', {}))
    _sprite = SpriteModel('default', context.get('sprite'))
    _handlers.clear()
    _timer_start = _time.monotonic()
    _answer = ''
    _last_message = ''


def _current():
    return _sprite


def _num(value):
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return value
    try:
        return float(value) if '.' in str(value) else int(value)
    except (TypeError, ValueError):
        return 0


# --------------------------------------------------------------------------
# motion

def move(steps):
    """move (steps) steps"""
    _sprite.forward(_num(steps))


def turn_right(degrees):
    """turn ↻ (degrees) degrees"""
    _sprite.set_heading(_sprite.heading + _num(degrees))


def turn_left(degrees):
    """turn ↺ (degrees) degrees"""
    _sprite.set_heading(_sprite.heading - _num(degrees))


def point_in_direction(degrees):
    _sprite.set_heading(_num(degrees))


def point_towards(target):
    x, y = _position_of(target)
    if (x, y) != (_sprite.x, _sprite.y):
        _sprite.set_heading(math.degrees(math.atan2(x - _sprite.x,
                                                    y - _sprite.y)))


def go_to(x, y):
    _sprite.move_to(_num(x), _num(y))


def go_to_object(target):
    x, y = _position_of(target)
    _sprite.move_to(x, y)


def glide(seconds, x, y):
    _sprite.move_to(_num(x), _num(y), duration=_num(seconds) * 1000)


def change_x_by(dx):
    _sprite.move_to(_sprite.x + _num(dx), _sprite.y)


def set_x(x):
    _sprite.move_to(_num(x), _sprite.y)


def change_y_by(dy):
    _sprite.move_to(_sprite.x, _sprite.y + _num(dy))


def set_y(y):
    _sprite.move_to(_sprite.x, _num(y))


def if_on_edge_bounce():
    half_w, half_h = _stage['width'] / 2, _stage['height'] / 2
    heading = _sprite.heading
    dx, dy = math.sin(math.radians(heading)), math.cos(math.radians(heading))
    x, y = _sprite.x, _sprite.y
    if x > half_w or x < -half_w:
        dx = -abs(dx) if x > half_w else abs(dx)
        x = max(-half_w, min(half_w, x))
    if y > half_h or y < -half_h:
        dy = -abs(dy) if y > half_h else abs(dy)
        y = max(-half_h, min(half_h, y))
    _sprite.x, _sprite.y = x, y
    _sprite.set_heading(math.degrees(math.atan2(dx, dy)))


def x_position():
    return _clean(_sprite.x)


def y_position():
    return _clean(_sprite.y)


def direction():
    return _clean(_sprite.heading)


def position():
    return [x_position(), y_position()]


def _clean(value):
    value = round(value, 9)
    return int(value) if float(value).is_integer() else value


def _position_of(target):
    if isinstance(target, (list, tuple)) and len(target) == 2:
        return _num(target[0]), _num(target[1])
    if target == 'center':
        return 0, 0
    if target == 'random position':
        return (_random.uniform(-_stage['width'] / 2, _stage['width'] / 2),
                _random.uniform(-_stage['height'] / 2, _stage['height'] / 2))
    if target == 'mouse-pointer':
        return mouse_x(), mouse_y()
    answer = _bridge.request('position', name=str(target))
    return answer[0], answer[1]


# --------------------------------------------------------------------------
# looks

def say(text, seconds=None):
    """say (text) / say (text) for (seconds) secs"""
    _sprite.send('say', text=_display(text), think=False)
    if seconds is not None:
        wait(seconds)
        _sprite.send('say', text='', think=False)


def think(text, seconds=None):
    _sprite.send('say', text=_display(text), think=True)
    if seconds is not None:
        wait(seconds)
        _sprite.send('say', text='', think=True)


def _display(value):
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, (list, tuple)):
        return value and [_display(v) for v in value] or ''
    return '' if value is None else str(value)


def switch_to_costume(costume):
    if isinstance(costume, (int, float)) and not isinstance(costume, bool):
        _sprite.costume = int(costume)
    elif costume in _sprite.costumes:
        _sprite.costume = _sprite.costumes.index(costume) + 1
    _sprite.send('costume', costume=costume)


def next_costume():
    if _sprite.costumes:
        _sprite.costume = _sprite.costume % len(_sprite.costumes) + 1
    _sprite.send('costume', next=True)


def costume_number():
    return _sprite.costume


def change_effect(name, amount):
    set_effect(name, _sprite.effects.get(name, 0) + _num(amount))


def set_effect(name, value):
    _sprite.effects[name] = _num(value)
    _sprite.send('effect', name=name, value=_num(value))


def effect(name):
    return _sprite.effects.get(name, 0)


def clear_graphic_effects():
    _sprite.effects.clear()
    _sprite.send('effect', clear=True)


def change_size_by(amount):
    set_size(_sprite.scale + _num(amount))


def set_size(percent):
    _sprite.scale = _num(percent)
    _sprite.send('scale', percent=_sprite.scale)


def size():
    return _clean(_sprite.scale)


def show():
    _sprite.visible = True
    _sprite.send('visible', visible=True)


def hide():
    _sprite.visible = False
    _sprite.send('visible', visible=False)


def is_shown():
    return _sprite.visible


def go_to_layer(where):
    _sprite.send('layer', where=where)


def go_back_layers(n):
    _sprite.send('layer', back=_num(n))


# --------------------------------------------------------------------------
# pen

def clear():
    _bridge.post({'op': 'clear'})


def pen_down():
    _sprite.pen_is_down = True
    _sprite.sync()


def pen_up():
    _sprite.pen_is_down = False
    _sprite.sync()


def is_pen_down():
    return _sprite.pen_is_down


class rgb(tuple):
    """A color: ``rgb(255, 0, 0)`` or ``rgb(255, 0, 0, 0.5)``."""

    def __new__(cls, r, g, b, a=1):
        return super().__new__(cls, (r, g, b, a))

    def __repr__(self):
        r, g, b, a = self
        return 'rgb(%r, %r, %r%s)' % (r, g, b, '' if a == 1 else ', %r' % a)


def set_pen_color(color):
    r, g, b, a = _rgba(color)
    _sprite.pen_rgb, _sprite.pen_alpha = (r, g, b), a
    _sprite.send('pencolor', color=[r, g, b, a])


def _rgba(color):
    if isinstance(color, (tuple, list)) and len(color) in (3, 4):
        values = list(color) + [1] * (4 - len(color))
        return tuple(_num(v) for v in values)
    return _bridge.request('color', value=str(color)) or (0, 0, 0, 1)


def _hsv():
    r, g, b = (c / 255 for c in _sprite.pen_rgb)
    return colorsys.rgb_to_hsv(r, g, b)


def set_pen(dimension, value):
    value = max(0, min(100, _num(value)))
    if dimension == 'transparency':
        _sprite.pen_alpha = 1 - value / 100
    else:
        h, s, v = _hsv()
        if dimension == 'hue':
            h = (value % 100) / 100
        elif dimension == 'saturation':
            s = value / 100
        elif dimension == 'brightness':
            v = value / 100
        _sprite.pen_rgb = tuple(round(c * 255)
                                for c in colorsys.hsv_to_rgb(h, s, v))
    set_pen_color(tuple(_sprite.pen_rgb) + (_sprite.pen_alpha,))


def change_pen(dimension, delta):
    h, s, v = _hsv()
    current = {'hue': h * 100, 'saturation': s * 100,
               'brightness': v * 100,
               'transparency': (1 - _sprite.pen_alpha) * 100}[dimension]
    if dimension == 'hue':
        set_pen(dimension, (current + _num(delta)) % 100)
    else:
        set_pen(dimension, current + _num(delta))


def change_pen_size_by(delta):
    set_pen_size(_sprite.pen_size + _num(delta))


def set_pen_size(width):
    _sprite.pen_size = max(0.0001, _num(width))
    _sprite.send('pensize', size=_sprite.pen_size)


def stamp():
    _sprite.send('stamp')


def fill():
    _sprite.send('floodfill')


def write(text, size=12):
    _sprite.send('write', text=_display(text), size=_num(size))


def set_background_color(color):
    _bridge.post({'op': 'bg', 'color': list(_rgba(color))})


# --------------------------------------------------------------------------
# control

def broadcast(msg):
    """Send a message to Snap! scripts *and* to Python handlers."""
    _bridge.post({'op': 'broadcast', 'message': str(msg)})
    _dispatch('message', str(msg))


def broadcast_and_wait(msg):
    _bridge.post({'op': 'broadcast', 'message': str(msg), 'wait': True})
    _dispatch('message', str(msg))


def message():
    return _last_message


def wait(seconds):
    """wait (seconds) secs"""
    _bridge.sleep(max(0, _num(seconds)))


def wait_until(condition):
    """wait until <condition> – pass a function, e.g.
    ``wait_until(lambda: is_key_pressed('space'))``."""
    test = condition if callable(condition) else (lambda: condition)
    while not test():
        _bridge.sleep(0.02)


def stop(what='all'):
    if what in ('this script', 'this block'):
        raise StopScript()
    _bridge.post({'op': 'stop', 'what': what})
    raise StopAll(0)


def create_clone(of='myself'):
    raise NotImplementedError(
        'clones are not supported by the Python runtime yet')


def delete_this_clone():
    raise NotImplementedError(
        'clones are not supported by the Python runtime yet')


class warp:
    """``with warp():`` – Snap!'s warp block. Python already runs at full
    speed, so this only defers drawing until the block ends."""

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        _bridge.flush()
        return False


# --------------------------------------------------------------------------
# sensing

def ask(question):
    global _answer
    _sprite.send('say', text=_display(question), think=False)
    try:
        _answer = _bridge.request('input', prompt=_display(question)) or ''
    finally:
        _sprite.send('say', text='', think=False)
    return _answer


def answer():
    return _answer


def mouse_x():
    return _bridge.request('mouse')[0]


def mouse_y():
    return _bridge.request('mouse')[1]


def is_mouse_down():
    return bool(_bridge.request('mousedown'))


def is_key_pressed(key):
    return bool(_bridge.request('key', key=str(key)))


def is_touching(thing):
    if thing == 'edge':
        half_w, half_h = _stage['width'] / 2, _stage['height'] / 2
        return abs(_sprite.x) >= half_w or abs(_sprite.y) >= half_h
    _bridge.flush()
    return bool(_bridge.request('touching', name=str(thing)))


def reset_timer():
    global _timer_start
    _timer_start = _time.monotonic()


def timer():
    return round(_time.monotonic() - _timer_start, 3)


def current(what):
    now = _time.localtime()
    return {
        'year': now.tm_year, 'month': now.tm_mon, 'date': now.tm_mday,
        'day of week': (now.tm_wday + 1) % 7 + 1, 'hour': now.tm_hour,
        'minute': now.tm_min, 'second': now.tm_sec,
        'time in milliseconds': int(_time.time() * 1000),
    }.get(what, 0)


# --------------------------------------------------------------------------
# variables and lists

def show_variable(name):
    _bridge.post({'op': 'watcher', 'name': str(name), 'show': True})


def hide_variable(name):
    _bridge.post({'op': 'watcher', 'name': str(name), 'show': False})


def variable(name):
    """The value of a Snap! variable whose name isn't a Python identifier."""
    import __main__
    return vars(__main__).get(name, 0)


def index_of(item, items):
    """Snap!'s 1-based ``index of``: 0 when absent."""
    try:
        return list(items).index(item) + 1
    except ValueError:
        return 0


def show_table(items):
    print(items)


# --------------------------------------------------------------------------
# events

def _register(kind, key=None):
    def decorator(function):
        _handlers.append((kind, key, function))
        return function
    return decorator


def when_flag_clicked(function):
    """Run ``function`` when the program starts (Run ▸ / green flag)."""
    return _register('flag')(function)


def when_key_pressed(key):
    return _register('key', str(key))


def when_i_am(what):
    return _register('interaction', str(what))


def when_clicked(function):
    return _register('interaction', 'clicked')(function)


def when_i_receive(msg):
    return _register('message', str(msg))


def when_i_start_as_clone(function):
    return _register('clone')(function)


def when(condition):
    return _register('condition', condition)


def _has_listeners():
    return any(kind != 'flag' for kind, _, _ in _handlers)


def _dispatch(kind, key=None):
    """Run the handlers for an event; answers how many ran."""
    global _last_message
    if kind == 'message':
        _last_message = key
    ran = 0
    for handler_kind, handler_key, function in list(_handlers):
        if handler_kind != kind:
            continue
        if kind == 'key' and handler_key not in (key, 'any key'):
            continue
        if kind == 'message' and handler_key not in (key, 'any message'):
            continue
        if kind == 'interaction' and handler_key != key:
            continue
        ran += 1
        try:
            function()
        except StopScript:
            pass
    return ran


# --------------------------------------------------------------------------
# escape hatches used by the translator for blocks without a Python name

def block(selector, *inputs):
    raise NotImplementedError(
        'the Snap! block %r has no Python equivalent yet – run it in the '
        'blocks view' % selector)


def snap_xml(xml):
    raise NotImplementedError(
        'this part of the program only exists as Snap! blocks – run it in '
        'the blocks view')


def extension(name, *inputs):
    raise NotImplementedError(
        'Snap! extension primitives (%s) cannot be called from Python yet'
        % name)


def python_expression(code):
    import __main__
    return eval(code, vars(__main__))
