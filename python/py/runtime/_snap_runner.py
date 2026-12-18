"""Runs user programs for the Python mode's runtime worker.

Responsibilities:

* write the project's files into ``/home/pyodide/project`` and run the
  main file as ``__main__`` (fresh module, fresh ``snap``/``turtle``
  state, user modules re-imported on every run);
* print uncaught exceptions exactly like ``python3 file.py`` would, with
  the runner's own frames removed from the traceback;
* run ``@when_flag_clicked`` handlers after the module body, then keep the
  program *listening* if it has other event handlers;
* dispatch events from the page (keys, clicks, messages, timers);
* an interactive console (``code.InteractiveConsole``) whose namespace is
  the last program's globals, so you can poke at a finished program.
"""

import code
import json
import os
import sys
import time
import traceback
import types

import _snap_bridge as bridge
import snap
import turtle

PROJECT = os.environ.get('SNAP_PYTHON_PROJECT', '/home/pyodide/project')

_namespace = {'__name__': '__main__', '__builtins__': __builtins__}
_main_module = None
_console = None
_user_modules = set()
_sprite_vars = []


def _install_hooks():
    time.sleep = bridge.sleep

    def _input(prompt=''):
        prompt = str(prompt)
        if prompt:
            sys.stdout.write(prompt)
            sys.stdout.flush()
        answer = bridge.request('input', prompt=prompt)
        if answer is None:
            raise EOFError('EOF when reading a line')
        sys.stdout.write(answer + '\n')
        return answer

    import builtins
    builtins.input = _input


_install_hooks()


def _forget_user_modules():
    for name in list(_user_modules):
        sys.modules.pop(name, None)
    _user_modules.clear()


def _write_files(files):
    os.makedirs(PROJECT, exist_ok=True)
    for name in os.listdir(PROJECT):
        path = os.path.join(PROJECT, name)
        if os.path.isfile(path):
            os.remove(path)
    for name, text in files.items():
        path = os.path.join(PROJECT, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as f:
            f.write(text)
        if name.endswith('.py'):
            module = name[:-3].replace('/', '.')
            _user_modules.add(module)
            sys.modules.pop(module, None)  # project files shadow the rest
    # like `python3 main.py`: the program's directory comes first
    if PROJECT in sys.path:
        sys.path.remove(PROJECT)
    sys.path.insert(0, PROJECT)
    os.chdir(PROJECT)


def print_exception(exc):
    """Print a traceback like CPython's, minus the runner's frames."""
    tb = exc.__traceback__
    internal = (__file__, code.__file__)
    while tb is not None and tb.tb_frame.f_code.co_filename in internal:
        tb = tb.tb_next
    exc.__traceback__ = tb
    text = ''.join(traceback.format_exception(type(exc), exc, tb))
    sys.stderr.write(text)
    sys.stderr.flush()


def run(files_json, main, context_json):
    """Run ``main`` (a file name in ``files``). Answers the final state:
    'done', 'listening', 'error' or 'stopped'."""
    global _namespace, _main_module, _console, _sprite_vars
    files = json.loads(files_json)
    context = json.loads(context_json or '{}')
    _sprite_vars = context.get('spriteVars', [])
    _forget_user_modules()
    _write_files(files)
    snap._reset(context)
    turtle._reset()
    _main_module = types.ModuleType('__main__')
    _main_module.__file__ = main
    _namespace = _main_module.__dict__
    _namespace['__builtins__'] = __builtins__
    sys.modules['__main__'] = _main_module
    _console = None
    state = 'done'
    try:
        source = files.get(main, '')
        exec(compile(source, main, 'exec'), _namespace)
        snap._dispatch('flag')
    except snap.StopAll:
        state = 'stopped'
    except SystemExit as exc:
        state = 'done' if exc.code in (None, 0) else 'error'
        if exc.code not in (None, 0):
            sys.stderr.write(str(exc.code) + '\n')
    except turtle.Terminator:
        state = 'done'
    except BaseException as exc:  # incl. KeyboardInterrupt from Stop
        print_exception(exc)
        state = 'stopped' if isinstance(exc, KeyboardInterrupt) else 'error'
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        _publish_variables()
        bridge.flush()
    if state == 'done' and (snap._has_listeners() or
                            turtle._has_listeners()):
        state = 'listening'
    return state


def dispatch(kind, data_json):
    """An event from the page. Answers the state after handling it."""
    data = json.loads(data_json or '{}')
    try:
        if kind == 'key':
            snap._dispatch('key', data.get('key'))
            turtle._dispatch_key(data.get('key'))
        elif kind == 'click':
            if data.get('sprite'):
                snap._dispatch('interaction', 'clicked')
            turtle._dispatch_click(data.get('x', 0), data.get('y', 0),
                                   data.get('turtle'))
        elif kind == 'message':
            snap._dispatch('message', data.get('message'))
        elif kind == 'timer':
            turtle._dispatch_timer(int(data.get('n', -1)))
    except snap.StopAll:
        return 'stopped'
    except turtle.Terminator:
        return 'done'
    except BaseException as exc:
        print_exception(exc)
        return 'stopped' if isinstance(exc, KeyboardInterrupt) else 'error'
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        _publish_variables()
        bridge.flush()
    if snap._has_listeners() or turtle._has_listeners():
        return 'listening'
    return 'done'


def _publish_variables():
    """Mirror simple module globals into the sprite's Snap! variables."""
    values = {}
    for name in _sprite_vars:
        if name in _namespace:
            value = _namespace[name]
            if isinstance(value, (bool, int, float, str)):
                values[name] = value
            elif isinstance(value, (list, tuple)) and all(
                    isinstance(v, (bool, int, float, str)) for v in value):
                values[name] = list(value)
    if values:
        bridge.post({'op': 'vars', 'values': values})


class _Console(code.InteractiveConsole):

    def showtraceback(self):
        exc = sys.exc_info()[1]
        print_exception(exc)

    def showsyntaxerror(self, filename=None, **kwargs):
        exc = sys.exc_info()[1]
        tb = exc.__traceback__
        exc.__traceback__ = None
        sys.stderr.write(''.join(traceback.format_exception_only(
            type(exc), exc)))
        del tb


def repl(line):
    """Feed one line to the console. Answers True when more input is
    needed (the prompt should become '... ')."""
    global _console
    if _console is None:
        _namespace.setdefault('__builtins__', __builtins__)
        _console = _Console(_namespace, filename='<stdin>')
        sys.modules['__main__'] = _main_module or types.ModuleType(
            '__main__')
    try:
        more = _console.push(line)
    except SystemExit:
        more = False
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        bridge.flush()
    return more


def reset_console():
    global _console
    _console = None


def evaluate(code_text, mode):
    """Run code for Snap!'s py_exec / py_eval extension primitives in the
    program's namespace. Answers JSON: {"value": …} or {"error": "…"}."""
    try:
        if mode == 'eval':
            value = eval(compile(code_text, '<snap>', 'eval'), _namespace)
        else:
            exec(compile(code_text, '<snap>', 'exec'), _namespace)
            value = None
        return json.dumps({'value': _plain(value)})
    except BaseException as exc:
        return json.dumps({'error': ''.join(
            traceback.format_exception_only(type(exc), exc)).strip()})
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        bridge.flush()


def _plain(value):
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, (list, tuple, set, frozenset, range)):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return [[_plain(k), _plain(v)] for k, v in value.items()]
    return repr(value)
