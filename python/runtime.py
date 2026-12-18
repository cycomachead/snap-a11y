"""Browser adapters. Keep user globals separate from the worker protocol."""
import code
import importlib
import json
import linecache
import math
import sys
import traceback
import types
from pathlib import Path

from display_bridge import emit


class Turtle:
    def __init__(self):
        self.x = self.y = self.angle = 0
        self.down = True
        self.ink = 'black'
        self.width = 1

    def goto(self, x, y):
        if self.down:
            emit(json.dumps(['line', self.x, self.y, x, y, self.ink, self.width]))
        self.x, self.y = x, y

    def forward(self, distance):
        a = math.radians(self.angle)
        self.goto(self.x + distance * math.cos(a), self.y + distance * math.sin(a))

    def backward(self, distance):
        self.forward(-distance)

    def left(self, angle):
        self.angle += angle

    def right(self, angle):
        self.left(-angle)

    def penup(self):
        self.down = False

    def pendown(self):
        self.down = True

    def color(self, ink):
        self.ink = ink

    def pensize(self, width):
        self.width = width

    def clear(self):
        emit('["clear"]')

    def reset(self):
        self.clear()
        self.__init__()

    def done(self):
        pass

    fd, bk, lt, rt, pu, pd, pencolor = forward, backward, left, right, penup, pendown, color


pen = Turtle()
turtle = sys.modules['turtle'] = types.ModuleType('turtle')
turtle.Turtle = Turtle
for name in dir(pen):
    if not name.startswith('_') and callable(getattr(pen, name)):
        setattr(turtle, name, getattr(pen, name))

handlers = {}


def when(message):
    def register(fn):
        handlers.setdefault(message, []).append(fn)
        return fn
    return register


def broadcast(message):
    for fn in handlers.get(message, ()):
        fn()


snap = sys.modules['snap'] = types.ModuleType('snap')
snap.when = when
snap.broadcast = broadcast
snap.say = lambda text: emit(json.dumps(['say', str(text)]))
console = code.InteractiveConsole()
sys.path.insert(0, str(Path.cwd()))
sys.dont_write_bytecode = True


def run(request):
    global console
    filename = request['name']
    for name, source in request['files'].items():
        if Path(name).name != name or not name.endswith('.py'):
            raise ValueError('Expected a .py filename')
        Path(name).write_text(source)
        sys.modules.pop(name[:-3], None)
    importlib.invalidate_caches()
    linecache.clearcache()
    handlers.clear()
    pen.reset()
    scope = {'__name__': '__main__', '__file__': filename}
    console = code.InteractiveConsole(scope)
    exec(compile(request['files'][filename], filename, 'exec'), scope)
    broadcast('green flag')


def dispatch(payload):
    request = json.loads(payload)
    try:
        if request['action'] == 'blocks':
            return json.dumps(to_blocks(request['source']))
        if request['action'] == 'source':
            return json.dumps(to_source(request['stacks']))
        if request['action'] == 'line':
            return json.dumps(console.push(request['line']))
        if request['action'] == 'event':
            broadcast(request['message'])
        elif request['action'] == 'run':
            run(request)
    except BaseException as error:
        traceback.print_exception(type(error), error, error.__traceback__.tb_next)
        return '{"failed":true}'
    return 'null'
