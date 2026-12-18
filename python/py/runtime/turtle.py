"""turtle — Python's turtle graphics, drawn on the Snap! stage.

CPython's ``turtle`` module needs Tk, which doesn't exist in the browser.
This module implements the same API (the commonly used part of it) and
draws with real Snap! sprites: the first turtle *is* the sprite whose
module is running; every additional ``Turtle()`` is a temporary sprite.

Coordinates are the same as Snap!'s (origin in the middle, y up). Angles
follow turtle's conventions: in the default ``"standard"`` mode 0° points
east and angles grow counter-clockwise; ``mode("logo")`` makes 0° north
and clockwise, exactly like Snap!.

Animation speed follows ``speed()``: drawing takes as long as it would in
CPython's turtle, and the program waits for it, so ``position()``,
``heading()`` and friends always report the turtle's actual state.
"""

import math

import _snap_bridge as _bridge
import snap as _snap

__all__ = [
    'Turtle', 'RawTurtle', 'Pen', 'RawPen', 'Screen', 'TurtleScreen',
    'Vec2D', 'Terminator', 'TurtleGraphicsError',
    'forward', 'fd', 'back', 'bk', 'backward', 'right', 'rt', 'left', 'lt',
    'goto', 'setpos', 'setposition', 'teleport', 'setx', 'sety',
    'setheading', 'seth', 'home', 'circle', 'dot', 'stamp', 'clearstamp',
    'clearstamps', 'undo', 'speed', 'position', 'pos', 'towards', 'xcor',
    'ycor', 'heading', 'distance', 'degrees', 'radians', 'pendown', 'pd',
    'down', 'penup', 'pu', 'up', 'pensize', 'width', 'pen', 'isdown',
    'color', 'pencolor', 'fillcolor', 'filling', 'begin_fill', 'end_fill',
    'reset', 'clear', 'write', 'showturtle', 'st', 'hideturtle', 'ht',
    'isvisible', 'shape', 'shapesize', 'turtlesize', 'resizemode',
    'getturtle', 'getpen', 'getscreen', 'bgcolor', 'bgpic', 'clearscreen',
    'resetscreen', 'screensize', 'setup', 'title', 'tracer', 'update',
    'delay', 'mode', 'colormode', 'window_width', 'window_height', 'listen',
    'onkey', 'onkeypress', 'onkeyrelease', 'onclick', 'onscreenclick',
    'onrelease', 'ondrag', 'ontimer', 'mainloop', 'done', 'exitonclick',
    'bye', 'textinput', 'numinput', 'turtles', 'getcanvas', 'getshapes',
    'register_shape', 'addshape',
]


class TurtleGraphicsError(Exception):
    pass


class Terminator(Exception):
    pass


class Vec2D(tuple):
    """A 2D vector, like turtle.Vec2D."""

    def __new__(cls, x, y):
        return tuple.__new__(cls, (x, y))

    def __add__(self, other):
        return Vec2D(self[0] + other[0], self[1] + other[1])

    def __sub__(self, other):
        return Vec2D(self[0] - other[0], self[1] - other[1])

    def __mul__(self, other):
        if isinstance(other, Vec2D):
            return self[0] * other[0] + self[1] * other[1]
        return Vec2D(self[0] * other, self[1] * other)

    __rmul__ = __mul__

    def __neg__(self):
        return Vec2D(-self[0], -self[1])

    def __abs__(self):
        return math.hypot(*self)

    def rotate(self, angle):
        rad = math.radians(angle)
        c, s = math.cos(rad), math.sin(rad)
        return Vec2D(self[0] * c - self[1] * s, self[0] * s + self[1] * c)

    def __repr__(self):
        return '(%.2f,%.2f)' % self


_SPEEDS = {'fastest': 0, 'fast': 10, 'normal': 6, 'slow': 3, 'slowest': 1}


class TurtleScreen:
    """The Snap! stage, seen as a turtle screen (a singleton)."""

    def __init__(self):
        self._mode = 'standard'
        self._colormode = 1.0
        self._tracer = 1
        self._delay = 10
        self._bgcolor = 'white'
        self._turtles = []
        self._keys = {}
        self._clicks = []

    # -- appearance ---------------------------------------------------------

    def bgcolor(self, *args):
        if not args:
            return self._bgcolor
        color = _color_arg(args, self._colormode)
        self._bgcolor = color if isinstance(color, str) else tuple(args[0]) \
            if len(args) == 1 else args
        _bridge.post({'op': 'bg', 'color': _css(color)})

    def bgpic(self, picname=None):
        return 'nopic'

    def title(self, titlestring):
        _bridge.post({'op': 'title', 'text': str(titlestring)})

    def setup(self, width=None, height=None, startx=None, starty=None):
        pass

    def screensize(self, canvwidth=None, canvheight=None, bg=None):
        if bg is not None:
            self.bgcolor(bg)
        return (_snap._stage['width'], _snap._stage['height'])

    def window_width(self):
        return _snap._stage['width']

    def window_height(self):
        return _snap._stage['height']

    def mode(self, mode=None):
        if mode is None:
            return self._mode
        if mode not in ('standard', 'logo', 'world'):
            raise TurtleGraphicsError('No turtle-graphics-mode %s' % mode)
        self._mode = mode
        for t in self._turtles:
            t.reset()

    def colormode(self, cmode=None):
        if cmode is None:
            return self._colormode
        if cmode == 1.0 or cmode == 1:
            self._colormode = 1.0
        elif cmode == 255:
            self._colormode = 255
        else:
            raise TurtleGraphicsError('Colormode must be 1.0 or 255')

    def tracer(self, n=None, delay=None):
        if n is None:
            return self._tracer
        self._tracer = int(n)
        if delay is not None:
            self._delay = delay
        if not self._tracer:
            _bridge.post({'op': 'hold', 'on': True})
        else:
            _bridge.post({'op': 'hold', 'on': False})

    def update(self):
        _bridge.post({'op': 'update'})
        _bridge.flush()

    def delay(self, delay=None):
        if delay is None:
            return self._delay
        self._delay = delay

    def clear(self):
        self.clearscreen()

    def clearscreen(self):
        for t in list(self._turtles[1:]):
            t._send('remove')
        del self._turtles[1:]
        self._keys.clear()
        self._clicks.clear()
        _bridge.post({'op': 'clear'})
        if self._turtles:
            self._turtles[0].reset()

    def reset(self):
        for t in self._turtles:
            t.reset()

    resetscreen = reset

    def turtles(self):
        return list(self._turtles)

    def getcanvas(self):
        raise TurtleGraphicsError('there is no Tk canvas in the browser')

    def getshapes(self):
        return ['arrow', 'turtle', 'circle', 'square', 'triangle', 'classic']

    def register_shape(self, name, shape=None):
        pass

    addshape = register_shape

    # -- events ------------------------------------------------------------

    def listen(self, xdummy=None, ydummy=None):
        pass

    def onkey(self, fun, key):
        key = _key_name(key)
        if fun is None:
            self._keys.pop(key, None)
        else:
            self._keys[key] = fun

    onkeyrelease = onkey

    def onkeypress(self, fun, key=None):
        self.onkey(fun, key if key is not None else 'any key')

    def onclick(self, fun, btn=1, add=None):
        if fun is None:
            self._clicks.clear()
        elif add:
            self._clicks.append(fun)
        else:
            self._clicks[:] = [fun]

    onscreenclick = onclick

    def ontimer(self, fun, t=0):
        _timers.append((fun, t))
        _bridge.post({'op': 'timer', 'ms': t, 'n': len(_timers) - 1})

    def mainloop(self):
        _bridge.flush()

    done = mainloop

    def exitonclick(self):
        _bridge.flush()

    def bye(self):
        _bridge.flush()
        raise Terminator()

    # -- dialogs -------------------------------------------------------------

    def textinput(self, title, prompt):
        return _bridge.request('input', prompt='%s: %s' % (title, prompt))

    def numinput(self, title, prompt, default=None, minval=None,
                 maxval=None):
        while True:
            text = self.textinput(title, prompt)
            if text is None:
                return None
            try:
                value = float(text)
            except ValueError:
                continue
            if (minval is None or value >= minval) and \
                    (maxval is None or value <= maxval):
                return value


_screen = None
_timers = []


def Screen():
    """The (single) screen: the Snap! stage."""
    global _screen
    if _screen is None:
        _screen = TurtleScreen()
        # like opening a fresh turtle window: start with a clean canvas
        _bridge.post({'op': 'clear'})
    return _screen


class RawTurtle:
    """A turtle drawing on the Snap! stage."""

    _count = 0

    def __init__(self, canvas=None, shape='classic', undobuffersize=1000,
                 visible=True):
        screen = Screen()
        self.screen = screen
        self._first = not screen._turtles
        if self._first:
            self._id = 'default'
        else:
            RawTurtle._count += 1
            self._id = 'turtle-%d' % RawTurtle._count
        screen._turtles.append(self)
        self._speed = 3
        self._fullcircle = 360.0
        self._filling = False
        self._fill_path = []
        self._pencolor = 'black'
        self._fillcolor = 'black'
        self._pensize = 1
        self._visible = visible
        self._shape = shape
        self._stretch = (1, 1)
        self._clicks = []
        if not self._first:
            self._send('new', shape=shape)
        self._init_state()

    def _init_state(self):
        self._x = 0.0
        self._y = 0.0
        self._angle = 0.0  # always kept in "standard" degrees (east, ccw)
        if self.screen._mode == 'logo':
            self._angle = 90.0
        self._down = True
        self._sync(pen=True, color=True, size=True, show=True)

    # -- plumbing ----------------------------------------------------------

    def _send(self, op, **data):
        data['op'] = op
        data['id'] = self._id
        _bridge.post(data)

    def _snap_heading(self):
        return (90 - self._angle) % 360

    def _sync(self, duration=0, pen=False, color=False, size=False,
              show=False):
        data = {'x': self._x, 'y': self._y, 'heading': self._snap_heading(),
                'pen': self._down, 'dur': duration}
        if color:
            data['color'] = _css(self._pencolor)
        if size:
            data['size'] = self._pensize
        if show:
            data['visible'] = self._visible
            data['shape'] = self._shape
            data['stretch'] = list(self._stretch)
        self._send('state', **data)
        if duration:
            _bridge.sleep(duration / 1000)

    def _animating(self):
        return self._speed > 0 and self.screen._tracer and self._visible

    def _move_duration(self, distance):
        if not self._animating():
            return 0
        return abs(distance) / (self._speed * 60.0) * 1000

    def _turn_duration(self, degrees):
        if not self._animating():
            return 0
        return abs(degrees) / (self._speed * 180.0) * 1000

    def _to_standard(self, angle):
        """User angle (current mode & units) → standard degrees."""
        degrees = angle * 360.0 / self._fullcircle
        if self.screen._mode == 'logo':
            return 90 - degrees
        return degrees

    def _from_standard(self, degrees):
        if self.screen._mode == 'logo':
            degrees = 90 - degrees
        return (degrees % 360) * self._fullcircle / 360.0

    def _goto(self, x, y, duration=None):
        distance = math.hypot(x - self._x, y - self._y)
        self._x, self._y = float(x), float(y)
        if self._filling:
            self._fill_path.append((self._x, self._y))
        self._sync(self._move_duration(distance) if duration is None
                   else duration)

    # -- motion --------------------------------------------------------------

    def forward(self, distance):
        rad = math.radians(self._angle)
        self._goto(self._x + distance * math.cos(rad),
                   self._y + distance * math.sin(rad))

    fd = forward

    def back(self, distance):
        self.forward(-distance)

    bk = backward = back

    def right(self, angle):
        self._turn(-angle * 360.0 / self._fullcircle)

    rt = right

    def left(self, angle):
        self._turn(angle * 360.0 / self._fullcircle)

    lt = left

    def _turn(self, degrees):
        self._angle = (self._angle + degrees) % 360
        self._sync(self._turn_duration(degrees))

    def goto(self, x, y=None):
        if y is None:
            x, y = x
        self._goto(x, y)

    setpos = setposition = goto

    def teleport(self, x=None, y=None, *, fill_gap=False):
        down = self._down
        self._down = False
        self._goto(self._x if x is None else x, self._y if y is None else y,
                   duration=0)
        self._down = down
        self._sync()

    def setx(self, x):
        self._goto(x, self._y)

    def sety(self, y):
        self._goto(self._x, y)

    def setheading(self, to_angle):
        target = self._to_standard(to_angle) % 360
        delta = (target - self._angle + 180) % 360 - 180
        self._angle = target
        self._sync(self._turn_duration(delta))

    seth = setheading

    def home(self):
        self.goto(0, 0)
        self.setheading(0)

    def circle(self, radius, extent=None, steps=None):
        if extent is None:
            extent = self._fullcircle
        degrees = extent * 360.0 / self._fullcircle
        if steps is None:
            frac = abs(degrees) / 360
            steps = 1 + int(min(11 + abs(radius) / 6.0, 59.0) * frac)
        step_angle = degrees / steps
        length = 2.0 * radius * math.sin(math.radians(step_angle) / 2.0)
        if radius < 0:
            length, step_angle = -length, -step_angle
        speed = self._speed
        self._turn_silently(step_angle / 2.0)
        for _ in range(steps):
            rad = math.radians(self._angle)
            self._goto(self._x + length * math.cos(rad),
                       self._y + length * math.sin(rad))
            self._turn_silently(step_angle)
        self._turn_silently(-step_angle / 2.0)
        self._speed = speed
        self._sync()

    def _turn_silently(self, degrees):
        self._angle = (self._angle + degrees) % 360

    def dot(self, size=None, *color):
        if size is None:
            size = max(self._pensize + 4, 2 * self._pensize)
        css = _css(_color_arg(color, self.screen._colormode)) if color \
            else _css(self._pencolor)
        self._send('dot', x=self._x, y=self._y, size=size, color=css)

    def stamp(self):
        self._send('stamp')
        return 0

    def clearstamp(self, stampid):
        pass

    def clearstamps(self, n=None):
        pass

    def undo(self):
        pass

    def speed(self, speed=None):
        if speed is None:
            return self._speed
        if speed in _SPEEDS:
            speed = _SPEEDS[speed]
        speed = int(round(speed))
        self._speed = speed if 0.5 < speed < 10.5 else 0
        return None

    # -- state ---------------------------------------------------------------

    def position(self):
        return Vec2D(_round(self._x), _round(self._y))

    pos = position

    def xcor(self):
        return _round(self._x)

    def ycor(self):
        return _round(self._y)

    def heading(self):
        return _round(self._from_standard(self._angle))

    def towards(self, x, y=None):
        if y is None:
            x, y = x[0], x[1]
        degrees = math.degrees(math.atan2(y - self._y, x - self._x)) % 360
        return _round(self._from_standard(degrees))

    def distance(self, x, y=None):
        if y is None:
            if isinstance(x, RawTurtle):
                x, y = x._x, x._y
            else:
                x, y = x
        return math.hypot(x - self._x, y - self._y)

    def degrees(self, fullcircle=360.0):
        self._fullcircle = float(fullcircle)

    def radians(self):
        self._fullcircle = 2 * math.pi

    # -- pen -----------------------------------------------------------------

    def pendown(self):
        self._down = True
        self._sync()

    pd = down = pendown

    def penup(self):
        self._down = False
        self._sync()

    pu = up = penup

    def isdown(self):
        return self._down

    def pensize(self, width=None):
        if width is None:
            return self._pensize
        self._pensize = width
        self._sync(size=True)

    width = pensize

    def pen(self, pen=None, **pendict):
        state = {'shown': self._visible, 'pendown': self._down,
                 'pencolor': self._pencolor, 'fillcolor': self._fillcolor,
                 'pensize': self._pensize, 'speed': self._speed}
        if pen is None and not pendict:
            return state
        settings = dict(pen or {}, **pendict)
        if 'pendown' in settings:
            self._down = bool(settings['pendown'])
        if 'pencolor' in settings:
            self._pencolor = settings['pencolor']
        if 'fillcolor' in settings:
            self._fillcolor = settings['fillcolor']
        if 'pensize' in settings:
            self._pensize = settings['pensize']
        if 'speed' in settings:
            self.speed(settings['speed'])
        if 'shown' in settings:
            self._visible = bool(settings['shown'])
        self._sync(color=True, size=True, show=True)

    def pencolor(self, *args):
        if not args:
            return self._pencolor
        self._pencolor = _color_value(args, self.screen._colormode)
        self._sync(color=True)

    def fillcolor(self, *args):
        if not args:
            return self._fillcolor
        self._fillcolor = _color_value(args, self.screen._colormode)

    def color(self, *args):
        if not args:
            return self._pencolor, self._fillcolor
        if len(args) == 1:
            self.pencolor(args[0])
            self.fillcolor(args[0])
        elif len(args) == 2:
            self.pencolor(args[0])
            self.fillcolor(args[1])
        else:
            self.pencolor(*args)
            self.fillcolor(*args)

    def filling(self):
        return self._filling

    def begin_fill(self):
        self._filling = True
        self._fill_path = [(self._x, self._y)]

    def end_fill(self):
        if self._filling and len(self._fill_path) > 2:
            self._send('fill', points=self._fill_path,
                       color=_css(self._fillcolor))
            # the outline is drawn again on top of the fill, as in Tk
            if self._down:
                self._send('polyline', points=self._fill_path,
                           color=_css(self._pencolor), size=self._pensize)
        self._filling = False
        self._fill_path = []

    def reset(self):
        self._pencolor = self._fillcolor = 'black'
        self._pensize = 1
        self._visible = True
        self._filling = False
        self._fullcircle = 360.0
        self._send('clearmine')
        self._init_state()

    def clear(self):
        self._send('clearmine')

    def write(self, arg, move=False, align='left',
              font=('Arial', 8, 'normal')):
        font = tuple(font) + ('Arial', 8, 'normal')[len(tuple(font)):]
        self._send('write', x=self._x, y=self._y, text=str(arg),
                   align=align, font=list(font[:3]),
                   color=_css(self._pencolor))
        if move:
            self._goto(self._x + len(str(arg)) * font[1] * 0.6, self._y,
                       duration=0)

    # -- visibility & shape -------------------------------------------------

    def showturtle(self):
        self._visible = True
        self._sync(show=True)

    st = showturtle

    def hideturtle(self):
        self._visible = False
        self._sync(show=True)

    ht = hideturtle

    def isvisible(self):
        return self._visible

    def shape(self, name=None):
        if name is None:
            return self._shape
        self._shape = name
        self._sync(show=True)

    def shapesize(self, stretch_wid=None, stretch_len=None, outline=None):
        if stretch_wid is None and stretch_len is None:
            return self._stretch + (1,)
        stretch_len = stretch_wid if stretch_len is None else stretch_len
        self._stretch = (stretch_wid, stretch_len)
        self._sync(show=True)

    turtlesize = shapesize

    def resizemode(self, rmode=None):
        return 'noresize'

    # -- events --------------------------------------------------------------

    def onclick(self, fun, btn=1, add=None):
        if fun is None:
            self._clicks.clear()
        elif add:
            self._clicks.append(fun)
        else:
            self._clicks[:] = [fun]
        self._send('clickable', on=bool(self._clicks))

    def onrelease(self, fun, btn=1, add=None):
        pass

    def ondrag(self, fun, btn=1, add=None):
        pass

    # -- misc ------------------------------------------------------------------

    def getturtle(self):
        return self

    getpen = getturtle

    def getscreen(self):
        return self.screen

    def clone(self):
        twin = Turtle()
        twin.penup()
        twin.goto(self._x, self._y)
        twin._angle = self._angle
        twin._down = self._down
        twin._pencolor, twin._fillcolor = self._pencolor, self._fillcolor
        twin._pensize = self._pensize
        twin._sync(color=True, size=True, show=True)
        return twin

    def __repr__(self):
        return '<turtle.Turtle object>'


class Turtle(RawTurtle):
    pass


Pen = Turtle
RawPen = RawTurtle

_default = None


def _turtle():
    global _default
    if _default is None:
        Screen()
        _default = Turtle()
    return _default


def _reset():
    """Forget all turtles (called by the runner before every run)."""
    global _screen, _default
    _screen = None
    _default = None
    _timers.clear()
    RawTurtle._count = 0


def _dispatch_key(key):
    if _screen is None:
        return 0
    ran = 0
    for name in (key, 'any key'):
        fun = _screen._keys.get(name)
        if fun is not None:
            fun()
            ran += 1
    return ran


def _dispatch_click(x, y, turtle_id=None):
    if _screen is None:
        return 0
    ran = 0
    if turtle_id is not None:
        for t in _screen._turtles:
            if t._id == turtle_id:
                for fun in list(t._clicks):
                    fun(x, y)
                    ran += 1
    for fun in list(_screen._clicks):
        fun(x, y)
        ran += 1
    return ran


def _dispatch_timer(n):
    if 0 <= n < len(_timers) and _timers[n] is not None:
        fun, _ = _timers[n]
        _timers[n] = None
        fun()
        return 1
    return 0


def _has_listeners():
    return _screen is not None and bool(
        _screen._keys or _screen._clicks or any(_timers) or
        any(t._clicks for t in _screen._turtles))


# -- colors -------------------------------------------------------------------

def _color_arg(args, colormode):
    if len(args) == 1:
        args = args[0]
    if isinstance(args, str):
        return args
    if len(args) == 3:
        r, g, b = args
        if colormode == 1.0:
            if not all(0 <= c <= 1 for c in (r, g, b)):
                raise TurtleGraphicsError('bad color sequence: %r'
                                          % (tuple(args),))
            r, g, b = (round(c * 255) for c in (r, g, b))
        return (int(r), int(g), int(b))
    raise TurtleGraphicsError('bad color arguments: %r' % (args,))


def _color_value(args, colormode):
    """What pencolor() & co. remember (and report back)."""
    value = _color_arg(args, colormode)
    if isinstance(value, str):
        return value
    if colormode == 1.0:
        return tuple(c / 255 for c in value)
    return value


def _css(color):
    if isinstance(color, str):
        return color
    if isinstance(color, (tuple, list)) and len(color) == 3:
        if all(isinstance(c, float) and 0 <= c <= 1 for c in color):
            color = [round(c * 255) for c in color]
        return 'rgb(%d, %d, %d)' % tuple(int(c) for c in color)
    return 'black'


def _key_name(key):
    names = {'Up': 'up arrow', 'Down': 'down arrow', 'Left': 'left arrow',
             'Right': 'right arrow', 'space': 'space', ' ': 'space',
             'Return': 'enter', 'Escape': 'escape', 'BackSpace': 'backspace'}
    if key is None:
        return 'any key'
    return names.get(key, key.lower() if len(key) == 1 else key)


def _round(value):
    value = round(value, 10)
    return value + 0.0


# -- module-level functions bound to the default turtle / the screen ---------

def _make_turtle_function(name):
    def function(*args, **kwargs):
        return getattr(_turtle(), name)(*args, **kwargs)
    function.__name__ = name
    function.__doc__ = getattr(RawTurtle, name).__doc__
    return function


def _make_screen_function(name):
    def function(*args, **kwargs):
        return getattr(Screen(), name)(*args, **kwargs)
    function.__name__ = name
    function.__doc__ = getattr(TurtleScreen, name).__doc__
    return function


_SCREEN_FUNCTIONS = [
    'bgcolor', 'bgpic', 'clearscreen', 'resetscreen', 'screensize', 'setup',
    'title', 'tracer', 'update', 'delay', 'mode', 'colormode',
    'window_width', 'window_height', 'listen', 'onkey', 'onkeypress',
    'onkeyrelease', 'onscreenclick', 'ontimer', 'mainloop', 'done',
    'exitonclick', 'bye', 'textinput', 'numinput', 'turtles', 'getcanvas',
    'getshapes', 'register_shape', 'addshape',
]

for _name in __all__:
    if _name in ('Turtle', 'RawTurtle', 'Pen', 'RawPen', 'Screen',
                 'TurtleScreen', 'Vec2D', 'Terminator',
                 'TurtleGraphicsError'):
        continue
    if _name in _SCREEN_FUNCTIONS:
        globals()[_name] = _make_screen_function(_name)
    else:
        globals()[_name] = _make_turtle_function(_name)
del _name
