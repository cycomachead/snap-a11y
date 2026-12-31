# snap - the Snap! API for Python.
#
# Part of Snap! (https://snap.berkeley.edu), AGPL-3.0-or-later.
#
# This is the hand-written part. One thin wrapper per Snap! primitive block
# (move, turn_right, say, ...) is generated from the block map
# (libraries/python/blockmap.js) and appended when the runtime starts, so
# the names here and the names the blocks <-> Python translation uses can
# never drift apart. A name defined here wins over a generated one.
#
# Everything in __all__ is available without an import in the documents of
# a project; a plain module can say "from snap import *".

import builtins
import inspect
import math
import random

import _snaprt as _rt
from _snaprt import SnapError, StopScript, warp
from pyodide.ffi import JsException

__all__ = [
    "SnapError", "warp", "my", "Sprite",
    # events
    "when_flag_clicked", "when_key_pressed", "when_i_am", "when_i_receive",
    "when", "when_event", "when_i_start_as_a_clone", "when_edited",
    "when_slot_signals", "when_custom", "when_hat", "script",
    # control
    "wait", "wait_until", "run", "call", "launch", "tell", "ask_for",
    "broadcast", "broadcast_and_wait", "stop", "delete_this_clone",
    # values
    "rgb", "rgba", "join", "numbers", "product", "concatenate",
    "sqrt", "sin", "cos", "tan", "asin", "acos", "atan", "ln", "log10",
    "log2", "exp", "sign", "ceiling", "floor", "identity",
    "all_equal", "neighbors_differ", "all_less", "all_less_or_equal",
    "all_greater", "all_greater_or_equal", "all_identical",
    # lists
    "map_over", "keep_from", "find_first", "combine", "is_empty", "index_of",
    "item_of", "delete_from", "insert_in", "replace_in",
    # variables
    "set_variable", "change_variable", "show_variable", "hide_variable",
    "snap_variables", "python", "python_value",
    # questions
    "ask",
]

_PENDING = _rt.PENDING


# calling Snap! ############################################################

def _call(selector, *args):
    """Call a primitive that reads or changes the stage."""
    thread = _rt._current
    if thread is not None and not thread.dirty and not thread.warp:
        _rt.touch()
    try:
        result = _rt.host.call(selector, *args)
    except JsException as error:
        raise SnapError(_rt._message_of(error)) from None
    if type(result) is str and result == _PENDING:
        return _rt.suspend("pending")
    return result


def _pure(selector, *args):
    """Call a primitive that only computes (no frame sync)."""
    try:
        result = _rt.host.call(selector, *args)
    except JsException as error:
        raise SnapError(_rt._message_of(error)) from None
    if type(result) is str and result == _PENDING:
        return _rt.suspend("pending")
    return result


# sprites ##################################################################

class Sprite:
    """A sprite (or the stage) as an object: every function of this module
    that acts on "the current sprite" is also a method.

        other = Sprite("Sprite(2)")
        other.move(10)
        other.say("Hi")
    """

    def __init__(self, name_or_morph="myself"):
        if isinstance(name_or_morph, Sprite):
            morph = name_or_morph._morph
        elif isinstance(name_or_morph, str):
            morph = _rt.host.findSprite(name_or_morph)
            if morph is None:
                raise SnapError(f"there is no sprite named {name_or_morph!r}")
        else:
            morph = name_or_morph
        object.__setattr__(self, "_morph", morph)

    @property
    def name(self):
        return _rt.host.spriteName(self._morph)

    def __getattr__(self, attribute):
        function = globals().get(attribute)
        if attribute.startswith("_") or not callable(function):
            raise AttributeError(
                f"{type(self).__name__!r} object has no attribute "
                f"{attribute!r}"
            )

        def method(*args, **kwargs):
            with _Receiver(self._morph):
                return function(*args, **kwargs)

        method.__name__ = attribute
        return method

    def __eq__(self, other):
        return isinstance(other, Sprite) and \
            _rt.host.sameObject(self._morph, other._morph)

    def __hash__(self):
        return hash(self.name)

    def __repr__(self):
        return f"Sprite({self.name!r})"


class _Receiver:
    """with _Receiver(morph): ...   - the current sprite is another one."""

    def __init__(self, morph):
        self.morph = morph._morph if isinstance(morph, Sprite) else morph

    def __enter__(self):
        _rt.host.pushReceiver(self.morph)
        return self

    def __exit__(self, *exc):
        _rt.host.popReceiver()
        return False


def _as_morph(target):
    if isinstance(target, Sprite):
        return target._morph
    if isinstance(target, str):
        morph = _rt.host.findSprite(target)
        if morph is None:
            raise SnapError(f"there is no sprite named {target!r}")
        return morph
    return target


class _My:
    """my.<name> - what this sprite has for itself, in Python: one set of
    attributes per sprite. A clone starts with a copy of its parent's.

    (These are Python's. The variables the sprite has in Snap! are
    snap_variables[...].)"""

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        try:
            return _rt.store()[name]
        except KeyError:
            raise AttributeError(
                f"this sprite has no variable named {name!r} yet "
                f"(my.{name} = ... makes it)"
            ) from None

    def __setattr__(self, name, value):
        _rt.store()[name] = value

    def __delattr__(self, name):
        try:
            del _rt.store()[name]
        except KeyError:
            raise AttributeError(name) from None

    def __dir__(self):
        return sorted(_rt.store())

    def __repr__(self):
        return "my"


my = _My()


# Snap!'s variables #########################################################

_MISSING = "\u0000snap:missing"


class _SnapVariables:
    """Snap!'s variables, by their Snap! names, as the current sprite sees
    them: its own first, then the global ones.

    Python's variables and Snap!'s are two sets - running a Python program
    does not change a Snap! variable, and the other way round. This is the
    way across, for when a program wants one:

        snap_variables["score"]            the value (a list comes as a copy)
        snap_variables["score"] = 10       set it; a new name makes a
                                           global variable
        "score" in snap_variables
        list(snap_variables)               the names
    """

    def __getitem__(self, name):
        value = _rt.host.getVariable(str(name))
        if type(value) is str and value == _MISSING:
            raise KeyError(name)
        return value

    def __setitem__(self, name, value):
        _rt.touch()
        _rt.host.setVariable(str(name), value)

    def __contains__(self, name):
        value = _rt.host.getVariable(str(name))
        return not (type(value) is str and value == _MISSING)

    def __iter__(self):
        return iter(self.keys())

    def __len__(self):
        return len(self.keys())

    def keys(self):
        return list(_rt.host.variableNames().to_py())

    def values(self):
        return [self[name] for name in self.keys()]

    def items(self):
        return [(name, self[name]) for name in self.keys()]

    def get(self, name, default=None):
        try:
            return self[name]
        except KeyError:
            return default

    def __repr__(self):
        return "snap_variables(" + ", ".join(
            repr(name) for name in self.keys()
        ) + ")"


snap_variables = _SnapVariables()


# events ###################################################################

def _register(kind, key, function):
    _rt._handlers.append({
        "kind": kind,
        "key": key,
        "function": function,
        "receiver": _rt.host.receiver(),
        "thread": None,
    })
    return function


def _decorator(kind, default_key):
    def make(key=default_key):
        if callable(key) and not isinstance(key, str) and kind not in (
                "condition", "condition-event"):
            # used without parentheses: @when_key_pressed
            return _register(kind, default_key, key)
        return lambda function: _register(kind, key, function)
    return make


def when_flag_clicked(function):
    """Run the function when the green flag is clicked / the program runs."""
    return _register("flag", None, function)


when_key_pressed = _decorator("key", "any key")
when_key_pressed.__doc__ = 'e.g. @when_key_pressed("space")'
when_i_am = _decorator("interaction", "clicked")
when_i_am.__doc__ = 'e.g. @when_i_am("clicked")'
when_i_receive = _decorator("message", "any message")
when_i_receive.__doc__ = 'e.g. @when_i_receive("go")'


def when(condition):
    """@when(lambda: touching("edge")) - run while the condition holds."""
    return lambda function: _register("condition", condition, function)


def when_event(condition):
    """Like when(), but only at the moment the condition becomes true."""
    return lambda function: _register("condition-event", condition, function)


def when_i_start_as_a_clone(function):
    return _register("clone", None, function)


def _inert(*_args):
    # hats that only mean something inside Snap!'s editor
    return lambda function: function


when_edited = _inert
when_slot_signals = _inert
when_custom = _inert
when_hat = _inert


def script(function):
    """A script without a hat block: it runs when it is called (or, in
    Snap!, clicked)."""
    return function


def _arity(function):
    try:
        return len([
            p for p in inspect.signature(function).parameters.values()
            if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)
        ])
    except (TypeError, ValueError):
        return 0


def _fire(kind, key=None, target=None, data=None, only=None):
    """Called from bridge.js when something happens in Snap!. Starts a
    thread for every matching handler; answers the list of thread ids."""
    started = []
    for handler in list(_rt._handlers):
        if handler["kind"] != kind:
            continue
        if kind == "key" and handler["key"] not in (key, "any key"):
            continue
        if kind == "interaction" and handler["key"] != key:
            continue
        if kind == "message":
            if handler["key"] == "any message":
                if key in ("__shout__go__", "__clone__init__"):
                    continue
            elif handler["key"] == "green flag":
                if key != "__shout__go__":
                    continue
            elif str(handler["key"]) != str(key):
                continue
        function = handler["function"]
        args = ()
        if _arity(function):
            if kind == "key":
                args = (key,)
            elif kind == "message":
                args = ((key if data in (None, "") else [key, data])
                        if handler["key"] == "any message" else data,)
        for receiver in _rt.host.receiversFor(handler["receiver"], target,
                                              only, kind):
            started.append(_rt.host.spawn(function, args, receiver))
    return started


def _poll_conditions():
    """Called once per frame: start the scripts of "when <condition>"."""
    for handler in list(_rt._handlers):
        kind = handler["kind"]
        if kind not in ("condition", "condition-event"):
            continue
        if handler["thread"] is not None and \
                _rt.host.isAlive(handler["thread"]):
            continue
        handler["thread"] = None
        _rt.host.pushReceiver(handler["receiver"])
        try:
            holds = bool(handler["key"]())
        except BaseException:
            holds = False
        finally:
            _rt.host.popReceiver()
        if kind == "condition-event":
            was, handler["was"] = handler.get("was", False), holds
            holds = holds and not was
        if holds:
            handler["thread"] = _rt.host.spawn(
                handler["function"], (), handler["receiver"]
            )


# control ##################################################################

def wait(seconds=1):
    """Pause this script (the others carry on)."""
    _rt.suspend("sleep", seconds)


def wait_until(condition):
    """wait_until(lambda: key_pressed("space"))"""
    while not condition():
        _rt.suspend("frame")


def run(function, *args):
    if function is not None:
        function(*args)


def call(function, *args):
    return function(*args) if function is not None else None


def launch(function, *args):
    """Start the function as a script of its own and carry on."""
    if function is not None:
        _rt.host.spawn(function, args, _rt.host.receiver())


def tell(target, function, *args):
    """Have another sprite run the function."""
    with _Receiver(_as_morph(target)):
        function(*args)


def ask_for(target, function, *args):
    """Have another sprite evaluate the function, answer the result."""
    with _Receiver(_as_morph(target)):
        return function(*args)


def broadcast(message, to="all", data=""):
    _rt.touch()
    _rt.host.broadcast(message, to, data)


def broadcast_and_wait(message, to="all", data=""):
    _rt.touch()
    pending = _rt.host.broadcast(message, to, data, True)
    _rt.suspend("promise", pending)


def stop(what="all"):
    if what == "this script" or what == "this block":
        raise StopScript()
    if what in ("all", "all scenes"):
        _rt.host.stopAll()
        raise KeyboardInterrupt
    if what == "all but this script":
        _rt.host.stopOthers(False)
    elif what == "other scripts in sprite":
        _rt.host.stopOthers(True)
    else:
        raise SnapError(f"cannot stop {what!r}")


# values ###################################################################

def rgb(red, green, blue):
    return _rt.host.color(red, green, blue, 1)


def rgba(red, green, blue, alpha):
    return _rt.host.color(red, green, blue, alpha)


def _text(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if value is None:
        return ""
    return str(value)


def join(*parts):
    """The parts as one text."""
    return "".join(_text(part) for part in parts)


def numbers(start, end):
    """The numbers from start to end, both included, counting down if end
    is smaller."""
    step = 1 if end >= start else -1
    result = []
    value = start
    while (value <= end) if step > 0 else (value >= end):
        result.append(value)
        value += step
    return result


def product(values):
    result = 1
    for value in values:
        result *= value
    return result


def concatenate(*lists):
    result = []
    for each in lists:
        result.extend(each)
    return result


sqrt = math.sqrt
exp = math.exp
ln = math.log
log10 = math.log10
log2 = math.log2
ceiling = math.ceil
floor = math.floor


def sin(degrees):
    return math.sin(math.radians(degrees))


def cos(degrees):
    return math.cos(math.radians(degrees))


def tan(degrees):
    return math.tan(math.radians(degrees))


def asin(value):
    return math.degrees(math.asin(value))


def acos(value):
    return math.degrees(math.acos(value))


def atan(value):
    return math.degrees(math.atan(value))


def sign(value):
    return (value > 0) - (value < 0)


def identity(value):
    return value


def _pairs(values):
    values = list(values)
    return zip(values, values[1:])


def all_equal(values):
    return all(a == b for a, b in _pairs(values))


def neighbors_differ(values):
    return all(a != b for a, b in _pairs(values))


def all_less(values):
    return all(a < b for a, b in _pairs(values))


def all_less_or_equal(values):
    return all(a <= b for a, b in _pairs(values))


def all_greater(values):
    return all(a > b for a, b in _pairs(values))


def all_greater_or_equal(values):
    return all(a >= b for a, b in _pairs(values))


def all_identical(values):
    return all(a is b for a, b in _pairs(values))


# lists ####################################################################

def map_over(function, items):
    count = _arity(function)
    items = list(items)
    if count >= 3:
        return [function(item, i + 1, items) for i, item in enumerate(items)]
    if count == 2:
        return [function(item, i + 1) for i, item in enumerate(items)]
    return [function(item) for item in items]


def keep_from(function, items):
    count = _arity(function)
    items = list(items)
    if count >= 3:
        return [item for i, item in enumerate(items)
                if function(item, i + 1, items)]
    if count == 2:
        return [item for i, item in enumerate(items) if function(item, i + 1)]
    return [item for item in items if function(item)]


def find_first(function, items):
    for item in items:
        if function(item):
            return item
    return ""


def combine(items, function):
    items = list(items)
    if not items:
        return 0
    result = items[0]
    for item in items[1:]:
        result = function(result, item)
    return result


def is_empty(items):
    return len(items) == 0


def index_of(value, items):
    """The 1-based position of the value in the list, 0 if it is not there
    (like the Snap! block)."""
    for i, item in enumerate(items):
        if item == value:
            return i + 1
    return 0


def _position(where, items, for_insert=False):
    if where == "last":
        return len(items) if for_insert else len(items) - 1
    if where == "random":
        return random.randrange(len(items) + (1 if for_insert else 0)) \
            if (items or for_insert) else 0
    return int(where) - 1


def item_of(where, items):
    if not len(items):
        return ""
    return items[_position(where, items)]


def delete_from(where, items):
    if where == "all":
        items.clear()
    elif len(items):
        del items[_position(where, items)]


def insert_in(value, where, items):
    items.insert(_position(where, items, True), value)


def replace_in(where, items, value):
    if len(items):
        items[_position(where, items)] = value


def delete_this_clone():
    """Remove this clone; the script ends here."""
    _rt.touch()
    if _rt.host.removeClone():
        raise StopScript()


# the variable blocks, in Python ############################################
#
# "set x to 1" is written x = 1. The functions below are the blocks whose
# variable is named by a text: in a Python program they are about Python's
# variables - the sprite's own (my.<name>) if it has one of that name,
# else the program's global.

def _variable(name):
    """(sprite key or None, identifier) for a variable named Snap!'s way."""
    text = str(name)
    identifier = text if text.isidentifier() else \
        str(_rt.host.identifier(text))
    if identifier in _rt.store():
        return _rt.host.receiverKey(), identifier
    return None, identifier


def set_variable(name, value):
    key, identifier = _variable(name)
    if key is None:
        _rt.ensure_namespace()[identifier] = value
    else:
        _rt.store(key)[identifier] = value


def change_variable(name, delta):
    key, identifier = _variable(name)
    where = _rt.ensure_namespace() if key is None else _rt.store(key)
    where[identifier] = where.get(identifier, 0) + delta


def show_variable(name):
    """Show a watcher for a Python variable on the stage (the block "show
    variable"). It follows the variable from then on."""
    key, identifier = _variable(name)
    label = str(name) if key is None else \
        f"{_rt.host.receiverName()} {name}"
    _rt.touch()
    _rt.watch(label, key, identifier)
    _rt.host.showWatcher(label)


def hide_variable(name):
    key, _identifier = _variable(name)
    label = str(name) if key is None else \
        f"{_rt.host.receiverName()} {name}"
    _rt.touch()
    _rt.host.hideWatcher(label)


# questions #################################################################

def ask(question=""):
    """The block "ask ... and wait". Python's input() is the same thing -
    and is what the code pane writes for the block: the question is asked
    on the stage, the answer is returned, and answer() reports it
    afterwards. A list for a question offers its items to choose from.

    The one difference is the block's: without a question it asks
    nothing (and forgets the last answer). input() always asks."""
    if question is None or (isinstance(question, str) and question == ""):
        _call("doAsk", "")
        return ""
    return builtins.input(question)


# Python code as a text #####################################################

def python(code, **names):
    """Run Python code given as a text, with the keyword arguments bound
    for it: python("d[k] = v", k=key, v=3). This is what the block
    "python <code> with <name> = <value>" does; names the code assigns
    are globals of the program."""
    _rt.run_code("exec", str(code), names)


def python_value(code, **names):
    """The value of a Python expression given as a text - the block
    "python value <code> with <name> = <value>"."""
    return _rt.run_code("eval", str(code), names)


# the primitives ###########################################################

def _install_primitives(table):
    """Define one function per Snap! primitive block. `table` comes from
    the block map: {name: [[selector, touches_stage, min_args, max_args,
    spec], ...]} - several entries when blocks share a name and differ in
    their number of inputs. Names defined above are left alone."""
    namespace = globals()
    for name, variants in table.items():
        if name in namespace or hasattr(builtins, name):
            continue                  # never shadow Python's own names
        namespace[name] = _primitive(name, variants)
        __all__.append(name)


def _primitive(name, variants):
    def expected():
        low = min(variant[2] for variant in variants)
        high = max(variant[3] for variant in variants)
        counts = sorted({n for variant in variants
                         for n in range(variant[2], min(variant[3], 9) + 1)})
        if high >= 1000:
            return f"at least {low}"
        if len(counts) == 1:
            return str(counts[0])
        if counts == list(range(counts[0], counts[-1] + 1)):
            return f"from {counts[0]} to {counts[-1]}"
        return " or ".join(str(n) for n in counts)

    def wrong(count):
        want = expected()
        return TypeError(
            f"{name}() takes {want} "
            f"argument{'' if want == '1' else 's'} but {count} "
            f"{'was' if count == 1 else 'were'} given"
        )

    if len(variants) == 1:
        selector, touches, low, high, _spec = variants[0]
        caller = _call if touches else _pure

        def function(*args):
            if not low <= len(args) <= high:
                raise wrong(len(args))
            return caller(selector, *args)
    else:
        def function(*args):
            count = len(args)
            for selector, touches, low, high, _spec in variants:
                if low <= count <= high:
                    return (_call if touches else _pure)(selector, *args)
            raise wrong(count)
    function.__name__ = function.__qualname__ = name
    function.__doc__ = "Snap! block: " + " / ".join(
        variant[4] for variant in variants
    )
    return function
