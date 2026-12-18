"""The Snap! primitive ⇄ Python function vocabulary.

One row per mapping. Both translators and the documentation generator
read this table, so the documentation can never drift from the code.

Columns:

* ``selector`` – the Snap! primitive selector (see ``SpriteMorph.prototype
  .blocks`` in ``src/objects.js``);
* ``name`` – the Python function in the ``snap`` runtime module;
* ``args`` – one kind code per input slot:

  ``n`` number, ``s`` text/any, ``b`` boolean, ``o`` dropdown option
  (a Python string; serialized as ``<option>`` when it is a known choice),
  ``c`` color (``rgb(r, g, b)`` / ``rgb(r, g, b, a)`` in Python),
  ``l`` list;
* ``extra`` – trailing hidden inputs Snap! expects (e.g. the receivers
  list of ``broadcast``) as raw XML;
* ``kind`` – ``command`` / ``reporter`` / ``predicate``;
* ``options`` – dropdown values that are serialized as ``<option>`` rather
  than as free text.

Functions may be overloaded by arity (``say(text)`` ⇄ ``say %s``,
``say(text, secs)`` ⇄ ``say %s for %n secs``).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple


@dataclass(frozen=True)
class Prim:
    selector: str
    name: str
    args: str = ''
    kind: str = 'command'
    category: str = 'other'
    extra: Tuple[str, ...] = ()
    options: Tuple[str, ...] = ()
    doc: str = ''


def _p(selector, name, args='', kind='command', category='other',
       extra=(), options=(), doc=''):
    return Prim(selector, name, args, kind, category, tuple(extra),
                tuple(options), doc)


EFFECTS = ('color', 'saturation', 'brightness', 'ghost', 'fisheye',
           'whirl', 'pixelate', 'mosaic', 'negative')
COLOR_DIMS = ('hue', 'saturation', 'brightness', 'transparency')
DIRECTIONS_TO = ('mouse-pointer', 'center')
KEYS = ('space', 'up arrow', 'down arrow', 'right arrow', 'left arrow',
        'any key', 'enter') + tuple('abcdefghijklmnopqrstuvwxyz0123456789')

PRIMITIVES: List[Prim] = [
    # motion
    _p('forward', 'move', 'n', category='motion', doc='move %n steps'),
    _p('turn', 'turn_right', 'n', category='motion',
       doc='turn ↻ %n degrees'),
    _p('turnLeft', 'turn_left', 'n', category='motion',
       doc='turn ↺ %n degrees'),
    _p('setHeading', 'point_in_direction', 'n', category='motion'),
    _p('doFaceTowards', 'point_towards', 'o', category='motion',
       options=DIRECTIONS_TO),
    _p('gotoXY', 'go_to', 'nn', category='motion'),
    _p('doGotoObject', 'go_to_object', 'o', category='motion',
       options=('random position', 'mouse-pointer', 'center')),
    _p('doGlide', 'glide', 'nnn', category='motion'),
    _p('changeXPosition', 'change_x_by', 'n', category='motion'),
    _p('setXPosition', 'set_x', 'n', category='motion'),
    _p('changeYPosition', 'change_y_by', 'n', category='motion'),
    _p('setYPosition', 'set_y', 'n', category='motion'),
    _p('bounceOffEdge', 'if_on_edge_bounce', category='motion'),
    _p('xPosition', 'x_position', kind='reporter', category='motion'),
    _p('yPosition', 'y_position', kind='reporter', category='motion'),
    _p('direction', 'direction', kind='reporter', category='motion'),
    _p('getPosition', 'position', kind='reporter', category='motion'),
    # looks
    _p('doSayFor', 'say', 'sn', category='looks'),
    _p('bubble', 'say', 's', category='looks'),
    _p('doThinkFor', 'think', 'sn', category='looks'),
    _p('doThink', 'think', 's', category='looks'),
    _p('doSwitchToCostume', 'switch_to_costume', 'o', category='looks'),
    _p('doWearNextCostume', 'next_costume', category='looks'),
    _p('getCostumeIdx', 'costume_number', kind='reporter', category='looks'),
    _p('changeEffect', 'change_effect', 'on', category='looks',
       options=EFFECTS),
    _p('setEffect', 'set_effect', 'on', category='looks', options=EFFECTS),
    _p('getEffect', 'effect', 'o', kind='reporter', category='looks',
       options=EFFECTS),
    _p('clearEffects', 'clear_graphic_effects', category='looks'),
    _p('changeScale', 'change_size_by', 'n', category='looks'),
    _p('setScale', 'set_size', 'n', category='looks'),
    _p('getScale', 'size', kind='reporter', category='looks'),
    _p('show', 'show', category='looks'),
    _p('hide', 'hide', category='looks'),
    _p('reportShown', 'is_shown', kind='predicate', category='looks'),
    _p('goToLayer', 'go_to_layer', 'o', category='looks',
       options=('front', 'back')),
    _p('goBack', 'go_back_layers', 'n', category='looks'),
    # pen
    _p('clear', 'clear', category='pen'),
    _p('down', 'pen_down', category='pen'),
    _p('up', 'pen_up', category='pen'),
    _p('getPenDown', 'is_pen_down', kind='predicate', category='pen'),
    _p('setColor', 'set_pen_color', 'c', category='pen'),
    _p('setPenColorDimension', 'set_pen', 'on', category='pen',
       options=COLOR_DIMS),
    _p('changePenColorDimension', 'change_pen', 'on', category='pen',
       options=COLOR_DIMS),
    _p('changeSize', 'change_pen_size_by', 'n', category='pen'),
    _p('setSize', 'set_pen_size', 'n', category='pen'),
    _p('doStamp', 'stamp', category='pen'),
    _p('floodFill', 'fill', category='pen'),
    _p('write', 'write', 'sn', category='pen'),
    _p('setBackgroundColor', 'set_background_color', 'c', category='pen'),
    # control
    _p('doBroadcast', 'broadcast', 's', category='control',
       extra=('<list></list>',)),
    _p('doBroadcastAndWait', 'broadcast_and_wait', 's', category='control',
       extra=('<list></list>',)),
    _p('getLastMessage', 'message', kind='reporter', category='control'),
    _p('doWait', 'wait', 'n', category='control'),
    _p('doWaitUntil', 'wait_until', 'b', category='control'),
    _p('doStopThis', 'stop', 'o', category='control',
       options=('all', 'all scenes', 'this script', 'this block',
                'all but this script', 'other scripts in sprite')),
    _p('createClone', 'create_clone', 'o', category='control',
       options=('myself',)),
    _p('removeClone', 'delete_this_clone', category='control'),
    # sensing
    _p('doAsk', 'ask', 's', category='sensing'),
    _p('reportLastAnswer', 'answer', kind='reporter', category='sensing'),
    _p('getLastAnswer', 'answer', kind='reporter', category='sensing'),
    _p('reportMouseX', 'mouse_x', kind='reporter', category='sensing'),
    _p('reportMouseY', 'mouse_y', kind='reporter', category='sensing'),
    _p('reportMouseDown', 'is_mouse_down', kind='predicate',
       category='sensing'),
    _p('reportKeyPressed', 'is_key_pressed', 'o', kind='predicate',
       category='sensing', options=KEYS),
    _p('reportTouchingObject', 'is_touching', 'o', kind='predicate',
       category='sensing', options=('mouse-pointer', 'edge', 'pen trails')),
    _p('doResetTimer', 'reset_timer', category='sensing'),
    _p('reportTimer', 'timer', kind='reporter', category='sensing'),
    _p('getTimer', 'timer', kind='reporter', category='sensing'),
    _p('reportDate', 'current', 'o', kind='reporter', category='sensing',
       options=('year', 'month', 'date', 'day of week', 'hour', 'minute',
                'second', 'time in milliseconds')),
    # operators (only those that are plain function calls; operators like
    # + - * / are handled syntactically by the translators)
    _p('reportUnicode', 'ord', 's', kind='reporter', category='operators'),
    _p('reportUnicodeAsLetter', 'chr', 'n', kind='reporter',
       category='operators'),
    # variables
    _p('doShowVar', 'show_variable', 's', category='variables'),
    _p('doHideVar', 'hide_variable', 's', category='variables'),
    # lists
    _p('reportListIndex', 'index_of', 'sl', kind='reporter',
       category='lists'),
    _p('doShowTable', 'show_table', 'l', category='lists'),
    # other
    _p('doApplyExtension', 'extension', 'sM', category='other'),
    _p('reportApplyExtension', 'extension', 'sM', kind='reporter',
       category='other'),
]

#: hat blocks ⇄ decorators: selector -> (decorator name, has argument,
#: function-name stem)
HATS = {
    'receiveGo': ('when_flag_clicked', False, 'on_green_flag'),
    'receiveKey': ('when_key_pressed', True, 'on_key'),
    'receiveInteraction': ('when_i_am', True, 'on'),
    'receiveMessage': ('when_i_receive', True, 'on_message'),
    'receiveOnClone': ('when_i_start_as_clone', False, 'on_clone_start'),
    'receiveCondition': ('when', True, 'on_condition'),
}

#: Snap! "sqrt of", "abs of" … (reportMonadic) ⇄ Python. Values are
#: (python dotted name, wrapper) where wrapper is None, 'deg_in' (the
#: function takes degrees in Snap!: wrap the argument in math.radians) or
#: 'deg_out' (the function returns degrees in Snap!).
MONADIC = {
    'abs': ('abs', None),
    'floor': ('math.floor', None),
    'ceiling': ('math.ceil', None),
    'sqrt': ('math.sqrt', None),
    'sin': ('math.sin', 'deg_in'),
    'cos': ('math.cos', 'deg_in'),
    'tan': ('math.tan', 'deg_in'),
    'asin': ('math.asin', 'deg_out'),
    'acos': ('math.acos', 'deg_out'),
    'atan': ('math.atan', 'deg_out'),
    'ln': ('math.log', None),
    'log': ('math.log10', None),
    'lg': ('math.log2', None),
    'e^': ('math.exp', None),
}

#: modules whose import statements the translators manage themselves
MANAGED_IMPORTS = {'snap', 'math', 'random', 'functools', 'time'}


# --------------------------------------------------------------------------
# indexes

BY_SELECTOR: Dict[str, Prim] = {}
BY_NAME: Dict[Tuple[str, int], List[Prim]] = {}
for _prim in PRIMITIVES:
    BY_SELECTOR.setdefault(_prim.selector, _prim)
    _arity = len(_prim.args)
    if 'M' in _prim.args:
        _arity = -1  # variadic tail
    BY_NAME.setdefault((_prim.name, _arity), []).append(_prim)

PYTHON_NAMES = sorted({p.name for p in PRIMITIVES} |
                      {h[0] for h in HATS.values()})


def lookup_call(name: str, nargs: int, command: bool) -> Optional[Prim]:
    """Find the primitive for a call ``name(<nargs arguments>)``.

    ``command`` says whether the call is used as a statement (prefer a
    command block) or inside an expression (only reporters qualify)."""
    candidates = list(BY_NAME.get((name, nargs), []))
    for (pname, arity), prims in BY_NAME.items():
        if pname == name and arity == -1:
            candidates += [p for p in prims if nargs >= len(p.args) - 1]
    if not command:
        candidates = [p for p in candidates if p.kind != 'command']
    else:
        candidates.sort(key=lambda p: p.kind != 'command')
    return candidates[0] if candidates else None


#: turtle-module functions (``turtle.forward(…)``, or bare after
#: ``from turtle import *``) that map unambiguously onto Snap! blocks.
TURTLE_ALIASES = {
    'forward': 'forward', 'fd': 'forward',
    'right': 'turn', 'rt': 'turn',
    'left': 'turnLeft', 'lt': 'turnLeft',
    'penup': 'up', 'pu': 'up', 'up': 'up',
    'pendown': 'down', 'pd': 'down', 'down': 'down',
    'goto': 'gotoXY', 'setpos': 'gotoXY', 'setposition': 'gotoXY',
    'setx': 'setXPosition', 'sety': 'setYPosition',
    'pensize': 'setSize', 'width': 'setSize',
    'hideturtle': 'hide', 'ht': 'hide',
    'showturtle': 'show', 'st': 'show',
    'stamp': 'doStamp', 'clear': 'clear',
    'xcor': 'xPosition', 'ycor': 'yPosition',
}


def python_name_for_spec(spec: str) -> str:
    """Derive a Python identifier from a custom block's abstract spec.

    ``"draw_square %n"`` → ``draw_square``;
    ``"draw square of size %n"`` → ``draw_square_of_size``.
    """
    words = [w for w in spec.split() if not w.startswith('%')]
    name = '_'.join(words) or 'block'
    cleaned = ''.join(ch if (ch.isalnum() or ch == '_') else '_'
                      for ch in name)
    while '__' in cleaned:
        cleaned = cleaned.replace('__', '_')
    cleaned = cleaned.strip('_') or 'block'
    if cleaned[0].isdigit():
        cleaned = '_' + cleaned
    import keyword
    if keyword.iskeyword(cleaned):
        cleaned += '_'
    return cleaned


def abstract_spec(definition_spec: str, input_types: List[str]) -> str:
    """``"f %'a' %'b'"`` + ``['%n', '%s']`` → ``"f %n %s"``."""
    out = []
    types = iter(input_types)
    for word in definition_spec.split(' '):
        if word.startswith("%'") and word.endswith("'"):
            out.append(next(types, '%s'))
        else:
            out.append(word)
    return ' '.join(out)


def spec_params(definition_spec: str) -> List[str]:
    return [w[2:-1] for w in definition_spec.split(' ')
            if w.startswith("%'") and w.endswith("'")]


# the helper custom blocks that hold opaque Python ----------------------

PY_CODE_SPEC = 'python %mlt'
PY_EXPR_SPEC = 'python expression %s'

HELPER_BLOCKS_XML = (
    '<block-definition s="python %&apos;code&apos;" type="command" '
    'category="other" helper="false"><comment w="200" collapsed="false">'
    'Python code that has no block equivalent (kept verbatim by the '
    'Python mode).</comment><header></header><code></code>'
    '<translations></translations><inputs>'
    '<input type="%mlt"></input></inputs><script>'
    '<block s="doApplyExtension"><l>py_exec(code)</l><list>'
    '<block var="code"/></list></block></script></block-definition>'
    '<block-definition s="python expression %&apos;expression&apos;" '
    'type="reporter" category="other"><header></header><code></code>'
    '<translations></translations><inputs><input type="%s"></input>'
    '</inputs><script><block s="doReport"><block s="reportApplyExtension">'
    '<l>py_eval(expression)</l><list><block var="expression"/></list>'
    '</block></block></script></block-definition>'
)
