/*

    src/python/runtime.js

    Client-side Python 3 runtime for Snap! powered by Pyodide (CPython on WASM):
      - 100% in-browser execution with the full CPython Standard Library
      - Local-first loader (./vendor/pyodide -> ./tests/node_modules/pyodide -> CDN)
      - Virtual filesystem (/workspace_py) for multi-file Python projects & imports
      - Complete `turtle` module rendering directly onto Snap!'s StageMorph
      - `snap` module bridging sprites, speech bubbles, broadcasts, variables, & hats
      - Authentic CPython tracebacks & structured diagnostics (line/column/type)
      - Interactive Python REPL backed by stdlib `code.InteractiveConsole`
      - SnapExtensions.primitives (`py_*`) and `SnapExtensions.languages` registration

*/

/*global modules, window, document, fetch, SnapExtensions, SnapPythonTranspiler,
IDE_Morph, SpriteMorph, StageMorph, Process, List, Color, Point, isString*/

/*jshint esversion: 11*/

if (typeof modules !== 'undefined') {
    modules['python/runtime'] = '2026-December-18';
}

(function () {
    'use strict';

    const DEFAULT_CDN_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';

    const NAMED_RGB = {
        red: [230, 25, 25],
        green: [30, 180, 50],
        blue: [30, 100, 235],
        yellow: [245, 215, 20],
        orange: [245, 140, 20],
        purple: [150, 45, 210],
        violet: [148, 0, 211],
        cyan: [0, 200, 220],
        turquoise: [64, 224, 208],
        magenta: [225, 30, 180],
        pink: [255, 130, 180],
        brown: [140, 80, 30],
        gold: [255, 205, 0],
        navy: [0, 0, 128],
        teal: [0, 128, 128],
        lime: [50, 220, 50],
        coral: [255, 127, 80],
        salmon: [250, 128, 114],
        skyblue: [135, 206, 235],
        indigo: [75, 0, 130],
        black: [0, 0, 0],
        white: [255, 255, 255],
        gray: [128, 128, 128],
        grey: [128, 128, 128]
    };

    function parseColorToSnap(arg, colorMode = 255) {
        if (arg instanceof Color) {
            return arg;
        }
        if (Array.isArray(arg) && arg.length >= 3) {
            const scale = colorMode === 1 || colorMode === 1.0 ? 255 : 1;
            return new Color(
                Math.round((+arg[0] || 0) * scale),
                Math.round((+arg[1] || 0) * scale),
                Math.round((+arg[2] || 0) * scale),
                arg[3] !== undefined ? +arg[3] : 1
            );
        }
        if (typeof arg === 'string') {
            const s = arg.trim().toLowerCase();
            if (NAMED_RGB[s]) {
                const [r, g, b] = NAMED_RGB[s];
                return new Color(r, g, b, 1);
            }
            const hex6 = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
            if (hex6) {
                return new Color(
                    parseInt(hex6[1], 16),
                    parseInt(hex6[2], 16),
                    parseInt(hex6[3], 16),
                    1
                );
            }
            const hex3 = s.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
            if (hex3) {
                return new Color(
                    parseInt(hex3[1] + hex3[1], 16),
                    parseInt(hex3[2] + hex3[2], 16),
                    parseInt(hex3[3] + hex3[3], 16),
                    1
                );
            }
            // Use canvas 2d CSS color parsing for any valid CSS color name
            if (typeof document !== 'undefined') {
                const ctx = document.createElement('canvas').getContext('2d');
                if (ctx) {
                    ctx.fillStyle = '#010203';
                    ctx.fillStyle = s;
                    const resolved = ctx.fillStyle;
                    const m = resolved.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
                    if (m && (resolved !== '#010203' || s === '#010203')) {
                        return new Color(
                            parseInt(m[1], 16),
                            parseInt(m[2], 16),
                            parseInt(m[3], 16),
                            1
                        );
                    }
                }
            }
        }
        return new Color(0, 0, 0, 1);
    }

    function snapToJs(val) {
        if (typeof List !== 'undefined' && val instanceof List) {
            return val.asArray().map(snapToJs);
        }
        return val;
    }

    function jsToSnap(val) {
        if (val === null || val === undefined) {
            return '';
        }
        if (typeof val === 'boolean' || typeof val === 'number' || typeof val === 'string') {
            return val;
        }
        if (typeof List !== 'undefined') {
            if (val instanceof List) {
                return val;
            }
            if (Array.isArray(val)) {
                return new List(val.map(jsToSnap));
            }
            if (val instanceof Map) {
                const pairs = [];
                val.forEach((v, k) => {
                    pairs.push(new List([jsToSnap(k), jsToSnap(v)]));
                });
                return new List(pairs);
            }
            if (typeof val === 'object') {
                return new List(
                    Object.entries(val).map(([k, v]) => new List([k, jsToSnap(v)]))
                );
            }
        }
        return String(val);
    }

    function convertPyResult(pyVal) {
        if (pyVal === null || pyVal === undefined) {
            return null;
        }
        if (typeof pyVal === 'boolean' || typeof pyVal === 'number' || typeof pyVal === 'string') {
            return pyVal;
        }
        if (typeof pyVal.toJs === 'function') {
            try {
                const converted = pyVal.toJs({
                    dict_converter: Object.fromEntries
                });
                if (typeof pyVal.destroy === 'function') {
                    pyVal.destroy();
                }
                return converted;
            } catch (err) {
                const str = String(pyVal);
                if (typeof pyVal.destroy === 'function') {
                    pyVal.destroy();
                }
                return str;
            }
        }
        return pyVal;
    }

    // =========================================================================
    // Python Bootstrap Source Installed Inside Pyodide
    // =========================================================================

    const PYTHON_BOOTSTRAP_CODE = `
import sys
import io
import os
import math
import code
import types
import linecache
import importlib
import traceback
import contextlib
import json

WORKSPACE_DIR = "/workspace_py"
os.makedirs(WORKSPACE_DIR, exist_ok=True)
if WORKSPACE_DIR not in sys.path:
    sys.path.insert(0, WORKSPACE_DIR)

class _StreamForwarder(io.TextIOBase):
    def __init__(self, kind, buffer_list):
        self.kind = kind
        self.buffer_list = buffer_list

    def write(self, s):
        if not isinstance(s, str):
            s = str(s)
        if s:
            self.buffer_list.append(s)
            try:
                import __snap_bridge__
                __snap_bridge__.emitOutput(self.kind, s)
            except Exception:
                pass
        return len(s)

    def flush(self):
        pass

def _build_turtle_module():
    mod = types.ModuleType("turtle")
    mod.__doc__ = "Snap! Stage-backed Python turtle graphics module."

    class Screen:
        _instance = None
        def __new__(cls):
            if cls._instance is None:
                cls._instance = super().__new__(cls)
                cls._instance._mode = "logo"
                cls._instance._colormode = 255
            return cls._instance

        def bgcolor(self, *args):
            import __snap_bridge__
            if not args:
                return __snap_bridge__.getBgColor()
            c = args[0] if len(args) == 1 else list(args)
            __snap_bridge__.setBgColor(c, self._colormode)

        def clear(self):
            import __snap_bridge__
            __snap_bridge__.clearStage()

        clearscreen = clear

        def reset(self):
            import __snap_bridge__
            __snap_bridge__.clearStage()
            _default_turtle.reset()

        resetscreen = reset

        def mode(self, m=None):
            if m is None:
                return self._mode
            m = str(m).lower()
            if m in ("standard", "logo", "world"):
                self._mode = m
            return self._mode

        def colormode(self, cmode=None):
            if cmode is None:
                return self._colormode
            if cmode in (1, 1.0, 255):
                self._colormode = cmode
            return self._colormode

        def window_width(self):
            import __snap_bridge__
            return __snap_bridge__.stageWidth()

        def window_height(self):
            import __snap_bridge__
            return __snap_bridge__.stageHeight()

        def tracer(self, n=None, delay=None):
            return 1

        def update(self):
            import __snap_bridge__
            __snap_bridge__.stepWorld()

        def title(self, titlestring):
            pass

        def setup(self, width=480, height=360, startx=None, starty=None):
            pass

        def bye(self):
            pass

        def exitonclick(self):
            pass

        def mainloop(self):
            pass

        done = mainloop

    class Turtle:
        def __init__(self, shape="turtle", visible=True, sprite_name=None):
            self._sprite_name = sprite_name
            self._speed = 6
            self._pencolor = "black"
            self._fillcolor = "black"
            self._filling = False
            self._fill_path = []
            self._initialized_pen = False
            self._screen = Screen()
            if not visible:
                self.hideturtle()

        def _ensure_pen_default(self):
            if not self._initialized_pen:
                self._initialized_pen = True
                import __snap_bridge__
                __snap_bridge__.setPenDown(True, self._sprite_name)

        def _record_fill_point(self):
            if self._filling:
                self._fill_path.append([self.xcor(), self.ycor()])

        def forward(self, distance):
            import __snap_bridge__
            self._ensure_pen_default()
            self._record_fill_point()
            __snap_bridge__.forward(float(distance), self._sprite_name)
            self._record_fill_point()

        fd = forward

        def backward(self, distance):
            self.forward(-float(distance))

        bk = backward
        back = backward

        def right(self, angle):
            import __snap_bridge__
            __snap_bridge__.turnRight(float(angle), self._sprite_name)

        rt = right

        def left(self, angle):
            import __snap_bridge__
            __snap_bridge__.turnLeft(float(angle), self._sprite_name)

        lt = left

        def goto(self, x, y=None):
            import __snap_bridge__
            if y is None and isinstance(x, (tuple, list)):
                x, y = x[0], x[1]
            self._ensure_pen_default()
            self._record_fill_point()
            __snap_bridge__.gotoXY(float(x), float(y), self._sprite_name)
            self._record_fill_point()

        setpos = goto
        setposition = goto

        def setx(self, x):
            self.goto(float(x), self.ycor())

        def sety(self, y):
            self.goto(self.xcor(), float(y))

        def home(self):
            self.goto(0.0, 0.0)
            if self._screen.mode() == "standard":
                self.setheading(0)
            else:
                self.setheading(90)

        def setheading(self, to_angle):
            import __snap_bridge__
            ang = float(to_angle)
            if self._screen.mode() == "standard":
                snap_dir = (90.0 - ang) % 360.0
            else:
                snap_dir = ang
            __snap_bridge__.setHeading(snap_dir, self._sprite_name)

        seth = setheading

        def heading(self):
            import __snap_bridge__
            snap_dir = float(__snap_bridge__.getHeading(self._sprite_name))
            if self._screen.mode() == "standard":
                return (90.0 - snap_dir) % 360.0
            return snap_dir % 360.0

        def position(self):
            return (self.xcor(), self.ycor())

        pos = position

        def xcor(self):
            import __snap_bridge__
            return float(__snap_bridge__.getX(self._sprite_name))

        def ycor(self):
            import __snap_bridge__
            return float(__snap_bridge__.getY(self._sprite_name))

        def distance(self, x, y=None):
            if y is None:
                if isinstance(x, Turtle):
                    ox, oy = x.position()
                else:
                    ox, oy = x[0], x[1]
            else:
                ox, oy = float(x), float(y)
            return math.hypot(ox - self.xcor(), oy - self.ycor())

        def towards(self, x, y=None):
            if y is None:
                if isinstance(x, Turtle):
                    ox, oy = x.position()
                else:
                    ox, oy = x[0], x[1]
            else:
                ox, oy = float(x), float(y)
            dx = ox - self.xcor()
            dy = oy - self.ycor()
            std_deg = math.degrees(math.atan2(dy, dx)) % 360.0
            if self._screen.mode() == "standard":
                return std_deg
            return (90.0 - std_deg) % 360.0

        def circle(self, radius, extent=None, steps=None):
            if extent is None:
                extent = 360.0
            frac = abs(extent) / 360.0
            if steps is None:
                w = frac * abs(radius) * 2.0 * math.pi
                steps = int(min(120, max(12, w / 4.0 + 4)))
            w = float(extent) / steps
            w2 = 0.5 * w
            l = 2.0 * radius * math.sin(math.radians(w2))
            if radius < 0:
                l, w, w2 = -l, -w, -w2
            self.left(w2)
            for _ in range(steps):
                self.forward(l)
                self.left(w)
            self.right(w2)

        def dot(self, size=None, *color):
            import __snap_bridge__
            prev_color = self._pencolor
            if color:
                c = color[0] if len(color) == 1 else list(color)
                __snap_bridge__.setPenColor(c, self._screen.colormode(), self._sprite_name)
            sz = float(size) if size is not None else max(self.pensize() + 4, 2 * self.pensize())
            __snap_bridge__.drawDot(sz, self._sprite_name)
            if color:
                __snap_bridge__.setPenColor(prev_color, self._screen.colormode(), self._sprite_name)

        def pendown(self):
            import __snap_bridge__
            self._initialized_pen = True
            __snap_bridge__.setPenDown(True, self._sprite_name)

        pd = pendown
        down = pendown

        def penup(self):
            import __snap_bridge__
            self._initialized_pen = True
            __snap_bridge__.setPenDown(False, self._sprite_name)

        pu = penup
        up = penup

        def isdown(self):
            import __snap_bridge__
            self._ensure_pen_default()
            return bool(__snap_bridge__.isPenDown(self._sprite_name))

        def pensize(self, width=None):
            import __snap_bridge__
            if width is None:
                return float(__snap_bridge__.getPenSize(self._sprite_name))
            __snap_bridge__.setPenSize(float(width), self._sprite_name)

        width = pensize

        def pencolor(self, *args):
            import __snap_bridge__
            if not args:
                return self._pencolor
            c = args[0] if len(args) == 1 else list(args)
            self._pencolor = c
            __snap_bridge__.setPenColor(c, self._screen.colormode(), self._sprite_name)

        def fillcolor(self, *args):
            if not args:
                return self._fillcolor
            self._fillcolor = args[0] if len(args) == 1 else list(args)

        def color(self, *args):
            if not args:
                return (self._pencolor, self._fillcolor)
            if len(args) == 1:
                self.pencolor(args[0])
                self.fillcolor(args[0])
            elif len(args) == 2:
                self.pencolor(args[0])
                self.fillcolor(args[1])
            elif len(args) == 3:
                self.pencolor(list(args))
                self.fillcolor(list(args))

        def filling(self):
            return self._filling

        def begin_fill(self):
            self._filling = True
            self._fill_path = [[self.xcor(), self.ycor()]]

        def end_fill(self):
            import __snap_bridge__
            if self._filling and len(self._fill_path) >= 3:
                __snap_bridge__.fillPolygon(
                    self._fill_path,
                    self._fillcolor,
                    self._pencolor,
                    self._screen.colormode(),
                    self._sprite_name
                )
            self._filling = False
            self._fill_path = []

        def clear(self):
            import __snap_bridge__
            __snap_bridge__.clearStage()

        def reset(self):
            self.clear()
            self.penup()
            self.goto(0.0, 0.0)
            self.setheading(90 if self._screen.mode() != "standard" else 0)
            self.pensize(1)
            self.color("black")
            self.pendown()
            self.showturtle()

        def stamp(self):
            import __snap_bridge__
            __snap_bridge__.stamp(self._sprite_name)

        def write(self, arg, move=False, align="left", font=("Arial", 12, "normal"), size=None):
            import __snap_bridge__
            sz = size if size is not None else (font[1] if isinstance(font, (tuple, list)) and len(font) > 1 else 12)
            __snap_bridge__.writeText(str(arg), float(sz), self._sprite_name)

        def showturtle(self):
            import __snap_bridge__
            __snap_bridge__.setVisible(True, self._sprite_name)

        st = showturtle

        def hideturtle(self):
            import __snap_bridge__
            __snap_bridge__.setVisible(False, self._sprite_name)

        ht = hideturtle

        def isvisible(self):
            import __snap_bridge__
            return bool(__snap_bridge__.isVisible(self._sprite_name))

        def speed(self, s=None):
            if s is None:
                return self._speed
            self._speed = s

        def shape(self, name=None):
            return "turtle"

    _screen = Screen()
    _default_turtle = Turtle()

    mod.Turtle = Turtle
    mod.RawTurtle = Turtle
    mod.Pen = Turtle
    mod.Screen = Screen
    mod.getscreen = lambda: _screen
    mod.getturtle = lambda: _default_turtle

    # Bind procedural module-level aliases so \`turtle.forward(50)\` and \`from turtle import *\` work
    _exported = ["Turtle", "RawTurtle", "Pen", "Screen", "getscreen", "getturtle"]
    for _attr in dir(_default_turtle):
        if not _attr.startswith("_"):
            setattr(mod, _attr, getattr(_default_turtle, _attr))
            _exported.append(_attr)
    for _sattr in ("bgcolor", "clearscreen", "resetscreen", "mode", "colormode",
                   "window_width", "window_height", "tracer", "update", "title",
                   "setup", "bye", "exitonclick", "mainloop", "done"):
        setattr(mod, _sattr, getattr(_screen, _sattr))
        if _sattr not in _exported:
            _exported.append(_sattr)
    mod.__all__ = _exported
    return mod

def _build_snap_module():
    mod = types.ModuleType("snap")
    mod.__doc__ = "Snap! IDE live bridge module for Python."

    _handlers = {
        "flag": [],
        "key": [],
        "interaction": [],
        "message": [],
        "condition": [],
        "clone": []
    }
    mod._handlers = _handlers

    def _clear_handlers():
        for k in _handlers:
            _handlers[k].clear()
    mod._clear_handlers = _clear_handlers

    def when_flag_clicked(fn):
        _handlers["flag"].append(fn)
        return fn

    def when_key_pressed(key="space"):
        def dec(fn):
            _handlers["key"].append((str(key), fn))
            return fn
        return dec

    def when_clicked(fn):
        _handlers["interaction"].append(("clicked", fn))
        return fn

    def when_interaction(kind="clicked"):
        def dec(fn):
            _handlers["interaction"].append((str(kind), fn))
            return fn
        return dec

    def when_message(msg="go"):
        def dec(fn):
            _handlers["message"].append((str(msg), fn))
            return fn
        return dec

    def when_condition(pred):
        def dec(fn):
            _handlers["condition"].append((pred, fn))
            return fn
        return dec

    def when_cloned(fn):
        _handlers["clone"].append(fn)
        return fn

    def block(**kwargs):
        def dec(fn):
            fn._snap_block_meta = kwargs
            return fn
        return dec

    mod.when_flag_clicked = when_flag_clicked
    mod.when_key_pressed = when_key_pressed
    mod.when_clicked = when_clicked
    mod.when_interaction = when_interaction
    mod.when_message = when_message
    mod.when_condition = when_condition
    mod.when_cloned = when_cloned
    mod.block = block

    # Live Sprite & Stage actions
    def say(msg, secs=None):
        import __snap_bridge__
        __snap_bridge__.say(str(msg), float(secs) if secs is not None else None)

    def think(msg, secs=None):
        import __snap_bridge__
        __snap_bridge__.think(str(msg), float(secs) if secs is not None else None)

    def move(steps):
        import turtle
        turtle.forward(steps)

    def turn_right(deg):
        import turtle
        turtle.right(deg)

    def turn_left(deg):
        import turtle
        turtle.left(deg)

    def goto_xy(x, y):
        import turtle
        turtle.goto(x, y)

    def goto(target):
        import __snap_bridge__
        __snap_bridge__.gotoTarget(str(target))

    def glide(secs, x, y):
        import turtle
        turtle.goto(x, y)

    def set_x(x):
        import turtle
        turtle.setx(x)

    def set_y(y):
        import turtle
        turtle.sety(y)

    def change_x(dx):
        import turtle
        turtle.setx(turtle.xcor() + float(dx))

    def change_y(dy):
        import turtle
        turtle.sety(turtle.ycor() + float(dy))

    def point_in_direction(deg):
        import __snap_bridge__
        __snap_bridge__.setHeading(float(deg), None)

    def point_towards(target):
        import __snap_bridge__
        __snap_bridge__.pointTowards(str(target))

    def bounce_on_edge():
        import __snap_bridge__
        __snap_bridge__.bounceOffEdge()

    def show():
        import turtle
        turtle.showturtle()

    def hide():
        import turtle
        turtle.hideturtle()

    def switch_costume(name):
        import __snap_bridge__
        __snap_bridge__.switchCostume(str(name))

    def next_costume():
        import __snap_bridge__
        __snap_bridge__.nextCostume()

    def set_size(pct):
        import __snap_bridge__
        __snap_bridge__.setScale(float(pct))

    def change_size(delta):
        import __snap_bridge__
        __snap_bridge__.changeScale(float(delta))

    def size():
        import __snap_bridge__
        return float(__snap_bridge__.getScale())

    def costume_number():
        import __snap_bridge__
        return int(__snap_bridge__.getCostumeIdx())

    def set_effect(eff, val):
        import __snap_bridge__
        __snap_bridge__.setEffect(str(eff), float(val))

    def change_effect(eff, delta):
        import __snap_bridge__
        __snap_bridge__.changeEffect(str(eff), float(delta))

    def clear_effects():
        import __snap_bridge__
        __snap_bridge__.clearEffects()

    def change_pen_size(delta):
        import turtle
        turtle.pensize(max(1.0, turtle.pensize() + float(delta)))

    def wait(secs):
        pass

    def wait_until(pred):
        pass

    def broadcast(msg):
        import __snap_bridge__
        __snap_bridge__.broadcast(str(msg))
        for m_name, fn in list(_handlers["message"]):
            if m_name == str(msg):
                fn()

    def broadcast_and_wait(msg):
        broadcast(msg)

    def get_var(name):
        import __snap_bridge__
        return __snap_bridge__.getVar(str(name))

    def set_var(name, value):
        import __snap_bridge__
        __snap_bridge__.setVar(str(name), value)

    def show_var(name):
        import __snap_bridge__
        __snap_bridge__.showVar(str(name), True)

    def hide_var(name):
        import __snap_bridge__
        __snap_bridge__.showVar(str(name), False)

    def ask(prompt):
        import __snap_bridge__
        return __snap_bridge__.ask(str(prompt))

    def answer():
        import __snap_bridge__
        return __snap_bridge__.getAnswer()

    def mouse_x():
        import __snap_bridge__
        return float(__snap_bridge__.getMouseX())

    def mouse_y():
        import __snap_bridge__
        return float(__snap_bridge__.getMouseY())

    def mouse_down():
        import __snap_bridge__
        return bool(__snap_bridge__.getMouseDown())

    def key_pressed(key):
        import __snap_bridge__
        return bool(__snap_bridge__.isKeyPressed(str(key)))

    def touching(target):
        import __snap_bridge__
        return bool(__snap_bridge__.isTouching(str(target)))

    def timer():
        import __snap_bridge__
        return float(__snap_bridge__.getTimer())

    def reset_timer():
        import __snap_bridge__
        __snap_bridge__.resetTimer()

    def clone(target="myself"):
        import __snap_bridge__
        __snap_bridge__.createClone(str(target))

    def delete_clone():
        pass

    def stop(choice="all"):
        import __snap_bridge__
        if choice == "all":
            __snap_bridge__.stopAll()

    @contextlib.contextmanager
    def warp():
        yield

    def call(fn, *args):
        return fn(*args)

    def combine(seq, fn):
        from functools import reduce
        return reduce(fn, seq)

    def find_first(pred, seq):
        for item in seq:
            if pred(item):
                return item
        return None

    def numbers(start, end):
        s, e = int(start), int(end)
        step = 1 if e >= s else -1
        return list(range(s, e + step, step))

    mod.say = say
    mod.think = think
    mod.move = move
    mod.turn_right = turn_right
    mod.turn_left = turn_left
    mod.goto_xy = goto_xy
    mod.goto = goto
    mod.glide = glide
    mod.set_x = set_x
    mod.set_y = set_y
    mod.change_x = change_x
    mod.change_y = change_y
    mod.point_in_direction = point_in_direction
    mod.point_towards = point_towards
    mod.bounce_on_edge = bounce_on_edge
    mod.show = show
    mod.hide = hide
    mod.switch_costume = switch_costume
    mod.next_costume = next_costume
    mod.set_size = set_size
    mod.change_size = change_size
    mod.size = size
    mod.costume_number = costume_number
    mod.set_effect = set_effect
    mod.change_effect = change_effect
    mod.clear_effects = clear_effects
    mod.change_pen_size = change_pen_size
    mod.wait = wait
    mod.wait_until = wait_until
    mod.broadcast = broadcast
    mod.broadcast_and_wait = broadcast_and_wait
    mod.get_var = get_var
    mod.set_var = set_var
    mod.show_var = show_var
    mod.hide_var = hide_var
    mod.ask = ask
    mod.answer = answer
    mod.mouse_x = mouse_x
    mod.mouse_y = mouse_y
    mod.mouse_down = mouse_down
    mod.key_pressed = key_pressed
    mod.touching = touching
    mod.timer = timer
    mod.reset_timer = reset_timer
    mod.clone = clone
    mod.delete_clone = delete_clone
    mod.stop = stop
    mod.warp = warp
    mod.call = call
    mod.combine = combine
    mod.find_first = find_first
    mod.numbers = numbers
    mod.sin_deg = lambda d: math.sin(math.radians(float(d)))
    mod.cos_deg = lambda d: math.cos(math.radians(float(d)))
    mod.tan_deg = lambda d: math.tan(math.radians(float(d)))
    mod.asin_deg = lambda x: math.degrees(math.asin(float(x)))
    mod.acos_deg = lambda x: math.degrees(math.acos(float(x)))
    mod.atan_deg = lambda x: math.degrees(math.atan(float(x)))
    return mod

sys.modules["turtle"] = _build_turtle_module()
sys.modules["snap"] = _build_snap_module()

import __main__
__snap_console__ = code.InteractiveConsole(locals=__main__.__dict__, filename="<stdin>")

def _format_user_exception(exc, default_filename="<python>"):
    etype = type(exc)
    if issubclass(etype, SyntaxError):
        tb_text = "".join(traceback.format_exception_only(etype, exc))
        return {
            "type": etype.__name__,
            "message": str(exc.msg) if getattr(exc, "msg", None) else str(exc),
            "filename": getattr(exc, "filename", None) or default_filename,
            "line": int(getattr(exc, "lineno", 1) or 1),
            "column": int(getattr(exc, "offset", 1) or 1),
            "endLine": int(getattr(exc, "end_lineno", 0) or getattr(exc, "lineno", 1) or 1),
            "endColumn": int(getattr(exc, "end_offset", 0) or 0),
            "traceback": tb_text
        }

    tb_frames = traceback.extract_tb(exc.__traceback__)
    user_frames = [
        f for f in tb_frames
        if f.filename not in ("<string>", "__snap_bootstrap__")
        and not f.name.startswith("__snap_")
    ]
    if not user_frames:
        user_frames = tb_frames
    last = user_frames[-1] if user_frames else None
    lines = ["Traceback (most recent call last):\\n"]
    lines.extend(traceback.format_list(user_frames))
    lines.extend(traceback.format_exception_only(etype, exc))
    return {
        "type": etype.__name__,
        "message": str(exc),
        "filename": last.filename if last else default_filename,
        "line": int(last.lineno) if (last and last.lineno) else 1,
        "column": int(getattr(last, "colno", 0) or 0) + 1,
        "endLine": int(getattr(last, "end_lineno", 0) or (last.lineno if last else 1) or 1),
        "endColumn": int(getattr(last, "end_colno", 0) or 0) + 1,
        "traceback": "".join(lines)
    }

def __snap_sync_files__(files_json):
    files = json.loads(files_json)
    # Remove deleted .py files from WORKSPACE_DIR
    existing = set(os.listdir(WORKSPACE_DIR))
    incoming = set(files.keys())
    for old_name in (existing - incoming):
        p = os.path.join(WORKSPACE_DIR, old_name)
        if os.path.isfile(p):
            os.remove(p)
        mod_stem = old_name[:-3] if old_name.endswith(".py") else None
        if mod_stem and mod_stem in sys.modules:
            del sys.modules[mod_stem]
        linecache.cache.pop(old_name, None)
        linecache.cache.pop(p, None)

    for fname, content in files.items():
        full_path = os.path.join(WORKSPACE_DIR, fname)
        os.makedirs(os.path.dirname(full_path), exist_ok=True)
        with open(full_path, "w", encoding="utf-8") as fh:
            fh.write(content)
        lines = [line + "\\n" for line in content.splitlines()]
        linecache.cache[fname] = (len(content), None, lines, fname)
        linecache.cache[full_path] = (len(content), None, lines, full_path)
        mod_stem = fname[:-3] if fname.endswith(".py") else None
        if mod_stem and mod_stem in sys.modules and mod_stem not in ("turtle", "snap"):
            del sys.modules[mod_stem]
    importlib.invalidate_caches()

def __snap_run_code__(source, filename="sprite.py", trigger_flag=True):
    import snap as _snap_mod
    out_chunks = []
    err_chunks = []
    out_stream = _StreamForwarder("stdout", out_chunks)
    err_stream = _StreamForwarder("stderr", err_chunks)

    lines = [line + "\\n" for line in source.splitlines()]
    linecache.cache[filename] = (len(source), None, lines, filename)
    _snap_mod._clear_handlers()

    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out_stream, err_stream
    error_info = None
    try:
        __main__.__dict__["__file__"] = filename
        compiled = compile(source, filename, "exec")
        exec(compiled, __main__.__dict__, __main__.__dict__)
        if trigger_flag and _snap_mod._handlers["flag"]:
            for fn in list(_snap_mod._handlers["flag"]):
                fn()
    except BaseException as exc:
        if isinstance(exc, SystemExit):
            pass
        else:
            error_info = _format_user_exception(exc, filename)
            err_stream.write(error_info["traceback"])
    finally:
        sys.stdout, sys.stderr = old_out, old_err

    return json.dumps({
        "ok": error_info is None,
        "stdout": "".join(out_chunks),
        "stderr": "".join(err_chunks),
        "error": error_info
    })

def __snap_trigger_event__(kind, arg=None):
    import snap as _snap_mod
    out_chunks = []
    err_chunks = []
    out_stream = _StreamForwarder("stdout", out_chunks)
    err_stream = _StreamForwarder("stderr", err_chunks)
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out_stream, err_stream
    error_info = None
    ran = 0
    try:
        if kind == "flag":
            for fn in list(_snap_mod._handlers["flag"]):
                fn()
                ran += 1
        elif kind == "key":
            for k, fn in list(_snap_mod._handlers["key"]):
                if k == arg or k == "any key":
                    fn()
                    ran += 1
        elif kind == "interaction":
            for inter, fn in list(_snap_mod._handlers["interaction"]):
                if inter == arg:
                    fn()
                    ran += 1
        elif kind == "message":
            for msg, fn in list(_snap_mod._handlers["message"]):
                if msg == arg:
                    fn()
                    ran += 1
    except BaseException as exc:
        error_info = _format_user_exception(exc, "<event>")
        err_stream.write(error_info["traceback"])
    finally:
        sys.stdout, sys.stderr = old_out, old_err

    return json.dumps({
        "ok": error_info is None,
        "ran": ran,
        "stdout": "".join(out_chunks),
        "stderr": "".join(err_chunks),
        "error": error_info
    })

def __snap_repl_push__(line):
    out_chunks = []
    err_chunks = []
    out_stream = _StreamForwarder("stdout", out_chunks)
    err_stream = _StreamForwarder("stderr", err_chunks)
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out_stream, err_stream
    incomplete = False
    error_info = None

    # Capture structured exception info if InteractiveConsole hits an error
    captured_exc = []
    orig_showtraceback = __snap_console__.showtraceback
    orig_showsystax = __snap_console__.showsyntaxerror

    def _custom_showsyntax(filename=None):
        etype, value, _ = sys.exc_info()
        if value is not None:
            info = _format_user_exception(value, "<stdin>")
            captured_exc.append(info)
            err_stream.write(info["traceback"])

    def _custom_showtb():
        etype, value, tb = sys.exc_info()
        if value is not None:
            info = _format_user_exception(value, "<stdin>")
            captured_exc.append(info)
            err_stream.write(info["traceback"])

    __snap_console__.showsyntaxerror = _custom_showsyntax
    __snap_console__.showtraceback = _custom_showtb
    try:
        incomplete = bool(__snap_console__.push(line))
    finally:
        __snap_console__.showsyntaxerror = orig_showsystax
        __snap_console__.showtraceback = orig_showtraceback
        sys.stdout, sys.stderr = old_out, old_err

    if captured_exc:
        error_info = captured_exc[-1]

    return json.dumps({
        "ok": error_info is None,
        "incomplete": incomplete,
        "stdout": "".join(out_chunks),
        "stderr": "".join(err_chunks),
        "error": error_info
    })

def __snap_repl_reset__():
    global __snap_console__
    keep = {"__name__", "__doc__", "__package__", "__loader__", "__spec__", "__builtins__"}
    for k in list(__main__.__dict__.keys()):
        if k not in keep and not k.startswith("__snap_"):
            del __main__.__dict__[k]
    import snap as _snap_mod
    _snap_mod._clear_handlers()
    __snap_console__ = code.InteractiveConsole(locals=__main__.__dict__, filename="<stdin>")
`;

    // =========================================================================
    // Runtime Controller
    // =========================================================================

    const state = {
        pyodide: null,
        initPromise: null,
        indexURL: null,
        ide: null,
        activeSprite: null,
        lastAnswer: '',
        outputListeners: new Set(),
        statusListeners: new Set(),
        status: 'idle' // 'idle' | 'loading' | 'ready' | 'error'
    };

    function setStatus(status, detail) {
        state.status = status;
        state.statusListeners.forEach(fn => {
            try {
                fn({ status, detail: detail || '' });
            } catch (err) {
                // ignore listener error
            }
        });
    }

    function resolveIDE() {
        if (state.ide) {
            return state.ide;
        }
        if (typeof window !== 'undefined' && window.world && window.world.children) {
            const found = window.world.children.find(
                m => typeof IDE_Morph !== 'undefined' && m instanceof IDE_Morph
            );
            if (found) {
                state.ide = found;
                return found;
            }
        }
        return null;
    }

    function resolveSprite(spriteName, ensureTurtleSprite) {
        const ide = resolveIDE();
        if (!ide) {
            return null;
        }
        if (isString(spriteName) && spriteName.trim()) {
            const byName = ide.sprites && ide.sprites.asArray().find(
                s => s && s.name === spriteName.trim()
            );
            if (byName) {
                return byName;
            }
        }
        if (state.activeSprite &&
                typeof SpriteMorph !== 'undefined' &&
                state.activeSprite instanceof SpriteMorph &&
                state.activeSprite.parent) {
            return state.activeSprite;
        }
        if (ide.currentSprite &&
                typeof SpriteMorph !== 'undefined' &&
                ide.currentSprite instanceof SpriteMorph) {
            return ide.currentSprite;
        }
        if (ensureTurtleSprite) {
            const sprites = (ide.sprites && ide.sprites.asArray()) || [];
            if (sprites.length > 0) {
                return sprites[0];
            }
            if (typeof ide.addNewSprite === 'function') {
                ide.addNewSprite();
                return (ide.sprites && ide.sprites.asArray()[0]) || ide.currentSprite;
            }
        }
        return ide.currentSprite || ide.stage || null;
    }

    function stepWorldOnce() {
        const ide = resolveIDE();
        const w = ide && typeof ide.world === 'function' ? ide.world() :
            (typeof window !== 'undefined' ? window.world : null);
        if (w && typeof w.doOneCycle === 'function') {
            w.doOneCycle();
        }
        if (typeof SnapExtensions !== 'undefined' && SnapExtensions.events) {
            SnapExtensions.events.emit('pythonStageUpdated', { ide });
        }
    }

    // Bridge object registered as Python module `__snap_bridge__`
    const snapBridge = {
        emitOutput(kind, text) {
            state.outputListeners.forEach(fn => {
                try {
                    fn({ kind: String(kind), text: String(text) });
                } catch (err) {
                    // ignore
                }
            });
        },

        stepWorld() {
            stepWorldOnce();
        },

        stageWidth() {
            const ide = resolveIDE();
            return (ide && ide.stage && ide.stage.dimensions) ? ide.stage.dimensions.x : 480;
        },

        stageHeight() {
            const ide = resolveIDE();
            return (ide && ide.stage && ide.stage.dimensions) ? ide.stage.dimensions.y : 360;
        },

        clearStage() {
            const ide = resolveIDE();
            if (ide && ide.stage && typeof ide.stage.clear === 'function') {
                ide.stage.clear();
                stepWorldOnce();
            }
        },

        getBgColor() {
            const ide = resolveIDE();
            if (ide && ide.stage && ide.stage.color) {
                return ide.stage.color.toRGBstring();
            }
            return 'rgb(255,255,255)';
        },

        setBgColor(colorVal, cmode) {
            const ide = resolveIDE();
            const converted = convertPyResult(colorVal);
            if (ide && ide.stage) {
                const clr = parseColorToSnap(converted, cmode);
                if (typeof ide.stage.setBackgroundColor === 'function') {
                    ide.stage.setBackgroundColor(clr);
                } else {
                    ide.stage.color = clr;
                    ide.stage.changed();
                }
                stepWorldOnce();
            }
        },

        forward(steps, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.forward === 'function') {
                sp.forward(+steps || 0);
                stepWorldOnce();
            }
        },

        turnRight(deg, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.turn === 'function') {
                sp.turn(+deg || 0);
                stepWorldOnce();
            }
        },

        turnLeft(deg, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.turnLeft === 'function') {
                sp.turnLeft(+deg || 0);
                stepWorldOnce();
            }
        },

        gotoXY(x, y, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.gotoXY === 'function') {
                sp.gotoXY(+x || 0, +y || 0);
                stepWorldOnce();
            }
        },

        gotoTarget(target) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.doGotoObject === 'function') {
                sp.doGotoObject(target);
                stepWorldOnce();
            }
        },

        setHeading(deg, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.setHeading === 'function') {
                sp.setHeading(+deg || 0);
                stepWorldOnce();
            }
        },

        pointTowards(target) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.doFaceTowards === 'function') {
                sp.doFaceTowards(target);
                stepWorldOnce();
            }
        },

        bounceOffEdge() {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.bounceOffEdge === 'function') {
                sp.bounceOffEdge();
                stepWorldOnce();
            }
        },

        getHeading(spriteName) {
            const sp = resolveSprite(spriteName, true);
            return (sp && typeof sp.direction === 'function') ? sp.direction() : 90;
        },

        getX(spriteName) {
            const sp = resolveSprite(spriteName, true);
            return (sp && typeof sp.xPosition === 'function') ? sp.xPosition() : 0;
        },

        getY(spriteName) {
            const sp = resolveSprite(spriteName, true);
            return (sp && typeof sp.yPosition === 'function') ? sp.yPosition() : 0;
        },

        setPenDown(flag, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (!sp) {
                return;
            }
            if (flag && typeof sp.down === 'function') {
                sp.down();
            } else if (!flag && typeof sp.up === 'function') {
                sp.up();
            }
        },

        isPenDown(spriteName) {
            const sp = resolveSprite(spriteName, true);
            return Boolean(sp && sp.isDown);
        },

        setPenSize(width, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.setSize === 'function') {
                sp.setSize(Math.max(0.5, +width || 1));
            }
        },

        getPenSize(spriteName) {
            const sp = resolveSprite(spriteName, true);
            return (sp && typeof sp.size === 'number') ? sp.size : 1;
        },

        setPenColor(colorVal, cmode, spriteName) {
            const sp = resolveSprite(spriteName, true);
            const converted = convertPyResult(colorVal);
            if (sp && typeof sp.setColor === 'function') {
                sp.setColor(parseColorToSnap(converted, cmode));
            }
        },

        drawDot(size, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (!sp) {
                return;
            }
            const prevSize = sp.size;
            if (typeof sp.setSize === 'function') {
                sp.setSize(Math.max(1, +size || 4));
            }
            if (typeof sp.doDrawDot === 'function') {
                sp.doDrawDot(Math.max(0.5, +size || 4));
            }
            if (typeof sp.setSize === 'function') {
                sp.setSize(prevSize);
            }
            stepWorldOnce();
        },

        fillPolygon(pointsPy, fillColorPy, penColorPy, cmode, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (!sp || typeof sp.drawPath !== 'function' || typeof List === 'undefined') {
                return;
            }
            const pts = convertPyResult(pointsPy);
            const fillClr = parseColorToSnap(convertPyResult(fillColorPy), cmode);
            const penClr = parseColorToSnap(convertPyResult(penColorPy), cmode);
            if (!Array.isArray(pts) || pts.length < 3) {
                return;
            }
            const snapPts = new List(pts.map(p => new List([+p[0] || 0, +p[1] || 0])));
            sp.setColor(fillClr);
            sp.drawPath(snapPts, true, true);
            sp.setColor(penClr);
            stepWorldOnce();
        },

        stamp(spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.doStamp === 'function') {
                sp.doStamp();
                stepWorldOnce();
            }
        },

        writeText(text, size, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (sp && typeof sp.write === 'function') {
                sp.write(String(text), +size || 12);
                stepWorldOnce();
            }
        },

        setVisible(visible, spriteName) {
            const sp = resolveSprite(spriteName, true);
            if (!sp) {
                return;
            }
            if (visible && typeof sp.show === 'function') {
                sp.show();
            } else if (!visible && typeof sp.hide === 'function') {
                sp.hide();
            }
            stepWorldOnce();
        },

        isVisible(spriteName) {
            const sp = resolveSprite(spriteName, true);
            return Boolean(sp && sp.isVisible);
        },

        say(msg, secs) {
            const sp = resolveSprite(null, true);
            if (!sp || typeof sp.bubble !== 'function') {
                return;
            }
            sp.bubble(msg, false, false);
            stepWorldOnce();
            if (typeof secs === 'number' && secs > 0) {
                window.setTimeout(() => {
                    if (sp.stopTalking) {
                        sp.stopTalking();
                        stepWorldOnce();
                    }
                }, Math.min(secs * 1000, 10000));
            }
        },

        think(msg, secs) {
            const sp = resolveSprite(null, true);
            if (!sp || typeof sp.bubble !== 'function') {
                return;
            }
            sp.bubble(msg, true, false);
            stepWorldOnce();
            if (typeof secs === 'number' && secs > 0) {
                window.setTimeout(() => {
                    if (sp.stopTalking) {
                        sp.stopTalking();
                        stepWorldOnce();
                    }
                }, Math.min(secs * 1000, 10000));
            }
        },

        switchCostume(name) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.doSwitchToCostume === 'function') {
                sp.doSwitchToCostume(name);
                stepWorldOnce();
            }
        },

        nextCostume() {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.doWearNextCostume === 'function') {
                sp.doWearNextCostume();
                stepWorldOnce();
            }
        },

        setScale(pct) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.setScale === 'function') {
                sp.setScale(+pct || 100);
                stepWorldOnce();
            }
        },

        changeScale(delta) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.changeScale === 'function') {
                sp.changeScale(+delta || 0);
                stepWorldOnce();
            }
        },

        getScale() {
            const sp = resolveSprite(null, true);
            return (sp && typeof sp.getScale === 'function') ? sp.getScale() : 100;
        },

        getCostumeIdx() {
            const sp = resolveSprite(null, true);
            return (sp && typeof sp.getCostumeIdx === 'function') ? sp.getCostumeIdx() : 0;
        },

        setEffect(eff, val) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.setEffect === 'function') {
                sp.setEffect(eff, +val || 0);
                stepWorldOnce();
            }
        },

        changeEffect(eff, delta) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.changeEffect === 'function') {
                sp.changeEffect(eff, +delta || 0);
                stepWorldOnce();
            }
        },

        clearEffects() {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.clearEffects === 'function') {
                sp.clearEffects();
                stepWorldOnce();
            }
        },

        broadcast(msg) {
            const ide = resolveIDE();
            if (ide && typeof ide.broadcast === 'function') {
                ide.broadcast(String(msg));
                stepWorldOnce();
            }
        },

        getVar(name) {
            const ide = resolveIDE();
            const sp = resolveSprite(null, false);
            if (sp && sp.variables && sp.variables.names().includes(name)) {
                return snapToJs(sp.variables.getVar(name));
            }
            if (ide && ide.stage && ide.stage.variables &&
                    ide.stage.variables.names().includes(name)) {
                return snapToJs(ide.stage.variables.getVar(name));
            }
            throw new Error("Snap! variable '" + name + "' does not exist");
        },

        setVar(name, pyVal) {
            const ide = resolveIDE();
            const sp = resolveSprite(null, false);
            const snapVal = jsToSnap(convertPyResult(pyVal));
            if (sp && sp.variables && sp.variables.names().includes(name)) {
                sp.variables.setVar(name, snapVal);
                stepWorldOnce();
                return;
            }
            if (ide && ide.stage && ide.stage.variables) {
                if (!ide.stage.variables.names().includes(name)) {
                    ide.stage.variables.addVar(name, snapVal);
                } else {
                    ide.stage.variables.setVar(name, snapVal);
                }
                stepWorldOnce();
            }
        },

        showVar(name, visible) {
            const ide = resolveIDE();
            const sp = resolveSprite(null, false) || (ide && ide.stage);
            if (!sp) {
                return;
            }
            if (visible && typeof sp.doShowVar === 'function') {
                sp.doShowVar(name);
            } else if (!visible && typeof sp.doHideVar === 'function') {
                sp.doHideVar(name);
            }
            stepWorldOnce();
        },

        ask(prompt) {
            const ans = (typeof window !== 'undefined' && typeof window.prompt === 'function') ?
                (window.prompt(String(prompt)) || '') : '';
            state.lastAnswer = ans;
            const ide = resolveIDE();
            if (ide && ide.stage) {
                ide.stage.lastAnswer = ans;
            }
            return ans;
        },

        getAnswer() {
            const ide = resolveIDE();
            if (ide && ide.stage && ide.stage.lastAnswer !== undefined &&
                    ide.stage.lastAnswer !== null) {
                return ide.stage.lastAnswer;
            }
            return state.lastAnswer;
        },

        getMouseX() {
            const ide = resolveIDE();
            return (ide && ide.stage && typeof ide.stage.reportMouseX === 'function') ?
                ide.stage.reportMouseX() : 0;
        },

        getMouseY() {
            const ide = resolveIDE();
            return (ide && ide.stage && typeof ide.stage.reportMouseY === 'function') ?
                ide.stage.reportMouseY() : 0;
        },

        getMouseDown() {
            const ide = resolveIDE();
            return Boolean(ide && ide.stage &&
                typeof ide.stage.reportMouseDown === 'function' &&
                ide.stage.reportMouseDown());
        },

        isKeyPressed(key) {
            const ide = resolveIDE();
            return Boolean(ide && ide.stage &&
                typeof ide.stage.reportKeyPressed === 'function' &&
                ide.stage.reportKeyPressed(key));
        },

        isTouching(target) {
            const sp = resolveSprite(null, true);
            return Boolean(sp && typeof sp.reportTouchingObject === 'function' &&
                sp.reportTouchingObject(target));
        },

        getTimer() {
            const ide = resolveIDE();
            return (ide && ide.stage && typeof ide.stage.getTimer === 'function') ?
                ide.stage.getTimer() : 0;
        },

        resetTimer() {
            const ide = resolveIDE();
            if (ide && ide.stage && typeof ide.stage.doResetTimer === 'function') {
                ide.stage.doResetTimer();
            }
        },

        createClone(target) {
            const sp = resolveSprite(null, true);
            if (sp && typeof sp.createClone === 'function') {
                sp.createClone(target || 'myself');
                stepWorldOnce();
            }
        },

        stopAll() {
            const ide = resolveIDE();
            if (ide && typeof ide.stop === 'function') {
                ide.stop();
            }
        }
    };

    // =========================================================================
    // Pyodide Loader
    // =========================================================================

    async function probeLocalPyodideURL(candidateBase) {
        try {
            const resp = await fetch(candidateBase + 'pyodide.js', { method: 'HEAD' });
            if (resp && resp.ok) {
                return candidateBase;
            }
        } catch (err) {
            // fallback to next candidate
        }
        return null;
    }

    async function determinePyodideIndexURL() {
        if (typeof window !== 'undefined' && isString(window.SNAP_PYODIDE_URL) &&
                window.SNAP_PYODIDE_URL.trim()) {
            const custom = window.SNAP_PYODIDE_URL.trim();
            return custom.endsWith('/') ? custom : (custom + '/');
        }
        const localCandidates = [
            './vendor/pyodide/',
            './tests/node_modules/pyodide/'
        ];
        for (const base of localCandidates) {
            const ok = await probeLocalPyodideURL(base);
            if (ok) {
                return ok;
            }
        }
        return DEFAULT_CDN_INDEX_URL;
    }

    function injectScriptOnce(src) {
        return new Promise((resolve, reject) => {
            if (typeof window.loadPyodide === 'function') {
                resolve();
                return;
            }
            const existing = Array.from(document.querySelectorAll('script'))
                .find(s => s.src && s.src.includes('pyodide.js'));
            if (existing) {
                existing.addEventListener('load', () => resolve(), { once: true });
                existing.addEventListener('error', e => reject(e), { once: true });
                return;
            }
            const script = document.createElement('script');
            script.src = src;
            script.async = true;
            script.onload = () => resolve();
            script.onerror = () => reject(
                new Error('Failed to load Pyodide script from ' + src)
            );
            document.head.appendChild(script);
        });
    }

    async function init(options) {
        if (state.pyodide) {
            return state.pyodide;
        }
        if (state.initPromise) {
            return state.initPromise;
        }
        if (options && options.ide) {
            state.ide = options.ide;
        }

        state.initPromise = (async () => {
            try {
                setStatus('loading', 'Loading Python 3 (Pyodide WASM)...');
                const indexURL = (options && options.indexURL) ?
                    options.indexURL : await determinePyodideIndexURL();
                state.indexURL = indexURL;
                await injectScriptOnce(indexURL + 'pyodide.js');
                const pyodide = await window.loadPyodide({ indexURL });
                pyodide.registerJsModule('__snap_bridge__', snapBridge);
                pyodide.runPython(PYTHON_BOOTSTRAP_CODE);
                state.pyodide = pyodide;
                setStatus('ready', 'Python ' + pyodide.runPython('sys.version.split()[0]') + ' ready');
                return pyodide;
            } catch (err) {
                state.initPromise = null;
                setStatus('error', err && err.message ? err.message : String(err));
                throw err;
            }
        })();

        return state.initPromise;
    }

    function isReady() {
        return Boolean(state.pyodide);
    }

    function getStatus() {
        return state.status;
    }

    function bindContext(ide, sprite) {
        if (ide) {
            state.ide = ide;
        }
        if (sprite !== undefined) {
            state.activeSprite = sprite;
        }
    }

    function onOutput(fn) {
        state.outputListeners.add(fn);
        return () => state.outputListeners.delete(fn);
    }

    function onStatusChange(fn) {
        state.statusListeners.add(fn);
        return () => state.statusListeners.delete(fn);
    }

    async function syncFiles(filesMap) {
        const py = await init();
        const plain = {};
        if (filesMap instanceof Map) {
            filesMap.forEach((content, name) => {
                plain[name] = String(content ?? '');
            });
        } else if (filesMap && typeof filesMap === 'object') {
            Object.entries(filesMap).forEach(([name, content]) => {
                plain[name] = String(content ?? '');
            });
        }
        const fn = py.globals.get('__snap_sync_files__');
        try {
            fn(JSON.stringify(plain));
        } finally {
            if (fn && typeof fn.destroy === 'function') {
                fn.destroy();
            }
        }
    }

    async function runCode(source, options) {
        const opts = options || {};
        if (opts.ide || opts.sprite) {
            bindContext(opts.ide, opts.sprite);
        }
        const py = await init();
        if (opts.files) {
            await syncFiles(opts.files);
        }
        const filename = isString(opts.filename) && opts.filename.trim() ?
            opts.filename.trim() : 'sprite.py';
        const triggerFlag = opts.triggerFlag !== false;
        const runner = py.globals.get('__snap_run_code__');
        try {
            const jsonStr = runner(String(source ?? ''), filename, triggerFlag);
            return JSON.parse(jsonStr);
        } finally {
            if (runner && typeof runner.destroy === 'function') {
                runner.destroy();
            }
        }
    }

    async function evalInteractive(line, options) {
        if (options && (options.ide || options.sprite)) {
            bindContext(options.ide, options.sprite);
        }
        const py = await init();
        const pusher = py.globals.get('__snap_repl_push__');
        try {
            const jsonStr = pusher(String(line ?? ''));
            return JSON.parse(jsonStr);
        } finally {
            if (pusher && typeof pusher.destroy === 'function') {
                pusher.destroy();
            }
        }
    }

    async function triggerEvent(kind, arg) {
        if (!state.pyodide) {
            return { ok: true, ran: 0, stdout: '', stderr: '', error: null };
        }
        const fn = state.pyodide.globals.get('__snap_trigger_event__');
        try {
            return JSON.parse(fn(String(kind), arg !== undefined ? String(arg) : null));
        } finally {
            if (fn && typeof fn.destroy === 'function') {
                fn.destroy();
            }
        }
    }

    async function reset() {
        if (!state.pyodide) {
            return;
        }
        const fn = state.pyodide.globals.get('__snap_repl_reset__');
        try {
            fn();
        } finally {
            if (fn && typeof fn.destroy === 'function') {
                fn.destroy();
            }
        }
    }

    // Synchronous execution helper once Pyodide is ready (for Snap! blocks)
    function evalSync(expr, receiver) {
        const ide = receiver && receiver.parentThatIsA ?
            receiver.parentThatIsA(IDE_Morph) : resolveIDE();
        bindContext(ide, receiver);
        const pyVal = state.pyodide.runPython(String(expr ?? 'None'));
        return jsToSnap(convertPyResult(pyVal));
    }

    function execSync(code, receiver) {
        const ide = receiver && receiver.parentThatIsA ?
            receiver.parentThatIsA(IDE_Morph) : resolveIDE();
        bindContext(ide, receiver);
        const runner = state.pyodide.globals.get('__snap_run_code__');
        try {
            const res = JSON.parse(runner(String(code ?? ''), '<snap-block>', false));
            if (!res.ok && res.error) {
                throw new Error(res.error.type + ': ' + res.error.message);
            }
            return '';
        } finally {
            if (runner && typeof runner.destroy === 'function') {
                runner.destroy();
            }
        }
    }

    function callSync(fnName, argsSnapList, receiver) {
        const ide = receiver && receiver.parentThatIsA ?
            receiver.parentThatIsA(IDE_Morph) : resolveIDE();
        bindContext(ide, receiver);
        const jsArgs = snapToJs(argsSnapList);
        const argsArr = Array.isArray(jsArgs) ? jsArgs : [jsArgs];
        const pyFn = state.pyodide.runPython(String(fnName));
        try {
            const pyRes = pyFn(...argsArr);
            return jsToSnap(convertPyResult(pyRes));
        } finally {
            if (pyFn && typeof pyFn.destroy === 'function') {
                pyFn.destroy();
            }
        }
    }

    // Helper for SnapExtensions.primitives to lazy-initialize Pyodide via doYield
    function withReadyPyodide(receiver, proc, action) {
        if (state.pyodide) {
            return action();
        }
        if (!(proc instanceof Process)) {
            throw new Error('Python runtime is still loading; please wait a moment.');
        }
        if (!proc.context.accumulator) {
            proc.context.accumulator = { done: false, error: null };
            init({
                ide: receiver && receiver.parentThatIsA ?
                    receiver.parentThatIsA(IDE_Morph) : null
            }).then(() => {
                proc.context.accumulator.done = true;
            }).catch(err => {
                proc.context.accumulator.error = err;
                proc.context.accumulator.done = true;
            });
        } else if (proc.context.accumulator.done) {
            if (proc.context.accumulator.error) {
                throw proc.context.accumulator.error;
            }
            return action();
        }
        proc.pushContext('doYield');
        proc.pushContext();
    }

    // =========================================================================
    // Register SnapExtensions.primitives (`py_*`) & Language Adapter
    // =========================================================================

    if (typeof SnapExtensions !== 'undefined') {
        SnapExtensions.primitives.set(
            'py_ready()',
            function () {
                return isReady();
            }
        );

        SnapExtensions.primitives.set(
            'py_exec(code)',
            function (code, proc) {
                const self = this;
                return withReadyPyodide(self, proc, () => execSync(code, self));
            }
        );

        SnapExtensions.primitives.set(
            'py_eval(expr)',
            function (expr, proc) {
                const self = this;
                return withReadyPyodide(self, proc, () => evalSync(expr, self));
            }
        );

        SnapExtensions.primitives.set(
            'py_call(fn, args)',
            function (fn, args, proc) {
                const self = this;
                return withReadyPyodide(self, proc, () => callSync(fn, args, self));
            }
        );

        SnapExtensions.primitives.set(
            'py_print(items)',
            function (items) {
                const arr = snapToJs(items);
                const text = (Array.isArray(arr) ? arr : [arr])
                    .map(v => String(v ?? ''))
                    .join(' ') + '\n';
                snapBridge.emitOutput('stdout', text);
                return '';
            }
        );

        SnapExtensions.primitives.set(
            'py_class(name, bases, body)',
            function (name, bases, body, proc) {
                const self = this;
                const bStr = String(bases || '').trim();
                const header = 'class ' + String(name || 'MyClass').trim() +
                    (bStr ? '(' + bStr + ')' : '') + ':\n';
                const indented = String(body || 'pass')
                    .replace(/\r\n|\r/g, '\n')
                    .split('\n')
                    .map(l => (l.trim() ? '    ' + l : ''))
                    .join('\n');
                return withReadyPyodide(self, proc, () =>
                    execSync(header + indented, self)
                );
            }
        );

        SnapExtensions.primitives.set(
            'py_decorated(decorators, body)',
            function (decorators, body, proc) {
                const self = this;
                const full = String(decorators || '').trim() + '\n' +
                    String(body || '').trim();
                return withReadyPyodide(self, proc, () => execSync(full, self));
            }
        );

        SnapExtensions.primitives.set(
            'py_transpile([sprite])',
            function (spriteArg) {
                if (typeof SnapPythonTranspiler === 'undefined') {
                    return '';
                }
                const ide = this && this.parentThatIsA ?
                    this.parentThatIsA(IDE_Morph) : resolveIDE();
                const target = (spriteArg instanceof Process || !isString(spriteArg) || !spriteArg) ?
                    this : resolveSprite(spriteArg, false);
                return SnapPythonTranspiler.spriteToPython(target, ide).code;
            }
        );

        SnapExtensions.primitives.set(
            'py_sync_blocks(code)',
            function (code) {
                if (typeof SnapPythonTranspiler === 'undefined') {
                    return false;
                }
                const ide = this && this.parentThatIsA ?
                    this.parentThatIsA(IDE_Morph) : resolveIDE();
                SnapPythonTranspiler.applyPythonToSprite(String(code || ''), this, ide);
                return true;
            }
        );

        if (SnapExtensions.languages) {
            SnapExtensions.languages.register({
                id: 'python',
                name: 'Python',
                fileExtensions: ['.py'],
                monacoLanguage: 'python',
                blocksToCode(sprite, ide, options) {
                    return SnapPythonTranspiler.spriteToPython(sprite, ide, options);
                },
                codeToBlocks(code, sprite, ide, options) {
                    return SnapPythonTranspiler.applyPythonToSprite(code, sprite, ide, options);
                },
                runtime: {
                    init,
                    isReady,
                    getStatus,
                    run: runCode,
                    evalInteractive,
                    triggerEvent,
                    reset,
                    syncFiles,
                    onOutput,
                    onStatusChange
                }
            });
        }
    }

    window.SnapPythonRuntime = {
        init,
        isReady,
        getStatus,
        bindContext,
        runCode,
        evalInteractive,
        triggerEvent,
        reset,
        syncFiles,
        onOutput,
        onStatusChange,
        snapToJs,
        jsToSnap
    };
}());
