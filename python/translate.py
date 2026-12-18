"""Translate between Python and ordered stacks of [selector, *inputs]."""
import ast
import textwrap

MOTION = {'forward': 'forward', 'right': 'turn', 'left': 'turnLeft',
          'penup': 'up', 'pendown': 'down', 'clear': 'clear'}
METHODS = {value: key for key, value in MOTION.items()}


OPERATORS = {
    ast.Add: ('reportVariadicSum', '+'), ast.Sub: ('reportDifference', '-'),
    ast.Mult: ('reportVariadicProduct', '*'), ast.Div: ('reportQuotient', '/'),
    ast.Lt: ('reportVariadicLessThan', '<'), ast.Gt: ('reportVariadicGreaterThan', '>'),
    ast.Eq: ('reportVariadicEquals', '==')
}
SYMBOLS = dict(OPERATORS.values())


def expression(node):
    if isinstance(node, ast.BinOp) and type(node.op) in OPERATORS:
        return [OPERATORS[type(node.op)][0], expression(node.left), expression(node.right)]
    if isinstance(node, ast.Compare) and len(node.ops) == 1 and type(node.ops[0]) in OPERATORS:
        return [OPERATORS[type(node.ops[0])][0], expression(node.left), expression(node.comparators[0])]
    if isinstance(node, ast.Lambda):
        return ['pyLambda', ast.unparse(node.args), ast.unparse(node.body)]
    if isinstance(node, ast.ListComp):
        return ['pyList', ast.unparse(node.elt),
                ' '.join(ast.unparse(gen).strip() for gen in node.generators)]
    return ast.unparse(node)


def statement(node):
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and not node.type_comment:
        return ['pySet', ast.unparse(node.targets[0]), expression(node.value)]
    if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
        call = node.value
        name = ast.unparse(call.func)
        if not call.keywords and not any(isinstance(a, ast.Starred) for a in call.args):
            if name == 'print' and len(call.args) == 1:
                return ['pyPrint', expression(call.args[0])]
            if name in ('snap.say', 'snap.broadcast') and len(call.args) == 1:
                arg = call.args[0]
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                    return ['bubble' if name == 'snap.say' else 'doBroadcast', arg.value]
            method = name.removeprefix('turtle.')
            if name.startswith('turtle.') and method in MOTION:
                if method in ('forward', 'right', 'left') and len(call.args) == 1:
                    arg = call.args[0]
                    if isinstance(arg, ast.Constant) and type(arg.value) in (int, float):
                        return [MOTION[method], str(arg.value)]
                    return ['pyMove', method, expression(arg)]
                if not call.args and method in ('penup', 'pendown', 'clear'):
                    return [MOTION[method]]
    if isinstance(node, ast.For) and not node.orelse:
        body = [statement(item) for item in node.body]
        iterator = ast.unparse(node.iter)
        if (ast.unparse(node.target) == '_' and isinstance(node.iter, ast.Call)
                and ast.unparse(node.iter.func) == 'range' and not node.iter.keywords
                and len(node.iter.args) == 1 and iterator[6:-1].isdigit()):
            return ['doRepeat', iterator[6:-1], body]
        return ['pyFor', ast.unparse(node.target), iterator, body]
    if isinstance(node, ast.If) and not node.orelse:
        condition = expression(node.test)
        native = isinstance(condition, list) and condition[0] in SYMBOLS and isinstance(node.test, ast.Compare)
        return ['doIf' if native else 'pyIf', condition, [statement(item) for item in node.body]]
    # Include decorators, which ast.get_source_segment(FunctionDef) omits.
    return ['pyCode', ast.unparse(node)]


def event(node):
    if (isinstance(node, ast.FunctionDef) and len(node.decorator_list) == 1
            and not ast.unparse(node.args) and not node.returns and not node.type_params):
        dec = node.decorator_list[0]
        if (isinstance(dec, ast.Call) and ast.unparse(dec.func) == 'snap.when'
                and len(dec.args) == 1 and not dec.keywords
                and isinstance(dec.args[0], ast.Constant) and isinstance(dec.args[0].value, str)):
            message = dec.args[0].value
            if message == 'green flag' and node.name == 'on_green_flag':
                return ['receiveGo']
            if node.name == 'on_message':
                return ['receiveMessage', message]
            return ['pyWhen', message, node.name]


def to_blocks(source):
    compile(source, "<editor>", "exec")
    lines = source.splitlines()
    stacks, stack = [], []
    end = 0
    for node in ast.parse(source).body:
        start = min([node.lineno] + [d.lineno for d in getattr(node, 'decorator_list', [])]) - 1
        gap = '\n'.join(lines[end:start]).strip()
        if gap:
            stack.append(['pyCode', gap])
        segment = '\n'.join(lines[start:node.end_lineno])
        end = node.end_lineno
        hat = event(node)
        trailing = lines[end - 1].encode()[node.end_col_offset:].strip()
        whole = node.col_offset == 0 and not trailing.startswith(b';')
        if whole and '#' in segment:
            stack.append(['pyCode', segment])
            continue
        if hat:
            if stack:
                stacks.append(stack)
                stack = []
            stacks.append([hat] + [statement(child) for child in node.body])
        else:
            block = statement(node)
            if block[0] == 'pyCode' and whole:
                block[1] = segment
            stack.append(block)
    tail = '\n'.join(lines[end:]).strip()
    if tail:
        stack.append(['pyCode', tail])
    if stack:
        stacks.append(stack)
    return stacks


def render(block):
    if isinstance(block, str):
        return block
    selector, *args = block
    if selector in SYMBOLS:
        if len(args) < 2:
            raise ValueError('An operator needs at least two inputs')
        separator = f' {SYMBOLS[selector]} '
        return '(' + separator.join(render(arg) for arg in args) + ')'
    if selector in METHODS:
        return f"turtle.{METHODS[selector]}({render(args[0]) if args else ''})"
    if selector in ('bubble', 'doBroadcast'):
        method = 'say' if selector == 'bubble' else 'broadcast'
        return f"snap.{method}({render(args[0]) if isinstance(args[0], list) else repr(args[0])})"
    if selector == 'pyCode':
        return args[0]
    if selector == 'pyPrint':
        return f'print({render(args[0])})'
    if selector == 'pySet':
        return f'{args[0]} = {render(args[1])}'
    if selector == 'pyLambda':
        return f'lambda {args[0]}: {args[1]}'
    if selector == 'pyList':
        return f'[{args[0]} {args[1]}]'
    if selector == 'pyMove':
        return f'turtle.{args[0]}({render(args[1])})'
    if selector in ('doRepeat', 'pyFor', 'pyIf', 'doIf'):
        if selector == 'doRepeat':
            header = f'for _ in range({render(args[0])})'
        elif selector == 'pyFor':
            header = f'for {args[0]} in {args[1]}'
        else:
            header = f'if {render(args[0])}'
        return header + ':\n' + suite(args[-1])
    raise ValueError(f'Unsupported Snap! block: {selector}')


def suite(blocks):
    return textwrap.indent('\n'.join(map(render, blocks)) or 'pass', '    ')


def to_source(stacks):
    chunks = []
    for stack in stacks:
        selector, *args = stack[0]
        if selector in ('receiveGo', 'receiveMessage', 'pyWhen'):
            message = args[0] if args else 'green flag'
            name = {'receiveGo': 'on_green_flag', 'receiveMessage': 'on_message'}.get(selector)
            chunks.append(f'@snap.when({message!r})\ndef {name or args[1]}():\n' + suite(stack[1:]))
        else:
            chunks.append('\n'.join(map(render, stack)))
    source = '\n\n'.join(chunks) + '\n'
    tree = ast.parse(source)
    imports = {alias.asname or alias.name for node in tree.body if isinstance(node, ast.Import)
               for alias in node.names}
    needed = {node.value.id for node in ast.walk(tree) if isinstance(node, ast.Attribute)
              and isinstance(node.value, ast.Name)} & {'snap', 'turtle'}
    if needed - imports:
        lines = source.splitlines(keepends=True)
        index = max([0] + [n.end_lineno for n in tree.body if isinstance(n, ast.ImportFrom)
                          and n.module == '__future__'])
        lines.insert(index, 'import ' + ', '.join(sorted(needed - imports)) + '\n')
        source = ''.join(lines)
    compile(source, '<blocks>', 'exec')
    return source
