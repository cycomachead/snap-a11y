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
import io
import json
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
