"""Snap! blocks (a *sprite bundle* of XML) → Python source.

The entry point is :func:`translate`. It reads the same bundle shape that
:mod:`snap_python.py2snap` produces (the page builds it from the live
sprite with Snap!'s own serializer), builds a Python ``ast`` and prints it
with ``ast.unparse``. Opaque *Python code* blocks are spliced back in
verbatim, so their formatting and comments survive.

Layout of the generated module::

    from snap import *
    import math                      # only the modules actually used

    score = 0                        # sprite-local variables

    def square(size):                # custom blocks
        ...

    move(10)                         # loose scripts (top-level code)

    @when_flag_clicked               # hat-block scripts
    def on_green_flag():
        ...
"""

from __future__ import annotations

import ast
import re
from typing import Dict, List, Optional, Set

from . import mapping
from .mapping import HATS, MONADIC, PY_CODE_SPEC, PY_EXPR_SPEC, BY_SELECTOR
from .ir import (Block, BoolLit, Color, Custom, Lit, Multi, Opt, Raw, Ring,
                 Script, Var, from_element, parse_xml, text_of, to_xml)

NUMBER = re.compile(r'^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$')


def translate(bundle_xml: str, known_blocks=()) -> str:
    """Translate a sprite bundle into Python source text."""
    root = parse_xml(bundle_xml)
    return _Emitter(root, known_blocks).module()


def script_to_python(script_xml: str) -> str:
    """Translate a single ``<script>`` element (handy for tests/tools)."""
    return translate('<python-bundle><scripts>' + script_xml +
                     '</scripts></python-bundle>')


class _Fallback(Exception):
    pass


class _Emitter:

    def __init__(self, root, known_blocks):
        self.root = root
        self.imports: Set[str] = set()
        self.raw_statements: List[str] = []
        self.custom_names: Dict[str, tuple] = {}  # abstract spec -> (name, kind)
        self.definitions = []
        for item in known_blocks:
            if isinstance(item, dict):
                spec, kind = item.get('spec'), item.get('type', 'command')
            else:
                spec, kind = item
            self.custom_names.setdefault(
                spec, (mapping.python_name_for_spec(spec), kind))
        blocks = root.find('blocks')
        if blocks is not None:
            for definition in blocks.findall('block-definition'):
                self._register_definition(definition)
        self.sprite_vars: List[str] = []
        variables = root.find('variables')
        if variables is not None:
            self.sprite_vars = [v.attrib.get('name', '')
                                for v in variables.findall('variable')]

    def _register_definition(self, definition):
        spec = definition.attrib.get('s', '')
        kind = definition.attrib.get('type', 'command')
        inputs = definition.find('inputs')
        types = [i.attrib.get('type', '%s') for i in inputs.findall('input')]\
            if inputs is not None else []
        abstract = mapping.abstract_spec(spec, types)
        name = mapping.python_name_for_spec(
            ' '.join(w for w in spec.split(' ') if not w.startswith("%'")))
        self.custom_names[abstract] = (name, kind)
        self.definitions.append((definition, name, kind,
                                 mapping.spec_params(spec)))

    # -- module -----------------------------------------------------------

    def module(self) -> str:
        chunks: List[str] = []  # top-level chunks, separated by blank lines

        # variables assigned by top-level code need no declaration line
        # (Python creates them on assignment, and py2snap re-creates the
        # sprite variable from that assignment)
        assigned_at_top = set()
        scripts_elem = self.root.find('scripts')
        if scripts_elem is not None:
            for elem in scripts_elem:
                script = from_element(elem) if elem.tag == 'script' else None
                if script and script.blocks and not (
                        isinstance(script.blocks[0], Block) and
                        script.blocks[0].selector in HATS):
                    assigned_at_top.update(_set_vars(script.blocks))
        variables = self.root.find('variables')
        var_lines = []
        if variables is not None:
            for variable in variables.findall('variable'):
                name = variable.attrib.get('name', '')
                if not name.isidentifier() or name in assigned_at_top:
                    continue
                var_lines.append(self._unparse([ast.Assign(
                    [ast.Name(name)], self._variable_value(variable),
                    lineno=0)]))
        if var_lines:
            chunks.append('\n'.join(var_lines))

        for definition, name, kind, params in self.definitions:
            chunks.append(self._definition(definition, name, params))

        scripts = []
        scripts_elem = self.root.find('scripts')
        if scripts_elem is not None:
            for elem in scripts_elem:
                if elem.tag == 'script':
                    scripts.append(from_element(elem))
        scripts.sort(key=lambda s: ((s.y or 0), (s.x or 0)))
        used_names: Set[str] = set()
        for script in scripts:
            text = self._script(script, used_names)
            if text:
                chunks.append(text)

        header = ['from snap import *']
        for module in sorted(self.imports):
            header.append('import ' + module)
        body = '\n\n'.join(chunks)
        return '\n'.join(header) + ('\n\n' + body if body else '') + '\n'

    def _variable_value(self, variable):
        child = variable[0] if len(variable) else None
        if child is None:
            return ast.Constant(0)
        if child.tag == 'l':
            return self._literal(text_of(child), 'n')
        if child.tag == 'bool':
            return ast.Constant(text_of(child) == 'true')
        if child.tag == 'list':
            return ast.List([], ast.Load())
        return ast.Constant(0)

    def _definition(self, definition, name, params) -> str:
        script_elem = definition.find('script')
        script = from_element(script_elem) if script_elem is not None \
            else Script([])
        body = self.statements(script.blocks)
        comment = definition.find('comment')
        declared = _declared_vars(script.blocks)
        globals_ = [n for n in _set_vars(script.blocks)
                    if n not in params and n not in declared]
        prefix = []
        if comment is not None and text_of(comment).strip():
            prefix.append(ast.Expr(ast.Constant(text_of(comment))))
        if globals_:
            prefix.append(ast.Global(globals_))
        func = ast.FunctionDef(
            name=name,
            args=_arguments(params),
            body=prefix + body or [ast.Pass()],
            decorator_list=[], returns=None, type_params=[], lineno=0)
        return self._unparse([func])

    def _script(self, script: Script, used_names: Set[str]) -> str:
        blocks = script.blocks
        if not blocks:
            return ''
        first = blocks[0]
        if isinstance(first, Block) and first.selector in HATS:
            try:
                return self._hat_function(first, blocks[1:], used_names)
            except _Fallback:
                return self._unparse([ast.Expr(self._snap_xml(script))])
        if isinstance(first, (Block, Custom)) and _is_reporter_only(first):
            # a lone reporter lying in the scripting area: keep it as an
            # expression statement so it survives the round trip
            return self._unparse([ast.Expr(self.expr(first))])
        return self._unparse(self.statements(blocks))

    def _hat_function(self, hat: Block, blocks, used_names) -> str:
        decorator_name, takes_arg, stem = HATS[hat.selector]
        decorator = ast.Name(decorator_name)
        name = stem
        if takes_arg:
            arg = hat.inputs[0] if hat.inputs else Lit('')
            if hat.selector == 'receiveCondition':
                value = ast.Lambda(_arguments([]), self.expr(arg, 'b'))
            else:
                if not isinstance(arg, (Lit, Opt)):
                    raise _Fallback()
                value = ast.Constant(arg.value)
                name = stem + '_' + _identifier(arg.value)
            decorator = ast.Call(decorator, [value], [])
        name = _unique(name, used_names)
        declared = _declared_vars(blocks)
        globals_ = [n for n in _set_vars(blocks) if n not in declared]
        body = self.statements(blocks)
        if globals_:
            body.insert(0, ast.Global(globals_))
        func = ast.FunctionDef(
            name=name, args=_arguments([]), body=body or [ast.Pass()],
            decorator_list=[decorator], returns=None, type_params=[],
            lineno=0)
        return self._unparse([func])

    # -- unparsing with verbatim Python splices ---------------------------

    def _unparse(self, nodes) -> str:
        module = ast.Module(body=nodes, type_ignores=[])
        ast.fix_missing_locations(module)
        text = ast.unparse(module)
        if '__snap_raw_' in text:
            text = self._splice(text)
        return text

    def _splice(self, text):
        out = []
        for line in text.split('\n'):
            match = re.match(r'^(\s*)__snap_raw_(\d+)__$', line)
            if match:
                indent, index = match.group(1), int(match.group(2))
                code = self.raw_statements[index]
                out.extend(indent + l if l.strip() else ''
                           for l in code.split('\n'))
            else:
                out.append(line)
        return '\n'.join(out)

    def _raw_statement(self, code) -> ast.stmt:
        self.raw_statements.append(code)
        return ast.Expr(ast.Name('__snap_raw_%d__' %
                                 (len(self.raw_statements) - 1)))

    # -- statements -------------------------------------------------------

    def statements(self, blocks) -> List[ast.stmt]:
        out: List[ast.stmt] = []
        index = 0
        while index < len(blocks):
            block = blocks[index]
            following = blocks[index + 1] if index + 1 < len(blocks) else None
            # ask q and wait; set x to answer  ⇄  x = input(q)
            if isinstance(block, Block) and block.selector == 'doAsk' and \
                    isinstance(following, Block) and \
                    following.selector == 'doSetVar' and \
                    len(following.inputs) == 2 and \
                    isinstance(following.inputs[1], Block) and \
                    following.inputs[1].selector in ('reportLastAnswer',
                                                     'getLastAnswer'):
                name = _slot_text(following.inputs[0])
                if name.isidentifier():
                    out.append(ast.Assign(
                        [ast.Name(name)],
                        ast.Call(ast.Name('input'),
                                 [self.expr(block.inputs[0], 's')], []),
                        lineno=0))
                    index += 2
                    continue
            out.extend(self.statement(block))
            index += 1
        return out

    def statement(self, node) -> List[ast.stmt]:
        if isinstance(node, Custom):
            if node.spec == PY_CODE_SPEC:
                return [self._raw_statement(_slot_text(node.inputs[0])
                                            if node.inputs else '')]
            return [ast.Expr(self.custom_call(node))]
        if isinstance(node, Raw):
            return [ast.Expr(self._snap_xml(node))]
        if not isinstance(node, Block):
            return [ast.Expr(self.expr(node))]
        method = getattr(self, 's_' + node.selector, None)
        try:
            if method is not None:
                return method(node)
            prim = BY_SELECTOR.get(node.selector)
            if prim is not None and prim.kind == 'command':
                return [ast.Expr(self.prim_call(prim, node))]
            return [ast.Expr(self.fallback(node))]
        except _Fallback:
            return [ast.Expr(self._snap_xml(node))]

    def body(self, script) -> List[ast.stmt]:
        if isinstance(script, Script):
            return self.statements(script.blocks) or [ast.Pass()]
        return [ast.Pass()]

    def s_doSetVar(self, node):
        name = _slot_text(node.inputs[0])
        if not name.isidentifier():
            raise _Fallback()
        return [ast.Assign([ast.Name(name)], self.expr(node.inputs[1], 's'),
                           lineno=0)]

    def s_doChangeVar(self, node):
        name = _slot_text(node.inputs[0])
        if not name.isidentifier():
            raise _Fallback()
        delta = node.inputs[1]
        if isinstance(delta, Lit) and NUMBER.match(delta.value.strip()) and \
                delta.value.strip().startswith('-'):
            return [ast.AugAssign(ast.Name(name), ast.Sub(),
                                  self._literal(delta.value.strip()[1:],
                                                'n'))]
        if isinstance(delta, Block) and delta.selector == 'reportMonadic' \
                and _slot_text(delta.inputs[0]) == 'neg':
            return [ast.AugAssign(ast.Name(name), ast.Sub(),
                                  self.expr(delta.inputs[1], 'n'))]
        return [ast.AugAssign(ast.Name(name), ast.Add(),
                              self.expr(delta, 'n'))]

    def s_doDeclareVariables(self, node):
        return []

    def s_doIf(self, node):
        cond = self.expr(node.inputs[0], 'b')
        then = self.body(node.inputs[1] if len(node.inputs) > 1 else None)
        orelse: List[ast.stmt] = []
        pairs = node.inputs[2].items if len(node.inputs) > 2 and \
            isinstance(node.inputs[2], Multi) else []
        # "else if" pairs: [cond, script, cond, script, …]
        chain = []
        for i in range(0, len(pairs) - 1, 2):
            chain.append((pairs[i], pairs[i + 1]))
        for pair_cond, pair_script in reversed(chain):
            orelse = [ast.If(self.expr(pair_cond, 'b'),
                             self.body(pair_script), orelse)]
        return [ast.If(cond, then, orelse)]

    def s_doIfElse(self, node):
        cond = self.expr(node.inputs[0], 'b')
        then = self.body(node.inputs[1])
        orelse = self.body(node.inputs[2])
        if orelse == [ast.Pass()] or (len(orelse) == 1 and
                                      isinstance(orelse[0], ast.Pass)):
            orelse = [ast.Pass()]
        return [ast.If(cond, then, orelse)]

    def s_doForever(self, node):
        return [ast.While(ast.Constant(True), self.body(node.inputs[0]), [])]

    def s_doUntil(self, node):
        cond = node.inputs[0]
        if isinstance(cond, Block) and cond.selector == 'reportNot':
            test = self.expr(cond.inputs[0], 'b')
        else:
            test = ast.UnaryOp(ast.Not(), self.expr(cond, 'b'))
        return [ast.While(test, self.body(node.inputs[1]), [])]

    def s_doRepeat(self, node):
        return [ast.For(ast.Name('_'), ast.Call(
            ast.Name('range'), [self.expr(node.inputs[0], 'n')], []),
            self.body(node.inputs[1]), [], lineno=0)]

    def s_doFor(self, node):
        var = _slot_text(node.inputs[0])
        if not var.isidentifier():
            raise _Fallback()
        first = self.expr(node.inputs[1], 'n')
        last = self.offset(node.inputs[2], +1)
        args = [last] if _is_zero(first) else [first, last]
        return [ast.For(ast.Name(var), ast.Call(ast.Name('range'), args, []),
                        self.body(node.inputs[3]), [], lineno=0)]

    def s_doForEach(self, node):
        var = _slot_text(node.inputs[0])
        if not var.isidentifier():
            raise _Fallback()
        return [ast.For(ast.Name(var), self.iterable(node.inputs[1]),
                        self.body(node.inputs[2]), [], lineno=0)]

    def s_doReport(self, node):
        return [ast.Return(self.expr(node.inputs[0], 's'))]

    def s_doStopThis(self, node):
        what = _slot_text(node.inputs[0]) if node.inputs else ''
        if what in ('this block', 'this script'):
            return [ast.Return(None)]
        return [ast.Expr(ast.Call(ast.Name('stop'), [ast.Constant(what)],
                                  []))]

    def s_doWarp(self, node):
        return [ast.With([ast.withitem(ast.Call(ast.Name('warp'), [], []))],
                         self.body(node.inputs[0]), lineno=0)]

    def s_log(self, node):
        items = node.inputs[0].items if node.inputs and \
            isinstance(node.inputs[0], Multi) else []
        return [ast.Expr(ast.Call(ast.Name('print'),
                                  [self.expr(i, 's') for i in items], []))]

    def s_doAddToList(self, node):
        return [ast.Expr(ast.Call(ast.Attribute(
            self.expr(node.inputs[1], 'l'), 'append'),
            [self.expr(node.inputs[0], 's')], []))]

    def s_doDeleteFromList(self, node):
        where, lst = node.inputs[0], self.expr(node.inputs[1], 'l')
        if isinstance(where, Opt) and where.value == 'last':
            return [ast.Expr(ast.Call(ast.Attribute(lst, 'pop'), [], []))]
        if isinstance(where, Opt) and where.value == 'all':
            return [ast.Expr(ast.Call(ast.Attribute(lst, 'clear'), [], []))]
        if isinstance(where, Opt):
            raise _Fallback()
        return [ast.Delete([ast.Subscript(lst, self.offset(where, -1),
                                          ast.Del())])]

    def s_doInsertInList(self, node):
        value, where = node.inputs[0], node.inputs[1]
        lst = self.expr(node.inputs[2], 'l')
        if isinstance(where, Opt) and where.value == 'last':
            return [ast.Expr(ast.Call(ast.Attribute(lst, 'append'),
                                      [self.expr(value, 's')], []))]
        if isinstance(where, Opt):
            raise _Fallback()
        return [ast.Expr(ast.Call(ast.Attribute(lst, 'insert'), [
            self.offset(where, -1), self.expr(value, 's')], []))]

    def s_doReplaceInList(self, node):
        where, lst, value = node.inputs
        if isinstance(where, Opt) and where.value == 'last':
            index = ast.UnaryOp(ast.USub(), ast.Constant(1))
        elif isinstance(where, Opt):
            raise _Fallback()
        else:
            index = self.offset(where, -1)
        return [ast.Assign([ast.Subscript(self.expr(lst, 'l'), index,
                                          ast.Store())],
                           self.expr(value, 's'), lineno=0)]

    def s_doRun(self, node):
        return [ast.Expr(self._call_function(node))]

    def s_doWait(self, node):
        return [ast.Expr(ast.Call(ast.Name('wait'),
                                  [self.expr(node.inputs[0], 'n')], []))]

    # -- expressions ------------------------------------------------------

    def expr(self, node, kind='s') -> ast.expr:
        if node is None:
            return ast.Constant(0 if kind == 'n' else '')
        if isinstance(node, Lit):
            return self._literal(node.value, kind)
        if isinstance(node, Opt):
            return ast.Constant(node.value)
        if isinstance(node, BoolLit):
            return ast.Constant(node.value)
        if isinstance(node, Color):
            values = [node.r, node.g, node.b] + (
                [node.a] if node.a != 1 else [])
            return ast.Call(ast.Name('rgb'), [ast.Constant(_clean_num(v))
                                              for v in values], [])
        if isinstance(node, Var):
            if node.name.isidentifier():
                return ast.Name(node.name)
            return ast.Call(ast.Name('variable'), [ast.Constant(node.name)],
                            [])
        if isinstance(node, Ring):
            return self.ring(node)
        if isinstance(node, Custom):
            if node.spec == PY_EXPR_SPEC:
                code = _slot_text(node.inputs[0]) if node.inputs else ''
                try:
                    return ast.parse(code, mode='eval').body
                except SyntaxError:
                    return ast.Call(ast.Name('python_expression'),
                                    [ast.Constant(code)], [])
            return self.custom_call(node)
        if isinstance(node, Raw):
            return self._snap_xml(node)
        if isinstance(node, (Script, Multi)):
            return self._snap_xml(node)
        method = getattr(self, 'e_' + node.selector, None)
        try:
            if method is not None:
                return method(node)
            prim = BY_SELECTOR.get(node.selector)
            if prim is not None and prim.kind != 'command':
                return self.prim_call(prim, node)
            return self.fallback(node)
        except _Fallback:
            return self._snap_xml(node)

    def _literal(self, text, kind):
        stripped = text.strip()
        if stripped and NUMBER.match(stripped) and stripped == text:
            value = float(stripped)
            if '.' not in stripped and 'e' not in stripped.lower():
                value = int(stripped)
            if value < 0:
                return ast.UnaryOp(ast.USub(), ast.Constant(-value))
            return ast.Constant(value)
        if text == '' and kind == 'n':
            return ast.Constant(0)
        return ast.Constant(text)

    def offset(self, node, delta):
        """``node + delta`` with constant folding (1-based ⇄ 0-based)."""
        if isinstance(node, Lit) and NUMBER.match(node.value.strip() or 'x'):
            value = float(node.value.strip()) + delta
            if value.is_integer():
                value = int(value)
            if value < 0:
                return ast.UnaryOp(ast.USub(), ast.Constant(-value))
            return ast.Constant(value)
        if isinstance(node, Block) and node.selector == 'reportVariadicSum' \
                and delta == -1 and isinstance(node.inputs[0], Multi) and \
                len(node.inputs[0].items) == 2 and \
                _slot_text(node.inputs[0].items[1]) == '1':
            return self.expr(node.inputs[0].items[0], 'n')
        if isinstance(node, Block) and node.selector == 'reportDifference' \
                and delta == 1 and _slot_text(node.inputs[1]) == '1':
            return self.expr(node.inputs[0], 'n')
        base = self.expr(node, 'n')
        if delta > 0:
            return ast.BinOp(base, ast.Add(), ast.Constant(delta))
        return ast.BinOp(base, ast.Sub(), ast.Constant(-delta))

    def prim_call(self, prim, node):
        args = []
        for index, kind in enumerate(prim.args):
            if kind == 'M':
                multi = node.inputs[index] if index < len(node.inputs) \
                    else Multi()
                if not isinstance(multi, Multi):
                    raise _Fallback()
                args.extend(self.expr(i, 's') for i in multi.items)
                break
            value = node.inputs[index] if index < len(node.inputs) else None
            if kind == 'o' and isinstance(value, (Lit, Opt)):
                args.append(ast.Constant(value.value))
            else:
                args.append(self.expr(value, kind))
        return ast.Call(ast.Name(prim.name), args, [])

    def custom_call(self, node: Custom):
        entry = self.custom_names.get(node.spec)
        name = entry[0] if entry else mapping.python_name_for_spec(node.spec)
        return ast.Call(ast.Name(name),
                        [self.expr(i, 's') for i in node.inputs], [])

    def fallback(self, node: Block):
        """block("selector", args…) when every input is a plain value,
        otherwise the lossless snap_xml("…")."""
        simple = all(isinstance(i, (Lit, Var, BoolLit)) or (
            isinstance(i, Block) and not any(
                isinstance(j, (Script, Multi, Ring, Opt, Raw))
                for j in i.inputs)) for i in node.inputs)
        if simple and node.comment is None:
            return ast.Call(ast.Name('block'), [ast.Constant(node.selector)] +
                            [self.expr(i, 's') for i in node.inputs], [])
        raise _Fallback()

    def _snap_xml(self, node):
        return ast.Call(ast.Name('snap_xml'), [ast.Constant(to_xml(node))],
                        [])

    def _call_function(self, node):
        target = node.inputs[0]
        args = node.inputs[1].items if len(node.inputs) > 1 and \
            isinstance(node.inputs[1], Multi) else []
        func = self.expr(target, 's')
        return ast.Call(func, [self.expr(a, 's') for a in args], [])

    def e_evaluate(self, node):
        return self._call_function(node)

    def ring(self, ring: Ring, implicit=('item',)):
        params = list(ring.params)
        body = ring.body
        if not params and body is not None:
            count = _count_empty_slots(body)
            if count:
                names = list(implicit)
                body = _fill_empty_slots(body, names)
                params = names
        if body is None:
            value = ast.Constant(None) if ring.selector == 'reifyScript' \
                else ast.Constant('')
        elif isinstance(body, Script):
            statements = self.statements(body.blocks)
            if len(statements) == 1 and isinstance(statements[0], ast.Expr):
                value = statements[0].value
            else:
                raise _Fallback()
        else:
            value = self.expr(body, 'b' if ring.selector == 'reifyPredicate'
                              else 's')
        if any(not p.isidentifier() for p in params):
            raise _Fallback()
        return ast.Lambda(_arguments(params), value)

    def _ring_parts(self, ring, implicit=('item',)):
        """(parameter names, body expression) of a reporter ring."""
        lam = self.ring(ring, implicit)
        return [a.arg for a in lam.args.args], lam.body

    def e_reportVariadicSum(self, node):
        return self._fold(node, ast.Add())

    def e_reportVariadicProduct(self, node):
        return self._fold(node, ast.Mult())

    def _fold(self, node, op):
        items = node.inputs[0].items if isinstance(node.inputs[0], Multi) \
            else []
        exprs = [self.expr(i, 'n') for i in items] or [ast.Constant(0)]
        result = exprs[0]
        for e in exprs[1:]:
            result = ast.BinOp(result, op, e)
        return result

    def _binary(self, node, op):
        return ast.BinOp(self.expr(node.inputs[0], 'n'), op,
                         self.expr(node.inputs[1], 'n'))

    def e_reportDifference(self, node):
        return self._binary(node, ast.Sub())

    def e_reportQuotient(self, node):
        return self._binary(node, ast.Div())

    def e_reportPower(self, node):
        return self._binary(node, ast.Pow())

    def e_reportModulus(self, node):
        return self._binary(node, ast.Mod())

    def e_reportRound(self, node):
        return ast.Call(ast.Name('round'), [self.expr(node.inputs[0], 'n')],
                        [])

    def e_reportMonadic(self, node):
        fn = _slot_text(node.inputs[0])
        arg = node.inputs[1] if len(node.inputs) > 1 else None
        if fn == 'neg':
            return ast.UnaryOp(ast.USub(), self.expr(arg, 'n'))
        if fn == 'floor' and isinstance(arg, Block) and \
                arg.selector == 'reportQuotient':
            return self._binary(arg, ast.FloorDiv())
        if fn not in MONADIC:
            return self.fallback(node)
        dotted, wrap = MONADIC[fn]
        value = self.expr(arg, 'n')
        if wrap == 'deg_in':
            value = _dotted_call('math.radians', [value])
        func = _dotted(dotted)
        if '.' in dotted:
            self.imports.add(dotted.split('.')[0])
        result = ast.Call(func, [value], [])
        if wrap == 'deg_out':
            result = _dotted_call('math.degrees', [result])
        if wrap:
            self.imports.add('math')
        return result

    def e_reportRandom(self, node):
        self.imports.add('random')
        return _dotted_call('random.randint', [
            self.expr(node.inputs[0], 'n'), self.expr(node.inputs[1], 'n')])

    COMPARE = {'reportVariadicEquals': ast.Eq,
               'reportVariadicNotEquals': ast.NotEq,
               'reportVariadicLessThan': ast.Lt,
               'reportVariadicLessThanOrEquals': ast.LtE,
               'reportVariadicGreaterThan': ast.Gt,
               'reportVariadicGreaterThanOrEquals': ast.GtE,
               'reportVariadicIsIdentical': ast.Is}

    def _compare(self, node):
        items = node.inputs[0].items if isinstance(node.inputs[0], Multi) \
            else node.inputs
        exprs = [self.expr(i, 's') for i in items]
        if len(exprs) < 2:
            raise _Fallback()
        op = self.COMPARE[node.selector]
        return ast.Compare(exprs[0], [op() for _ in exprs[1:]], exprs[1:])

    e_reportVariadicEquals = _compare
    e_reportVariadicNotEquals = _compare
    e_reportVariadicLessThan = _compare
    e_reportVariadicLessThanOrEquals = _compare
    e_reportVariadicGreaterThan = _compare
    e_reportVariadicGreaterThanOrEquals = _compare
    e_reportVariadicIsIdentical = _compare

    def _boolop(self, node, op):
        items = node.inputs[0].items if isinstance(node.inputs[0], Multi) \
            else node.inputs
        exprs = [self.expr(i, 'b') for i in items]
        if len(exprs) < 2:
            raise _Fallback()
        return ast.BoolOp(op, exprs)

    def e_reportVariadicAnd(self, node):
        return self._boolop(node, ast.And())

    def e_reportVariadicOr(self, node):
        return self._boolop(node, ast.Or())

    def e_reportNot(self, node):
        return ast.UnaryOp(ast.Not(), self.expr(node.inputs[0], 'b'))

    def e_reportBoolean(self, node):
        value = node.inputs[0] if node.inputs else BoolLit(True)
        return ast.Constant(bool(value.value) if isinstance(value, BoolLit)
                            else True)

    def e_reportFalse(self, node):
        return ast.Constant(False)

    def e_reportVariadicMin(self, node):
        return ast.Call(ast.Name('min'), [self.expr(i, 'n') for i in
                                          node.inputs[0].items], [])

    def e_reportVariadicMax(self, node):
        return ast.Call(ast.Name('max'), [self.expr(i, 'n') for i in
                                          node.inputs[0].items], [])

    def e_reportJoinWords(self, node):
        items = node.inputs[0].items if isinstance(node.inputs[0], Multi) \
            else []
        if not items:
            return ast.Constant('')
        if len(items) == 1:
            if isinstance(items[0], Lit):
                return ast.Constant(items[0].value)
            return ast.Call(ast.Name('str'), [self.expr(items[0], 's')], [])
        if any(isinstance(i, Lit) for i in items):
            values = []
            for item in items:
                if isinstance(item, Lit):
                    if values and isinstance(values[-1], ast.Constant):
                        values[-1] = ast.Constant(values[-1].value +
                                                  item.value)
                    else:
                        values.append(ast.Constant(item.value))
                else:
                    values.append(ast.FormattedValue(self.expr(item, 's'),
                                                     -1, None))
            return ast.JoinedStr(values)
        result = ast.Call(ast.Name('str'), [self.expr(items[0], 's')], [])
        for item in items[1:]:
            result = ast.BinOp(result, ast.Add(), ast.Call(
                ast.Name('str'), [self.expr(item, 's')], []))
        return result

    def e_reportIfElse(self, node):
        return ast.IfExp(self.expr(node.inputs[0], 'b'),
                         self.expr(node.inputs[1], 's'),
                         self.expr(node.inputs[2], 's'))

    def e_reportNewList(self, node):
        items = node.inputs[0].items if node.inputs and \
            isinstance(node.inputs[0], Multi) else []
        return ast.List([self.expr(i, 's') for i in items], ast.Load())

    def e_reportListItem(self, node):
        where, lst = node.inputs[0], self.expr(node.inputs[1], 'l')
        if isinstance(where, Opt) and where.value == 'last':
            return ast.Subscript(lst, ast.UnaryOp(ast.USub(),
                                                  ast.Constant(1)))
        if isinstance(where, Opt) and where.value == 'random':
            self.imports.add('random')
            return _dotted_call('random.choice', [lst])
        if isinstance(where, (Opt, Multi)) or (
                isinstance(where, Block) and where.selector == 'reportNewList'):
            raise _Fallback()
        return ast.Subscript(lst, self.offset(where, -1))

    def e_reportLetter(self, node):
        return ast.Subscript(self.expr(node.inputs[1], 's'),
                             self.offset(node.inputs[0], -1))

    def e_reportCDR(self, node):
        return ast.Subscript(self.expr(node.inputs[0], 'l'),
                             ast.Slice(ast.Constant(1), None, None))

    def e_reportCONS(self, node):
        return ast.List([self.expr(node.inputs[0], 's'),
                         ast.Starred(self.expr(node.inputs[1], 'l'),
                                     ast.Load())], ast.Load())

    def e_reportListAttribute(self, node):
        attr = _slot_text(node.inputs[0])
        if attr == 'length':
            return ast.Call(ast.Name('len'), [self.expr(node.inputs[1], 'l')],
                            [])
        return self.fallback(node)

    def e_reportTextAttribute(self, node):
        if _slot_text(node.inputs[0]) == 'length':
            return ast.Call(ast.Name('len'), [self.expr(node.inputs[1], 's')],
                            [])
        return self.fallback(node)

    def e_reportStringSize(self, node):
        return ast.Call(ast.Name('len'), [self.expr(node.inputs[0], 's')], [])

    def e_reportListLength(self, node):
        return ast.Call(ast.Name('len'), [self.expr(node.inputs[0], 'l')], [])

    def e_reportListContainsItem(self, node):
        return ast.Compare(self.expr(node.inputs[1], 's'), [ast.In()],
                           [self.expr(node.inputs[0], 'l')])

    def e_reportListIsEmpty(self, node):
        return ast.Compare(ast.Call(ast.Name('len'),
                                    [self.expr(node.inputs[0], 'l')], []),
                           [ast.Eq()], [ast.Constant(0)])

    def e_reportNumbers(self, node):
        first = self.expr(node.inputs[0], 'n')
        last = self.offset(node.inputs[1], +1)
        args = [last] if _is_zero(first) else [first, last]
        return ast.Call(ast.Name('list'), [
            ast.Call(ast.Name('range'), args, [])], [])

    def e_reportConcatenatedLists(self, node):
        items = node.inputs[0].items if isinstance(node.inputs[0], Multi) \
            else []
        return ast.List([ast.Starred(self.expr(i, 'l'), ast.Load())
                         for i in items], ast.Load())

    def iterable(self, node):
        """An expression used where Python only needs an iterable:
        ``numbers from a to b`` becomes a bare ``range(…)``."""
        if isinstance(node, Block) and node.selector == 'reportNumbers':
            return self.e_reportNumbers(node).args[0]
        return self.expr(node, 'l')

    def _comprehension(self, var, iterable, cond=None):
        return ast.comprehension(ast.Name(var), iterable,
                                 [cond] if cond is not None else [], 0)

    def e_reportMap(self, node):
        func, source = node.inputs[0], node.inputs[1]
        if isinstance(func, Ring) and isinstance(func.body, (Block, Custom,
                                                             Var, Lit)):
            params, body = self._ring_parts(func)
            if len(params) == 1:
                # map over keep with the same variable → one comprehension
                if isinstance(source, Block) and \
                        source.selector == 'reportKeep' and \
                        isinstance(source.inputs[0], Ring) and \
                        source.inputs[0].body is not None and \
                        not isinstance(source.inputs[0].body, Script):
                    keep_params, cond = self._ring_parts(
                        source.inputs[0], (params[0],))
                    if keep_params == params:
                        return ast.ListComp(body, [self._comprehension(
                            params[0], self.iterable(source.inputs[1]),
                            cond)])
                return ast.ListComp(body, [self._comprehension(
                    params[0], self.iterable(source))])
        return ast.Call(ast.Name('list'), [ast.Call(ast.Name('map'), [
            self.expr(func, 's'), self.expr(source, 'l')], [])], [])

    def e_reportKeep(self, node):
        func, source = node.inputs[0], node.inputs[1]
        if isinstance(func, Ring) and func.body is not None and \
                not isinstance(func.body, Script):
            params, cond = self._ring_parts(func)
            if len(params) == 1:
                return ast.ListComp(ast.Name(params[0]), [
                    self._comprehension(params[0], self.iterable(source),
                                        cond)])
        return ast.Call(ast.Name('list'), [ast.Call(ast.Name('filter'), [
            self.expr(func, 's'), self.expr(source, 'l')], [])], [])

    def e_reportFindFirst(self, node):
        func, source = node.inputs[0], node.inputs[1]
        if isinstance(func, Ring) and func.body is not None and \
                not isinstance(func.body, Script):
            params, cond = self._ring_parts(func)
            if len(params) == 1:
                gen = ast.GeneratorExp(ast.Name(params[0]), [
                    self._comprehension(params[0], self.iterable(source),
                                        cond)])
                return ast.Call(ast.Name('next'), [gen, ast.Constant('')], [])
        raise _Fallback()

    def e_reportCombine(self, node):
        source, func = node.inputs[0], node.inputs[1]
        self.imports.add('functools')
        if isinstance(func, Ring):
            value = self.ring(func, ('a', 'b'))
        else:
            value = self.expr(func, 's')
        return _dotted_call('functools.reduce', [value,
                                                 self.expr(source, 'l')])

    def e_reportTextSplit(self, node):
        text, delim = self.expr(node.inputs[0], 's'), node.inputs[1]
        if isinstance(delim, Opt):
            if delim.value == 'whitespace':
                return ast.Call(ast.Attribute(text, 'split'), [], [])
            if delim.value == 'line':
                return ast.Call(ast.Attribute(text, 'splitlines'), [], [])
            if delim.value == 'tab':
                return ast.Call(ast.Attribute(text, 'split'),
                                [ast.Constant('\t')], [])
            if delim.value == 'letter':
                return ast.Call(ast.Name('list'), [text], [])
            raise _Fallback()
        return ast.Call(ast.Attribute(text, 'split'),
                        [self.expr(delim, 's')], [])

    def e_reportLastAnswer(self, node):
        return ast.Call(ast.Name('answer'), [], [])

    e_getLastAnswer = e_reportLastAnswer


# --------------------------------------------------------------------------
# helpers

def _arguments(names):
    return ast.arguments(posonlyargs=[], args=[ast.arg(n) for n in names],
                         vararg=None, kwonlyargs=[], kw_defaults=[],
                         kwarg=None, defaults=[])


def _dotted(dotted):
    parts = dotted.split('.')
    node = ast.Name(parts[0])
    for part in parts[1:]:
        node = ast.Attribute(node, part)
    return node


def _dotted_call(dotted, args):
    return ast.Call(_dotted(dotted), args, [])


def _slot_text(node):
    if isinstance(node, (Lit, Opt)):
        return node.value
    return ''


def _clean_num(value):
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _is_zero(node):
    return isinstance(node, ast.Constant) and node.value == 0 and \
        not isinstance(node.value, bool)


def _identifier(text):
    cleaned = ''.join(ch if ch.isalnum() else '_' for ch in str(text))
    while '__' in cleaned:
        cleaned = cleaned.replace('__', '_')
    cleaned = cleaned.strip('_') or 'any'
    return cleaned.lower()


def _unique(name, used):
    candidate, n = name, 2
    while candidate in used:
        candidate = '%s_%d' % (name, n)
        n += 1
    used.add(candidate)
    return candidate


def _is_reporter_only(node):
    if isinstance(node, Custom):
        return False
    prim = BY_SELECTOR.get(node.selector)
    if prim is not None:
        return prim.kind != 'command'
    return node.selector.startswith('report') or node.selector in (
        'evaluate', 'xPosition', 'yPosition', 'direction')


def _walk_blocks(blocks):
    """All blocks in a script, descending into C-slots but not rings."""
    for block in blocks:
        if isinstance(block, (Block, Custom)):
            yield block
            for value in block.inputs:
                if isinstance(value, Script):
                    yield from _walk_blocks(value.blocks)
                elif isinstance(value, Multi):
                    yield from _walk_blocks([v for v in value.items])
                elif isinstance(value, (Block, Custom)):
                    yield from _walk_blocks([value])


def _declared_vars(blocks):
    names = []
    for block in _walk_blocks(blocks):
        if isinstance(block, Block):
            if block.selector == 'doDeclareVariables' and block.inputs and \
                    isinstance(block.inputs[0], Multi):
                names += [_slot_text(i) for i in block.inputs[0].items]
            elif block.selector in ('doFor', 'doForEach'):
                names.append(_slot_text(block.inputs[0]))
    return names


def _set_vars(blocks):
    names = []
    for block in _walk_blocks(blocks):
        if isinstance(block, Block) and \
                block.selector in ('doSetVar', 'doChangeVar'):
            name = _slot_text(block.inputs[0])
            if name and name.isidentifier() and name not in names:
                names.append(name)
        elif isinstance(block, Block) and block.selector == 'doAsk':
            pass
    return names


def _count_empty_slots(node):
    if isinstance(node, Lit):
        return 1 if node.value == '' else 0
    if node is None:
        return 1
    if isinstance(node, (Block, Custom)):
        return sum(_count_empty_slots(i) for i in node.inputs
                   if not isinstance(i, (Ring, Script, Opt)))
    if isinstance(node, Multi):
        return sum(_count_empty_slots(i) for i in node.items)
    return 0


def _fill_empty_slots(node, names):
    """Replace empty slots with parameter names, the way Snap! fills empty
    slots of a ring with its arguments (all of them with the only argument
    if there is one, otherwise left to right)."""
    counter = [0]

    def fill(n):
        if isinstance(n, Lit) and n.value == '':
            name = names[min(counter[0], len(names) - 1)]
            counter[0] += 1
            return Var(name)
        if n is None:
            name = names[min(counter[0], len(names) - 1)]
            counter[0] += 1
            return Var(name)
        if isinstance(n, Block):
            return Block(n.selector, [
                i if isinstance(i, (Ring, Script, Opt)) else fill(i)
                for i in n.inputs], n.comment)
        if isinstance(n, Custom):
            return Custom(n.spec, [
                i if isinstance(i, (Ring, Script, Opt)) else fill(i)
                for i in n.inputs], n.comment)
        if isinstance(n, Multi):
            return Multi([fill(i) for i in n.items])
        return n

    result = fill(node)
    if counter[0] < len(names):
        del names[max(counter[0], 1):]
    return result
