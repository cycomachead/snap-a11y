# Parsing Python for the blocks <-> Python translation.
#
# Part of Snap! (https://snap.berkeley.edu), AGPL-3.0-or-later.
# Used by libraries/python/parse.js. See docs/python/DECISIONS.md, D8.
#
# The parser is CPython's own (ast.parse), so the grammar and the syntax
# error messages are exactly Python's. This module only turns the tree into
# JSON that JavaScript can walk:
#
#   {"ok": true,
#    "tree": {"t": "Module", "body": [...]},
#    "comments": [{"line": 3, "s": 41, "e": 52, "text": "note", "own": true}]}
#
#   {"ok": false,
#    "error": {"message": "SyntaxError: '(' was never closed",
#              "line": 1, "column": 5, "endLine": 1, "endColumn": 6}}
#
# Every node is {"t": <class name>, <its fields>, "s": start, "e": end}.
# "s" / "e" are offsets into the source counted in UTF-16 code units - the
# unit JavaScript strings and the editor use - so the other side can slice
# and highlight without knowing about Python's byte-based columns.
# Statements also carry "line", "endLine" (1-based) and "col" (0-based).

import ast
import builtins
import io
import json
import symtable
import tokenize


class _Offsets:
    """(line, utf-8 byte column) -> offset in UTF-16 code units."""

    def __init__(self, source):
        self.lines = source.split("\n")
        self.starts = []
        self.ascii = []
        offset = 0
        for line in self.lines:
            self.starts.append(offset)
            plain = line.isascii()
            self.ascii.append(plain)
            offset += (len(line) if plain
                       else len(line.encode("utf-16-le")) // 2) + 1

    def at(self, line, column):
        if line is None or column is None:
            return None
        index = line - 1
        if index < 0:
            return 0
        if index >= len(self.lines):
            return self.starts[-1] + len(self.lines[-1]) if self.lines else 0
        if self.ascii[index]:
            return self.starts[index] + column
        prefix = self.lines[index].encode("utf-8")[:column]
        return self.starts[index] + len(
            prefix.decode("utf-8", "ignore").encode("utf-16-le")
        ) // 2

    def at_chars(self, line, column):
        """The same for a column counted in characters (tokenize)."""
        index = line - 1
        if index < 0 or index >= len(self.lines):
            return 0
        if self.ascii[index]:
            return self.starts[index] + column
        return self.starts[index] + len(
            self.lines[index][:column].encode("utf-16-le")
        ) // 2


def _constant(value):
    if value is None:
        return {"k": "none", "v": None}
    if value is True or value is False:
        return {"k": "bool", "v": value}
    if isinstance(value, int):
        return {"k": "int", "v": value if abs(value) < 2 ** 53 else str(value)}
    if isinstance(value, float):
        finite = value == value and abs(value) != float("inf")
        return {"k": "float", "v": value if finite else repr(value)}
    if isinstance(value, str):
        return {"k": "str", "v": value}
    if isinstance(value, bytes):
        return {"k": "bytes", "v": None}
    if value is Ellipsis:
        return {"k": "ellipsis", "v": None}
    return {"k": type(value).__name__, "v": None}


def _convert(node, offsets):
    if isinstance(node, list):
        return [_convert(each, offsets) for each in node]
    if not isinstance(node, ast.AST):
        return node
    result = {"t": type(node).__name__}
    if isinstance(node, ast.Constant):
        result.update(_constant(node.value))
    else:
        for name in node._fields:
            value = getattr(node, name, None)
            if isinstance(value, ast.expr_context):
                continue                  # Load / Store / Del: not needed
            if isinstance(value, (ast.operator, ast.unaryop, ast.boolop)):
                result[name] = type(value).__name__
            elif name == "ops":           # the operators of a comparison
                result[name] = [type(each).__name__ for each in value]
            else:
                result[name] = _convert(value, offsets)
    line = getattr(node, "lineno", None)
    if line is not None:
        result["s"] = offsets.at(line, node.col_offset)
        result["e"] = offsets.at(node.end_lineno, node.end_col_offset)
        if isinstance(node, (ast.stmt, ast.excepthandler, ast.match_case)):
            result["line"] = line
            result["endLine"] = node.end_lineno
            result["col"] = node.col_offset
        elif isinstance(node, ast.expr) and node.end_lineno != line:
            # an expression over several lines: the same on one line, for
            # the places that can only hold a line
            try:
                result["u"] = ast.unparse(node)
            except Exception:
                pass
    return result


def _comments(source, offsets):
    found = []
    try:
        tokens = tokenize.generate_tokens(io.StringIO(source).readline)
        for token in tokens:
            if token.type != tokenize.COMMENT:
                continue
            line, column = token.start
            text = token.string[1:]
            if text.startswith(" "):
                text = text[1:]
            found.append({
                "line": line,
                "s": offsets.at_chars(line, column),
                "e": offsets.at_chars(token.end[0], token.end[1]),
                "text": text.rstrip(),
                # a line of its own, or after some code?
                "own": not token.line[:column].strip(),
            })
    except (tokenize.TokenError, IndentationError, SyntaxError):
        pass
    return found


def parse(source, filename="<text>"):
    """Parse the source; answer the JSON described at the top."""
    offsets = _Offsets(source)
    try:
        tree = ast.parse(source, filename=filename)
    except SyntaxError as error:
        line = error.lineno or 1
        column = error.offset or 1
        return json.dumps({"ok": False, "error": {
            "message": f"{type(error).__name__}: {error.msg}",
            "line": line,
            "column": column,
            "endLine": error.end_lineno or line,
            "endColumn": error.end_offset or 0,
        }})
    except (ValueError, RecursionError, MemoryError) as error:
        return json.dumps({"ok": False, "error": {
            "message": f"{type(error).__name__}: {error}",
            "line": 1, "column": 1, "endLine": 1, "endColumn": 0,
        }})
    return json.dumps({
        "ok": True,
        "tree": _convert(tree, offsets),
        "comments": _comments(source, offsets),
    })


# what crosses ##############################################################
#
# Python's variables and Snap!'s are two sets (docs/python/DECISIONS.md,
# D15). Code that stays Python - in a "python" block - is handed what it
# uses of Snap!'s, by name, and what it assigns is read back. To write
# those blocks parse.js has to know what a piece of code does with the
# names that are not its own; the same goes for the runtime (_snaprt.py),
# which has to know which of the names it was handed the code assigns.
#
# The scopes are worked out by CPython's own symtable module:
#
#   reads     names the code looks up when it runs: at its own level, in
#             its lambdas and comprehensions
#   later     names that only the bodies of its functions and classes look
#             up - when they are called, not now
#   writes    names it binds at its own level: =, for, with ... as, import,
#             def, class, :=, del
#   my_reads / my_writes
#             the same for my.<name> (not inside functions and classes)

_IMMEDIATE = ("lambda", "listcomp", "setcomp", "dictcomp", "genexpr")
_cache = {}


class _Details(ast.NodeVisitor):
    """What symtable does not tell: the my.<name> a piece of code uses, and
    the names its comprehensions bind with := (which land in the scope
    around them)."""

    def __init__(self):
        self.reads = []
        self.writes = []
        self.walrus = []
        self.functions = 0
        self.lambdas = 0

    def _function(self, node):
        self.functions += 1
        self.generic_visit(node)
        self.functions -= 1

    visit_FunctionDef = visit_AsyncFunctionDef = _function

    def visit_Lambda(self, node):
        self.lambdas += 1
        self.generic_visit(node)
        self.lambdas -= 1

    @staticmethod
    def _add(name, names):
        if name not in names:
            names.append(name)

    @staticmethod
    def _is_mine(node):
        return (isinstance(node, ast.Attribute)
                and isinstance(node.value, ast.Name) and node.value.id == "my")

    def visit_Attribute(self, node):
        if self._is_mine(node) and not self.functions:
            if isinstance(node.ctx, ast.Load):
                self._add(node.attr, self.reads)
            else:
                self._add(node.attr, self.writes)
        self.generic_visit(node)

    def visit_AugAssign(self, node):
        if self._is_mine(node.target) and not self.functions:
            self._add(node.target.attr, self.reads)     # my.x += 1 reads it
        self.generic_visit(node)

    def visit_NamedExpr(self, node):
        if not self.functions and not self.lambdas:
            self._add(node.target.id, self.walrus)
        self.generic_visit(node)


def _is_later(table, parent):
    """Is the scope one whose code runs when it is called - the body of a
    function - rather than right away (a lambda handed to sorted(), a
    comprehension, the body of a class)? A def is a name in the scope
    around it, a lambda and a generator expression are not."""
    kind = str(table.get_type())
    name = table.get_name()
    if kind == "class":
        return False
    if kind != "function":
        return True                  # annotations, type parameters: lazy
    if name not in _IMMEDIATE:
        return True
    try:
        return parent.lookup(name).is_namespace()
    except KeyError:
        return False


def _is_comprehension_variable(symbol):
    # (comprehensions are compiled into the scope around them: their loop
    # variables show up there, marked - and are nobody else's business)
    test = getattr(symbol, "is_comp_iter", None)
    return bool(test and test())


def crossing(code, mode="exec"):
    """Answer {"reads", "later", "writes", "my_reads", "my_writes"} for a
    piece of code (mode "exec": statements, "eval": an expression) - or
    None if it is not code that can stand alone."""
    key = (mode, code)
    if key in _cache:
        return _cache[key]
    source = code if mode == "exec" else code.strip()
    top = tree = None
    for text in ((source,) if mode == "exec" else (source, f"({source})")):
        try:
            top = symtable.symtable(text, "<python>", mode)
            tree = ast.parse(text, "<python>", mode)
            break
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            top = None
    if top is None:
        result = None
    else:
        reads, later, writes = [], [], []

        def add(name, names):
            if name not in names:
                names.append(name)

        for symbol in top.get_symbols():
            if _is_comprehension_variable(symbol):
                continue
            name = symbol.get_name()
            if symbol.is_referenced():
                add(name, reads)
            if symbol.is_assigned() or symbol.is_imported():
                add(name, writes)

        def visit(table, parent, is_later):
            is_later = is_later or _is_later(table, parent)
            for symbol in table.get_symbols():
                if symbol.is_global() and symbol.is_referenced():
                    add(symbol.get_name(), later if is_later else reads)
            for child in table.get_children():
                visit(child, table, is_later)

        for child in top.get_children():
            visit(child, top, False)
        details = _Details()
        details.visit(tree)
        for name in details.walrus:
            add(name, writes)
        mine = "my" not in writes
        result = {
            "reads": reads,
            "later": [name for name in later if name not in reads],
            "writes": writes,
            "my_reads": details.reads if mine else [],
            "my_writes": details.writes if mine else [],
        }
    if len(_cache) > 2000:
        _cache.clear()
    _cache[key] = result
    return result


def crossing_json(code, mode="exec"):
    return json.dumps(crossing(code, mode))


def assigned_names(code):
    """The names a piece of code binds at its own level (a set; empty if
    the code does not compile - the error is then reported by running it)."""
    found = crossing(code, "exec")
    return set(found["writes"]) if found else set()


def given_names():
    """The names Python code finds without anybody assigning to them: the
    builtins and what the snap module provides (JSON)."""
    names = set(dir(builtins))
    try:
        import snap
        names.update(snap.__all__)
    except Exception:
        pass
    return json.dumps(sorted(names))
