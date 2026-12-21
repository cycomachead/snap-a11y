# turtle - turtle graphics on the Snap! stage.
#
# Part of Snap! (https://snap.berkeley.edu), AGPL-3.0-or-later.
#
# CPython's turtle module is built on Tk, which a browser does not have.
# This one has the same names, defaults and coordinate system, and draws
# with Snap!'s own pen: a turtle is a sprite. The first turtle of a program
# is the sprite the code belongs to; every further Turtle() is a temporary
# sprite that is gone when the program stops.
#
#     import turtle
#     t = turtle.Turtle()
#     for _ in range(4):
#         t.forward(100)
#         t.left(90)
#
# What is different from CPython's module is listed in the manual
# (docs/python/manual): the turtle's picture is Snap!'s arrow whatever
# shape() says, clear() wipes the whole stage, there is no undo().

import math

import _snaprt as _rt
import snap as _snap
from pyodide.ffi import JsException

__all__ = [
    "Turtle", "RawTurtle", "Pen", "RawPen", "Screen", "TurtleScreen",
    "Vec2D", "Shape", "Terminator", "TurtleGraphicsError",
    "done", "mainloop",
]


class TurtleGraphicsError(Exception):
    """Some turtle graphics error."""


class Terminator(Exception):
    """Raised by CPython's turtle when the window is closed; never here."""


class Vec2D(tuple):
    """A point or a vector: a tuple of two numbers that can be added,
    subtracted, scaled and rotated."""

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
        if isinstance(other, (int, float)):
            return Vec2D(self[0] * other, self[1] * other)
        return NotImplemented

    def __neg__(self):
        return Vec2D(-self[0], -self[1])

    def __abs__(self):
        return math.hypot(*self)

    def rotate(self, angle):
        """The vector turned counter-clockwise by angle (in degrees)."""
        c = math.cos(math.radians(angle))
        s = math.sin(math.radians(angle))
        return Vec2D(self[0] * c - self[1] * s, self[0] * s + self[1] * c)

    def __getnewargs__(self):
        return (self[0], self[1])

    def __repr__(self):
        # (after a full circle a turtle is back at 0, give or take a
        # rounding error: that is not shown as -0.00)
        return "(%.2f,%.2f)" % (self[0] + 0.0 if abs(self[0]) >= 0.005
                                else 0.0,
                                self[1] + 0.0 if abs(self[1]) >= 0.005
                                else 0.0)


class Shape:
    """Accepted for compatibility; the turtle looks like Snap!'s arrow."""

    def __init__(self, type_, data=None):
        self._type = type_
        self._data = data

    def addcomponent(self, poly, fill, outline=None):
        pass


# colours ##################################################################

_COLORS = {
    "aliceblue": "f0f8ff", "antiquewhite": "faebd7", "aqua": "00ffff",
    "aquamarine": "7fffd4", "azure": "f0ffff", "beige": "f5f5dc",
    "bisque": "ffe4c4", "black": "000000", "blanchedalmond": "ffebcd",
    "blue": "0000ff", "blueviolet": "8a2be2", "brown": "a52a2a",
    "burlywood": "deb887", "cadetblue": "5f9ea0", "chartreuse": "7fff00",
    "chocolate": "d2691e", "coral": "ff7f50", "cornflowerblue": "6495ed",
    "cornsilk": "fff8dc", "crimson": "dc143c", "cyan": "00ffff",
    "darkblue": "00008b", "darkcyan": "008b8b", "darkgoldenrod": "b8860b",
    "darkgray": "a9a9a9", "darkgreen": "006400", "darkgrey": "a9a9a9",
    "darkkhaki": "bdb76b", "darkmagenta": "8b008b",
    "darkolivegreen": "556b2f", "darkorange": "ff8c00",
    "darkorchid": "9932cc", "darkred": "8b0000", "darksalmon": "e9967a",
    "darkseagreen": "8fbc8f", "darkslateblue": "483d8b",
    "darkslategray": "2f4f4f", "darkslategrey": "2f4f4f",
    "darkturquoise": "00ced1", "darkviolet": "9400d3", "deeppink": "ff1493",
    "deepskyblue": "00bfff", "dimgray": "696969", "dimgrey": "696969",
    "dodgerblue": "1e90ff", "firebrick": "b22222", "floralwhite": "fffaf0",
    "forestgreen": "228b22", "fuchsia": "ff00ff", "gainsboro": "dcdcdc",
    "ghostwhite": "f8f8ff", "gold": "ffd700", "goldenrod": "daa520",
    "gray": "808080", "green": "008000", "greenyellow": "adff2f",
    "grey": "808080", "honeydew": "f0fff0", "hotpink": "ff69b4",
    "indianred": "cd5c5c", "indigo": "4b0082", "ivory": "fffff0",
    "khaki": "f0e68c", "lavender": "e6e6fa", "lavenderblush": "fff0f5",
    "lawngreen": "7cfc00", "lemonchiffon": "fffacd", "lightblue": "add8e6",
    "lightcoral": "f08080", "lightcyan": "e0ffff",
    "lightgoldenrodyellow": "fafad2", "lightgray": "d3d3d3",
    "lightgreen": "90ee90", "lightgrey": "d3d3d3", "lightpink": "ffb6c1",
    "lightsalmon": "ffa07a", "lightseagreen": "20b2aa",
    "lightskyblue": "87cefa", "lightslategray": "778899",
    "lightslategrey": "778899", "lightsteelblue": "b0c4de",
    "lightyellow": "ffffe0", "lime": "00ff00", "limegreen": "32cd32",
    "linen": "faf0e6", "magenta": "ff00ff", "maroon": "800000",
    "mediumaquamarine": "66cdaa", "mediumblue": "0000cd",
    "mediumorchid": "ba55d3", "mediumpurple": "9370db",
    "mediumseagreen": "3cb371", "mediumslateblue": "7b68ee",
    "mediumspringgreen": "00fa9a", "mediumturquoise": "48d1cc",
    "mediumvioletred": "c71585", "midnightblue": "191970",
    "mintcream": "f5fffa", "mistyrose": "ffe4e1", "moccasin": "ffe4b5",
    "navajowhite": "ffdead", "navy": "000080", "oldlace": "fdf5e6",
    "olive": "808000", "olivedrab": "6b8e23", "orange": "ffa500",
    "orangered": "ff4500", "orchid": "da70d6", "palegoldenrod": "eee8aa",
    "palegreen": "98fb98", "paleturquoise": "afeeee",
    "palevioletred": "db7093", "papayawhip": "ffefd5", "peachpuff": "ffdab9",
    "peru": "cd853f", "pink": "ffc0cb", "plum": "dda0dd",
    "powderblue": "b0e0e6", "purple": "800080", "rebeccapurple": "663399",
    "red": "ff0000", "rosybrown": "bc8f8f", "royalblue": "4169e1",
    "saddlebrown": "8b4513", "salmon": "fa8072", "sandybrown": "f4a460",
    "seagreen": "2e8b57", "seashell": "fff5ee", "sienna": "a0522d",
    "silver": "c0c0c0", "skyblue": "87ceeb", "slateblue": "6a5acd",
    "slategray": "708090", "slategrey": "708090", "snow": "fffafa",
    "springgreen": "00ff7f", "steelblue": "4682b4", "tan": "d2b48c",
    "teal": "008080", "thistle": "d8bfd8", "tomato": "ff6347",
    "turquoise": "40e0d0", "violet": "ee82ee", "wheat": "f5deb3",
    "white": "ffffff", "whitesmoke": "f5f5f5", "yellow": "ffff00",
    "yellowgreen": "9acd32",
}


def _rgb(args, mode):
    """A colour as given to color(), pencolor() ...: a name, "#rrggbb", a
    tuple (r, g, b) or three numbers, in the colour mode of the screen.
    Answers (r, g, b) with each from 0 to 255."""
    if len(args) == 1:
        args = args[0]
    if isinstance(args, str):
        text = args.strip().lower().replace(" ", "")
        if text.startswith("#"):
            digits = text[1:]
            if len(digits) == 3:
                digits = "".join(d + d for d in digits)
        else:
            digits = _COLORS.get(text)
        try:
            if digits is None or len(digits) != 6:
                raise ValueError
            return tuple(int(digits[i:i + 2], 16) for i in (0, 2, 4))
        except ValueError:
            raise TurtleGraphicsError(f"bad color string: {args}") from None
    try:
        red, green, blue = args
    except (TypeError, ValueError):
        raise TurtleGraphicsError(
            f"bad color arguments: {args}") from None
    if not all(0 <= value <= mode for value in (red, green, blue)):
        raise TurtleGraphicsError(f"bad color sequence: {args!r}")
    scale = 255 / mode
    return tuple(round(value * scale) for value in (red, green, blue))


def _css(rgb):
    return "rgb(%d, %d, %d)" % rgb


# talking to Snap! #########################################################

def _snap_call(morph, selector, *args):
    """Call a Snap! primitive on a sprite. Unlike the functions of the snap
    module this does not ask for "one loop iteration per frame": how fast a
    turtle draws is the turtle's own business (speed, tracer)."""
    _rt.host.pushReceiver(morph)
    try:
        result = _rt.host.call(selector, *args)
    except JsException as error:
        raise TurtleGraphicsError(_rt._message_of(error)) from None
    finally:
        _rt.host.popReceiver()
    if type(result) is str and result == _rt.PENDING:
        return _rt.suspend("pending")
    return result


def _can_wait():
    return _rt._current is not None and _rt.can_run_sync()


# the screen ###############################################################

_KEYS = {
    "Up": "up arrow", "Down": "down arrow", "Left": "left arrow",
    "Right": "right arrow", "Return": "enter", "Escape": "esc",
    "BackSpace": "backspace", "Tab": "tab", "Delete": "delete",
    "space": "space", " ": "space",
}


class TurtleScreen:
    """The stage, as turtle programs know it. There is one: Screen()."""

    def __init__(self):
        self._reset_state()

    def _reset_state(self):
        self._colormode = 1.0
        self._mode = "standard"
        self._tracer = 1
        self._turtles = []
        self._default = None      # the turtle of the module's functions
        self._adopted = False     # has the program's own sprite a turtle?
        self._bgcolor = (255, 255, 255)
        self._fresh = True        # nothing was drawn yet in this run

    # the sprites behind the turtles

    def _home_sprite(self):
        """The sprite a new turtle is: the one the code belongs to for the
        first turtle of a program, a temporary one for every other."""
        morph = _rt.host.receiver()
        if self._fresh:
            self._fresh = False
            # a new program starts on an empty screen
            _rt.host.call("clear")
        if not self._adopted and morph is not None and \
                _rt.host.turtle.isSprite(morph):
            self._adopted = True
            return morph
        return _rt.host.turtle.newSprite()

    # looks

    def bgcolor(self, *args):
        """Set or answer the background colour of the stage."""
        if not args:
            return self._color_out(self._bgcolor)
        self._bgcolor = _rgb(args, self._colormode)
        _snap_call(_rt.host.turtle.stage(), "setBackgroundColor",
                   _snap.rgb(*self._bgcolor))

    def _color_out(self, rgb):
        if self._colormode == 255:
            return rgb
        return tuple(value / 255 for value in rgb)

    def colormode(self, cmode=None):
        """1.0 or 255: what the numbers of a colour go up to."""
        if cmode is None:
            return self._colormode
        if cmode == 1.0:
            self._colormode = float(cmode)
        elif cmode == 255:
            self._colormode = 255

    def mode(self, mode=None):
        """"standard" (0 degrees is east, angles counter-clockwise) or
        "logo" (0 degrees is north, clockwise - as in Snap!)."""
        if mode is None:
            return self._mode
        mode = mode.lower()
        if mode not in ("standard", "logo", "world"):
            raise TurtleGraphicsError(f"No turtle-graphics-mode {mode}")
        self._mode = "logo" if mode == "logo" else "standard"
        self.reset()

    def setup(self, width=None, height=None, startx=None, starty=None):
        """Make the stage width x height pixels."""
        if width is not None and height is not None:
            _rt.host.turtle.setSize(width, height)

    def screensize(self, canvwidth=None, canvheight=None, bg=None):
        if bg is not None:
            self.bgcolor(bg)
        if canvwidth is None and canvheight is None:
            return tuple(_rt.host.turtle.size())
        self.setup(canvwidth or self.window_width(),
                   canvheight or self.window_height())

    def window_width(self):
        return _rt.host.turtle.size()[0]

    def window_height(self):
        return _rt.host.turtle.size()[1]

    def title(self, titlestring):
        pass

    def bgpic(self, picname=None):
        return "nopic"

    def register_shape(self, name, shape=None):
        pass

    addshape = register_shape

    def getshapes(self):
        return ["arrow", "blank", "circle", "classic", "square", "triangle",
                "turtle"]

    def getcanvas(self):
        return None

    def turtles(self):
        return list(self._turtles)

    # animation

    def tracer(self, n=None, delay=None):
        """tracer(0): draw without showing every step; update() shows."""
        if n is None:
            return self._tracer
        self._tracer = int(n)

    def delay(self, delay=None):
        return 0 if delay is None else None

    def update(self):
        """Show what has been drawn so far."""
        if _can_wait():
            _rt.suspend("frame")

    # clearing

    def clear(self):
        """Delete all drawings and all turtles."""
        _rt.host.call("clear")
        for turtle in self._turtles:
            _rt.host.turtle.remove(turtle._morph)
        self._bgcolor = (255, 255, 255)
        _snap_call(_rt.host.turtle.stage(), "setBackgroundColor",
                   _snap.rgb(255, 255, 255))
        self._turtles = []
        self._default = None
        self._adopted = False

    clearscreen = clear

    def reset(self):
        """Put every turtle back to where and how it started."""
        _rt.host.call("clear")
        for turtle in self._turtles:
            turtle._start()

    resetscreen = reset

    # events

    def listen(self, xdummy=None, ydummy=None):
        pass

    def onkey(self, fun, key):
        """Call fun() when the key is pressed. Keys are named as in
        CPython's turtle ("Up", "space", "a"); Snap!'s names work too."""
        key = _KEYS.get(key, key)
        stage = _rt.host.turtle.stage()
        _rt._handlers[:] = [
            handler for handler in _rt._handlers
            if not (handler.get("turtle") and handler["kind"] == "key"
                    and handler["key"] == key)
        ]
        if fun is not None:
            _rt._handlers.append({
                "kind": "key", "key": key, "function": lambda *_: fun(),
                "receiver": stage, "thread": None, "turtle": True,
            })

    onkeypress = onkey
    onkeyrelease = onkey

    def onclick(self, fun, btn=1, add=None):
        """Call fun(x, y) when the stage is clicked."""
        _click_handler(_rt.host.turtle.stage(), fun, add)

    onscreenclick = onclick

    def ontimer(self, fun, t=0):
        """Call fun() after t milliseconds."""
        def later():
            _snap.wait(t / 1000)
            fun()
        _rt.host.spawn(later, (), _rt.host.receiver())

    def mainloop(self):
        """Where CPython's turtle waits for the window to be closed. Here
        the program simply goes on listening for keys and clicks until it
        is stopped."""

    done = mainloop

    def exitonclick(self):
        pass

    def bye(self):
        pass

    # asking

    def textinput(self, title, prompt):
        try:
            return input(f"{prompt} ")
        except EOFError:
            return None

    def numinput(self, title, prompt, default=None, minval=None,
                 maxval=None):
        while True:
            try:
                answer = input(f"{prompt} ")
            except EOFError:
                return None
            if answer.strip() == "" and default is not None:
                return float(default)
            try:
                number = float(answer)
            except ValueError:
                print("Not a number, try again.")
                continue
            if minval is not None and number < minval:
                print(f"The allowed minimum value is {minval}. Try again.")
                continue
            if maxval is not None and number > maxval:
                print(f"The allowed maximum value is {maxval}. Try again.")
                continue
            return number


def _click_handler(morph, fun, add):
    if not add:
        _rt._handlers[:] = [
            handler for handler in _rt._handlers
            if not (handler.get("turtle") and
                    handler["kind"] == "interaction" and
                    _rt.host.sameObject(handler["receiver"], morph))
        ]
    if fun is not None:
        def clicked():
            fun(_snap.mouse_x(), _snap.mouse_y())
        _rt._handlers.append({
            "kind": "interaction", "key": "clicked", "function": clicked,
            "receiver": morph, "thread": None, "turtle": True,
        })


_screen = TurtleScreen()


def Screen():
    """The screen: the Snap! stage."""
    return _screen


# every run of a program starts with a new screen
_rt.on_new_run(_screen._reset_state)


# turtles ##################################################################

class Turtle:
    """A turtle: a sprite with a pen."""

    def __init__(self, shape="classic", undobuffersize=1000, visible=True):
        self.screen = _screen
        self._morph = _screen._home_sprite()
        self._shape = shape
        self._visible = visible
        _screen._turtles.append(self)
        self._start()

    # the state a turtle starts in

    def _start(self):
        self._pencolor = (0, 0, 0)
        self._fillcolor = (0, 0, 0)
        self._speed = 3
        self._budget = 0.0       # pixels left to travel in this frame
        self._fill = None        # the corners of the shape being filled
        self._strokes = None
        self._do("up")
        self._do("gotoXY", 0, 0)
        self._do("setHeading", 90 if _screen._mode == "standard" else 0)
        self._do("setSize", 1)
        self._do("setScale", 100)
        self._do("setColor", _snap.rgb(0, 0, 0))
        self._do("down")
        self._do("show" if self._visible else "hide")

    def _do(self, selector, *args):
        return _snap_call(self._morph, selector, *args)

    # moving

    def _pace(self):
        """How many pixels the turtle travels per frame, None for "all at
        once"."""
        if self._speed == 0 or _screen._tracer == 0 or not _can_wait():
            return None
        thread = _rt._current
        if thread is not None and thread.warp:
            return None
        return self._speed * 5.0

    def _travel(self, distance):
        """Move along the heading, a frame's worth at a time."""
        pace = self._pace()
        remaining = abs(distance)
        sign = 1 if distance >= 0 else -1
        while remaining > 1e-9:
            if pace is None:
                step = remaining
            else:
                if self._budget <= 0:
                    _rt.suspend("frame")
                    self._budget = pace
                step = min(remaining, self._budget)
                self._budget -= step
            start = self._xy()
            self._do("forward", sign * step)
            self._moved(start)
            remaining -= step

    def _xy(self):
        return (self._do("xPosition"), self._do("yPosition"))

    def _moved(self, start):
        """Keep track of the shape that is being filled."""
        if self._fill is None:
            return
        end = self._xy()
        self._fill.append(end)
        if self._do("getPenDown"):
            self._strokes.extend([
                start[0], start[1], end[0], end[1],
                self._do("getPenAttribute", "size"), _css(self._pencolor),
            ])

    def forward(self, distance):
        """Move forward by the distance, drawing if the pen is down."""
        self._travel(distance)

    fd = forward

    def back(self, distance):
        """Move backward by the distance, without turning."""
        self._travel(-distance)

    bk = back
    backward = back

    def right(self, angle):
        """Turn right (clockwise) by the angle, in degrees."""
        self._do("turn", angle)

    rt = right

    def left(self, angle):
        """Turn left (counter-clockwise) by the angle, in degrees."""
        self._do("turnLeft", angle)

    lt = left

    def goto(self, x, y=None):
        """Move to the point, drawing if the pen is down."""
        if y is None:
            x, y = x
        start = self._xy()
        pace = self._pace()
        if pace is not None:
            # in a straight line, as far as the turtle gets per frame
            distance = math.hypot(x - start[0], y - start[1])
            steps = max(1, math.ceil(distance / pace))
            for step in range(1, steps):
                if self._budget <= 0:
                    _rt.suspend("frame")
                    self._budget = pace
                self._budget -= distance / steps
                self._do("gotoXY",
                         start[0] + (x - start[0]) * step / steps,
                         start[1] + (y - start[1]) * step / steps)
        self._do("gotoXY", x, y)
        self._moved(start)

    setpos = goto
    setposition = goto

    def teleport(self, x=None, y=None, *, fill_gap=False):
        """Move to the point without drawing."""
        was_down = self.isdown()
        here = self._xy()
        self._do("up")
        self._do("gotoXY", here[0] if x is None else x,
                 here[1] if y is None else y)
        if was_down:
            self._do("down")
        if self._fill is not None and not fill_gap:
            self._fill.append(self._xy())

    def setx(self, x):
        self.goto(x, self._xy()[1])

    def sety(self, y):
        self.goto(self._xy()[0], y)

    def home(self):
        """Go back to the middle of the stage, pointing as at the start."""
        self.goto(0, 0)
        self.setheading(0)

    def setheading(self, to_angle):
        """Point in the direction: 0 is east, 90 north (in "logo" mode: 0
        is north, 90 east)."""
        self._do("setHeading", to_angle if _screen._mode == "logo"
                 else 90 - to_angle)

    seth = setheading

    def circle(self, radius, extent=None, steps=None):
        """Draw a circle (or, with extent, an arc) with the given radius;
        its centre is radius to the left of the turtle. With steps: a
        regular polygon."""
        if extent is None:
            extent = 360
        if steps is None:
            frac = abs(extent) / 360
            steps = 1 + int(min(11 + abs(radius) / 6.0, 59.0) * frac)
        w = 1.0 * extent / steps
        w2 = 0.5 * w
        length = 2.0 * radius * math.sin(math.radians(w2))
        if radius < 0:
            length, w, w2 = -length, -w, -w2
        self.left(w2)
        for _ in range(steps):
            self.forward(length)
            self.left(w)
        self.right(w2)

    def speed(self, speed=None):
        """0: no animation, 1 (slowest) to 10 (fast); or "fastest",
        "fast", "normal", "slow", "slowest"."""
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

    def undo(self):
        pass

    def setundobuffer(self, size):
        pass

    def undobufferentries(self):
        return 0

    # where the turtle is

    def position(self):
        return Vec2D(*self._xy())

    pos = position

    def xcor(self):
        return self._xy()[0]

    def ycor(self):
        return self._xy()[1]

    def heading(self):
        direction = self._do("direction")
        if _screen._mode == "logo":
            return direction % 360
        return (90 - direction) % 360

    def towards(self, x, y=None):
        """The direction of the point from here, as heading() counts."""
        if y is None:
            x, y = x.position() if isinstance(x, Turtle) else x
        here = self._xy()
        angle = math.degrees(math.atan2(y - here[1], x - here[0])) % 360
        if _screen._mode == "logo":
            return (90 - angle) % 360
        return angle

    def distance(self, x, y=None):
        if y is None:
            x, y = x.position() if isinstance(x, Turtle) else x
        here = self._xy()
        return math.hypot(x - here[0], y - here[1])

    def degrees(self, fullcircle=360.0):
        pass

    def radians(self):
        raise TurtleGraphicsError("angles in radians are not supported")

    # the pen

    def pendown(self):
        self._do("down")

    pd = pendown
    down = pendown

    def penup(self):
        self._do("up")

    pu = penup
    up = penup

    def isdown(self):
        return bool(self._do("getPenDown"))

    def pensize(self, width=None):
        if width is None:
            return self._do("getPenAttribute", "size")
        self._do("setSize", width)

    width = pensize

    def pencolor(self, *args):
        if not args:
            return self._color_out(self._pencolor)
        self._pencolor = _rgb(args, _screen._colormode)
        self._do("setColor", _snap.rgb(*self._pencolor))

    def fillcolor(self, *args):
        if not args:
            return self._color_out(self._fillcolor)
        self._fillcolor = _rgb(args, _screen._colormode)

    def color(self, *args):
        """color("red"), color("red", "yellow") (pen, fill), color(r, g, b)
        - or, without arguments, the pair of both."""
        if not args:
            return (self.pencolor(), self.fillcolor())
        if len(args) == 2:
            self.pencolor(args[0])
            self.fillcolor(args[1])
        else:
            self.pencolor(*args)
            self.fillcolor(*args)

    def _color_out(self, rgb):
        if _screen._colormode == 255:
            return rgb
        names = {tuple(int(v[i:i + 2], 16) for i in (0, 2, 4)): k
                 for k, v in _COLORS.items()}
        return names.get(rgb, tuple(value / 255 for value in rgb))

    def pen(self, pen=None, **pendict):
        settings = dict(pen or {}, **pendict)
        if not settings:
            return {
                "shown": self.isvisible(), "pendown": self.isdown(),
                "pencolor": self.pencolor(), "fillcolor": self.fillcolor(),
                "pensize": self.pensize(), "speed": self._speed,
            }
        if "pencolor" in settings:
            self.pencolor(settings["pencolor"])
        if "fillcolor" in settings:
            self.fillcolor(settings["fillcolor"])
        if "pensize" in settings:
            self.pensize(settings["pensize"])
        if "speed" in settings:
            self.speed(settings["speed"])
        if "pendown" in settings:
            (self.pendown if settings["pendown"] else self.penup)()
        if "shown" in settings:
            (self.showturtle if settings["shown"] else self.hideturtle)()

    def begin_fill(self):
        """What is drawn from now until end_fill() is filled in."""
        self._fill = [self._xy()]
        self._strokes = []

    def end_fill(self):
        """Fill the shape drawn since begin_fill() with the fill colour."""
        if self._fill is None:
            return
        points = [value for point in self._fill for value in point]
        _rt.host.turtle.fill(points, _css(self._fillcolor), self._strokes)
        self._fill = None
        self._strokes = None

    def filling(self):
        return self._fill is not None

    def dot(self, size=None, *color):
        """A filled circle of the given diameter where the turtle is."""
        if isinstance(size, (str, tuple)) and not color:
            size, color = None, (size,)
        pensize = self.pensize()
        if size is None:
            size = max(pensize + 4, pensize * 2)
        rgb = _rgb(color, _screen._colormode) if color else self._pencolor
        _rt.host.turtle.dot(*self._xy(), size, _css(rgb))

    def stamp(self):
        """Leave a picture of the turtle where it is."""
        self._do("doStamp")
        return 0

    def clearstamp(self, stampid):
        pass

    def clearstamps(self, n=None):
        pass

    def write(self, arg, move=False, align="left",
              font=("Arial", 8, "normal")):
        """Write the text where the turtle is."""
        family, size, style = (tuple(font) + ("Arial", 8, "normal"))[:3]
        css = "%s %dpx %s" % (
            " ".join(word for word in str(style).split()
                     if word in ("bold", "italic")),
            # Tk's font sizes are points
            round(float(size) * 4 / 3),
            family,
        )
        here = self._xy()
        width = _rt.host.turtle.text(here[0], here[1], str(arg),
                                     align.lower(), css.strip(),
                                     _css(self._pencolor))
        if move and align.lower() == "left":
            was_down = self.isdown()
            self._do("up")
            self._do("gotoXY", here[0] + width, here[1])
            if was_down:
                self._do("down")

    def clear(self):
        """Delete the drawings (of all turtles: they share the stage)."""
        _rt.host.call("clear")

    def reset(self):
        """Delete the drawings and start again in the middle."""
        _rt.host.call("clear")
        self._start()

    # what the turtle looks like

    def showturtle(self):
        self._visible = True
        self._do("show")

    st = showturtle

    def hideturtle(self):
        self._visible = False
        self._do("hide")

    ht = hideturtle

    def isvisible(self):
        return self._visible

    def shape(self, name=None):
        if name is None:
            return self._shape
        self._shape = name

    def shapesize(self, stretch_wid=None, stretch_len=None, outline=None):
        if stretch_wid is None and stretch_len is None:
            size = self._do("getScale") / 100
            return (size, size, 1)
        self._do("setScale", 100 * (stretch_len or stretch_wid))

    turtlesize = shapesize

    def resizemode(self, rmode=None):
        return "noresize" if rmode is None else None

    def tilt(self, angle):
        pass

    def tiltangle(self, angle=None):
        return 0 if angle is None else None

    # events

    def onclick(self, fun, btn=1, add=None):
        """Call fun(x, y) when this turtle is clicked."""
        _click_handler(self._morph, fun, add)

    def onrelease(self, fun, btn=1, add=None):
        pass

    def ondrag(self, fun, btn=1, add=None):
        pass

    # more of the same

    def getscreen(self):
        return _screen

    def getturtle(self):
        return self

    getpen = getturtle

    def clone(self):
        """A new turtle with this one's place, heading and pen."""
        other = Turtle(self._shape, visible=self._visible)
        was_down = self.isdown()
        other._do("up")
        other._do("gotoXY", *self._xy())
        other._do("setHeading", self._do("direction"))
        other._do("setSize", self.pensize())
        other._pencolor = self._pencolor
        other._fillcolor = self._fillcolor
        other._speed = self._speed
        other._do("setColor", _snap.rgb(*self._pencolor))
        if was_down:
            other._do("down")
        return other

    def __repr__(self):
        return "<turtle at %r>" % (self.position(),)


RawTurtle = Turtle
Pen = Turtle
RawPen = Turtle


# the module's own functions ################################################

def _default_turtle():
    if _screen._default is None:
        _screen._default = Turtle()
    return _screen._default


def getturtle():
    return _default_turtle()


getpen = getturtle

_TURTLE_FUNCTIONS = [
    "back", "backward", "begin_fill", "bk", "circle", "clear", "clearstamp",
    "clearstamps", "clone", "color", "degrees", "distance", "dot", "down",
    "end_fill", "fd", "fillcolor", "filling", "forward", "goto", "heading",
    "hideturtle", "home", "ht", "isdown", "isvisible", "left", "lt",
    "onclick", "ondrag", "onrelease", "pd", "pen", "pencolor", "pendown",
    "pensize", "penup", "pos", "position", "pu", "radians", "reset",
    "resizemode", "right", "rt", "seth", "setheading", "setpos",
    "setposition", "setundobuffer", "setx", "sety", "shape", "shapesize",
    "showturtle", "speed", "st", "stamp", "teleport", "tilt", "tiltangle",
    "towards", "turtlesize", "undo", "undobufferentries", "up", "width",
    "write", "xcor", "ycor",
]

_SCREEN_FUNCTIONS = [
    "addshape", "bgcolor", "bgpic", "bye", "clearscreen", "colormode",
    "delay", "done", "exitonclick", "getcanvas", "getshapes", "listen",
    "mainloop", "mode", "numinput", "onkey", "onkeypress", "onkeyrelease",
    "onscreenclick", "ontimer", "register_shape", "resetscreen",
    "screensize", "setup", "textinput", "title", "tracer", "turtles",
    "update", "window_height", "window_width",
]


def _make_functions():
    def turtle_function(name):
        def function(*args, **kwargs):
            return getattr(_default_turtle(), name)(*args, **kwargs)
        return function

    def screen_function(name):
        def function(*args, **kwargs):
            return getattr(_screen, name)(*args, **kwargs)
        return function

    for name in _TURTLE_FUNCTIONS:
        function = turtle_function(name)
        function.__name__ = name
        function.__doc__ = getattr(Turtle, name).__doc__
        globals()[name] = function
        __all__.append(name)
    for name in _SCREEN_FUNCTIONS:
        if name in ("done", "mainloop"):
            continue
        function = screen_function(name)
        function.__name__ = name
        function.__doc__ = getattr(TurtleScreen, name).__doc__
        globals()[name] = function
        __all__.append(name)


_make_functions()


def mainloop():
    """Where CPython's turtle waits for the window to be closed; here the
    program goes on listening for keys and clicks until it is stopped."""


done = mainloop
