"""turtle - turtle graphics on the Snap! stage.

A re-implementation of the commonly used part of CPython's ``turtle``
module (which needs Tk, and Tk does not exist in a browser). The first
turtle is the Snap! sprite the program belongs to; further ``Turtle()``
objects are temporary clones of it. The canvas is the Snap! stage: the
origin is its centre and it is 480 x 360 steps unless the project changed
that.

The turtle's state lives here in Python, so questions such as
``position()`` are answered at once; drawing is sent to the stage and
paced by ``speed()`` like the original.

Not implemented: custom shapes, ``undo``, ``onscreenclick`` and the Tk
specific parts (``getcanvas``, ``RawTurtle``...).
"""

import math

import snap as _snap
import snapide as _ide

__all__ = [
    "Turtle", "Pen", "Screen", "Vec2D", "TurtleGraphicsError", "Terminator",
    # motion
    "forward", "fd", "backward", "bk", "back", "right", "rt", "left", "lt",
    "goto", "setpos", "setposition", "teleport", "setx", "sety",
    "setheading", "seth", "home", "circle", "dot", "stamp", "speed",
    # state
    "position", "pos", "towards", "xcor", "ycor", "heading", "distance",
    "degrees", "radians",
    # pen
    "pendown", "pd", "down", "penup", "pu", "up", "pensize", "width",
    "isdown", "color", "pencolor", "fillcolor", "filling", "begin_fill",
    "end_fill", "reset", "clear", "write",
    # appearance
    "showturtle", "st", "hideturtle", "ht", "isvisible", "shape",
    "shapesize", "turtlesize",
    # screen
    "bgcolor", "title", "setup", "screensize", "window_width",
    "window_height", "tracer", "update", "delay", "colormode", "mode",
    "mainloop", "done", "exitonclick", "bye", "listen", "onkey",
    "onkeypress", "onkeyrelease", "ontimer", "textinput", "numinput",
    "turtles", "getscreen", "getturtle", "getpen", "clearscreen",
    "resetscreen",
]


class TurtleGraphicsError(Exception):
    pass


class Terminator(Exception):
    pass


class Vec2D(tuple):
    """A 2D vector, as in the original module."""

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

    def __rmul__(self, other):
        return Vec2D(self[0] * other, self[1] * other)

    def __neg__(self):
        return Vec2D(-self[0], -self[1])

    def __abs__(self):
        return math.hypot(*self)

    def rotate(self, angle):
        c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
        return Vec2D(self[0] * c - self[1] * s, self[0] * s + self[1] * c)

    def __repr__(self):
        return "(%.2f,%.2f)" % self


_KEYS = {
    "Up": "up arrow", "Down": "down arrow", "Left": "left arrow",
    "Right": "right arrow", "Return": "enter", "space": "space",
    "Escape": "esc", "Tab": "tab", "BackSpace": "backspace",
}


class _Screen:
    """The one and only screen: the Snap! stage."""

    def __init__(self):
        self._turtles = []
        self._tracing = 1
        self._colormode = 1.0
        self._bgcolor = "white"
        self._size = None
        self._run = None
        self._counter = 0

    # the screen belongs to one run of a program
    def _check(self):
        if self._run != _ide.state.generation:
            self._run = _ide.state.generation
            self._turtles = []
            self._tracing = 1
            self._colormode = 1.0
            self._bgcolor = "white"
            self._counter = 0
            _ide.op("special", _snap._current(), "clear", [])

    def _dimensions(self):
        if self._size is None:
            try:
                info = _ide.request("stage")
                self._size = (info["width"], info["height"])
            except Exception:  # no blocking calls available
                self._size = (480, 360)
        return self._size

    def _color(self, *args):
        if len(args) == 1 and isinstance(args[0], str):
            return _snap.color(args[0])
        if len(args) == 1:
            args = tuple(args[0])
        for part in args:
            if not 0 <= part <= self._colormode:
                raise TurtleGraphicsError(f"bad color sequence: {args!r}")
        return _snap.color(args, mode=self._colormode)

    def bgcolor(self, *args):
        self._check()
        if not args:
            return self._bgcolor
        self._bgcolor = args[0] if len(args) == 1 else tuple(args)
        _ide.op("special", _snap._current(), "bgcolor", [self._color(*args)])

    def colormode(self, cmode=None):
        if cmode is None:
            return self._colormode
        if cmode not in (1, 1.0, 255):
            raise TurtleGraphicsError(f"bad colormode: {cmode!r}")
        self._colormode = 255 if cmode == 255 else 1.0

    def tracer(self, n=None, delay=None):
        self._check()
        if n is None:
            return self._tracing
        self._tracing = int(n)
        if self._tracing:
            self.update()

    def update(self):
        _ide._wait_frame()

    def delay(self, delay=None):
        return 0 if delay is None else None

    def title(self, titlestring):
        pass

    def setup(self, width=None, height=None, startx=None, starty=None):
        self._check()

    def screensize(self, canvwidth=None, canvheight=None, bg=None):
        if bg is not None:
            self.bgcolor(bg)
        return self._dimensions()

    def window_width(self):
        return self._dimensions()[0]

    def window_height(self):
        return self._dimensions()[1]

    def mode(self, mode=None):
        if mode is None:
            return "standard"
        if mode != "standard":
            raise TurtleGraphicsError("only the standard mode is available")

    def turtles(self):
        return list(self._turtles)

    def clear(self):
        self._check()
        for turtle in self._turtles[1:]:
            turtle._remove()
        del self._turtles[1:]
        _ide.op("special", _snap._current(), "clear", [])
        self.bgcolor("white")

    clearscreen = clear

    def reset(self):
        for turtle in self._turtles:
            turtle.reset()

    resetscreen = reset

    # events: keys go through the same machinery as @when_key_pressed
    def listen(self, xdummy=None, ydummy=None):
        pass

    def onkey(self, fun, key):
        if fun is not None:
            _ide.register("key", _KEYS.get(key, str(key).lower()), fun)

    onkeypress = onkeyrelease = onkey

    def ontimer(self, fun, t=0):
        def later():
            _ide.sleep(t / 1000)
            fun()
        _ide.spawn(later)

    def textinput(self, title, prompt):
        return input(prompt + " ")

    def numinput(self, title, prompt, default=None, minval=None, maxval=None):
        while True:
            text = input(prompt + " ")
            if not text and default is not None:
                return default
            try:
                number = float(text)
            except ValueError:
                print("Please enter a number.")
                continue
            if minval is not None and number < minval:
                print(f"The smallest allowed value is {minval}.")
            elif maxval is not None and number > maxval:
                print(f"The largest allowed value is {maxval}.")
            else:
                return number

    def mainloop(self):
        """Show what was drawn. Key handlers registered with onkey() keep
        the program alive until it is stopped."""
        _ide._wait_frame()

    done = mainloop
    exitonclick = mainloop

    def bye(self):
        pass

    def getcanvas(self):
        raise TurtleGraphicsError("there is no Tk canvas in the browser")


_screen = _Screen()


def Screen():
    """Return the screen (the Snap! stage)."""
    _screen._check()
    return _screen


class Turtle:
    """A turtle. The first one is the program's Snap! sprite."""

    def __init__(self, shape="classic", undobuffersize=1000, visible=True):
        screen = Screen()
        self._screen = screen
        if not screen._turtles:
            self._target = _snap._current()
        else:
            screen._counter += 1
            self._target = "#%d" % screen._counter
            _ide.op("special", screen._turtles[0]._target, "new_turtle",
                    [self._target])
        screen._turtles.append(self)
        self._shape = shape
        self._full = 360.0
        self._speed = 3
        self._init_state()
        self._send_state()
        if not visible:
            self.hideturtle()

    # -- plumbing ---------------------------------------------------------

    def _init_state(self):
        self._x = 0.0
        self._y = 0.0
        self._heading = 0.0  # degrees, 0 = east, counterclockwise
        self._down = True
        self._pensize = 1
        self._pencolor = "black"
        self._fillcolor = "black"
        self._pen_rgba = [0, 0, 0, 1]
        self._fill_rgba = [0, 0, 0, 1]
        self._visible = True
        self._fill_path = None
        self._fill_lines = []

    def _op(self, selector, *args):
        _ide.op("call", self._target, selector, list(args))

    def _special(self, name, *args):
        _ide.op("special", self._target, name, list(args))

    def _send_state(self):
        self._op("up")
        self._op("gotoXY", 0, 0)
        self._op("setHeading", 90)
        self._op("setColor", self._pen_rgba)
        self._op("setSize", 1)
        self._op("down")
        self._op("show")

    def _remove(self):
        self._special("remove_turtle")

    def _animated(self):
        return self._speed != 0 and self._screen._tracing

    def _pause(self):
        """One animation step: let the stage draw."""
        if self._animated():
            _ide._wait_frame()
        elif len(_ide.state.ops) > 400:
            _ide.throttle()

    def _move_to(self, x, y):
        """Draw (or just move) to an absolute position, animated."""
        distance = math.hypot(x - self._x, y - self._y)
        if self._animated() and distance:
            stride = 2.5 * self._speed if self._speed else distance
            steps = max(1, int(math.ceil(distance / max(stride, 0.1))))
            start_x, start_y = self._x, self._y
            for step in range(1, steps + 1):
                self._op("gotoXY",
                         start_x + (x - start_x) * step / steps,
                         start_y + (y - start_y) * step / steps)
                _ide._wait_frame()
        else:
            self._op("gotoXY", x, y)
            self._pause()
        if self._fill_path is not None:
            self._fill_path.append((x, y))
            if self._down:
                self._fill_lines.append(
                    [self._x, self._y, x, y, self._pen_rgba, self._pensize])
        self._x, self._y = x, y

    def _rotate(self, angle):
        """Turn counterclockwise by ``angle`` degrees, animated."""
        if not angle:
            return
        if self._animated() and self._visible:
            stride = 6.0 * self._speed
            steps = max(1, int(math.ceil(abs(angle) / stride)))
            for _ in range(steps):
                self._op("turnLeft", angle / steps)
                _ide._wait_frame()
        else:
            self._op("turnLeft", angle)
        self._heading = (self._heading + angle) % 360.0

    def _to_degrees(self, angle):
        return angle * 360.0 / self._full

    def _from_degrees(self, angle):
        return angle * self._full / 360.0

    # -- motion -----------------------------------------------------------

    def forward(self, distance):
        heading = math.radians(self._heading)
        self._move_to(self._x + distance * math.cos(heading),
                      self._y + distance * math.sin(heading))

    fd = forward

    def back(self, distance):
        self.forward(-distance)

    bk = backward = back

    def right(self, angle):
        self._rotate(-self._to_degrees(angle))

    rt = right

    def left(self, angle):
        self._rotate(self._to_degrees(angle))

    lt = left

    def goto(self, x, y=None):
        if y is None:
            x, y = x
        self._move_to(float(x), float(y))

    setpos = setposition = goto

    def teleport(self, x=None, y=None, *, fill_gap=False):
        was_down = self._down
        if was_down and not fill_gap:
            self.penup()
        self._op("gotoXY",
                 self._x if x is None else x, self._y if y is None else y)
        self._x = self._x if x is None else float(x)
        self._y = self._y if y is None else float(y)
        if was_down and not fill_gap:
            self.pendown()

    def setx(self, x):
        self._move_to(float(x), self._y)

    def sety(self, y):
        self._move_to(self._x, float(y))

    def setheading(self, to_angle):
        target = self._to_degrees(to_angle) % 360.0
        delta = (target - self._heading) % 360.0
        if delta > 180:
            delta -= 360
        self._rotate(delta)
        self._heading = target
        self._op("setHeading", 90 - target)

    seth = setheading

    def home(self):
        self.goto(0, 0)
        self.setheading(0)

    def circle(self, radius, extent=None, steps=None):
        if extent is None:
            extent = self._full
        extent = self._to_degrees(extent)
        if steps is None:
            frac = abs(extent) / 360.0
            steps = 1 + int(min(11 + abs(radius) / 6.0, 59.0) * frac)
        w = 1.0 * extent / steps
        w2 = 0.5 * w
        length = 2.0 * radius * math.sin(math.radians(w2))
        if radius < 0:
            length, w, w2 = -length, -w, -w2
        speed, self._speed = self._speed, 0
        animated = speed != 0 and self._screen._tracing
        try:
            self._rotate(w2)
            for _ in range(steps):
                self.forward(length)
                self._rotate(w)
                if animated:
                    _ide._wait_frame()
            self._rotate(-w2)
        finally:
            self._speed = speed

    def dot(self, size=None, *color):
        if size is not None and not isinstance(size, (int, float)):
            color = (size,) + color
            size = None
        if size is None:
            size = max(self._pensize + 4, self._pensize * 2)
        rgba = self._screen._color(*color) if color else self._pen_rgba
        self._special("dot", self._x, self._y, size, rgba)
        self._pause()

    def stamp(self):
        self._op("doStamp")
        return 0

    def clearstamp(self, stampid):
        pass

    def clearstamps(self, n=None):
        pass

    def undo(self):
        raise TurtleGraphicsError("undo is not available on the Snap! stage")

    def speed(self, speed=None):
        speeds = {"fastest": 0, "fast": 10, "normal": 6, "slow": 3,
                  "slowest": 1}
        if speed is None:
            return self._speed
        if speed in speeds:
            speed = speeds[speed]
        elif 0.5 < speed < 10.5:
            speed = int(round(speed))
        else:
            speed = 0
        self._speed = speed

    # -- state ------------------------------------------------------------

    def position(self):
        return Vec2D(self._x, self._y)

    pos = position

    def xcor(self):
        return self._x

    def ycor(self):
        return self._y

    def heading(self):
        return self._from_degrees(self._heading)

    def towards(self, x, y=None):
        if y is None:
            x, y = x.position() if isinstance(x, Turtle) else x
        angle = math.degrees(math.atan2(y - self._y, x - self._x)) % 360.0
        return self._from_degrees(angle)

    def distance(self, x, y=None):
        if y is None:
            x, y = x.position() if isinstance(x, Turtle) else x
        return math.hypot(x - self._x, y - self._y)

    def degrees(self, fullcircle=360.0):
        self._full = fullcircle

    def radians(self):
        self._full = 2 * math.pi

    # -- pen --------------------------------------------------------------

    def pendown(self):
        if not self._down:
            self._down = True
            self._op("down")

    pd = down = pendown

    def penup(self):
        if self._down:
            self._down = False
            self._op("up")

    pu = up = penup

    def isdown(self):
        return self._down

    def pensize(self, width=None):
        if width is None:
            return self._pensize
        self._pensize = width
        self._op("setSize", width)

    width = pensize

    def pencolor(self, *args):
        if not args:
            return self._pencolor
        self._pen_rgba = self._screen._color(*args)
        self._pencolor = args[0] if len(args) == 1 else tuple(args)
        self._op("setColor", self._pen_rgba)

    def fillcolor(self, *args):
        if not args:
            return self._fillcolor
        self._fill_rgba = self._screen._color(*args)
        self._fillcolor = args[0] if len(args) == 1 else tuple(args)

    def color(self, *args):
        if not args:
            return self._pencolor, self._fillcolor
        if len(args) == 2:
            self.pencolor(args[0])
            self.fillcolor(args[1])
        else:
            self.pencolor(*args)
            self.fillcolor(*args)

    def filling(self):
        return self._fill_path is not None

    def begin_fill(self):
        self._fill_path = [(self._x, self._y)]
        self._fill_lines = []

    def end_fill(self):
        if self._fill_path is not None and len(self._fill_path) > 2:
            self._special("fill", self._fill_path, self._fill_rgba,
                          self._fill_lines)
            self._pause()
        self._fill_path = None
        self._fill_lines = []

    def clear(self):
        """Erase the drawings (of all turtles: the stage has one layer)."""
        self._special("clear")

    def reset(self):
        self.clear()
        self._init_state()
        self._send_state()

    def write(self, arg, move=False, align="left",
              font=("Arial", 8, "normal")):
        font = tuple(font) + ("Arial", 8, "normal")[len(tuple(font)):]
        self._special("text", self._x, self._y, str(arg), self._pen_rgba,
                      align, font[0], font[1], font[2])
        self._pause()

    # -- appearance -------------------------------------------------------

    def showturtle(self):
        self._visible = True
        self._op("show")

    st = showturtle

    def hideturtle(self):
        self._visible = False
        self._op("hide")

    ht = hideturtle

    def isvisible(self):
        return self._visible

    def shape(self, name=None):
        if name is None:
            return self._shape
        self._shape = name

    def shapesize(self, stretch_wid=None, stretch_len=None, outline=None):
        if stretch_wid is None:
            return (1.0, 1.0, 1)
        self._op("setScale", 100 * float(stretch_len or stretch_wid))

    turtlesize = shapesize

    def getscreen(self):
        return self._screen

    def getturtle(self):
        return self

    getpen = getturtle

    def clone(self):
        other = Turtle(self._shape)
        other.penup()
        other.goto(self._x, self._y)
        other.setheading(self.heading())
        if self._down:
            other.pendown()
        other.pencolor(self._pencolor)
        other.fillcolor(self._fillcolor)
        other.pensize(self._pensize)
        other.speed(self._speed)
        return other

    def __repr__(self):
        return f"<Turtle at ({self._x:.2f}, {self._y:.2f})>"


Pen = Turtle


# ---------------------------------------------------------------------------
# module-level functions act on an anonymous default turtle / the screen
# ---------------------------------------------------------------------------

def _default():
    screen = Screen()
    if not screen._turtles:
        Turtle()
    return screen._turtles[0]


def _turtle_function(name):
    def function(*args, **kwargs):
        return getattr(_default(), name)(*args, **kwargs)
    function.__name__ = function.__qualname__ = name
    function.__doc__ = getattr(Turtle, name).__doc__
    return function


def _screen_function(name):
    def function(*args, **kwargs):
        return getattr(Screen(), name)(*args, **kwargs)
    function.__name__ = function.__qualname__ = name
    function.__doc__ = getattr(_Screen, name).__doc__
    return function


for _name in __all__:
    if _name in globals():
        continue
    if hasattr(Turtle, _name):
        globals()[_name] = _turtle_function(_name)
    elif hasattr(_Screen, _name):
        globals()[_name] = _screen_function(_name)
del _name
