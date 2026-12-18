"""Python source → Snap! blocks (as a *sprite bundle* of XML).

The entry point is :func:`translate`. It parses the source with CPython's
own parser (``ast.parse``), so syntax errors carry exactly the message and
position ``python3`` would report, and then walks the tree:

* the *declaration prologue* (imports and ``name = <literal>`` lines at the
  top of the module) becomes sprite-local variables with initial values;
* ``def`` at module level becomes a sprite-local custom block;
* a ``def`` decorated with an event decorator becomes a hat-block script;
* every other run of module-level statements becomes a loose script
  (blank lines in the source split scripts);
* anything without a block equivalent becomes a *Python code* block (for
  statements) or a *Python expression* block (for expressions) holding the
  exact source text, so nothing is ever lost.

The output bundle looks like::

    <python-bundle version="1">
      <variables><variable name="score"><l>0</l></variable></variables>
      <blocks>…sprite-local custom block definitions…</blocks>
      <global-blocks>…helper definitions, when used…</global-blocks>
      <scripts><script x="10" y="10">…</script>…</scripts>
    </python-bundle>
"""

from __future__ import annotations

import ast
import textwrap
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set

from . import mapping
from .mapping import (HATS, MONADIC, PY_CODE_SPEC, PY_EXPR_SPEC,
                      TURTLE_ALIASES, BY_SELECTOR, lookup_call)
from .ir import (Block, BoolLit, Color, Custom, Lit, Multi, Opt, Raw, Ring,
                 Script, Var, escape, to_xml)

BUNDLE_VERSION = '1'

DECORATORS = {spec[0]: selector for selector, spec in HATS.items()}


@dataclass
class Diagnostic:
    severity: str  # 'error' | 'warning' | 'info'
    message: str
    line: int = 1
    column: int = 0
    end_line: Optional[int] = None
    end_column: Optional[int] = None

    def as_dict(self):
        return {
            'severity': self.severity, 'message': self.message,
            'line': self.line, 'column': self.column,
            'endLine': self.end_line or self.line,
            'endColumn': self.end_column if self.end_column is not None
            else self.column + 1,
        }


@dataclass
class Result:
    xml: Optional[str]
    diagnostics: List[Diagnostic] = field(default_factory=list)
    #: statistics, handy for status messages and tests
    scripts: int = 0
    blocks: int = 0
    opaque: int = 0

    @property
    def ok(self):
        return self.xml is not None

    def as_dict(self):
        return {
            'ok': self.ok, 'xml': self.xml,
            'diagnostics': [d.as_dict() for d in self.diagnostics],
            'scripts': self.scripts, 'blocks': self.blocks,
            'opaque': self.opaque,
        }


class Unsupported(Exception):
    """Raised internally when a node has no block equivalent."""


@dataclass
class FunctionInfo:
    name: str
    params: List[str]
    kind: str  # command / reporter / predicate
    spec: str  # abstract spec used by calls, e.g. "square %s"
    definition_spec: str  # e.g. "square %'size'"
    local: bool = False
    input_types: Optional[List[str]] = None


def translate(source: str, known_blocks: Iterable = (),
              global_vars: Iterable[str] = (),
              filename: str = '<python>') -> Result:
    """Translate Python ``source`` into a Snap! sprite bundle.

    ``known_blocks`` – custom blocks that exist elsewhere in the project
    (global ones), as ``(abstract_spec, kind)`` pairs or dicts with
    ``spec`` / ``type``; calls to their Python names become calls to them.
    ``global_vars`` – names of Snap! global variables; assignments to these
    names don't create sprite-local variables.
    """
    try:
        tree = ast.parse(source, filename=filename)
    except SyntaxError as err:
        line = err.lineno or 1
        col = max((err.offset or 1) - 1, 0)
        end_line = getattr(err, 'end_lineno', None) or line
        end_col = getattr(err, 'end_offset', None)
        end_col = (end_col - 1) if end_col else col + 1
        if end_line == line and end_col <= col:
            end_col = col + 1
        return Result(None, [Diagnostic(
            'error', '%s: %s' % (type(err).__name__, err.msg),
            line, col, end_line, end_col)])
    translator = _Translator(source, known_blocks, global_vars)
    return translator.module(tree)


# --------------------------------------------------------------------------

class _Translator:

    def __init__(self, source, known_blocks, global_vars):
        self.source = source
        self.lines = source.splitlines()
        self.diagnostics: List[Diagnostic] = []
        self.functions: Dict[str, FunctionInfo] = {}
        self.known: Dict[str, FunctionInfo] = {}
        self.known_local: Dict[str, FunctionInfo] = {}
        for item in known_blocks:
            if isinstance(item, dict):
                spec, kind = item.get('spec'), item.get('type', 'command')
                definition = item.get('definition') or spec
                local = bool(item.get('local'))
                types = item.get('types')
            else:
                spec, kind = item
                definition, local, types = spec, False, None
            name = mapping.python_name_for_spec(spec)
            info = FunctionInfo(name, [], kind, spec, definition, local,
                                types)
            # sprite-local blocks are re-defined by the module's own defs;
            # remembering them keeps their original (Snap!-made) specs
            (self.known_local if local else self.known).setdefault(name,
                                                                   info)
        self.global_vars: Set[str] = set(global_vars)
        self.sprite_vars: Dict[str, object] = {}  # name -> IR initial value
        self.uses_helpers = False
        self.turtle_star = False
        self.block_count = 0
        self.opaque_count = 0
        # per-scope state
        self.scope_locals: Set[str] = set()   # callable locals (params…)
        self.in_function: Optional[FunctionInfo] = None

    # -- module -------------------------------------------------------------

    def module(self, tree: ast.Module) -> Result:
        body = list(tree.body)
        for node in body:
            if isinstance(node, ast.ImportFrom) and node.module == 'turtle' \
                    and any(a.name == '*' for a in node.names):
                self.turtle_star = True
        # register function signatures first, so calls can be resolved
        # regardless of definition order (like Python at run time)
        for node in body:
            if isinstance(node, ast.FunctionDef) and not node.decorator_list:
                info = self._function_info(node)
                if info:
                    self.functions[node.name] = info

        scripts: List[Script] = []
        definitions: List[str] = []
        prologue = True
        group: List[ast.stmt] = []

        def flush():
            if group:
                script = self._toplevel_script(group)
                if script.blocks:
                    scripts.append(script)
                group.clear()

        previous_end = None
        for index, node in enumerate(body):
            if prologue and self._is_docstring(node, index):
                continue
            if prologue and self._is_managed_import(node):
                continue
            if prologue and self._is_declaration(node):
                name = node.targets[0].id
                if name not in self.global_vars:
                    self.sprite_vars[name] = self._literal_value(node.value)
                continue
            if isinstance(node, ast.FunctionDef) and \
                    node.name in self.functions and not node.decorator_list:
                prologue = False
                flush()
                definitions.append(self._definition(node))
                previous_end = node.end_lineno
                continue
            if isinstance(node, ast.FunctionDef) and \
                    self._event_decorator(node) is not None:
                prologue = False
                flush()
                hat_script = self._hat_script(node)
                scripts.append(hat_script)
                previous_end = node.end_lineno
                continue
            prologue = False
            if group and previous_end is not None and \
                    self._blank_line_between(previous_end, node):
                flush()
            group.append(node)
            previous_end = node.end_lineno
        flush()

        self._layout(scripts)
        xml = self._bundle(scripts, definitions)
        return Result(xml, self.diagnostics, len(scripts),
                      self.block_count, self.opaque_count)

    def _is_docstring(self, node, index):
        return index == 0 and isinstance(node, ast.Expr) and \
            isinstance(node.value, ast.Constant) and \
            isinstance(node.value.value, str)

    def _is_managed_import(self, node):
        if isinstance(node, ast.Import):
            return all(a.name in mapping.MANAGED_IMPORTS and a.asname is None
                       for a in node.names)
        if isinstance(node, ast.ImportFrom):
            return node.module == 'snap' and node.level == 0
        return False

    def _is_declaration(self, node):
        return isinstance(node, ast.Assign) and len(node.targets) == 1 and \
            isinstance(node.targets[0], ast.Name) and \
            self._literal_value(node.value) is not None

    def _literal_value(self, node):
        if isinstance(node, ast.Constant) and \
                isinstance(node.value, (int, float, str, bool)) and \
                not isinstance(node.value, bytes):
            return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub) \
                and isinstance(node.operand, ast.Constant) and \
                isinstance(node.operand.value, (int, float)) and \
                not isinstance(node.operand.value, bool):
            return -node.operand.value
        if isinstance(node, ast.List) and not node.elts:
            return []
        return None

    def _blank_line_between(self, previous_end, node):
        start = node.lineno
        if getattr(node, 'decorator_list', None):
            start = min(d.lineno for d in node.decorator_list)
        for line in self.lines[previous_end:start - 1]:
            if not line.strip():
                return True
        return False

    def _layout(self, scripts):
        y = 10
        for script in scripts:
            script.x, script.y = 10, y
            y += 30 + 22 * _height(script)

    def _bundle(self, scripts, definitions):
        out = ['<python-bundle version="%s">' % BUNDLE_VERSION]
        out.append('<variables>')
        for name, value in self.sprite_vars.items():
            out.append('<variable name="%s">%s</variable>' % (
                escape(name), _value_xml(value)))
        out.append('</variables>')
        out.append('<blocks>' + ''.join(definitions) + '</blocks>')
        out.append('<global-blocks>' + (
            mapping.HELPER_BLOCKS_XML if self.uses_helpers else '') +
            '</global-blocks>')
        out.append('<scripts>' + ''.join(to_xml(s) for s in scripts) +
                   '</scripts>')
        out.append('</python-bundle>')
        return ''.join(out)

    # -- scripts --------------------------------------------------------

    def _toplevel_script(self, nodes) -> Script:
        self.in_function = None
        self.scope_locals = set()
        for name in _assigned_names(nodes, skip_loop_vars=True):
            if name not in self.global_vars and name not in self.sprite_vars:
                self.sprite_vars[name] = 0
        return Script(self.statements(nodes))

    def _event_decorator(self, node: ast.FunctionDef):
        if len(node.decorator_list) != 1:
            return None
        deco = node.decorator_list[0]
        name = deco.func if isinstance(deco, ast.Call) else deco
        if isinstance(name, ast.Attribute) and \
                isinstance(name.value, ast.Name) and name.value.id == 'snap':
            name = ast.Name(name.attr)
        if not isinstance(name, ast.Name) or name.id not in DECORATORS:
            return None
        selector = DECORATORS[name.id]
        takes_arg = HATS[selector][1]
        if takes_arg != isinstance(deco, ast.Call):
            return None
        if takes_arg and (len(deco.args) != 1 or deco.keywords):
            return None
        if node.args.args or node.args.vararg or node.args.kwarg:
            return None
        return selector, (deco.args[0] if takes_arg else None)

    def _hat_script(self, node: ast.FunctionDef) -> Script:
        selector, arg = self._event_decorator(node)
        globals_ = _global_names(node.body)
        for name in globals_:
            if name not in self.global_vars and name not in self.sprite_vars:
                self.sprite_vars[name] = 0
        if selector == 'receiveGo' or selector == 'receiveOnClone':
            hat = Block(selector)
        elif selector == 'receiveKey':
            hat = Block(selector, [self._option(arg, mapping.KEYS),
                                   Multi()])
        elif selector == 'receiveInteraction':
            hat = Block(selector, [self._option(arg, (
                'clicked', 'pressed', 'dropped', 'mouse-entered',
                'mouse-departed', 'scrolled-up', 'scrolled-down',
                'stopped'))])
        elif selector == 'receiveMessage':
            hat = Block(selector, [self._option(arg, ('any message',)),
                                   Multi()])
        else:  # receiveCondition: @when(lambda: condition)
            if isinstance(arg, ast.Lambda) and not arg.args.args:
                cond = self.expr(arg.body)
            else:
                cond = self.expr(arg)
            hat = Block(selector, [cond])
        self.block_count += 1
        self.in_function = None
        # script variables may hold rings, so calling them is "call"
        self.scope_locals = set(_assigned_names(node.body,
                                                skip_loop_vars=True))
        body = self._with_script_variables(node.body, set(), globals_)
        self.scope_locals = set()
        return Script([hat] + body)

    def _with_script_variables(self, body, params, globals_):
        blocks = self.statements(body)
        locals_ = [n for n in _assigned_names(body, skip_loop_vars=True)
                   if n not in params and n not in globals_]
        if locals_:
            declare = Block('doDeclareVariables',
                            [Multi([Lit(n) for n in locals_])])
            blocks.insert(0, declare)
        return blocks

    # -- custom block definitions ----------------------------------------

    def _function_info(self, node: ast.FunctionDef) -> Optional[FunctionInfo]:
        args = node.args
        if args.vararg or args.kwarg or args.kwonlyargs or args.defaults \
                or args.posonlyargs or node.returns is not None \
                or any(a.annotation is not None for a in args.args):
            return None
        params = [a.arg for a in args.args]
        kind = 'reporter' if _returns_value(node.body) else 'command'
        known = self.known_local.get(node.name)
        if known and _spec_arity(known.spec) == len(params) and \
                (known.kind == 'command') == (kind == 'command'):
            # keep the spec of the existing Snap! block (e.g. "draw square
            # of size %'n'"), with the parameter names from Python
            names = iter(params)
            words = [("%%'%s'" % next(names)) if w.startswith("%'") else w
                     for w in known.definition_spec.split(' ')]
            return FunctionInfo(node.name, params, known.kind, known.spec,
                                ' '.join(words), True, known.input_types)
        spec = ' '.join([node.name] + ['%s'] * len(params))
        definition = ' '.join([node.name] + ["%%'%s'" % p for p in params])
        return FunctionInfo(node.name, params, kind, spec, definition, True)

    def _definition(self, node: ast.FunctionDef) -> str:
        info = self.functions[node.name]
        self.in_function = info
        self.scope_locals = set(info.params) | set(
            _assigned_names(node.body, skip_loop_vars=True))
        globals_ = _global_names(node.body)
        for name in globals_:
            if name not in self.global_vars and name not in self.sprite_vars:
                self.sprite_vars[name] = 0
        body_nodes = node.body
        comment = None
        if body_nodes and self._is_docstring(body_nodes[0], 0):
            comment = body_nodes[0].value.value
            body_nodes = body_nodes[1:]
        blocks = self._with_script_variables(
            body_nodes, set(info.params), globals_)
        self.in_function = None
        self.scope_locals = set()
        self.block_count += 1
        types = info.input_types or ['%s'] * len(info.params)
        inputs = ''.join('<input type="%s"></input>' % escape(t)
                         for t in types)
        comment_xml = ''
        if comment:
            comment_xml = ('<comment w="200" collapsed="false">%s</comment>'
                           % escape(comment))
        return ('<block-definition s="%s" type="%s" category="other">'
                '%s<header></header><code></code><translations></translations>'
                '<inputs>%s</inputs>%s</block-definition>' % (
                    escape(info.definition_spec), info.kind, comment_xml,
                    inputs, to_xml(Script(blocks))))

    # -- statements -------------------------------------------------------

    def statements(self, nodes) -> List:
        out = []
        for node in nodes:
            try:
                result = self.statement(node)
            except Unsupported:
                result = [self.opaque_statement(node)]
            out.extend(result)
        return out

    def opaque_statement(self, node) -> Custom:
        self.uses_helpers = True
        self.opaque_count += 1
        self.block_count += 1
        return Custom(PY_CODE_SPEC, [Lit(self.source_of(node))])

    def opaque_expression(self, node) -> Custom:
        self.uses_helpers = True
        self.opaque_count += 1
        self.block_count += 1
        return Custom(PY_EXPR_SPEC, [Lit(self.source_of(node))])

    def source_of(self, node) -> str:
        """The exact source text of ``node`` (dedented, with decorators),
        so opaque blocks preserve formatting and comments inside them."""
        if isinstance(node, ast.stmt):
            start, col = node.lineno, node.col_offset
            decorators = getattr(node, 'decorator_list', None) or []
            if decorators:
                start = min(d.lineno for d in decorators)
                col = min(d.col_offset for d in decorators) - 1
            lines = self.lines[start - 1:node.end_lineno]
            if lines and not lines[0][:max(col, 0)].strip():
                tail = lines[-1][node.end_col_offset:].strip()
                if not tail or tail.startswith('#'):
                    return textwrap.dedent('\n'.join(lines)).strip('\n')
        segment = ast.get_source_segment(self.source, node)
        return segment if segment is not None else ast.unparse(node)

    def block(self, selector, inputs=(), comment=None) -> Block:
        self.block_count += 1
        return Block(selector, list(inputs), comment)

    def statement(self, node) -> List:
        method = getattr(self, 'stmt_' + type(node).__name__, None)
        if method is None:
            raise Unsupported()
        return method(node)

    def stmt_Pass(self, node):
        return []

    def stmt_Expr(self, node):
        value = node.value
        if isinstance(value, ast.Constant) and isinstance(value.value, str):
            raise Unsupported()  # a stray string / docstring: keep verbatim
        if not isinstance(value, ast.Call):
            raise Unsupported()
        return [self.call(value, command=True)]

    def stmt_Assign(self, node):
        if len(node.targets) != 1:
            raise Unsupported()
        target = node.targets[0]
        if isinstance(target, ast.Name):
            value = node.value
            if isinstance(value, ast.Call) and _is_name(value.func, 'input')\
                    and len(value.args) <= 1 and not value.keywords:
                prompt = self.expr(value.args[0]) if value.args else Lit('')
                return [self.block('doAsk', [prompt]),
                        self.block('doSetVar', [
                            Lit(target.id), self.block('reportLastAnswer')])]
            return [self.block('doSetVar', [Lit(target.id),
                                            self.expr(value)])]
        if isinstance(target, ast.Subscript) and \
                not isinstance(target.slice, ast.Slice):
            return [self.block('doReplaceInList', [
                self.index(target.slice), self.expr(target.value),
                self.expr(node.value)])]
        raise Unsupported()

    def stmt_AugAssign(self, node):
        if not isinstance(node.target, ast.Name):
            raise Unsupported()
        name = node.target.id
        if isinstance(node.op, ast.Add) and not _is_textual(node.value):
            return [self.block('doChangeVar', [Lit(name),
                                               self.expr(node.value)])]
        if isinstance(node.op, ast.Sub):
            return [self.block('doChangeVar', [Lit(name),
                                               self.negate(node.value)])]
        combined = ast.BinOp(ast.Name(name), node.op, node.value)
        ast.copy_location(combined, node)
        return [self.block('doSetVar', [Lit(name), self.expr(combined)])]

    def negate(self, node):
        literal = self._literal_value(node)
        if isinstance(literal, (int, float)) and not isinstance(literal, bool):
            return Lit(_num(-literal))
        return self.block('reportMonadic', [Opt('neg'), self.expr(node)])

    def stmt_If(self, node):
        cond = self.expr(node.test)
        then = Script(self.statements(node.body))
        if not node.orelse:
            return [self.block('doIf', [cond, then, Multi()])]
        otherwise = Script(self.statements(node.orelse))
        return [self.block('doIfElse', [cond, then, otherwise])]

    def stmt_While(self, node):
        if node.orelse:
            raise Unsupported()
        body = Script(self.statements(node.body))
        if isinstance(node.test, ast.Constant) and node.test.value is True:
            return [self.block('doForever', [body])]
        if isinstance(node.test, ast.UnaryOp) and \
                isinstance(node.test.op, ast.Not):
            cond = self.expr(node.test.operand)
        else:
            cond = self.block('reportNot', [self.expr(node.test)])
        return [self.block('doUntil', [cond, body])]

    def stmt_For(self, node):
        if node.orelse or not isinstance(node.target, ast.Name):
            raise Unsupported()
        var = node.target.id
        it = node.iter
        if isinstance(it, ast.Call) and _is_name(it.func, 'range') and \
                not it.keywords and 1 <= len(it.args) <= 2:
            if len(it.args) == 1:
                start, stop = None, it.args[0]
            else:
                start, stop = it.args
            if var == '_' and start is None:
                body = Script(self.statements(node.body))
                return [self.block('doRepeat', [self.expr(stop), body])]
            first = Lit('0') if start is None else self.expr(start)
            last = self.offset(stop, -1)
            self.scope_locals.discard(var)
            body = Script(self.statements(node.body))
            return [self.block('doFor', [Lit(var), first, last, body])]
        body = Script(self.statements(node.body))
        return [self.block('doForEach', [Lit(var), self.expr(it), body])]

    def stmt_Return(self, node):
        if node.value is None:
            what = 'this block' if self.in_function else 'this script'
            return [self.block('doStopThis', [Opt(what)])]
        return [self.block('doReport', [self.expr(node.value)])]

    def stmt_Global(self, node):
        return []

    def stmt_Delete(self, node):
        out = []
        for target in node.targets:
            if isinstance(target, ast.Subscript) and \
                    not isinstance(target.slice, ast.Slice):
                out.append(self.block('doDeleteFromList', [
                    self.index(target.slice), self.expr(target.value)]))
            else:
                raise Unsupported()
        return out

    def stmt_With(self, node):
        if len(node.items) == 1 and node.items[0].optional_vars is None:
            ctx = node.items[0].context_expr
            if isinstance(ctx, ast.Call) and _is_name(ctx.func, 'warp') \
                    and not ctx.args:
                body = Script(self.statements(node.body))
                return [self.block('doWarp', [body])]
        raise Unsupported()

    # -- calls ------------------------------------------------------------

    def call(self, node: ast.Call, command: bool):
        if any(isinstance(a, ast.Starred) for a in node.args) or \
                node.keywords:
            raise Unsupported()
        func = node.func
        args = node.args
        n = len(args)

        if isinstance(func, ast.Name):
            name = func.id
            # user-defined function / known custom block
            info = self.functions.get(name) or self.known.get(name)
            if info and name not in self.scope_locals:
                if _spec_arity(info.spec) != n:
                    raise Unsupported()
                if (info.kind == 'command') != command:
                    raise Unsupported()
                self.block_count += 1
                return Custom(info.spec, [self.expr(a) for a in args],
                              local=info.local)
            # a variable holding a ring: call it
            if name in self.scope_locals or name in self.sprite_vars or \
                    name in self.global_vars:
                return self.block('doRun' if command else 'evaluate', [
                    Var(name), Multi([self.expr(a) for a in args])])
            special = getattr(self, 'call_' + name, None)
            if special is not None:
                result = special(node, command)
                if result is not None:
                    return result
            if self.turtle_star and name in TURTLE_ALIASES and \
                    name not in mapping.PYTHON_NAMES:
                return self._turtle(name, args, command)
            prim = lookup_call(name, n, command)
            if prim is not None:
                return self.primitive(prim, args, command)
            raise Unsupported()

        if isinstance(func, ast.Attribute):
            owner = func.value
            method = func.attr
            if isinstance(owner, ast.Name):
                dotted = owner.id + '.' + method
                if owner.id == 'snap':
                    prim = lookup_call(method, n, command)
                    if prim is not None:
                        return self.primitive(prim, args, command)
                if owner.id == 'turtle' and method in TURTLE_ALIASES:
                    return self._turtle(method, args, command)
                special = getattr(
                    self, 'call_' + dotted.replace('.', '__'), None)
                if special is not None:
                    result = special(node, command)
                    if result is not None:
                        return result
                for key, (pyname, wrap) in MONADIC.items():
                    if pyname == dotted and n == 1 and wrap is None:
                        return self.block('reportMonadic', [
                            Opt(key), self.expr(args[0])])
            return self.method_call(owner, method, args, command)

        if isinstance(func, ast.Lambda):
            ring = self.expr(func)
            return self.block('doRun' if command else 'evaluate', [
                ring, Multi([self.expr(a) for a in args])])
        raise Unsupported()

    def primitive(self, prim, args, command=None):
        if command is not None and (prim.kind == 'command') != command:
            raise Unsupported()
        inputs = []
        kinds = prim.args
        for index, kind in enumerate(kinds):
            if kind == 'M':
                inputs.append(Multi([self.expr(a) for a in args[index:]]))
                break
            arg = args[index]
            if kind == 'o':
                inputs.append(self._option(arg, prim.options))
            elif kind == 'c':
                inputs.append(self._color(arg))
            else:
                inputs.append(self.expr(arg))
        block = self.block(prim.selector, inputs)
        for extra in prim.extra:
            if extra == '<list></list>':
                block.inputs.append(Multi())
        return block

    def _turtle(self, name, args, command):
        selector = TURTLE_ALIASES[name]
        prim = BY_SELECTOR[selector]
        if len(args) != len(prim.args):
            raise Unsupported()
        if (prim.kind == 'command') != command:
            raise Unsupported()
        return self.primitive(prim, args)

    def _option(self, node, options):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            if node.value in options:
                return Opt(node.value)
            return Lit(node.value)
        return self.expr(node)

    def _color(self, node):
        if isinstance(node, ast.Call) and _is_name(node.func, 'rgb') and \
                3 <= len(node.args) <= 4 and not node.keywords:
            values = [self._literal_value(a) for a in node.args]
            if all(isinstance(v, (int, float)) and not isinstance(v, bool)
                   for v in values):
                return Color(*values)
        return self.expr(node)

    # builtins with special translations --------------------------------

    def call_print(self, node, command):
        if not command:
            return None
        return self.block('log', [Multi([self.expr(a) for a in node.args])])

    def call_input(self, node, command):
        if command and len(node.args) <= 1:
            prompt = self.expr(node.args[0]) if node.args else Lit('')
            return self.block('doAsk', [prompt])
        return None

    def call_len(self, node, command):
        if command or len(node.args) != 1:
            return None
        return self.block('reportListAttribute', [
            Opt('length'), self.expr(node.args[0])])

    def call_abs(self, node, command):
        if command or len(node.args) != 1:
            return None
        return self.block('reportMonadic', [Opt('abs'),
                                            self.expr(node.args[0])])

    def call_round(self, node, command):
        if command or len(node.args) != 1:
            return None
        return self.block('reportRound', [self.expr(node.args[0])])

    def call_min(self, node, command):
        if command or len(node.args) < 2:
            return None
        return self.block('reportVariadicMin', [
            Multi([self.expr(a) for a in node.args])])

    def call_max(self, node, command):
        if command or len(node.args) < 2:
            return None
        return self.block('reportVariadicMax', [
            Multi([self.expr(a) for a in node.args])])

    def call_str(self, node, command):
        if command or len(node.args) != 1:
            return None
        return self.block('reportJoinWords', [
            Multi([self.expr(node.args[0])])])

    def call_list(self, node, command):
        if command or len(node.args) != 1:
            return None
        inner = node.args[0]
        if isinstance(inner, ast.Call) and not inner.keywords:
            if _is_name(inner.func, 'map') and len(inner.args) == 2:
                return self.block('reportMap', [
                    self.function_arg(inner.args[0], 'reifyReporter'),
                    self.expr(inner.args[1])])
            if _is_name(inner.func, 'filter') and len(inner.args) == 2:
                return self.block('reportKeep', [
                    self.function_arg(inner.args[0], 'reifyPredicate'),
                    self.expr(inner.args[1])])
            if _is_name(inner.func, 'range') and len(inner.args) in (1, 2):
                return self._numbers(inner.args)
        return None

    def call_range(self, node, command):
        if command or len(node.args) not in (1, 2) or node.keywords:
            return None
        return self._numbers(node.args)

    def _numbers(self, args):
        if len(args) == 1:
            first, stop = Lit('0'), args[0]
        else:
            first, stop = self.expr(args[0]), args[1]
        return self.block('reportNumbers', [first, self.offset(stop, -1)])

    def call_next(self, node, command):
        # next((x for x in xs if cond), '')  ⇄  find first item
        if command or len(node.args) != 2:
            return None
        gen = node.args[0]
        default = node.args[1]
        if not (isinstance(default, ast.Constant) and default.value == ''):
            return None
        if not isinstance(gen, ast.GeneratorExp):
            return None
        comp = _simple_comprehension(gen)
        if comp is None:
            return None
        var, iterable, cond = comp
        if cond is None or not _is_name(gen.elt, var):
            return None
        return self.block('reportFindFirst', [
            self.ring(cond, [var], 'reifyPredicate'), self.expr(iterable)])

    def call_rgb(self, node, command):
        return None

    def call_block(self, node, command):
        # block("selector", args…): a Snap! primitive without a Python name
        if not node.args or not isinstance(node.args[0], ast.Constant) or \
                not isinstance(node.args[0].value, str):
            return None
        return self.block(node.args[0].value,
                          [self.expr(a) for a in node.args[1:]])

    def call_snap_xml(self, node, command):
        # snap_xml("<block …>"): verbatim Snap! XML (lossless fallback)
        if len(node.args) != 1 or not isinstance(node.args[0], ast.Constant)\
                or not isinstance(node.args[0].value, str):
            return None
        self.block_count += 1
        return Raw(node.args[0].value)

    def call_random__randint(self, node, command):
        if command or len(node.args) != 2:
            return None
        return self.block('reportRandom', [self.expr(a) for a in node.args])

    def call_random__choice(self, node, command):
        if command or len(node.args) != 1:
            return None
        return self.block('reportListItem', [
            Opt('random'), self.expr(node.args[0])])

    def call_time__sleep(self, node, command):
        if not command or len(node.args) != 1:
            return None
        return self.block('doWait', [self.expr(node.args[0])])

    def call_functools__reduce(self, node, command):
        if command or len(node.args) != 2:
            return None
        return self.block('reportCombine', [
            self.expr(node.args[1]),
            self.function_arg(node.args[0], 'reifyReporter')])

    def call_math__sin(self, node, command):
        return self._trig_in(node, command, 'sin')

    def call_math__cos(self, node, command):
        return self._trig_in(node, command, 'cos')

    def call_math__tan(self, node, command):
        return self._trig_in(node, command, 'tan')

    def _trig_in(self, node, command, key):
        # math.sin(math.radians(x)) ⇄ sin of x (Snap! uses degrees)
        if command or len(node.args) != 1:
            return None
        arg = node.args[0]
        if isinstance(arg, ast.Call) and _is_dotted(arg.func, 'math.radians')\
                and len(arg.args) == 1:
            return self.block('reportMonadic', [Opt(key),
                                                self.expr(arg.args[0])])
        return None

    def call_math__degrees(self, node, command):
        if command or len(node.args) != 1:
            return None
        arg = node.args[0]
        if isinstance(arg, ast.Call) and len(arg.args) == 1 and \
                isinstance(arg.func, ast.Attribute):
            for key, (pyname, wrap) in MONADIC.items():
                if wrap == 'deg_out' and _is_dotted(arg.func, pyname):
                    return self.block('reportMonadic', [
                        Opt(key), self.expr(arg.args[0])])
        return None

    def call_math__floor(self, node, command):
        return None

    def method_call(self, owner, method, args, command):
        n = len(args)
        if method == 'append' and n == 1 and command:
            return self.block('doAddToList', [self.expr(args[0]),
                                              self.expr(owner)])
        if method == 'insert' and n == 2 and command:
            return self.block('doInsertInList', [
                self.expr(args[1]), self.index(args[0]), self.expr(owner)])
        if method == 'pop' and n == 0 and command:
            return self.block('doDeleteFromList', [Opt('last'),
                                                   self.expr(owner)])
        if method == 'pop' and n == 1 and command:
            return self.block('doDeleteFromList', [self.index(args[0]),
                                                   self.expr(owner)])
        if method == 'clear' and n == 0 and command:
            return self.block('doDeleteFromList', [Opt('all'),
                                                   self.expr(owner)])
        if method == 'split' and not command and n <= 1:
            if n == 0:
                return self.block('reportTextSplit', [
                    self.expr(owner), Opt('whitespace')])
            return self.block('reportTextSplit', [self.expr(owner),
                                                  self._split_delim(args[0])])
        if method == 'splitlines' and not command and n == 0:
            return self.block('reportTextSplit', [self.expr(owner),
                                                  Opt('line')])
        raise Unsupported()

    def _split_delim(self, node):
        if isinstance(node, ast.Constant) and node.value == '\n':
            return Opt('line')
        if isinstance(node, ast.Constant) and node.value == '\t':
            return Opt('tab')
        if isinstance(node, ast.Constant) and node.value == ',':
            return Lit(',')
        return self.expr(node)

    def function_arg(self, node, ring_selector):
        """An argument that is a function: a lambda becomes a ring; a name
        is used as a variable (holding a ring) unless it names a function
        defined in this module, which becomes a ring around a call."""
        if isinstance(node, ast.Lambda):
            return self.lambda_ring(node, ring_selector)
        if isinstance(node, ast.Name) and node.id in self.functions and \
                node.id not in self.scope_locals:
            info = self.functions[node.id]
            self.block_count += 1
            return Ring(ring_selector, Custom(
                info.spec, [Lit('') for _ in info.params],
                local=info.local), [])
        return self.expr(node)

    # -- expressions ------------------------------------------------------

    def expr(self, node):
        method = getattr(self, 'expr_' + type(node).__name__, None)
        try:
            if method is None:
                raise Unsupported()
            return method(node)
        except Unsupported:
            return self.opaque_expression(node)

    def expr_Constant(self, node):
        value = node.value
        if isinstance(value, bool):
            return self.block('reportBoolean', [BoolLit(value)])
        if value is None:
            return Lit('')
        if isinstance(value, (int, float)):
            return Lit(_num(value))
        if isinstance(value, str):
            return Lit(value)
        raise Unsupported()

    def expr_Name(self, node):
        return Var(node.id)

    def expr_UnaryOp(self, node):
        if isinstance(node.op, ast.USub):
            return self.negate(node.operand)
        if isinstance(node.op, ast.UAdd):
            return self.expr(node.operand)
        if isinstance(node.op, ast.Not):
            return self.block('reportNot', [self.expr(node.operand)])
        raise Unsupported()

    def expr_BinOp(self, node):
        op = node.op
        if isinstance(op, ast.Add):
            if _is_textual(node.left) or _is_textual(node.right):
                parts = _flatten(node, ast.Add)
                return self.block('reportJoinWords', [
                    Multi([self._join_part(p) for p in parts])])
            parts = _flatten(node, ast.Add)
            return self.block('reportVariadicSum', [
                Multi([self.expr(p) for p in parts])])
        if isinstance(op, ast.Mult):
            parts = _flatten(node, ast.Mult)
            return self.block('reportVariadicProduct', [
                Multi([self.expr(p) for p in parts])])
        simple = {ast.Sub: 'reportDifference', ast.Div: 'reportQuotient',
                  ast.Pow: 'reportPower', ast.Mod: 'reportModulus'}
        for cls, selector in simple.items():
            if isinstance(op, cls):
                return self.block(selector, [self.expr(node.left),
                                             self.expr(node.right)])
        if isinstance(op, ast.FloorDiv):
            return self.block('reportMonadic', [
                Opt('floor'), self.block('reportQuotient', [
                    self.expr(node.left), self.expr(node.right)])])
        raise Unsupported()

    def _join_part(self, node):
        if isinstance(node, ast.Call) and _is_name(node.func, 'str') and \
                len(node.args) == 1 and not node.keywords:
            return self.expr(node.args[0])
        return self.expr(node)

    def expr_BoolOp(self, node):
        selector = 'reportVariadicAnd' if isinstance(node.op, ast.And) \
            else 'reportVariadicOr'
        return self.block(selector, [Multi([self.expr(v)
                                            for v in node.values])])

    COMPARE = {ast.Eq: 'reportVariadicEquals',
               ast.NotEq: 'reportVariadicNotEquals',
               ast.Lt: 'reportVariadicLessThan',
               ast.LtE: 'reportVariadicLessThanOrEquals',
               ast.Gt: 'reportVariadicGreaterThan',
               ast.GtE: 'reportVariadicGreaterThanOrEquals',
               ast.Is: 'reportVariadicIsIdentical'}

    def expr_Compare(self, node):
        ops = node.ops
        operands = [node.left] + node.comparators
        if len(ops) == 1 and isinstance(ops[0], (ast.In, ast.NotIn)):
            contains = self.block('reportListContainsItem', [
                self.expr(operands[1]), self.expr(operands[0])])
            if isinstance(ops[0], ast.NotIn):
                return self.block('reportNot', [contains])
            return contains
        if len(ops) == 1 and isinstance(ops[0], ast.IsNot):
            return self.block('reportNot', [self.block(
                'reportVariadicIsIdentical',
                [Multi([self.expr(o) for o in operands])])])
        # len(xs) == 0  ⇄  is xs empty?
        if len(ops) == 1 and isinstance(ops[0], ast.Eq) and \
                isinstance(node.left, ast.Call) and \
                _is_name(node.left.func, 'len') and \
                len(node.left.args) == 1 and \
                isinstance(node.comparators[0], ast.Constant) and \
                node.comparators[0].value == 0 and \
                not isinstance(node.comparators[0].value, bool):
            return self.block('reportListIsEmpty', [
                self.expr(node.left.args[0])])
        kinds = {type(o) for o in ops}
        if len(kinds) == 1 and type(ops[0]) in self.COMPARE:
            return self.block(self.COMPARE[type(ops[0])], [
                Multi([self.expr(o) for o in operands])])
        raise Unsupported()

    def expr_Call(self, node):
        return self.call(node, command=False)

    def expr_IfExp(self, node):
        return self.block('reportIfElse', [
            self.expr(node.test), self.expr(node.body),
            self.expr(node.orelse)])

    def expr_List(self, node):
        if len(node.elts) == 2 and not isinstance(node.elts[0], ast.Starred) \
                and isinstance(node.elts[1], ast.Starred):
            return self.block('reportCONS', [self.expr(node.elts[0]),
                                             self.expr(node.elts[1].value)])
        if node.elts and all(isinstance(e, ast.Starred) for e in node.elts):
            return self.block('reportConcatenatedLists', [
                Multi([self.expr(e.value) for e in node.elts])])
        if any(isinstance(e, ast.Starred) for e in node.elts):
            raise Unsupported()
        return self.block('reportNewList', [
            Multi([self.expr(e) for e in node.elts])])

    expr_Tuple = expr_List

    def expr_Subscript(self, node):
        if isinstance(node.slice, ast.Slice):
            sl = node.slice
            if sl.upper is None and sl.step is None and \
                    isinstance(sl.lower, ast.Constant) and sl.lower.value == 1:
                return self.block('reportCDR', [self.expr(node.value)])
            raise Unsupported()
        return self.block('reportListItem', [self.index(node.slice),
                                             self.expr(node.value)])

    def index(self, node):
        """A 0-based Python index → a 1-based Snap! index."""
        literal = self._literal_value(node)
        if literal == -1:
            return Opt('last')
        if isinstance(literal, int) and not isinstance(literal, bool) and \
                literal >= 0:
            return Lit(str(literal + 1))
        return self.offset(node, +1)

    def offset(self, node, delta):
        """``node + delta``, folding constants and ``x - 1`` / ``x + 1``."""
        literal = self._literal_value(node)
        if isinstance(literal, (int, float)) and \
                not isinstance(literal, bool):
            return Lit(_num(literal + delta))
        if isinstance(node, ast.BinOp) and \
                isinstance(node.right, ast.Constant) and \
                not isinstance(node.right.value, bool) and \
                node.right.value == abs(delta) and \
                isinstance(node.op, ast.Sub if delta > 0 else ast.Add):
            return self.expr(node.left)
        if delta > 0:
            return self.block('reportVariadicSum', [
                Multi([self.expr(node), Lit(_num(delta))])])
        return self.block('reportDifference', [self.expr(node),
                                               Lit(_num(-delta))])

    def expr_JoinedStr(self, node):
        parts = []
        for value in node.values:
            if isinstance(value, ast.Constant):
                parts.append(Lit(value.value))
            elif isinstance(value, ast.FormattedValue):
                if value.format_spec is not None or value.conversion != -1:
                    raise Unsupported()
                parts.append(self.expr(value.value))
            else:
                raise Unsupported()
        return self.block('reportJoinWords', [Multi(parts)])

    def expr_Lambda(self, node):
        return self.lambda_ring(node, None)

    def lambda_ring(self, node: ast.Lambda, selector):
        args = node.args
        if args.vararg or args.kwarg or args.kwonlyargs or args.defaults:
            raise Unsupported()
        params = [a.arg for a in args.args]
        return self.ring(node.body, params, selector)

    def ring(self, body, params, selector=None):
        saved = set(self.scope_locals)
        self.scope_locals |= set(params)
        try:
            if isinstance(body, ast.Call) and self._is_command_call(body):
                inner = Script([self.call(body, command=True)])
                selector = 'reifyScript'
            else:
                inner = self.expr(body)
                if selector is None:
                    selector = 'reifyPredicate' if _is_predicate(body) \
                        else 'reifyReporter'
        finally:
            self.scope_locals = saved
        self.block_count += 1
        return Ring(selector, inner, params)

    def _is_command_call(self, node: ast.Call):
        func = node.func
        if isinstance(func, ast.Name):
            info = self.functions.get(func.id) or self.known.get(func.id)
            if info and func.id not in self.scope_locals:
                return info.kind == 'command'
            if func.id == 'print':
                return True
            prim = lookup_call(func.id, len(node.args), True)
            return prim is not None and prim.kind == 'command' and \
                lookup_call(func.id, len(node.args), False) is None
        return False

    def expr_ListComp(self, node):
        comp = _simple_comprehension(node)
        if comp is None:
            raise Unsupported()
        var, iterable, cond = comp
        source = self.expr(iterable)
        if cond is not None:
            source = self.block('reportKeep', [
                self.ring(cond, [var], 'reifyPredicate'), source])
            if _is_name(node.elt, var):
                return source
        return self.block('reportMap', [
            self.ring(node.elt, [var], 'reifyReporter'), source])


# --------------------------------------------------------------------------
# helpers

def _num(value):
    return repr(value) if isinstance(value, float) else str(value)


def _value_xml(value):
    if isinstance(value, bool):
        return '<bool>%s</bool>' % ('true' if value else 'false')
    if isinstance(value, list):
        return '<list struct="atomic"></list>'
    if isinstance(value, (int, float)):
        return '<l>%s</l>' % _num(value)
    return '<l>%s</l>' % escape(value)


def _spec_arity(spec):
    return sum(1 for word in spec.split() if word.startswith('%'))


def _is_name(node, name):
    return isinstance(node, ast.Name) and node.id == name


def _is_dotted(node, dotted):
    owner, _, attr = dotted.partition('.')
    return isinstance(node, ast.Attribute) and node.attr == attr and \
        isinstance(node.value, ast.Name) and node.value.id == owner


def _is_textual(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return True
    if isinstance(node, ast.JoinedStr):
        return True
    if isinstance(node, ast.Call) and _is_name(node.func, 'str'):
        return True
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return _is_textual(node.left) or _is_textual(node.right)
    return False


def _is_predicate(node):
    return isinstance(node, (ast.Compare, ast.BoolOp)) or (
        isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not)) or (
        isinstance(node, ast.Constant) and isinstance(node.value, bool))


def _flatten(node, op_class):
    if isinstance(node, ast.BinOp) and isinstance(node.op, op_class):
        return _flatten(node.left, op_class) + [node.right]
    return [node]


def _simple_comprehension(node):
    if len(node.generators) != 1:
        return None
    gen = node.generators[0]
    if gen.is_async or not isinstance(gen.target, ast.Name) or \
            len(gen.ifs) > 1:
        return None
    return gen.target.id, gen.iter, (gen.ifs[0] if gen.ifs else None)


def _returns_value(body):
    for node in body:
        for sub in _walk_no_nested(node):
            if isinstance(sub, ast.Return) and sub.value is not None:
                return True
    return False


def _walk_no_nested(node):
    """ast.walk that doesn't descend into nested functions / lambdas /
    classes."""
    todo = [node]
    while todo:
        current = todo.pop()
        yield current
        for child in ast.iter_child_nodes(current):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef,
                                  ast.Lambda, ast.ClassDef)):
                continue
            todo.append(child)


def _assigned_names(nodes, skip_loop_vars=False):
    """Names bound by assignment statements, in first-seen order."""
    seen = []
    for node in nodes:
        for sub in _walk_no_nested(node):
            names = []
            if isinstance(sub, ast.Assign):
                names = [t.id for t in sub.targets if isinstance(t, ast.Name)]
            elif isinstance(sub, (ast.AugAssign, ast.AnnAssign)) and \
                    isinstance(sub.target, ast.Name):
                names = [sub.target.id]
            elif isinstance(sub, ast.For) and not skip_loop_vars and \
                    isinstance(sub.target, ast.Name) and \
                    sub.target.id != '_':
                names = [sub.target.id]
            for name in names:
                if name not in seen:
                    seen.append(name)
    return seen


def _global_names(body):
    names = []
    for node in body:
        for sub in _walk_no_nested(node):
            if isinstance(sub, ast.Global):
                names.extend(n for n in sub.names if n not in names)
    return names


def _height(node):
    """A rough block-count height estimate, for laying out scripts."""
    if isinstance(node, Script):
        return sum(_height(b) for b in node.blocks) or 1
    if isinstance(node, Block):
        inner = sum(_height(i) for i in node.inputs
                    if isinstance(i, Script))
        return 1 + inner + (1 if inner else 0)
    if isinstance(node, Custom) and node.spec == PY_CODE_SPEC and \
            node.inputs and isinstance(node.inputs[0], Lit):
        return max(1, node.inputs[0].value.count('\n') + 1)
    return 1
