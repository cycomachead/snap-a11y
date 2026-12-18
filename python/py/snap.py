"""snap - Snap! sprites and the stage, from Python.

    from snap import *

    @when_flag_clicked
    def start():
        pendown()
        for _ in range(4):
            forward(100)
            right(90)

Every command and reporter block of Snap! that is a plain call has a
function here; ``help(snap)`` lists them. Functions act on the sprite the
program belongs to. To address another sprite use ``sprite("name")``, which
has the same functions as methods, or ``stage`` for the stage.

The functions that correspond to blocks are generated when Python starts
from the same table the blocks <-> Python translator uses
(python/translate/mapping.js), so the two can never disagree.
"""

import json
import random as _random
import time as _time

import snapide as _ide

__all__ = [
    "wait", "wait_until", "warp", "join", "pick_random", "broadcast",
    "broadcast_and_wait", "launch", "block", "color", "sprite", "stage",
    "Sprite", "when_flag_clicked", "when_key_pressed", "when_clicked",
    "when_i_am", "when_i_receive", "when", "when_i_start_as_a_clone",
    "hat", "SnapError",
]

SnapError = _ide.SnapError

_table = {}  # python name -> table entry


# ---------------------------------------------------------------------------
# colours
# ---------------------------------------------------------------------------

COLORS = {
    "black": (0, 0, 0), "white": (255, 255, 255), "red": (255, 0, 0),
    "green": (0, 128, 0), "blue": (0, 0, 255), "yellow": (255, 255, 0),
    "orange": (255, 165, 0), "purple": (128, 0, 128),
    "pink": (255, 192, 203), "brown": (165, 42, 42),
    "gray": (128, 128, 128), "grey": (128, 128, 128),
    "cyan": (0, 255, 255), "magenta": (255, 0, 255), "lime": (0, 255, 0),
    "navy": (0, 0, 128), "teal": (0, 128, 128), "maroon": (128, 0, 0),
    "olive": (128, 128, 0), "silver": (192, 192, 192),
    "gold": (255, 215, 0), "violet": (238, 130, 238),
    "indigo": (75, 0, 130), "turquoise": (64, 224, 208),
    "salmon": (250, 128, 114), "tan": (210, 180, 140),
    "crimson": (220, 20, 60), "coral": (255, 127, 80),
    "khaki": (240, 230, 140), "orchid": (218, 112, 214),
    "plum": (221, 160, 221), "beige": (245, 245, 220),
    "ivory": (255, 255, 240), "lavender": (230, 230, 250),
    "chocolate": (210, 105, 30), "tomato": (255, 99, 71),
    "skyblue": (135, 206, 235), "sky blue": (135, 206, 235),
    "lightblue": (173, 216, 230), "light blue": (173, 216, 230),
    "darkblue": (0, 0, 139), "dark blue": (0, 0, 139),
    "lightgreen": (144, 238, 144), "light green": (144, 238, 144),
    "darkgreen": (0, 100, 0), "dark green": (0, 100, 0),
    "forestgreen": (34, 139, 34), "forest green": (34, 139, 34),
    "darkred": (139, 0, 0), "dark red": (139, 0, 0),
    "lightgray": (211, 211, 211), "lightgrey": (211, 211, 211),
    "darkgray": (169, 169, 169), "darkgrey": (169, 169, 169),
    "aqua": (0, 255, 255), "fuchsia": (255, 0, 255),
    "hotpink": (255, 105, 180), "hot pink": (255, 105, 180),
    "deeppink": (255, 20, 147), "royalblue": (65, 105, 225),
    "steelblue": (70, 130, 180), "slateblue": (106, 90, 205),
    "dodgerblue": (30, 144, 255), "midnightblue": (25, 25, 112),
    "seagreen": (46, 139, 87), "springgreen": (0, 255, 127),
    "yellowgreen": (154, 205, 50), "chartreuse": (127, 255, 0),
    "goldenrod": (218, 165, 32), "sienna": (160, 82, 45),
    "firebrick": (178, 34, 34), "wheat": (245, 222, 179),
    "peru": (205, 133, 63), "linen": (250, 240, 230),
    "snow": (255, 250, 250), "azure": (240, 255, 255),
    "mint": (189, 252, 201), "transparent": (0, 0, 0, 0),
}


def color(*value, mode=255):
    """Return a colour as ``[r, g, b, a]`` (0-255, alpha 0-1).

    Accepts a name ("red"), a hex string ("#ff0000" or "#f00"), three or
    four numbers, or a tuple / list of them. ``mode`` is the largest
    component value (turtle's ``colormode``).
    """
    if len(value) == 1:
        value = value[0]
    if isinstance(value, str):
        text = value.strip().lower()
        if text.startswith("#"):
            digits = text[1:]
            if len(digits) == 3:
                digits = "".join(ch * 2 for ch in digits)
            try:
                parts = [int(digits[i:i + 2], 16) for i in range(0, len(digits), 2)]
            except ValueError:
                parts = []
            if len(parts) == 3:
                return parts + [1]
            if len(parts) == 4:
                return parts[:3] + [round(parts[3] / 255, 3)]
        elif text in COLORS:
            rgb = list(COLORS[text])
            return rgb + [1] if len(rgb) == 3 else rgb
        raise ValueError(f"bad color string: {value!r}")
    try:
        parts = list(value)
    except TypeError:
        raise ValueError(f"bad color: {value!r}") from None
    if len(parts) not in (3, 4):
        raise ValueError(f"bad color sequence: {value!r}")
    scale = 255 / mode
    rgb = [max(0, min(255, round(float(part) * scale))) for part in parts[:3]]
    return rgb + [parts[3] if len(parts) == 4 else 1]


# ---------------------------------------------------------------------------
# calling blocks
# ---------------------------------------------------------------------------

def _current():
    return _ide.state.sprite or _ide.state.default_sprite


def _call(entry, target, args):
    slots = entry["slots"]
    fixed = len(slots.replace("L", ""))
    if len(args) > fixed and "L" not in slots:
        raise TypeError(
            f"{entry['py']}() takes {fixed} argument"
            f"{'' if fixed == 1 else 's'} but {len(args)} were given"
        )
    values = list(entry["pre"])
    for index, value in enumerate(args[:fixed]):
        values.append(color(value) if slots[index] == "c" else value)
    if "L" in slots:
        # the variadic slot takes everything that is left, as one list
        values.extend([""] * (fixed - len(args)))
        values.append(list(args[fixed:]))
    if entry["fast"]:
        if len(args) < fixed:
            raise TypeError(
                f"{entry['py']}() needs {fixed} argument"
                f"{'' if fixed == 1 else 's'} but {len(args)} "
                f"{'was' if len(args) == 1 else 'were'} given"
            )
        _ide.op("call", target, entry["selector"], values)
        return None
    result = _ide.request(
        "block", sprite=target, selector=entry["selector"], args=values
    )
    if entry["selector"] == "doAsk":
        return _ide.request(
            "block", sprite=target, selector="getLastAnswer", args=[]
        )
    return result if entry["type"] != "c" else None


def _function(entry):
    def function(*args):
        return _call(entry, _current(), args)
    function.__name__ = function.__qualname__ = entry["py"]
    function.__doc__ = entry["doc"] + "\n\nSnap! block: " + entry["selector"]
    return function


def _define(api_json):
    """Create the block functions from the translator's table."""
    namespace = globals()
    for entry in json.loads(api_json):
        function = _function(entry)
        for name in [entry["py"]] + entry["alias"]:
            if name in namespace and name not in _table:
                continue  # never replace something written by hand below
            if name != entry["py"] and name in _table:
                continue  # an alias must not hide a primary name
            _table[name] = entry
            namespace[name] = function
            if name not in __all__:
                __all__.append(name)


def block(selector, *args):
    """Run any Snap! block by its selector and return what it reports.

    This is what the translator falls back to for blocks that have no
    Python name: ``block("doSwitchToScene", "next", [])``. A list argument
    fills a variadic slot.
    """
    return _ide.request(
        "block", sprite=_current(), selector=selector, args=list(args)
    )


class Sprite:
    """Another sprite (or the stage): the block functions as methods.

        other = sprite("Sprite(2)")
        other.forward(10)
    """

    def __init__(self, name):
        self._name = name

    def __repr__(self):
        return f"sprite({self._name!r})"

    @property
    def name(self):
        return self._name

    def __getattr__(self, name):
        entry = _table.get(name)
        if entry is None:
            raise AttributeError(
                f"sprites have no block function named {name!r}"
            )

        def method(*args):
            return _call(entry, self._name, args)
        method.__name__ = name
        method.__doc__ = entry["doc"]
        return method

    def block(self, selector, *args):
        return _ide.request(
            "block", sprite=self._name, selector=selector, args=list(args)
        )


def sprite(name=None):
    """The sprite called ``name`` (default: the sprite of this program)."""
    return Sprite(name if name is not None else _current())


class _Stage(Sprite):
    def __init__(self):
        super().__init__(None)

    @property
    def _name(self):
        return _ide.request("stage")["name"]

    @_name.setter
    def _name(self, value):
        pass

    @property
    def width(self):
        return _ide.request("stage")["width"]

    @property
    def height(self):
        return _ide.request("stage")["height"]

    def __repr__(self):
        return "stage"


stage = _Stage()


# ---------------------------------------------------------------------------
# things that are syntax in Snap! and plain functions in Python
# ---------------------------------------------------------------------------

def wait(seconds=0):
    """wait %n secs - other scripts keep running meanwhile."""
    if seconds and seconds > 0:
        _time.sleep(seconds)
    else:
        _ide._wait_frame()


def wait_until(condition):
    """wait until <condition>; pass a function: wait_until(lambda: x > 3)"""
    while not condition():
        _ide._wait_frame()


class warp:
    """``with warp():`` - run the body without redrawing after each loop
    iteration, like the warp block."""

    def __enter__(self):
        _ide.state.warp += 1
        return self

    def __exit__(self, *exc):
        _ide.state.warp -= 1
        return False


def join(*parts):
    """join - the parts as one text."""
    return "".join(_text(part) for part in parts)


def _text(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def pick_random(low, high):
    """pick random %n to %n"""
    if isinstance(low, int) and isinstance(high, int):
        return _random.randint(min(low, high), max(low, high))
    return _random.uniform(low, high)


def launch(function, *args):
    """launch - start a function as a script of its own."""
    _ide.spawn(function, *args)


def broadcast(message, *receivers):
    """broadcast - start every ``@when_i_receive`` handler for the message."""
    _ide.fire("message", message)


def broadcast_and_wait(message, *receivers):
    """broadcast and wait - run the handlers and continue when they are done."""
    saved = _ide.state.sprite
    for handler in list(_ide.state.handlers):
        if handler["event"] != "message":
            continue
        wanted = handler["argument"]
        if wanted not in (None, "any message") and str(wanted) != str(message):
            continue
        _ide.state.sprite = handler["sprite"]
        try:
            if handler["wants_argument"]:
                handler["function"](message)
            else:
                handler["function"]()
        finally:
            _ide.state.sprite = saved


# ---------------------------------------------------------------------------
# hat blocks are decorators
# ---------------------------------------------------------------------------

def _wants_argument(function):
    code = getattr(function, "__code__", None)
    return bool(code and code.co_argcount)


def when_flag_clicked(function):
    """when green flag clicked - runs when the program is started."""
    _ide.register("flag", None, function)
    return function


def when_key_pressed(key="any key"):
    """when %key key pressed, e.g. @when_key_pressed("space")"""
    if callable(key):  # used without parentheses
        _ide.register("key", "any key", key, _wants_argument(key))
        return key

    def decorate(function):
        _ide.register("key", str(key).lower(), function,
                      _wants_argument(function))
        return function
    return decorate


def when_clicked(function):
    """when I am clicked"""
    _ide.register("interaction", "clicked", function)
    return function


def when_i_am(interaction):
    """when I am "pressed", "dropped", "mouse-entered", "mouse-departed"..."""
    def decorate(function):
        _ide.register("interaction", interaction, function)
        return function
    return decorate


def when_i_receive(message="any message"):
    """when I receive %message, e.g. @when_i_receive("go")"""
    if callable(message):
        _ide.register("message", "any message", message,
                      _wants_argument(message))
        return message

    def decorate(function):
        _ide.register("message", message, function,
                      _wants_argument(function))
        return function
    return decorate


def when(condition):
    """when <condition> - pass a function: @when(lambda: touching("edge"))"""
    def decorate(function):
        def poll():
            while True:
                if condition():
                    function()
                _ide._wait_frame()
        poll.__name__ = getattr(function, "__name__", "when")
        _ide.register("flag", None, poll)
        return function
    return decorate


def when_i_start_as_a_clone(function):
    """when I start as a clone (clones made by blocks do not reach Python
    yet, see the limitations page)"""
    _ide.register("clone", None, function)
    return function


def hat(selector, *args):
    """A hat block without a Python name; its script never starts by
    itself from Python."""
    def decorate(function):
        return function
    return decorate
