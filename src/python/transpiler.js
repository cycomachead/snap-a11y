/*

    src/python/transpiler.js

    Bidirectional Snap! <-> Python 3 transpiler:
      - Zero-latency Python 3 lexer & indentation-aware recursive-descent AST parser
      - Python 3 AST -> Snap! XML (<blocks> custom definitions + <scriptsonly> scripts)
      - Snap! live BlockMorphs / XML -> idiomatic PEP-8 Python 3 + line<->block sourceMap
      - Full support for events (@snap.when_*), custom functions (def), lambdas (rings),
        list comprehensions (map/keep), turtle & Snap! primitives, and special Python
        extension blocks for OOP classes, custom decorators, imports, print, and raw Python.

    Dual-environment module: attaches `window.SnapPythonTranspiler` in browsers
    and exports via `module.exports` in CommonJS / Node.js.

*/

/*global modules, window, module, XML_Element, BlockMorph, ReporterBlockMorph,
CommandBlockMorph, HatBlockMorph, RingMorph, MultiArgMorph, CSlotMorph,
ColorSlotMorph, BooleanSlotMorph, CustomCommandBlockMorph,
CustomReporterBlockMorph, CommentMorph*/

/*jshint esversion: 11*/

if (typeof modules !== 'undefined') {
    modules['python/transpiler'] = '2026-December-18';
}

(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.SnapPythonTranspiler = api;
    }
}(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // =========================================================================
    // 0. Helpers & Constants
    // =========================================================================

    const PYTHON_KEYWORDS = new Set([
        'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await',
        'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
        'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is',
        'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
        'while', 'with', 'yield'
    ]);

    const PYTHON_HELPER_SPECS = {
        CLASS: 'python class %s ( %s ) %br %code',
        DECORATED: 'python decorated %code %br %code',
        IMPORT: 'python import %s',
        PRINT: 'python print %mult%s',
        EXEC: 'python exec %br %code',
        EVAL: 'python eval %code',
        CALL: 'call python %s with %mult%s'
    };

    const PYTHON_HELPER_SPEC_SET = new Set(Object.values(PYTHON_HELPER_SPECS));

    // Built-in XML definitions matching libraries/python_module.xml so synced
    // projects automatically carry the definitions they reference.
    const PYTHON_MODULE_BLOCKS_XML =
        '<blocks app="Snap! 12.3.6, https://snap.berkeley.edu" version="2">' +
        '<block-definition s="python class %&apos;name&apos; ( %&apos;bases&apos; ) $nl %&apos;body&apos;" type="command" category="other">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%s">MyClass</input><input type="%s"></input><input type="%code">def __init__(self, value):&#xD;    self.value = value</input></inputs>' +
        '<script><block s="doApplyExtension"><l>py_class(name, bases, body)</l><list><block var="name"/><block var="bases"/><block var="body"/></list></block></script>' +
        '</block-definition>' +
        '<block-definition s="python decorated %&apos;decorators&apos; $nl %&apos;body&apos;" type="command" category="other">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%code">@my_decorator</input><input type="%code">def fn(x):&#xD;    return x</input></inputs>' +
        '<script><block s="doApplyExtension"><l>py_decorated(decorators, body)</l><list><block var="decorators"/><block var="body"/></list></block></script>' +
        '</block-definition>' +
        '<block-definition s="python import %&apos;stmt&apos;" type="command" category="other">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%s">import math</input></inputs>' +
        '<script><block s="doApplyExtension"><l>py_exec(code)</l><list><block var="stmt"/></list></block></script>' +
        '</block-definition>' +
        '<block-definition s="python print %&apos;items&apos;" type="command" category="other">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%mult%s" initial="1">Hello, Python!</input></inputs>' +
        '<script><block s="doApplyExtension"><l>py_print(items)</l><list><block var="items"/></list></block></script>' +
        '</block-definition>' +
        '<block-definition s="python exec $nl %&apos;code&apos;" type="command" category="other">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%code">x = 42</input></inputs>' +
        '<script><block s="doApplyExtension"><l>py_exec(code)</l><list><block var="code"/></list></block></script>' +
        '</block-definition>' +
        '<block-definition s="python eval %&apos;expr&apos;" type="reporter" category="operators">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%code">[n ** 2 for n in range(5)]</input></inputs>' +
        '<script><block s="doReport"><block s="reportApplyExtension"><l>py_eval(expr)</l><list><block var="expr"/></list></block></block></script>' +
        '</block-definition>' +
        '<block-definition s="call python %&apos;fn&apos; with %&apos;args&apos;" type="reporter" category="operators">' +
        '<header></header><code></code><translations></translations>' +
        '<inputs><input type="%s">math.sqrt</input><input type="%mult%s" initial="1">16</input></inputs>' +
        '<script><block s="doReport"><block s="reportApplyExtension"><l>py_call(fn, args)</l><list><block var="fn"/><block var="args"/></list></block></block></script>' +
        '</block-definition>' +
        '</blocks>';

    function xmlEscape(str, preserveCR) {
        const s = String(str ?? '');
        let out = s
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
        if (preserveCR) {
            out = out.replace(/\r\n|\n|\r/g, '&#xD;');
        }
        return out;
    }

    function xmlUnescape(str) {
        return String(str ?? '')
            .replace(/&#xD;/gi, '\n')
            .replace(/&#13;/g, '\n')
            .replace(/&#xA;/gi, '\n')
            .replace(/&#10;/g, '\n')
            .replace(/&apos;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/&gt;/g, '>')
            .replace(/&lt;/g, '<')
            .replace(/&amp;/g, '&');
    }

    function pyStringLiteral(str) {
        const s = String(str ?? '');
        let out = '"';
        for (let i = 0; i < s.length; i += 1) {
            const ch = s[i];
            if (ch === '\\') {
                out += '\\\\';
            } else if (ch === '"') {
                out += '\\"';
            } else if (ch === '\n') {
                out += '\\n';
            } else if (ch === '\r') {
                out += '\\r';
            } else if (ch === '\t') {
                out += '\\t';
            } else {
                out += ch;
            }
        }
        out += '"';
        return out;
    }

    function sanitizeIdentifier(name, fallback) {
        let s = String(name || '').trim();
        if (!s) {
            return fallback || '_var';
        }
        s = s.replace(/[^A-Za-z0-9_]/g, '_');
        if (/^[0-9]/.test(s)) {
            s = '_' + s;
        }
        if (PYTHON_KEYWORDS.has(s)) {
            s = s + '_';
        }
        return s || (fallback || '_var');
    }

    function dedentBlock(text) {
        const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
        while (lines.length && !lines[0].trim()) {
            lines.shift();
        }
        while (lines.length && !lines[lines.length - 1].trim()) {
            lines.pop();
        }
        let minIndent = Infinity;
        lines.forEach(line => {
            if (!line.trim()) {
                return;
            }
            const m = line.match(/^[ \t]*/);
            minIndent = Math.min(minIndent, m ? m[0].length : 0);
        });
        if (!isFinite(minIndent) || minIndent <= 0) {
            return lines.join('\n');
        }
        return lines.map(l => (l.trim() ? l.slice(minIndent) : '')).join('\n');
    }

    function indentLines(text, spaces) {
        const pad = ' '.repeat(spaces);
        return String(text || '')
            .replace(/\r\n|\r/g, '\n')
            .split('\n')
            .map(l => (l.trim() ? pad + l : ''))
            .join('\n');
    }

    // =========================================================================
    // 1. Python 3 Lexer (Indentation-Aware)
    // =========================================================================

    class PySyntaxError extends Error {
        constructor(message, line, col) {
            super(message + ' (line ' + line + ', column ' + col + ')');
            this.name = 'SyntaxError';
            this.pyMessage = message;
            this.line = line || 1;
            this.column = col || 1;
        }
    }

    function tokenizePython(source) {
        const src = String(source || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const tokens = [];
        const indentStack = [0];
        let pos = 0;
        let line = 1;
        let lineStart = 0;
        let parenDepth = 0;
        let atLineStart = true;

        function col() {
            return pos - lineStart + 1;
        }

        function push(type, value, startOffset, endOffset, tokLine, tokCol, extra) {
            tokens.push(Object.assign({
                type,
                value,
                start: startOffset,
                end: endOffset,
                line: tokLine,
                col: tokCol
            }, extra || {}));
        }

        while (pos < src.length) {
            // Handle indentation at logical line start
            if (atLineStart && parenDepth === 0) {
                let indent = 0;
                const indentStart = pos;
                while (pos < src.length && (src[pos] === ' ' || src[pos] === '\t')) {
                    indent += (src[pos] === '\t') ? (4 - (indent % 4)) : 1;
                    pos += 1;
                }
                // Blank line or comment-only line
                if (pos >= src.length || src[pos] === '\n') {
                    if (pos < src.length && src[pos] === '\n') {
                        pos += 1;
                        line += 1;
                        lineStart = pos;
                    }
                    continue;
                }
                if (src[pos] === '#') {
                    const commentStart = pos;
                    const cLine = line;
                    const cCol = col();
                    while (pos < src.length && src[pos] !== '\n') {
                        pos += 1;
                    }
                    const commentText = src.slice(commentStart, pos);
                    if (/^#\s*---\s*script\b/i.test(commentText.trim()) &&
                            indent === 0) {
                        // Top-level script separator marker
                        while (indentStack.length > 1) {
                            indentStack.pop();
                            push('DEDENT', '', commentStart, commentStart, cLine, 1);
                        }
                        push('SCRIPT_SEP', commentText, commentStart, pos, cLine, cCol);
                    }
                    if (pos < src.length && src[pos] === '\n') {
                        pos += 1;
                        line += 1;
                        lineStart = pos;
                    }
                    continue;
                }

                const topIndent = indentStack[indentStack.length - 1];
                if (indent > topIndent) {
                    indentStack.push(indent);
                    push('INDENT', '', indentStart, pos, line, 1);
                } else if (indent < topIndent) {
                    while (indentStack.length > 1 &&
                            indentStack[indentStack.length - 1] > indent) {
                        indentStack.pop();
                        push('DEDENT', '', indentStart, pos, line, 1);
                    }
                    if (indentStack[indentStack.length - 1] !== indent) {
                        throw new PySyntaxError(
                            'unindent does not match any outer indentation level',
                            line,
                            col()
                        );
                    }
                }
                atLineStart = false;
            }

            const ch = src[pos];

            // Whitespace
            if (ch === ' ' || ch === '\t') {
                pos += 1;
                continue;
            }

            // Explicit line continuation backslash
            if (ch === '\\' && src[pos + 1] === '\n') {
                pos += 2;
                line += 1;
                lineStart = pos;
                continue;
            }

            // Comment
            if (ch === '#') {
                while (pos < src.length && src[pos] !== '\n') {
                    pos += 1;
                }
                continue;
            }

            // Newline
            if (ch === '\n') {
                const nlPos = pos;
                const nlCol = col();
                pos += 1;
                if (parenDepth === 0 && !atLineStart) {
                    push('NEWLINE', '\n', nlPos, pos, line, nlCol);
                    atLineStart = true;
                }
                line += 1;
                lineStart = pos;
                continue;
            }

            // String literals (including prefixes r, f, b, u, rf, fr)
            if (ch === '"' || ch === "'" ||
                ((/[rRfFbBuU]/.test(ch)) &&
                    (src[pos + 1] === '"' || src[pos + 1] === "'" ||
                     (/[rRfFbBuU]/.test(src[pos + 1] || '') &&
                      (src[pos + 2] === '"' || src[pos + 2] === "'"))))) {
                const start = pos;
                const startLine = line;
                const startCol = col();
                let prefix = '';
                while (/[rRfFbBuU]/.test(src[pos] || '')) {
                    prefix += src[pos].toLowerCase();
                    pos += 1;
                }
                const quoteChar = src[pos];
                const isTriple = src.slice(pos, pos + 3) === quoteChar.repeat(3);
                const delim = isTriple ? quoteChar.repeat(3) : quoteChar;
                pos += delim.length;
                const isRaw = prefix.includes('r');
                const isFString = prefix.includes('f');
                let val = '';
                let closed = false;
                while (pos < src.length) {
                    if (src.slice(pos, pos + delim.length) === delim) {
                        pos += delim.length;
                        closed = true;
                        break;
                    }
                    const c = src[pos];
                    if (c === '\n') {
                        if (!isTriple) {
                            throw new PySyntaxError(
                                'unterminated string literal',
                                startLine,
                                startCol
                            );
                        }
                        val += '\n';
                        pos += 1;
                        line += 1;
                        lineStart = pos;
                        continue;
                    }
                    if (c === '\\') {
                        if (isRaw) {
                            val += '\\';
                            if (pos + 1 < src.length) {
                                val += src[pos + 1];
                                if (src[pos + 1] === '\n') {
                                    line += 1;
                                    lineStart = pos + 2;
                                }
                                pos += 2;
                            } else {
                                pos += 1;
                            }
                            continue;
                        }
                        pos += 1;
                        const esc = src[pos];
                        if (esc === 'n') { val += '\n'; pos += 1; }
                        else if (esc === 't') { val += '\t'; pos += 1; }
                        else if (esc === 'r') { val += '\r'; pos += 1; }
                        else if (esc === '\\') { val += '\\'; pos += 1; }
                        else if (esc === '"') { val += '"'; pos += 1; }
                        else if (esc === "'") { val += "'"; pos += 1; }
                        else if (esc === '\n') {
                            pos += 1;
                            line += 1;
                            lineStart = pos;
                        } else {
                            val += '\\' + (esc || '');
                            pos += 1;
                        }
                        continue;
                    }
                    val += c;
                    pos += 1;
                }
                if (!closed) {
                    throw new PySyntaxError(
                        'unterminated string literal',
                        startLine,
                        startCol
                    );
                }
                push(
                    isFString ? 'FSTRING' : 'STRING',
                    val,
                    start,
                    pos,
                    startLine,
                    startCol,
                    { rawText: src.slice(start, pos) }
                );
                continue;
            }

            // Numbers
            if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[pos + 1] || ''))) {
                const start = pos;
                const startCol = col();
                const rest = src.slice(pos);
                const m = rest.match(
                    /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)/
                );
                if (!m) {
                    throw new PySyntaxError('invalid numeric literal', line, startCol);
                }
                const raw = m[0];
                pos += raw.length;
                const cleaned = raw.replace(/_/g, '');
                let numVal;
                if (/^0[xX]/.test(cleaned)) {
                    numVal = parseInt(cleaned.slice(2), 16);
                } else if (/^0[bB]/.test(cleaned)) {
                    numVal = parseInt(cleaned.slice(2), 2);
                } else if (/^0[oO]/.test(cleaned)) {
                    numVal = parseInt(cleaned.slice(2), 8);
                } else {
                    numVal = Number(cleaned);
                }
                push('NUMBER', numVal, start, pos, line, startCol, { raw });
                continue;
            }

            // Identifiers & Keywords
            if (/[A-Za-z_]/.test(ch)) {
                const start = pos;
                const startCol = col();
                while (pos < src.length && /[A-Za-z0-9_]/.test(src[pos])) {
                    pos += 1;
                }
                const word = src.slice(start, pos);
                const type = PYTHON_KEYWORDS.has(word) ? 'KEYWORD' : 'NAME';
                push(type, word, start, pos, line, startCol);
                continue;
            }

            // Multi-char operators & delimiters
            const start = pos;
            const startCol = col();
            const three = src.slice(pos, pos + 3);
            const two = src.slice(pos, pos + 2);

            if (['**=', '//=', '<<=', '>>=', '...'].includes(three)) {
                pos += 3;
                push('OP', three, start, pos, line, startCol);
                continue;
            }
            if ([
                '**', '//', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=',
                '%=', '->', '<<', '>>', ':=', '&=', '|=', '^='
            ].includes(two)) {
                pos += 2;
                push('OP', two, start, pos, line, startCol);
                continue;
            }
            if ('()[]{},:.;@+-*/%<>=&|^~'.includes(ch)) {
                if ('([{'.includes(ch)) {
                    parenDepth += 1;
                } else if (')]}'.includes(ch)) {
                    parenDepth = Math.max(0, parenDepth - 1);
                }
                pos += 1;
                push('OP', ch, start, pos, line, startCol);
                continue;
            }

            throw new PySyntaxError(
                "invalid character '" + ch + "'",
                line,
                startCol
            );
        }

        if (parenDepth > 0) {
            throw new PySyntaxError('unclosed parenthesis or bracket', line, col());
        }

        if (!atLineStart) {
            push('NEWLINE', '\n', pos, pos, line, col());
        }
        while (indentStack.length > 1) {
            indentStack.pop();
            push('DEDENT', '', pos, pos, line, col());
        }
        push('EOF', '', pos, pos, line, col());
        return { tokens, source: src };
    }

    // =========================================================================
    // 2. Python 3 Recursive-Descent + Precedence AST Parser
    // =========================================================================

    function parsePython(source) {
        const { tokens, source: src } = tokenizePython(source);
        let idx = 0;

        function peek(offset = 0) {
            return tokens[Math.min(tokens.length - 1, idx + offset)];
        }

        function next() {
            const t = tokens[idx];
            if (idx < tokens.length - 1) {
                idx += 1;
            }
            return t;
        }

        function match(type, value) {
            const t = peek();
            if (t.type !== type) {
                return false;
            }
            if (value !== undefined && t.value !== value) {
                return false;
            }
            next();
            return true;
        }

        function expect(type, value, msg) {
            const t = peek();
            if (t.type !== type || (value !== undefined && t.value !== value)) {
                throw new PySyntaxError(
                    msg || ('expected ' + (value || type) + ", got '" + (t.value || t.type) + "'"),
                    t.line,
                    t.col
                );
            }
            return next();
        }

        function skipNewlines() {
            while (peek().type === 'NEWLINE') {
                next();
            }
        }

        function parseModule() {
            const body = [];
            while (peek().type !== 'EOF') {
                if (peek().type === 'NEWLINE') {
                    next();
                    continue;
                }
                if (peek().type === 'SCRIPT_SEP') {
                    const sep = next();
                    body.push({
                        type: 'ScriptSeparator',
                        line: sep.line,
                        start: sep.start,
                        end: sep.end
                    });
                    continue;
                }
                const stmts = parseStatement();
                if (Array.isArray(stmts)) {
                    body.push(...stmts);
                } else if (stmts) {
                    body.push(stmts);
                }
            }
            return { type: 'Module', body, source: src };
        }

        function parseSuite() {
            if (match('NEWLINE')) {
                expect('INDENT', undefined, 'expected an indented block');
                const stmts = [];
                while (peek().type !== 'DEDENT' && peek().type !== 'EOF') {
                    if (peek().type === 'NEWLINE' || peek().type === 'SCRIPT_SEP') {
                        next();
                        continue;
                    }
                    const s = parseStatement();
                    if (Array.isArray(s)) {
                        stmts.push(...s);
                    } else if (s) {
                        stmts.push(s);
                    }
                }
                expect('DEDENT', undefined, 'expected end of indented block');
                return stmts;
            }
            // Single-line suite: `if cond: x = 1`
            const inline = parseSimpleLine();
            return Array.isArray(inline) ? inline : [inline];
        }

        function parseStatement() {
            const t = peek();
            if (t.type === 'OP' && t.value === '@') {
                return parseDecorated();
            }
            if (t.type === 'KEYWORD') {
                switch (t.value) {
                    case 'def': return parseFunctionDef([]);
                    case 'async':
                        if (peek(1).type === 'KEYWORD' && peek(1).value === 'def') {
                            const startTok = next();
                            const fn = parseFunctionDef([]);
                            fn.isAsync = true;
                            fn.start = startTok.start;
                            return fn;
                        }
                        return parseCompoundFallback();
                    case 'class': return parseClassDef([]);
                    case 'if': return parseIf();
                    case 'for': return parseFor();
                    case 'while': return parseWhile();
                    case 'with': return parseWith();
                    case 'try': return parseTry();
                    default: break;
                }
            }
            return parseSimpleLine();
        }

        function parseDecorated() {
            const decorators = [];
            const firstAt = peek();
            while (peek().type === 'OP' && peek().value === '@') {
                const atTok = next();
                const expr = parseExpression();
                const endTok = expect('NEWLINE', undefined, 'expected newline after decorator');
                decorators.push({
                    expr,
                    raw: src.slice(atTok.start, endTok.start).trim(),
                    line: atTok.line,
                    start: atTok.start,
                    end: endTok.start
                });
                skipNewlines();
            }
            const t = peek();
            if (t.type === 'KEYWORD' && t.value === 'def') {
                const fn = parseFunctionDef(decorators);
                fn.firstStart = firstAt.start;
                return fn;
            }
            if (t.type === 'KEYWORD' && t.value === 'class') {
                const cls = parseClassDef(decorators);
                cls.firstStart = firstAt.start;
                return cls;
            }
            throw new PySyntaxError(
                'expected def or class after decorator',
                t.line,
                t.col
            );
        }

        function parseFunctionDef(decorators) {
            const defTok = expect('KEYWORD', 'def');
            const nameTok = expect('NAME', undefined, 'expected function name');
            expect('OP', '(');
            const params = [];
            const defaults = [];
            let hasComplexParams = false;
            while (!(peek().type === 'OP' && peek().value === ')') &&
                    peek().type !== 'EOF') {
                if (peek().type === 'OP' && (peek().value === '*' || peek().value === '**')) {
                    hasComplexParams = true;
                    next();
                    if (peek().type === 'NAME') {
                        params.push(next().value);
                    }
                } else {
                    const p = expect('NAME', undefined, 'expected parameter name');
                    params.push(p.value);
                    if (match('OP', ':')) {
                        // Type annotation
                        parseExpression();
                    }
                    if (match('OP', '=')) {
                        defaults.push({ name: p.value, value: parseExpression() });
                    }
                }
                if (!match('OP', ',')) {
                    break;
                }
            }
            expect('OP', ')');
            if (match('OP', '->')) {
                parseExpression(); // return type annotation
            }
            const colonTok = expect('OP', ':');
            const body = parseSuite();
            const endOffset = body.length ? body[body.length - 1].end : colonTok.end;
            return {
                type: 'FunctionDef',
                name: nameTok.value,
                params,
                defaults,
                hasComplexParams,
                decorators: decorators || [],
                body,
                line: defTok.line,
                start: defTok.start,
                end: endOffset
            };
        }

        function parseClassDef(decorators) {
            const clsTok = expect('KEYWORD', 'class');
            const nameTok = expect('NAME', undefined, 'expected class name');
            const bases = [];
            let basesRaw = '';
            if (match('OP', '(')) {
                const bStart = peek().start;
                let bEnd = bStart;
                while (!(peek().type === 'OP' && peek().value === ')') &&
                        peek().type !== 'EOF') {
                    if (peek().type === 'NAME' && peek(1).type === 'OP' && peek(1).value === '=') {
                        next();
                        next();
                        const kwVal = parseExpression();
                        bEnd = kwVal.end;
                    } else {
                        const b = parseExpression();
                        bases.push(b);
                        bEnd = b.end;
                    }
                    if (!match('OP', ',')) {
                        break;
                    }
                }
                const closeParen = expect('OP', ')');
                basesRaw = src.slice(bStart, Math.min(bEnd || closeParen.start, closeParen.start))
                    .replace(/,\s*$/, '')
                    .trim();
            }
            const colonTok = expect('OP', ':');
            const bodyStart = colonTok.end;
            const body = parseSuite();
            const endOffset = body.length ? body[body.length - 1].end : colonTok.end;
            return {
                type: 'ClassDef',
                name: nameTok.value,
                bases,
                basesRaw,
                decorators: decorators || [],
                body,
                bodyRaw: dedentBlock(src.slice(bodyStart, endOffset)),
                line: clsTok.line,
                start: clsTok.start,
                end: endOffset
            };
        }

        function parseIf() {
            const ifTok = expect('KEYWORD', 'if');
            const test = parseExpression();
            expect('OP', ':');
            const body = parseSuite();
            const elifs = [];
            let orelse = [];
            while (peek().type === 'KEYWORD' && peek().value === 'elif') {
                const elTok = next();
                const elTest = parseExpression();
                expect('OP', ':');
                const elBody = parseSuite();
                elifs.push({ test: elTest, body: elBody, line: elTok.line });
            }
            if (peek().type === 'KEYWORD' && peek().value === 'else') {
                next();
                expect('OP', ':');
                orelse = parseSuite();
            }
            const lastGroup = orelse.length ? orelse :
                (elifs.length ? elifs[elifs.length - 1].body : body);
            const endOffset = lastGroup.length ? lastGroup[lastGroup.length - 1].end : test.end;
            return {
                type: 'If',
                test,
                body,
                elifs,
                orelse,
                line: ifTok.line,
                start: ifTok.start,
                end: endOffset
            };
        }

        function parseFor() {
            const forTok = expect('KEYWORD', 'for');
            const target = parseTargetList();
            expect('KEYWORD', 'in');
            const iter = parseExpression();
            expect('OP', ':');
            const body = parseSuite();
            let orelse = [];
            if (peek().type === 'KEYWORD' && peek().value === 'else') {
                next();
                expect('OP', ':');
                orelse = parseSuite();
            }
            const last = orelse.length ? orelse : body;
            const endOffset = last.length ? last[last.length - 1].end : iter.end;
            return {
                type: 'For',
                target,
                iter,
                body,
                orelse,
                line: forTok.line,
                start: forTok.start,
                end: endOffset
            };
        }

        function parseWhile() {
            const wTok = expect('KEYWORD', 'while');
            const test = parseExpression();
            expect('OP', ':');
            const body = parseSuite();
            let orelse = [];
            if (peek().type === 'KEYWORD' && peek().value === 'else') {
                next();
                expect('OP', ':');
                orelse = parseSuite();
            }
            const last = orelse.length ? orelse : body;
            const endOffset = last.length ? last[last.length - 1].end : test.end;
            return {
                type: 'While',
                test,
                body,
                orelse,
                line: wTok.line,
                start: wTok.start,
                end: endOffset
            };
        }

        function parseWith() {
            const withTok = expect('KEYWORD', 'with');
            const contextExpr = parseExpression();
            let optionalVars = null;
            if (match('KEYWORD', 'as')) {
                optionalVars = parseTarget();
            }
            expect('OP', ':');
            const body = parseSuite();
            const endOffset = body.length ? body[body.length - 1].end : contextExpr.end;
            return {
                type: 'With',
                contextExpr,
                optionalVars,
                body,
                line: withTok.line,
                start: withTok.start,
                end: endOffset
            };
        }

        function parseTry() {
            const tryTok = expect('KEYWORD', 'try');
            expect('OP', ':');
            const body = parseSuite();
            let endOffset = body.length ? body[body.length - 1].end : tryTok.end;
            while (peek().type === 'KEYWORD' &&
                    ['except', 'else', 'finally'].includes(peek().value)) {
                const kw = next().value;
                if (kw === 'except') {
                    if (!(peek().type === 'OP' && peek().value === ':')) {
                        parseExpression();
                        if (match('KEYWORD', 'as')) {
                            expect('NAME');
                        }
                    }
                }
                expect('OP', ':');
                const sub = parseSuite();
                if (sub.length) {
                    endOffset = sub[sub.length - 1].end;
                }
            }
            return {
                type: 'RawCompound',
                kind: 'try',
                raw: dedentBlock(src.slice(tryTok.start, endOffset)),
                line: tryTok.line,
                start: tryTok.start,
                end: endOffset
            };
        }

        function parseCompoundFallback() {
            const startTok = next();
            while (!(peek().type === 'OP' && peek().value === ':') &&
                    peek().type !== 'EOF') {
                next();
            }
            expect('OP', ':');
            const sub = parseSuite();
            const endOffset = sub.length ? sub[sub.length - 1].end : startTok.end;
            return {
                type: 'RawCompound',
                kind: startTok.value,
                raw: dedentBlock(src.slice(startTok.start, endOffset)),
                line: startTok.line,
                start: startTok.start,
                end: endOffset
            };
        }

        function parseSimpleLine() {
            const stmts = [];
            while (peek().type !== 'NEWLINE' && peek().type !== 'EOF' &&
                    peek().type !== 'DEDENT') {
                stmts.push(parseSimpleStmt());
                if (!match('OP', ';')) {
                    break;
                }
            }
            if (peek().type === 'NEWLINE') {
                next();
            }
            return stmts.length === 1 ? stmts[0] : stmts;
        }

        function parseSimpleStmt() {
            const t = peek();
            if (t.type === 'KEYWORD') {
                if (t.value === 'return') {
                    const rTok = next();
                    let value = null;
                    if (peek().type !== 'NEWLINE' && peek().type !== 'EOF' &&
                            !(peek().type === 'OP' && peek().value === ';')) {
                        value = parseTupleOrExpr();
                    }
                    return {
                        type: 'Return',
                        value,
                        line: rTok.line,
                        start: rTok.start,
                        end: value ? value.end : rTok.end
                    };
                }
                if (t.value === 'pass' || t.value === 'break' || t.value === 'continue') {
                    const kTok = next();
                    return {
                        type: kTok.value[0].toUpperCase() + kTok.value.slice(1),
                        line: kTok.line,
                        start: kTok.start,
                        end: kTok.end
                    };
                }
                if (t.value === 'global' || t.value === 'nonlocal') {
                    const gTok = next();
                    const names = [expect('NAME').value];
                    let endPos = tokens[idx - 1].end;
                    while (match('OP', ',')) {
                        names.push(expect('NAME').value);
                        endPos = tokens[idx - 1].end;
                    }
                    return {
                        type: gTok.value === 'global' ? 'Global' : 'Nonlocal',
                        names,
                        line: gTok.line,
                        start: gTok.start,
                        end: endPos
                    };
                }
                if (t.value === 'import' || t.value === 'from') {
                    return parseImportStmt();
                }
                if (t.value === 'del') {
                    const dTok = next();
                    const target = parseExpression();
                    return {
                        type: 'Delete',
                        target,
                        line: dTok.line,
                        start: dTok.start,
                        end: target.end
                    };
                }
                if (t.value === 'raise' || t.value === 'assert') {
                    const startTok = next();
                    let endPos = startTok.end;
                    while (peek().type !== 'NEWLINE' && peek().type !== 'EOF' &&
                            !(peek().type === 'OP' && peek().value === ';')) {
                        endPos = next().end;
                    }
                    return {
                        type: 'RawStmt',
                        raw: src.slice(startTok.start, endPos).trim(),
                        line: startTok.line,
                        start: startTok.start,
                        end: endPos
                    };
                }
            }

            const expr = parseTupleOrExpr();
            const opTok = peek();
            if (opTok.type === 'OP' && opTok.value === '=') {
                const targets = [expr];
                let rhs = expr;
                while (match('OP', '=')) {
                    rhs = parseTupleOrExpr();
                    if (peek().type === 'OP' && peek().value === '=') {
                        targets.push(rhs);
                    }
                }
                return {
                    type: 'Assign',
                    targets,
                    value: rhs,
                    line: expr.line,
                    start: expr.start,
                    end: rhs.end
                };
            }
            if (opTok.type === 'OP' &&
                    ['+=', '-=', '*=', '/=', '%=', '**=', '//='].includes(opTok.value)) {
                const aug = next();
                const value = parseTupleOrExpr();
                return {
                    type: 'AugAssign',
                    target: expr,
                    op: aug.value.slice(0, -1),
                    value,
                    line: expr.line,
                    start: expr.start,
                    end: value.end
                };
            }
            // Annotated assignment `x: int = 5`
            if (opTok.type === 'OP' && opTok.value === ':' && expr.type === 'Name') {
                next();
                const ann = parseExpression();
                if (match('OP', '=')) {
                    const rhs = parseTupleOrExpr();
                    return {
                        type: 'Assign',
                        targets: [expr],
                        value: rhs,
                        line: expr.line,
                        start: expr.start,
                        end: rhs.end
                    };
                }
                return {
                    type: 'Pass',
                    line: expr.line,
                    start: expr.start,
                    end: ann.end
                };
            }
            return {
                type: 'ExprStmt',
                value: expr,
                line: expr.line,
                start: expr.start,
                end: expr.end
            };
        }

        function parseImportStmt() {
            const startTok = next(); // 'import' or 'from'
            let endPos = startTok.end;
            const modulesList = [];
            if (startTok.value === 'import') {
                while (true) {
                    let modName = expect('NAME').value;
                    endPos = tokens[idx - 1].end;
                    while (match('OP', '.')) {
                        modName += '.' + expect('NAME').value;
                        endPos = tokens[idx - 1].end;
                    }
                    let alias = null;
                    if (match('KEYWORD', 'as')) {
                        alias = expect('NAME').value;
                        endPos = tokens[idx - 1].end;
                    }
                    modulesList.push({ name: modName, alias });
                    if (!match('OP', ',')) {
                        break;
                    }
                }
            } else {
                // from X import Y
                while (peek().type !== 'NEWLINE' && peek().type !== 'EOF' &&
                        !(peek().type === 'OP' && peek().value === ';')) {
                    endPos = next().end;
                }
            }
            const raw = src.slice(startTok.start, endPos).trim();
            return {
                type: 'Import',
                kind: startTok.value,
                modules: modulesList,
                raw,
                line: startTok.line,
                start: startTok.start,
                end: endPos
            };
        }

        function parseTarget() {
            const t = expect('NAME', undefined, 'expected variable target');
            return {
                type: 'Name',
                id: t.value,
                line: t.line,
                start: t.start,
                end: t.end
            };
        }

        function parseTargetList() {
            const first = parseTarget();
            if (!(peek().type === 'OP' && peek().value === ',')) {
                return first;
            }
            const elts = [first];
            while (match('OP', ',')) {
                if (peek().type === 'KEYWORD' && peek().value === 'in') {
                    break;
                }
                elts.push(parseTarget());
            }
            return {
                type: 'Tuple',
                elts,
                line: first.line,
                start: first.start,
                end: elts[elts.length - 1].end
            };
        }

        // ---- Expressions ----

        function parseTupleOrExpr() {
            const first = parseExpression();
            if (!(peek().type === 'OP' && peek().value === ',')) {
                return first;
            }
            const elts = [first];
            let endPos = first.end;
            while (match('OP', ',')) {
                endPos = tokens[idx - 1].end;
                if (peek().type === 'NEWLINE' || peek().type === 'EOF' ||
                        (peek().type === 'OP' && [')', ']', '}', ';', '='].includes(peek().value))) {
                    break;
                }
                const e = parseExpression();
                elts.push(e);
                endPos = e.end;
            }
            return {
                type: 'Tuple',
                elts,
                line: first.line,
                start: first.start,
                end: endPos
            };
        }

        function parseExpression() {
            if (peek().type === 'KEYWORD' && peek().value === 'lambda') {
                return parseLambda();
            }
            const expr = parseOr();
            if (peek().type === 'KEYWORD' && peek().value === 'if') {
                next();
                const test = parseOr();
                expect('KEYWORD', 'else', 'expected else in conditional expression');
                const orelse = parseExpression();
                return {
                    type: 'IfExp',
                    test,
                    body: expr,
                    orelse,
                    line: expr.line,
                    start: expr.start,
                    end: orelse.end
                };
            }
            return expr;
        }

        function parseLambda() {
            const lTok = expect('KEYWORD', 'lambda');
            const params = [];
            while (!(peek().type === 'OP' && peek().value === ':') &&
                    peek().type !== 'EOF') {
                const p = expect('NAME', undefined, 'expected lambda parameter');
                params.push(p.value);
                if (match('OP', '=')) {
                    parseExpression();
                }
                if (!match('OP', ',')) {
                    break;
                }
            }
            expect('OP', ':', "expected ':' in lambda");
            const body = parseExpression();
            return {
                type: 'Lambda',
                params,
                body,
                line: lTok.line,
                start: lTok.start,
                end: body.end
            };
        }

        function parseOr() {
            let left = parseAnd();
            if (peek().type === 'KEYWORD' && peek().value === 'or') {
                const values = [left];
                while (match('KEYWORD', 'or')) {
                    values.push(parseAnd());
                }
                return {
                    type: 'BoolOp',
                    op: 'or',
                    values,
                    line: left.line,
                    start: left.start,
                    end: values[values.length - 1].end
                };
            }
            return left;
        }

        function parseAnd() {
            let left = parseNot();
            if (peek().type === 'KEYWORD' && peek().value === 'and') {
                const values = [left];
                while (match('KEYWORD', 'and')) {
                    values.push(parseNot());
                }
                return {
                    type: 'BoolOp',
                    op: 'and',
                    values,
                    line: left.line,
                    start: left.start,
                    end: values[values.length - 1].end
                };
            }
            return left;
        }

        function parseNot() {
            if (peek().type === 'KEYWORD' && peek().value === 'not') {
                const nTok = next();
                const operand = parseNot();
                return {
                    type: 'UnaryOp',
                    op: 'not',
                    operand,
                    line: nTok.line,
                    start: nTok.start,
                    end: operand.end
                };
            }
            return parseComparison();
        }

        function parseComparison() {
            const left = parseBitwiseOr();
            const ops = [];
            const comparators = [];
            while (true) {
                const t = peek();
                if (t.type === 'OP' &&
                        ['==', '!=', '<', '<=', '>', '>='].includes(t.value)) {
                    ops.push(next().value);
                    comparators.push(parseBitwiseOr());
                } else if (t.type === 'KEYWORD' && t.value === 'in') {
                    next();
                    ops.push('in');
                    comparators.push(parseBitwiseOr());
                } else if (t.type === 'KEYWORD' && t.value === 'not' &&
                        peek(1).type === 'KEYWORD' && peek(1).value === 'in') {
                    next();
                    next();
                    ops.push('not in');
                    comparators.push(parseBitwiseOr());
                } else if (t.type === 'KEYWORD' && t.value === 'is') {
                    next();
                    if (match('KEYWORD', 'not')) {
                        ops.push('is not');
                    } else {
                        ops.push('is');
                    }
                    comparators.push(parseBitwiseOr());
                } else {
                    break;
                }
            }
            if (!ops.length) {
                return left;
            }
            return {
                type: 'Compare',
                left,
                ops,
                comparators,
                line: left.line,
                start: left.start,
                end: comparators[comparators.length - 1].end
            };
        }

        function parseBitwiseOr() {
            let left = parseBitwiseXor();
            while (peek().type === 'OP' && peek().value === '|') {
                const op = next().value;
                const right = parseBitwiseXor();
                left = {
                    type: 'BinOp',
                    op,
                    left,
                    right,
                    line: left.line,
                    start: left.start,
                    end: right.end
                };
            }
            return left;
        }

        function parseBitwiseXor() {
            let left = parseBitwiseAnd();
            while (peek().type === 'OP' && peek().value === '^') {
                const op = next().value;
                const right = parseBitwiseAnd();
                left = {
                    type: 'BinOp',
                    op,
                    left,
                    right,
                    line: left.line,
                    start: left.start,
                    end: right.end
                };
            }
            return left;
        }

        function parseBitwiseAnd() {
            let left = parseShift();
            while (peek().type === 'OP' && peek().value === '&') {
                const op = next().value;
                const right = parseShift();
                left = {
                    type: 'BinOp',
                    op,
                    left,
                    right,
                    line: left.line,
                    start: left.start,
                    end: right.end
                };
            }
            return left;
        }

        function parseShift() {
            let left = parseAddSub();
            while (peek().type === 'OP' && (peek().value === '<<' || peek().value === '>>')) {
                const op = next().value;
                const right = parseAddSub();
                left = {
                    type: 'BinOp',
                    op,
                    left,
                    right,
                    line: left.line,
                    start: left.start,
                    end: right.end
                };
            }
            return left;
        }

        function parseAddSub() {
            let left = parseMulDiv();
            while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
                const op = next().value;
                const right = parseMulDiv();
                left = {
                    type: 'BinOp',
                    op,
                    left,
                    right,
                    line: left.line,
                    start: left.start,
                    end: right.end
                };
            }
            return left;
        }

        function parseMulDiv() {
            let left = parseUnary();
            while (peek().type === 'OP' &&
                    ['*', '/', '//', '%', '@'].includes(peek().value)) {
                const op = next().value;
                const right = parseUnary();
                left = {
                    type: 'BinOp',
                    op,
                    left,
                    right,
                    line: left.line,
                    start: left.start,
                    end: right.end
                };
            }
            return left;
        }

        function parseUnary() {
            const t = peek();
            if (t.type === 'OP' && (t.value === '-' || t.value === '+' || t.value === '~')) {
                const opTok = next();
                const operand = parseUnary();
                if (opTok.value === '-' && operand.type === 'Constant' &&
                        typeof operand.value === 'number') {
                    return {
                        type: 'Constant',
                        value: -operand.value,
                        line: opTok.line,
                        start: opTok.start,
                        end: operand.end
                    };
                }
                return {
                    type: 'UnaryOp',
                    op: opTok.value,
                    operand,
                    line: opTok.line,
                    start: opTok.start,
                    end: operand.end
                };
            }
            return parsePower();
        }

        function parsePower() {
            const base = parsePostfix();
            if (peek().type === 'OP' && peek().value === '**') {
                next();
                const exp = parseUnary();
                return {
                    type: 'BinOp',
                    op: '**',
                    left: base,
                    right: exp,
                    line: base.line,
                    start: base.start,
                    end: exp.end
                };
            }
            return base;
        }

        function parsePostfix() {
            let node = parseAtom();
            while (true) {
                if (match('OP', '.')) {
                    const attr = expect('NAME', undefined, 'expected attribute name');
                    node = {
                        type: 'Attribute',
                        value: node,
                        attr: attr.value,
                        line: node.line,
                        start: node.start,
                        end: attr.end
                    };
                } else if (match('OP', '(')) {
                    const args = [];
                    const keywords = [];
                    let hasStarArgs = false;
                    while (!(peek().type === 'OP' && peek().value === ')') &&
                            peek().type !== 'EOF') {
                        if (peek().type === 'OP' && (peek().value === '*' || peek().value === '**')) {
                            hasStarArgs = true;
                            next();
                            args.push(parseExpression());
                        } else if (peek().type === 'NAME' &&
                                peek(1).type === 'OP' && peek(1).value === '=') {
                            const kName = next().value;
                            next(); // '='
                            keywords.push({ arg: kName, value: parseExpression() });
                        } else {
                            const argExpr = parseExpression();
                            if (peek().type === 'KEYWORD' && peek().value === 'for') {
                                // Generator expression argument e.g. sum(x * x for x in nums)
                                const gen = parseComprehensionClauses(argExpr, argExpr.start);
                                args.push(gen);
                            } else {
                                args.push(argExpr);
                            }
                        }
                        if (!match('OP', ',')) {
                            break;
                        }
                    }
                    const closeParen = expect('OP', ')');
                    node = {
                        type: 'Call',
                        func: node,
                        args,
                        keywords,
                        hasStarArgs,
                        line: node.line,
                        start: node.start,
                        end: closeParen.end
                    };
                } else if (match('OP', '[')) {
                    let isSlice = false;
                    let lower = null;
                    let upper = null;
                    let step = null;
                    if (!(peek().type === 'OP' && peek().value === ':')) {
                        lower = parseTupleOrExpr();
                    }
                    if (match('OP', ':')) {
                        isSlice = true;
                        if (!(peek().type === 'OP' && (peek().value === ':' || peek().value === ']'))) {
                            upper = parseExpression();
                        }
                        if (match('OP', ':')) {
                            if (!(peek().type === 'OP' && peek().value === ']')) {
                                step = parseExpression();
                            }
                        }
                    }
                    const closeBracket = expect('OP', ']');
                    node = {
                        type: 'Subscript',
                        value: node,
                        slice: isSlice ? { type: 'Slice', lower, upper, step } : lower,
                        isSlice,
                        line: node.line,
                        start: node.start,
                        end: closeBracket.end
                    };
                } else {
                    break;
                }
            }
            return node;
        }

        function parseComprehensionClauses(elt, startPos) {
            const generators = [];
            while (peek().type === 'KEYWORD' && peek().value === 'for') {
                next();
                const target = parseTargetList();
                expect('KEYWORD', 'in');
                const iter = parseOr();
                const ifs = [];
                while (peek().type === 'KEYWORD' && peek().value === 'if') {
                    next();
                    ifs.push(parseOr());
                }
                generators.push({ target, iter, ifs });
            }
            return {
                type: 'ListComp',
                elt,
                generators,
                line: elt.line,
                start: startPos,
                end: peek().start
            };
        }

        function parseAtom() {
            const t = peek();
            if (t.type === 'NUMBER') {
                next();
                return { type: 'Constant', value: t.value, line: t.line, start: t.start, end: t.end };
            }
            if (t.type === 'STRING') {
                let val = next().value;
                let endPos = t.end;
                while (peek().type === 'STRING') {
                    const nxt = next();
                    val += nxt.value;
                    endPos = nxt.end;
                }
                return { type: 'Constant', value: val, line: t.line, start: t.start, end: endPos };
            }
            if (t.type === 'FSTRING') {
                next();
                return {
                    type: 'FString',
                    raw: t.rawText,
                    value: t.value,
                    line: t.line,
                    start: t.start,
                    end: t.end
                };
            }
            if (t.type === 'KEYWORD') {
                if (t.value === 'True') {
                    next();
                    return { type: 'Constant', value: true, line: t.line, start: t.start, end: t.end };
                }
                if (t.value === 'False') {
                    next();
                    return { type: 'Constant', value: false, line: t.line, start: t.start, end: t.end };
                }
                if (t.value === 'None') {
                    next();
                    return { type: 'Constant', value: null, line: t.line, start: t.start, end: t.end };
                }
            }
            if (t.type === 'NAME') {
                next();
                return { type: 'Name', id: t.value, line: t.line, start: t.start, end: t.end };
            }
            // Parenthesized expression or tuple or generator expression
            if (t.type === 'OP' && t.value === '(') {
                const open = next();
                if (match('OP', ')')) {
                    return {
                        type: 'Tuple',
                        elts: [],
                        line: open.line,
                        start: open.start,
                        end: tokens[idx - 1].end
                    };
                }
                const first = parseExpression();
                if (peek().type === 'KEYWORD' && peek().value === 'for') {
                    const comp = parseComprehensionClauses(first, open.start);
                    const close = expect('OP', ')');
                    comp.end = close.end;
                    return comp;
                }
                if (match('OP', ',')) {
                    const elts = [first];
                    while (!(peek().type === 'OP' && peek().value === ')') &&
                            peek().type !== 'EOF') {
                        elts.push(parseExpression());
                        if (!match('OP', ',')) {
                            break;
                        }
                    }
                    const close = expect('OP', ')');
                    return {
                        type: 'Tuple',
                        elts,
                        line: open.line,
                        start: open.start,
                        end: close.end
                    };
                }
                const close = expect('OP', ')');
                first.end = close.end;
                return first;
            }
            // List literal or List comprehension
            if (t.type === 'OP' && t.value === '[') {
                const open = next();
                if (match('OP', ']')) {
                    return {
                        type: 'List',
                        elts: [],
                        line: open.line,
                        start: open.start,
                        end: tokens[idx - 1].end
                    };
                }
                const first = parseExpression();
                if (peek().type === 'KEYWORD' && peek().value === 'for') {
                    const comp = parseComprehensionClauses(first, open.start);
                    const close = expect('OP', ']');
                    comp.end = close.end;
                    return comp;
                }
                const elts = [first];
                while (match('OP', ',')) {
                    if (peek().type === 'OP' && peek().value === ']') {
                        break;
                    }
                    elts.push(parseExpression());
                }
                const close = expect('OP', ']');
                return {
                    type: 'List',
                    elts,
                    line: open.line,
                    start: open.start,
                    end: close.end
                };
            }
            // Dict or Set literal / comprehension (preserved cleanly via RawExpr)
            if (t.type === 'OP' && t.value === '{') {
                const open = next();
                let depth = 1;
                while (depth > 0 && peek().type !== 'EOF') {
                    const tok = next();
                    if (tok.type === 'OP' && tok.value === '{') {
                        depth += 1;
                    } else if (tok.type === 'OP' && tok.value === '}') {
                        depth -= 1;
                    }
                }
                const endPos = tokens[idx - 1].end;
                return {
                    type: 'RawExpr',
                    raw: src.slice(open.start, endPos),
                    line: open.line,
                    start: open.start,
                    end: endPos
                };
            }

            throw new PySyntaxError(
                "unexpected token '" + (t.value || t.type) + "'",
                t.line,
                t.col
            );
        }

        return parseModule();
    }

    // =========================================================================
    // 3. Python AST -> Snap! XML (<blocks> + <scriptsonly>)
    // =========================================================================

    function dottedName(node) {
        if (!node) {
            return '';
        }
        if (node.type === 'Name') {
            return node.id;
        }
        if (node.type === 'Attribute') {
            const left = dottedName(node.value);
            return left ? (left + '.' + node.attr) : '';
        }
        return '';
    }

    function statementContainsReturnValue(stmts) {
        for (const s of (stmts || [])) {
            if (!s) {
                continue;
            }
            if (s.type === 'Return' && s.value !== null) {
                return true;
            }
            if (['If', 'For', 'While', 'With'].includes(s.type)) {
                if (statementContainsReturnValue(s.body) ||
                        statementContainsReturnValue(s.orelse)) {
                    return true;
                }
                if (s.elifs && s.elifs.some(e => statementContainsReturnValue(e.body))) {
                    return true;
                }
            }
        }
        return false;
    }

    function isAutoImport(stmt) {
        if (!stmt || stmt.type !== 'Import') {
            return false;
        }
        const trimmed = stmt.raw.trim();
        return [
            'import snap',
            'import turtle',
            'import math',
            'import random',
            'import time',
            'from functools import reduce'
        ].includes(trimmed);
    }

    // Simplify `expr + 1 - 1` or `expr - 1 + 1` for 0-based <-> 1-based indexing
    function addOneIndexAST(expr) {
        if (!expr) {
            return { type: 'Constant', value: 1 };
        }
        if (expr.type === 'Constant' && typeof expr.value === 'number') {
            return { type: 'Constant', value: expr.value + 1 };
        }
        if (expr.type === 'BinOp' && expr.op === '-' &&
                expr.right.type === 'Constant' && expr.right.value === 1) {
            return expr.left;
        }
        return {
            type: 'BinOp',
            op: '+',
            left: expr,
            right: { type: 'Constant', value: 1 }
        };
    }

    function minusOneBoundAST(expr) {
        if (!expr) {
            return { type: 'Constant', value: 0 };
        }
        if (expr.type === 'Constant' && typeof expr.value === 'number') {
            return { type: 'Constant', value: expr.value - 1 };
        }
        if (expr.type === 'BinOp' && expr.op === '+' &&
                expr.right.type === 'Constant' && expr.right.value === 1) {
            return expr.left;
        }
        return {
            type: 'BinOp',
            op: '-',
            left: expr,
            right: { type: 'Constant', value: 1 }
        };
    }

    function negateConditionAST(expr) {
        if (!expr) {
            return { type: 'Constant', value: true };
        }
        if (expr.type === 'UnaryOp' && expr.op === 'not') {
            return expr.operand;
        }
        return {
            type: 'UnaryOp',
            op: 'not',
            operand: expr
        };
    }

    function pythonToSnapXML(pythonCode, options) {
        const opts = options || {};
        const knownVars = new Set(opts.knownVars || []);
        const existingCustomSpecs = new Map(); // funcName -> { semanticSpec, type, category, arity }
        if (Array.isArray(opts.customBlocks)) {
            opts.customBlocks.forEach(cb => {
                if (cb && cb.fnName && cb.semanticSpec) {
                    existingCustomSpecs.set(cb.fnName, cb);
                }
            });
        }

        const ast = parsePython(pythonCode);
        const src = ast.source;
        const customDefsXML = [];
        const declaredGlobals = new Set();
        let needsPythonModule = false;

        function markPythonModule() {
            needsPythonModule = true;
        }

        function classifySnapDecorator(dec) {
            const expr = dec.expr;
            const name = dottedName(expr.type === 'Call' ? expr.func : expr);
            const args = expr.type === 'Call' ? expr.args : [];
            const keywords = expr.type === 'Call' ? expr.keywords : [];

            if (name === 'snap.when_flag_clicked' || name === 'when_flag_clicked') {
                return { kind: 'hat', selector: 'receiveGo', args: [] };
            }
            if (name === 'snap.when_clicked' || name === 'when_clicked') {
                return { kind: 'hat', selector: 'receiveInteraction', option: 'clicked' };
            }
            if (name === 'snap.when_interaction' || name === 'when_interaction') {
                const opt = (args[0] && args[0].type === 'Constant') ?
                    String(args[0].value) : 'clicked';
                return { kind: 'hat', selector: 'receiveInteraction', option: opt };
            }
            if (name === 'snap.when_key_pressed' || name === 'when_key_pressed') {
                const key = (args[0] && args[0].type === 'Constant') ?
                    String(args[0].value) : 'space';
                return { kind: 'hat', selector: 'receiveKey', option: key };
            }
            if (name === 'snap.when_message' || name === 'when_message') {
                const msg = (args[0] && args[0].type === 'Constant') ?
                    String(args[0].value) : 'go';
                return { kind: 'hat', selector: 'receiveMessage', message: msg };
            }
            if (name === 'snap.when_cloned' || name === 'when_cloned') {
                return { kind: 'hat', selector: 'receiveOnClone', args: [] };
            }
            if (name === 'snap.when_condition' || name === 'when_condition') {
                let condExpr = args[0] || { type: 'Constant', value: true };
                if (condExpr.type === 'Lambda' && condExpr.params.length === 0) {
                    condExpr = condExpr.body;
                }
                return { kind: 'hat', selector: 'receiveCondition', condExpr };
            }
            if (name === 'snap.block' || name === 'block') {
                const meta = { kind: 'blockMeta', category: 'operators', blockType: null };
                keywords.forEach(kw => {
                    if (kw.arg === 'category' && kw.value.type === 'Constant') {
                        meta.category = String(kw.value.value);
                    }
                    if ((kw.arg === 'kind' || kw.arg === 'type') &&
                            kw.value.type === 'Constant') {
                        meta.blockType = String(kw.value.value);
                    }
                });
                return meta;
            }
            return null;
        }

        // Pre-pass: register top-level user `def` custom blocks so recursive &
        // forward calls resolve to `<custom-block>` accurately!
        ast.body.forEach(stmt => {
            if (stmt.type === 'Global') {
                stmt.names.forEach(n => declaredGlobals.add(n));
                return;
            }
            if (stmt.type !== 'FunctionDef') {
                return;
            }
            if (stmt.hasComplexParams) {
                return;
            }
            let isHat = false;
            let hasCustomDecorator = false;
            let blockMeta = null;
            stmt.decorators.forEach(d => {
                const info = classifySnapDecorator(d);
                if (!info) {
                    hasCustomDecorator = true;
                } else if (info.kind === 'hat') {
                    isHat = true;
                } else if (info.kind === 'blockMeta') {
                    blockMeta = info;
                }
            });
            if (isHat || hasCustomDecorator) {
                return;
            }
            const hasRet = statementContainsReturnValue(stmt.body);
            const blockType = (blockMeta && blockMeta.blockType) ||
                (hasRet ? 'reporter' : 'command');
            const validCats = new Set([
                'motion', 'looks', 'sound', 'pen', 'control',
                'sensing', 'operators', 'variables', 'lists', 'other'
            ]);
            const rawCat = blockMeta && blockMeta.category ?
                blockMeta.category.toLowerCase() : (hasRet ? 'operators' : 'other');
            const category = validCats.has(rawCat) ? rawCat : 'other';
            const defSpecParts = [stmt.name];
            const semSpecParts = [stmt.name];
            stmt.params.forEach(p => {
                defSpecParts.push("%'" + p + "'");
                semSpecParts.push('%s');
            });
            existingCustomSpecs.set(stmt.name, {
                fnName: stmt.name,
                defSpec: defSpecParts.join(' '),
                semanticSpec: semSpecParts.join(' '),
                type: blockType,
                category,
                params: stmt.params
            });
        });

        // Emit XML for expressions
        function emitValueOrExpr(expr, scopeVars, optionsExpr) {
            const asLiteralSlot = Boolean(optionsExpr && optionsExpr.literalSlot);
            if (!expr) {
                return '<l></l>';
            }
            if (expr.type === 'Constant') {
                if (typeof expr.value === 'boolean') {
                    if (asLiteralSlot) {
                        return '<l><bool>' + (expr.value ? 'true' : 'false') + '</bool></l>';
                    }
                    return '<block s="reportBoolean"><l><bool>' +
                        (expr.value ? 'true' : 'false') + '</bool></l></block>';
                }
                if (expr.value === null) {
                    return '<l></l>';
                }
                return '<l>' + xmlEscape(String(expr.value), true) + '</l>';
            }
            return emitExprBlock(expr, scopeVars);
        }

        function emitOptionSlot(optionName) {
            return '<l><option>' + xmlEscape(optionName) + '</option></l>';
        }

        function emitRing(bodyExpr, paramNames, isPredicate, scopeVars) {
            const selector = isPredicate ? 'reifyPredicate' : 'reifyReporter';
            const innerScope = new Set(scopeVars);
            (paramNames || []).forEach(p => innerScope.add(p));
            const paramsXML = '<list>' +
                (paramNames || []).map(p => '<l>' + xmlEscape(p) + '</l>').join('') +
                '</list>';
            const bodyXML = (bodyExpr && bodyExpr.type === 'Constant') ?
                emitConstAsReporter(bodyExpr) : emitExprBlock(bodyExpr, innerScope);
            return '<block s="' + selector + '">' +
                '<autolambda>' + bodyXML + '</autolambda>' +
                paramsXML +
                '</block>';
        }

        function emitConstAsReporter(cNode) {
            if (typeof cNode.value === 'boolean') {
                return '<block s="reportBoolean"><l><bool>' +
                    (cNode.value ? 'true' : 'false') + '</bool></l></block>';
            }
            // Identity join for constant literal inside ring autolambda
            return '<block s="reportJoinWords"><list><l>' +
                xmlEscape(cNode.value === null ? '' : String(cNode.value), true) +
                '</l></list></block>';
        }

        function emitExprBlock(expr, scopeVars) {
            if (!expr) {
                return '<l></l>';
            }

            switch (expr.type) {
                case 'Constant': {
                    if (typeof expr.value === 'boolean') {
                        return '<block s="reportBoolean"><l><bool>' +
                            (expr.value ? 'true' : 'false') + '</bool></l></block>';
                    }
                    if (expr.value === null) {
                        return '<l></l>';
                    }
                    return '<l>' + xmlEscape(String(expr.value), true) + '</l>';
                }

                case 'Name': {
                    return '<block var="' + xmlEscape(expr.id) + '"/>';
                }

                case 'Lambda': {
                    return emitRing(expr.body, expr.params, false, scopeVars);
                }

                case 'List':
                case 'Tuple': {
                    const items = expr.elts.map(e => emitValueOrExpr(e, scopeVars)).join('');
                    return '<block s="reportNewList"><list>' + items + '</list></block>';
                }

                case 'ListComp': {
                    if (expr.generators.length === 1 &&
                            expr.generators[0].target.type === 'Name') {
                        const gen = expr.generators[0];
                        const varName = gen.target.id;
                        let seqXML = emitValueOrExpr(gen.iter, scopeVars);
                        if (gen.ifs.length > 0) {
                            const combinedCond = gen.ifs.length === 1 ? gen.ifs[0] : {
                                type: 'BoolOp',
                                op: 'and',
                                values: gen.ifs
                            };
                            const predRing = emitRing(combinedCond, [varName], true, scopeVars);
                            seqXML = '<block s="reportKeep">' + predRing + seqXML + '</block>';
                            if (expr.elt.type === 'Name' && expr.elt.id === varName) {
                                return seqXML;
                            }
                        }
                        const mapRing = emitRing(expr.elt, [varName], false, scopeVars);
                        return '<block s="reportMap">' + mapRing + seqXML + '</block>';
                    }
                    // Multi-clause / tuple-unpacking list comprehension -> python eval block
                    markPythonModule();
                    const rawComp = src.slice(expr.start, expr.end).trim();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                        '<l>' + xmlEscape(rawComp, true) + '</l></custom-block>';
                }

                case 'IfExp': {
                    return '<block s="reportIfElse">' +
                        emitValueOrExpr(expr.test, scopeVars, { literalSlot: true }) +
                        emitValueOrExpr(expr.body, scopeVars) +
                        emitValueOrExpr(expr.orelse, scopeVars) +
                        '</block>';
                }

                case 'BoolOp': {
                    const sel = expr.op === 'and' ? 'reportVariadicAnd' : 'reportVariadicOr';
                    const items = expr.values.map(v =>
                        emitValueOrExpr(v, scopeVars, { literalSlot: true })
                    ).join('');
                    return '<block s="' + sel + '"><list>' + items + '</list></block>';
                }

                case 'UnaryOp': {
                    if (expr.op === 'not') {
                        return '<block s="reportNot">' +
                            emitValueOrExpr(expr.operand, scopeVars, { literalSlot: true }) +
                            '</block>';
                    }
                    if (expr.op === '-') {
                        return '<block s="reportDifference"><l>0</l>' +
                            emitValueOrExpr(expr.operand, scopeVars) +
                            '</block>';
                    }
                    if (expr.op === '+') {
                        return emitValueOrExpr(expr.operand, scopeVars);
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                        '<l>' + xmlEscape(src.slice(expr.start, expr.end), true) + '</l>' +
                        '</custom-block>';
                }

                case 'BinOp': {
                    if (expr.op === '+') {
                        // String concatenation heuristic if either operand is a string literal
                        if ((expr.left.type === 'Constant' && typeof expr.left.value === 'string') ||
                            (expr.right.type === 'Constant' && typeof expr.right.value === 'string')) {
                            return '<block s="reportJoinWords"><list>' +
                                emitValueOrExpr(expr.left, scopeVars) +
                                emitValueOrExpr(expr.right, scopeVars) +
                                '</list></block>';
                        }
                        return '<block s="reportVariadicSum"><list>' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</list></block>';
                    }
                    if (expr.op === '-') {
                        return '<block s="reportDifference">' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</block>';
                    }
                    if (expr.op === '*') {
                        return '<block s="reportVariadicProduct"><list>' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</list></block>';
                    }
                    if (expr.op === '/') {
                        return '<block s="reportQuotient">' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</block>';
                    }
                    if (expr.op === '//') {
                        return '<block s="reportMonadic">' +
                            emitOptionSlot('floor') +
                            '<block s="reportQuotient">' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</block></block>';
                    }
                    if (expr.op === '%') {
                        return '<block s="reportModulus">' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</block>';
                    }
                    if (expr.op === '**') {
                        return '<block s="reportPower">' +
                            emitValueOrExpr(expr.left, scopeVars) +
                            emitValueOrExpr(expr.right, scopeVars) +
                            '</block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                        '<l>' + xmlEscape(src.slice(expr.start, expr.end), true) + '</l>' +
                        '</custom-block>';
                }

                case 'Compare': {
                    if (expr.ops.length === 1) {
                        const op = expr.ops[0];
                        const right = expr.comparators[0];
                        const cmpMap = {
                            '==': 'reportVariadicEquals',
                            '!=': 'reportVariadicNotEquals',
                            '<': 'reportVariadicLessThan',
                            '<=': 'reportVariadicLessThanOrEquals',
                            '>': 'reportVariadicGreaterThan',
                            '>=': 'reportVariadicGreaterThanOrEquals',
                            'is': 'reportVariadicIsIdentical'
                        };
                        if (cmpMap[op]) {
                            return '<block s="' + cmpMap[op] + '"><list>' +
                                emitValueOrExpr(expr.left, scopeVars) +
                                emitValueOrExpr(right, scopeVars) +
                                '</list></block>';
                        }
                        if (op === 'in') {
                            return '<block s="reportListContainsItem">' +
                                emitValueOrExpr(right, scopeVars) +
                                emitValueOrExpr(expr.left, scopeVars) +
                                '</block>';
                        }
                        if (op === 'not in') {
                            return '<block s="reportNot"><block s="reportListContainsItem">' +
                                emitValueOrExpr(right, scopeVars) +
                                emitValueOrExpr(expr.left, scopeVars) +
                                '</block></block>';
                        }
                    }
                    // Chained comparison a < b < c -> (a < b) and (b < c)
                    const parts = [];
                    let prev = expr.left;
                    for (let i = 0; i < expr.ops.length; i += 1) {
                        const sub = {
                            type: 'Compare',
                            left: prev,
                            ops: [expr.ops[i]],
                            comparators: [expr.comparators[i]],
                            start: prev.start,
                            end: expr.comparators[i].end
                        };
                        parts.push(emitExprBlock(sub, scopeVars));
                        prev = expr.comparators[i];
                    }
                    return '<block s="reportVariadicAnd"><list>' + parts.join('') + '</list></block>';
                }

                case 'Subscript': {
                    if (!expr.isSlice) {
                        const snapIdx = addOneIndexAST(expr.slice);
                        return '<block s="reportListItem">' +
                            emitValueOrExpr(snapIdx, scopeVars) +
                            emitValueOrExpr(expr.value, scopeVars) +
                            '</block>';
                    }
                    // Slice `lst[1:]` -> all but first of lst
                    if (expr.slice && expr.slice.lower &&
                            expr.slice.lower.type === 'Constant' &&
                            expr.slice.lower.value === 1 &&
                            !expr.slice.upper && !expr.slice.step) {
                        return '<block s="reportCDR">' +
                            emitValueOrExpr(expr.value, scopeVars) +
                            '</block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                        '<l>' + xmlEscape(src.slice(expr.start, expr.end), true) + '</l>' +
                        '</custom-block>';
                }

                case 'Call': {
                    return emitCallExpr(expr, scopeVars);
                }

                case 'Attribute': {
                    const full = dottedName(expr);
                    if (full === 'math.pi') {
                        return '<l>3.141592653589793</l>';
                    }
                    if (full === 'math.e') {
                        return '<l>2.718281828459045</l>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                        '<l>' + xmlEscape(src.slice(expr.start, expr.end), true) + '</l>' +
                        '</custom-block>';
                }

                default: {
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                        '<l>' + xmlEscape(src.slice(expr.start, expr.end), true) + '</l>' +
                        '</custom-block>';
                }
            }
        }

        function emitCallExpr(expr, scopeVars) {
            const fnName = dottedName(expr.func);
            const args = expr.args;

            // Unwrap list(map(...)) / list(filter(...)) / list(range(...))
            if (fnName === 'list' && args.length === 1 && args[0].type === 'Call') {
                const innerName = dottedName(args[0].func);
                if (['map', 'filter', 'range'].includes(innerName)) {
                    return emitCallExpr(args[0], scopeVars);
                }
            }

            // Higher-order functions: map, filter, reduce, snap.combine, snap.find_first, snap.call
            if (fnName === 'map' && args.length === 2) {
                const ringXML = args[0].type === 'Lambda' ?
                    emitRing(args[0].body, args[0].params, false, scopeVars) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="reportMap">' + ringXML +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'filter' && args.length === 2) {
                const ringXML = args[0].type === 'Lambda' ?
                    emitRing(args[0].body, args[0].params, true, scopeVars) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="reportKeep">' + ringXML +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if ((fnName === 'reduce' || fnName === 'functools.reduce') && args.length >= 2) {
                const ringXML = args[0].type === 'Lambda' ?
                    emitRing(args[0].body, args[0].params, false, scopeVars) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="reportCombine">' +
                    emitValueOrExpr(args[1], scopeVars) + ringXML + '</block>';
            }
            if (fnName === 'snap.combine' && args.length === 2) {
                const ringXML = args[1].type === 'Lambda' ?
                    emitRing(args[1].body, args[1].params, false, scopeVars) :
                    emitValueOrExpr(args[1], scopeVars);
                return '<block s="reportCombine">' +
                    emitValueOrExpr(args[0], scopeVars) + ringXML + '</block>';
            }
            if (fnName === 'snap.find_first' && args.length === 2) {
                const ringXML = args[0].type === 'Lambda' ?
                    emitRing(args[0].body, args[0].params, true, scopeVars) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="reportFindFirst">' + ringXML +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'snap.call' && args.length >= 1) {
                const fnXML = emitValueOrExpr(args[0], scopeVars);
                const restXML = args.slice(1).map(a => emitValueOrExpr(a, scopeVars)).join('');
                return '<block s="evaluate">' + fnXML +
                    '<list>' + restXML + '</list></block>';
            }
            // Direct invocation of an inline lambda `(lambda x: x + 1)(5)` or a local variable holding a ring
            if (expr.func.type === 'Lambda' ||
                (expr.func.type === 'Name' && scopeVars.has(expr.func.id) &&
                 !existingCustomSpecs.has(expr.func.id))) {
                const fnXML = emitValueOrExpr(expr.func, scopeVars);
                const argsXML = args.map(a => emitValueOrExpr(a, scopeVars)).join('');
                return '<block s="evaluate">' + fnXML +
                    '<list>' + argsXML + '</list></block>';
            }

            // Built-in Python & math & random & string reporters
            if (fnName === 'range') {
                if (args.length === 1) {
                    const end = minusOneBoundAST(args[0]);
                    return '<block s="reportNumbers"><l>0</l>' +
                        emitValueOrExpr(end, scopeVars) + '</block>';
                }
                if (args.length === 2) {
                    const end = minusOneBoundAST(args[1]);
                    return '<block s="reportNumbers">' +
                        emitValueOrExpr(args[0], scopeVars) +
                        emitValueOrExpr(end, scopeVars) + '</block>';
                }
            }
            if (fnName === 'snap.numbers' && args.length === 2) {
                return '<block s="reportNumbers">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'snap.item' && args.length === 2) {
                return '<block s="reportListItem">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'len' && args.length === 1) {
                return '<block s="reportListAttribute">' +
                    emitOptionSlot('length') +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.text_length' && args.length === 1) {
                return '<block s="reportTextAttribute">' +
                    emitOptionSlot('length') +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'round' && args.length === 1) {
                return '<block s="reportRound">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'abs' && args.length === 1) {
                return '<block s="reportMonadic">' +
                    emitOptionSlot('abs') +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'min' && args.length >= 1) {
                return '<block s="reportVariadicMin"><list>' +
                    args.map(a => emitValueOrExpr(a, scopeVars)).join('') +
                    '</list></block>';
            }
            if (fnName === 'max' && args.length >= 1) {
                return '<block s="reportVariadicMax"><list>' +
                    args.map(a => emitValueOrExpr(a, scopeVars)).join('') +
                    '</list></block>';
            }
            if (fnName === 'str' && args.length === 1) {
                return '<block s="reportJoinWords"><list>' +
                    emitValueOrExpr(args[0], scopeVars) + '</list></block>';
            }
            if (fnName === 'ord' && args.length === 1) {
                return '<block s="reportUnicode">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'chr' && args.length === 1) {
                return '<block s="reportUnicodeAsLetter">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'random.randint' && args.length === 2) {
                return '<block s="reportRandom">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }

            // Math monadic functions
            const mathFnMap = {
                'math.sqrt': 'sqrt',
                'math.floor': 'floor',
                'math.ceil': 'ceiling',
                'math.fabs': 'abs',
                'math.log': 'ln',
                'math.log10': 'log',
                'math.exp': 'e^',
                'snap.sin_deg': 'sin',
                'snap.cos_deg': 'cos',
                'snap.tan_deg': 'tan',
                'snap.asin_deg': 'asin',
                'snap.acos_deg': 'acos',
                'snap.atan_deg': 'atan'
            };
            if (mathFnMap[fnName] && args.length === 1) {
                return '<block s="reportMonadic">' +
                    emitOptionSlot(mathFnMap[fnName]) +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }

            // String methods: s.split(delim), sep.join([...])
            if (expr.func.type === 'Attribute' && expr.func.attr === 'split' &&
                    args.length <= 1) {
                const delim = args[0] ? emitValueOrExpr(args[0], scopeVars) : '<l> </l>';
                return '<block s="reportTextSplit">' +
                    emitValueOrExpr(expr.func.value, scopeVars) +
                    delim + '</block>';
            }

            // Turtle & Snap! state reporters
            if (fnName === 'turtle.xcor' || fnName === 'snap.x_position') {
                return '<block s="xPosition"/>';
            }
            if (fnName === 'turtle.ycor' || fnName === 'snap.y_position') {
                return '<block s="yPosition"/>';
            }
            if (fnName === 'turtle.heading' || fnName === 'snap.direction') {
                return '<block s="direction"/>';
            }
            if (fnName === 'turtle.position' || fnName === 'turtle.pos' ||
                    fnName === 'snap.position') {
                return '<block s="getPosition"/>';
            }
            if (fnName === 'turtle.isdown' || fnName === 'snap.pen_down') {
                return '<block s="getPenDown"/>';
            }
            if (fnName === 'turtle.isvisible' || fnName === 'snap.shown') {
                return '<block s="reportShown"/>';
            }
            if (fnName === 'snap.size') {
                return '<block s="getScale"/>';
            }
            if (fnName === 'snap.costume_number') {
                return '<block s="getCostumeIdx"/>';
            }
            if (fnName === 'snap.answer') {
                return '<block s="getLastAnswer"/>';
            }
            if (fnName === 'snap.mouse_x') {
                return '<block s="reportMouseX"/>';
            }
            if (fnName === 'snap.mouse_y') {
                return '<block s="reportMouseY"/>';
            }
            if (fnName === 'snap.mouse_down') {
                return '<block s="reportMouseDown"/>';
            }
            if (fnName === 'snap.timer') {
                return '<block s="getTimer"/>';
            }
            if (fnName === 'snap.key_pressed' && args.length === 1) {
                const keySlot = args[0].type === 'Constant' ?
                    emitOptionSlot(String(args[0].value)) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="reportKeyPressed">' + keySlot + '</block>';
            }
            if (fnName === 'snap.touching' && args.length === 1) {
                const targetSlot = (args[0].type === 'Constant' &&
                    ['mouse-pointer', 'edge', 'pen trails'].includes(String(args[0].value))) ?
                    emitOptionSlot(String(args[0].value)) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="reportTouchingObject">' + targetSlot + '</block>';
            }

            // User-defined custom block call!
            if (existingCustomSpecs.has(fnName)) {
                const info = existingCustomSpecs.get(fnName);
                if (info.type !== 'command') {
                    return '<custom-block s="' + xmlEscape(info.semanticSpec) + '">' +
                        args.map(a => emitValueOrExpr(a, scopeVars)).join('') +
                        '</custom-block>';
                }
            }

            // Generic Python function call reporter -> `call python %s with %mult%s`
            if (fnName && !expr.keywords.length && !expr.hasStarArgs) {
                markPythonModule();
                return '<custom-block s="' + PYTHON_HELPER_SPECS.CALL + '">' +
                    '<l>' + xmlEscape(fnName) + '</l>' +
                    '<list>' + args.map(a => emitValueOrExpr(a, scopeVars)).join('') + '</list>' +
                    '</custom-block>';
            }

            markPythonModule();
            return '<custom-block s="' + PYTHON_HELPER_SPECS.EVAL + '">' +
                '<l>' + xmlEscape(src.slice(expr.start, expr.end), true) + '</l>' +
                '</custom-block>';
        }

        // Emit XML for a sequence of statements
        function emitStmtList(stmts, scopeVars, newLocalVars) {
            const out = [];
            (stmts || []).forEach(stmt => {
                if (!stmt) {
                    return;
                }
                const xml = emitStmt(stmt, scopeVars, newLocalVars);
                if (xml) {
                    out.push(xml);
                }
            });
            return out.join('');
        }

        function registerAssignedVar(name, scopeVars, newLocalVars) {
            if (!scopeVars.has(name) && !knownVars.has(name) && !declaredGlobals.has(name)) {
                scopeVars.add(name);
                if (newLocalVars) {
                    newLocalVars.push(name);
                }
            }
        }

        function emitStmt(stmt, scopeVars, newLocalVars) {
            switch (stmt.type) {
                case 'Pass':
                case 'Global':
                case 'Nonlocal':
                    return '';

                case 'Import': {
                    if (isAutoImport(stmt)) {
                        return '';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.IMPORT + '">' +
                        '<l>' + xmlEscape(stmt.raw, true) + '</l>' +
                        '</custom-block>';
                }

                case 'Return': {
                    return '<block s="doReport">' +
                        (stmt.value ? emitValueOrExpr(stmt.value, scopeVars) : '<l></l>') +
                        '</block>';
                }

                case 'Break': {
                    return '<block s="doStopThis">' +
                        emitOptionSlot('this block') +
                        '</block>';
                }

                case 'Assign': {
                    if (stmt.targets.length === 1) {
                        const target = stmt.targets[0];
                        if (target.type === 'Name') {
                            registerAssignedVar(target.id, scopeVars, newLocalVars);
                            return '<block s="doSetVar"><l>' + xmlEscape(target.id) + '</l>' +
                                emitValueOrExpr(stmt.value, scopeVars) +
                                '</block>';
                        }
                        if (target.type === 'Subscript' && !target.isSlice) {
                            const snapIdx = addOneIndexAST(target.slice);
                            return '<block s="doReplaceInList">' +
                                emitValueOrExpr(snapIdx, scopeVars) +
                                emitValueOrExpr(target.value, scopeVars) +
                                emitValueOrExpr(stmt.value, scopeVars) +
                                '</block>';
                        }
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(src.slice(stmt.start, stmt.end).trim(), true) + '</l>' +
                        '</custom-block>';
                }

                case 'AugAssign': {
                    if (stmt.target.type === 'Name') {
                        registerAssignedVar(stmt.target.id, scopeVars, newLocalVars);
                        if (stmt.op === '+') {
                            return '<block s="doChangeVar"><l>' +
                                xmlEscape(stmt.target.id) + '</l>' +
                                emitValueOrExpr(stmt.value, scopeVars) +
                                '</block>';
                        }
                        if (stmt.op === '-') {
                            const neg = stmt.value.type === 'Constant' &&
                                typeof stmt.value.value === 'number' ?
                                { type: 'Constant', value: -stmt.value.value } :
                                { type: 'UnaryOp', op: '-', operand: stmt.value };
                            return '<block s="doChangeVar"><l>' +
                                xmlEscape(stmt.target.id) + '</l>' +
                                emitValueOrExpr(neg, scopeVars) +
                                '</block>';
                        }
                        const bin = {
                            type: 'BinOp',
                            op: stmt.op,
                            left: stmt.target,
                            right: stmt.value,
                            start: stmt.start,
                            end: stmt.end
                        };
                        return '<block s="doSetVar"><l>' +
                            xmlEscape(stmt.target.id) + '</l>' +
                            emitValueOrExpr(bin, scopeVars) +
                            '</block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(src.slice(stmt.start, stmt.end).trim(), true) + '</l>' +
                        '</custom-block>';
                }

                case 'Delete': {
                    if (stmt.target.type === 'Subscript' && !stmt.target.isSlice) {
                        const snapIdx = addOneIndexAST(stmt.target.slice);
                        return '<block s="doDeleteFromList">' +
                            emitValueOrExpr(snapIdx, scopeVars) +
                            emitValueOrExpr(stmt.target.value, scopeVars) +
                            '</block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(src.slice(stmt.start, stmt.end).trim(), true) + '</l>' +
                        '</custom-block>';
                }

                case 'If': {
                    if (stmt.elifs.length === 0 && stmt.orelse.length === 0) {
                        return '<block s="doIf">' +
                            emitValueOrExpr(stmt.test, scopeVars, { literalSlot: true }) +
                            '<script>' + emitStmtList(stmt.body, scopeVars, newLocalVars) + '</script>' +
                            '<list></list></block>';
                    }
                    if (stmt.elifs.length === 0 && stmt.orelse.length > 0) {
                        return '<block s="doIfElse">' +
                            emitValueOrExpr(stmt.test, scopeVars, { literalSlot: true }) +
                            '<script>' + emitStmtList(stmt.body, scopeVars, newLocalVars) + '</script>' +
                            '<script>' + emitStmtList(stmt.orelse, scopeVars, newLocalVars) + '</script>' +
                            '</block>';
                    }
                    // Fold elif chain right-to-left into clean nested doIfElse / doIf
                    let tailXML = stmt.orelse.length > 0 ?
                        emitStmtList(stmt.orelse, scopeVars, newLocalVars) : '';
                    for (let i = stmt.elifs.length - 1; i >= 0; i -= 1) {
                        const el = stmt.elifs[i];
                        const elBodyXML = emitStmtList(el.body, scopeVars, newLocalVars);
                        if (tailXML) {
                            tailXML = '<block s="doIfElse">' +
                                emitValueOrExpr(el.test, scopeVars, { literalSlot: true }) +
                                '<script>' + elBodyXML + '</script>' +
                                '<script>' + tailXML + '</script></block>';
                        } else {
                            tailXML = '<block s="doIf">' +
                                emitValueOrExpr(el.test, scopeVars, { literalSlot: true }) +
                                '<script>' + elBodyXML + '</script><list></list></block>';
                        }
                    }
                    return '<block s="doIfElse">' +
                        emitValueOrExpr(stmt.test, scopeVars, { literalSlot: true }) +
                        '<script>' + emitStmtList(stmt.body, scopeVars, newLocalVars) + '</script>' +
                        '<script>' + tailXML + '</script></block>';
                }

                case 'For': {
                    if (stmt.target.type === 'Name' && stmt.orelse.length === 0) {
                        const varName = stmt.target.id;
                        if (stmt.iter.type === 'Call' &&
                                dottedName(stmt.iter.func) === 'range') {
                            const rArgs = stmt.iter.args;
                            if (rArgs.length === 1 && varName === '_') {
                                return '<block s="doRepeat">' +
                                    emitValueOrExpr(rArgs[0], scopeVars) +
                                    '<script>' + emitStmtList(stmt.body, scopeVars, newLocalVars) + '</script>' +
                                    '</block>';
                            }
                            if (rArgs.length === 1) {
                                const innerScope = new Set(scopeVars);
                                innerScope.add(varName);
                                const endExpr = minusOneBoundAST(rArgs[0]);
                                return '<block s="doFor"><l>' + xmlEscape(varName) + '</l>' +
                                    '<l>0</l>' +
                                    emitValueOrExpr(endExpr, scopeVars) +
                                    '<script>' + emitStmtList(stmt.body, innerScope, newLocalVars) + '</script>' +
                                    '</block>';
                            }
                            if (rArgs.length === 2) {
                                const innerScope = new Set(scopeVars);
                                innerScope.add(varName);
                                const endExpr = minusOneBoundAST(rArgs[1]);
                                return '<block s="doFor"><l>' + xmlEscape(varName) + '</l>' +
                                    emitValueOrExpr(rArgs[0], scopeVars) +
                                    emitValueOrExpr(endExpr, scopeVars) +
                                    '<script>' + emitStmtList(stmt.body, innerScope, newLocalVars) + '</script>' +
                                    '</block>';
                            }
                        }
                        // General `for item in collection:`
                        const innerScope = new Set(scopeVars);
                        innerScope.add(varName);
                        return '<block s="doForEach"><l>' + xmlEscape(varName) + '</l>' +
                            emitValueOrExpr(stmt.iter, scopeVars) +
                            '<script>' + emitStmtList(stmt.body, innerScope, newLocalVars) + '</script>' +
                            '</block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(dedentBlock(src.slice(stmt.start, stmt.end)), true) + '</l>' +
                        '</custom-block>';
                }

                case 'While': {
                    if (stmt.orelse.length === 0) {
                        if (stmt.test.type === 'Constant' && stmt.test.value === true) {
                            return '<block s="doForever"><script>' +
                                emitStmtList(stmt.body, scopeVars, newLocalVars) +
                                '</script></block>';
                        }
                        const untilCond = negateConditionAST(stmt.test);
                        return '<block s="doUntil">' +
                            emitValueOrExpr(untilCond, scopeVars, { literalSlot: true }) +
                            '<script>' + emitStmtList(stmt.body, scopeVars, newLocalVars) + '</script>' +
                            '</block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(dedentBlock(src.slice(stmt.start, stmt.end)), true) + '</l>' +
                        '</custom-block>';
                }

                case 'With': {
                    const ctxName = stmt.contextExpr.type === 'Call' ?
                        dottedName(stmt.contextExpr.func) :
                        dottedName(stmt.contextExpr);
                    if (ctxName === 'snap.warp' || ctxName === 'warp') {
                        return '<block s="doWarp"><script>' +
                            emitStmtList(stmt.body, scopeVars, newLocalVars) +
                            '</script></block>';
                    }
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(dedentBlock(src.slice(stmt.start, stmt.end)), true) + '</l>' +
                        '</custom-block>';
                }

                case 'ClassDef': {
                    markPythonModule();
                    if (stmt.decorators && stmt.decorators.length > 0) {
                        const decStr = stmt.decorators.map(d => d.raw).join('\n');
                        const clsRaw = dedentBlock(src.slice(stmt.start, stmt.end));
                        return '<custom-block s="' + PYTHON_HELPER_SPECS.DECORATED + '">' +
                            '<l>' + xmlEscape(decStr, true) + '</l>' +
                            '<l>' + xmlEscape(clsRaw, true) + '</l>' +
                            '</custom-block>';
                    }
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.CLASS + '">' +
                        '<l>' + xmlEscape(stmt.name) + '</l>' +
                        '<l>' + xmlEscape(stmt.basesRaw || '') + '</l>' +
                        '<l>' + xmlEscape(stmt.bodyRaw || 'pass', true) + '</l>' +
                        '</custom-block>';
                }

                case 'FunctionDef': {
                    // Nested or custom-decorated function definition inside a script
                    markPythonModule();
                    if (stmt.decorators && stmt.decorators.length > 0) {
                        const decStr = stmt.decorators.map(d => d.raw).join('\n');
                        const fnRaw = dedentBlock(src.slice(stmt.start, stmt.end));
                        return '<custom-block s="' + PYTHON_HELPER_SPECS.DECORATED + '">' +
                            '<l>' + xmlEscape(decStr, true) + '</l>' +
                            '<l>' + xmlEscape(fnRaw, true) + '</l>' +
                            '</custom-block>';
                    }
                    const rawDef = dedentBlock(src.slice(stmt.start, stmt.end));
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(rawDef, true) + '</l>' +
                        '</custom-block>';
                }

                case 'ExprStmt': {
                    return emitExprStmt(stmt.value, scopeVars);
                }

                case 'RawCompound':
                case 'RawStmt': {
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(stmt.raw, true) + '</l>' +
                        '</custom-block>';
                }

                default: {
                    markPythonModule();
                    return '<custom-block s="' + PYTHON_HELPER_SPECS.EXEC + '">' +
                        '<l>' + xmlEscape(src.slice(stmt.start, stmt.end).trim(), true) + '</l>' +
                        '</custom-block>';
                }
            }
        }

        function emitExprStmt(expr, scopeVars) {
            if (expr.type === 'Constant' && typeof expr.value === 'string') {
                // Docstring comment; ignore silently as no-op or preserve
                return '';
            }
            if (expr.type === 'Call') {
                const cmd = tryEmitCommandCall(expr, scopeVars);
                if (cmd) {
                    return cmd;
                }
            }
            // Standalone reporter expression on canvas (or expression statement)
            return emitExprBlock(expr, scopeVars);
        }

        function tryEmitCommandCall(expr, scopeVars) {
            const fnName = dottedName(expr.func);
            const args = expr.args;

            // List methods: lst.append(x), lst.insert(i, x), lst.pop(i), lst.clear()
            if (expr.func.type === 'Attribute') {
                const method = expr.func.attr;
                const recv = expr.func.value;
                const recvName = dottedName(recv);
                if (recvName !== 'turtle' && recvName !== 'snap' &&
                        recvName !== 'time' && recvName !== 'math' && recvName !== 'random') {
                    if (method === 'append' && args.length === 1) {
                        return '<block s="doAddToList">' +
                            emitValueOrExpr(args[0], scopeVars) +
                            emitValueOrExpr(recv, scopeVars) +
                            '</block>';
                    }
                    if (method === 'insert' && args.length === 2) {
                        const snapIdx = addOneIndexAST(args[0]);
                        return '<block s="doInsertInList">' +
                            emitValueOrExpr(args[1], scopeVars) +
                            emitValueOrExpr(snapIdx, scopeVars) +
                            emitValueOrExpr(recv, scopeVars) +
                            '</block>';
                    }
                    if (method === 'pop' && args.length <= 1) {
                        const idxSlot = args[0] ?
                            emitValueOrExpr(addOneIndexAST(args[0]), scopeVars) :
                            emitOptionSlot('last');
                        return '<block s="doDeleteFromList">' +
                            idxSlot +
                            emitValueOrExpr(recv, scopeVars) +
                            '</block>';
                    }
                }
            }

            // print(...) -> python print %mult%s
            if (fnName === 'print') {
                markPythonModule();
                return '<custom-block s="' + PYTHON_HELPER_SPECS.PRINT + '"><list>' +
                    args.map(a => emitValueOrExpr(a, scopeVars)).join('') +
                    '</list></custom-block>';
            }

            // Turtle & Motion commands
            if ((fnName === 'turtle.forward' || fnName === 'turtle.fd' ||
                    fnName === 'snap.move') && args.length === 1) {
                return '<block s="forward">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.backward' || fnName === 'turtle.bk' ||
                    fnName === 'turtle.back') && args.length === 1) {
                const neg = (args[0].type === 'Constant' && typeof args[0].value === 'number') ?
                    { type: 'Constant', value: -args[0].value } :
                    { type: 'UnaryOp', op: '-', operand: args[0] };
                return '<block s="forward">' + emitValueOrExpr(neg, scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.right' || fnName === 'turtle.rt' ||
                    fnName === 'snap.turn_right') && args.length === 1) {
                return '<block s="turn">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.left' || fnName === 'turtle.lt' ||
                    fnName === 'snap.turn_left') && args.length === 1) {
                return '<block s="turnLeft">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.goto' || fnName === 'turtle.setpos' ||
                    fnName === 'turtle.setposition' || fnName === 'snap.goto_xy') &&
                    args.length === 2) {
                return '<block s="gotoXY">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'turtle.home' && args.length === 0) {
                return '<block s="gotoXY"><l>0</l><l>0</l></block>';
            }
            if ((fnName === 'turtle.setx' || fnName === 'snap.set_x') && args.length === 1) {
                return '<block s="setXPosition">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.sety' || fnName === 'snap.set_y') && args.length === 1) {
                return '<block s="setYPosition">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.change_x' && args.length === 1) {
                return '<block s="changeXPosition">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.change_y' && args.length === 1) {
                return '<block s="changeYPosition">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.setheading' || fnName === 'turtle.seth' ||
                    fnName === 'snap.point_in_direction') && args.length === 1) {
                return '<block s="setHeading">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.point_towards' && args.length === 1) {
                const slot = (args[0].type === 'Constant' &&
                    ['mouse-pointer', 'center', 'random'].includes(String(args[0].value))) ?
                    emitOptionSlot(String(args[0].value)) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="doFaceTowards">' + slot + '</block>';
            }
            if (fnName === 'snap.goto' && args.length === 1) {
                const slot = (args[0].type === 'Constant' &&
                    ['random position', 'mouse-pointer', 'center'].includes(String(args[0].value))) ?
                    emitOptionSlot(String(args[0].value)) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="doGotoObject">' + slot + '</block>';
            }
            if (fnName === 'snap.glide' && args.length === 3) {
                return '<block s="doGlide">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    emitValueOrExpr(args[1], scopeVars) +
                    emitValueOrExpr(args[2], scopeVars) + '</block>';
            }
            if (fnName === 'snap.bounce_on_edge' && args.length === 0) {
                return '<block s="bounceOffEdge"/>';
            }

            // Pen commands
            if ((fnName === 'turtle.pendown' || fnName === 'turtle.pd' ||
                    fnName === 'turtle.down' || fnName === 'snap.pen_down_cmd') &&
                    args.length === 0) {
                return '<block s="down"/>';
            }
            if ((fnName === 'turtle.penup' || fnName === 'turtle.pu' ||
                    fnName === 'turtle.up' || fnName === 'snap.pen_up_cmd') &&
                    args.length === 0) {
                return '<block s="up"/>';
            }
            if ((fnName === 'turtle.clear' || fnName === 'snap.clear') && args.length === 0) {
                return '<block s="clear"/>';
            }
            if ((fnName === 'turtle.pensize' || fnName === 'turtle.width' ||
                    fnName === 'snap.set_pen_size') && args.length === 1) {
                return '<block s="setSize">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.change_pen_size' && args.length === 1) {
                return '<block s="changeSize">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'turtle.stamp' || fnName === 'snap.stamp') && args.length === 0) {
                return '<block s="doStamp"/>';
            }
            if ((fnName === 'turtle.fill' || fnName === 'snap.fill') && args.length === 0) {
                return '<block s="floodFill"/>';
            }
            if ((fnName === 'turtle.write' || fnName === 'snap.write') && args.length >= 1) {
                let szExpr = args[1] || null;
                expr.keywords.forEach(kw => {
                    if (kw.arg === 'size') {
                        szExpr = kw.value;
                    }
                });
                return '<block s="write">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    (szExpr ? emitValueOrExpr(szExpr, scopeVars) : '<l>12</l>') +
                    '</block>';
            }
            if ((fnName === 'turtle.pencolor' || fnName === 'snap.set_pen_color') &&
                    args.length === 1 && args[0].type === 'Constant') {
                const rgb = namedOrHexToSnapColor(String(args[0].value));
                if (rgb) {
                    return '<block s="setColor"><color>' + rgb + '</color></block>';
                }
            }

            // Looks & Sound & Sensing & Control commands
            if (fnName === 'snap.say') {
                if (args.length >= 2) {
                    return '<block s="doSayFor">' +
                        emitValueOrExpr(args[0], scopeVars) +
                        emitValueOrExpr(args[1], scopeVars) + '</block>';
                }
                return '<block s="bubble">' +
                    (args[0] ? emitValueOrExpr(args[0], scopeVars) : '<l></l>') +
                    '</block>';
            }
            if (fnName === 'snap.think') {
                if (args.length >= 2) {
                    return '<block s="doThinkFor">' +
                        emitValueOrExpr(args[0], scopeVars) +
                        emitValueOrExpr(args[1], scopeVars) + '</block>';
                }
                return '<block s="doThink">' +
                    (args[0] ? emitValueOrExpr(args[0], scopeVars) : '<l></l>') +
                    '</block>';
            }
            if ((fnName === 'turtle.showturtle' || fnName === 'turtle.st' ||
                    fnName === 'snap.show') && args.length === 0) {
                return '<block s="show"/>';
            }
            if ((fnName === 'turtle.hideturtle' || fnName === 'turtle.ht' ||
                    fnName === 'snap.hide') && args.length === 0) {
                return '<block s="hide"/>';
            }
            if (fnName === 'snap.switch_costume' && args.length === 1) {
                return '<block s="doSwitchToCostume">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.next_costume' && args.length === 0) {
                return '<block s="doWearNextCostume"/>';
            }
            if (fnName === 'snap.set_size' && args.length === 1) {
                return '<block s="setScale">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.change_size' && args.length === 1) {
                return '<block s="changeScale">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.set_effect' && args.length === 2) {
                const eff = args[0].type === 'Constant' ?
                    emitOptionSlot(String(args[0].value)) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="setEffect">' + eff +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'snap.change_effect' && args.length === 2) {
                const eff = args[0].type === 'Constant' ?
                    emitOptionSlot(String(args[0].value)) :
                    emitValueOrExpr(args[0], scopeVars);
                return '<block s="changeEffect">' + eff +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'snap.clear_effects' && args.length === 0) {
                return '<block s="clearEffects"/>';
            }
            if (fnName === 'snap.play_sound' && args.length === 1) {
                return '<block s="playSound">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.play_sound_until_done' && args.length === 1) {
                return '<block s="doPlaySoundUntilDone">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.stop_all_sounds' && args.length === 0) {
                return '<block s="doStopAllSounds"/>';
            }
            if (fnName === 'snap.play_note' && args.length === 2) {
                return '<block s="doPlayNote">' +
                    emitValueOrExpr(args[0], scopeVars) +
                    emitValueOrExpr(args[1], scopeVars) + '</block>';
            }
            if (fnName === 'snap.rest' && args.length === 1) {
                return '<block s="doRest">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if ((fnName === 'snap.wait' || fnName === 'time.sleep') && args.length === 1) {
                return '<block s="doWait">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.wait_until' && args.length === 1) {
                let cond = args[0];
                if (cond.type === 'Lambda' && cond.params.length === 0) {
                    cond = cond.body;
                }
                return '<block s="doWaitUntil">' +
                    emitValueOrExpr(cond, scopeVars, { literalSlot: true }) + '</block>';
            }
            if (fnName === 'snap.broadcast' && args.length >= 1) {
                return '<block s="doBroadcast">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.broadcast_and_wait' && args.length >= 1) {
                return '<block s="doBroadcastAndWait">' +
                    emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.clone' && args.length <= 1) {
                const target = (args[0] && args[0].type === 'Constant') ?
                    emitOptionSlot(String(args[0].value)) :
                    (args[0] ? emitValueOrExpr(args[0], scopeVars) : emitOptionSlot('myself'));
                return '<block s="createClone">' + target + '</block>';
            }
            if (fnName === 'snap.delete_clone' && args.length === 0) {
                return '<block s="removeClone"/>';
            }
            if (fnName === 'snap.stop' && args.length <= 1) {
                const choice = (args[0] && args[0].type === 'Constant') ?
                    String(args[0].value) : 'all';
                return '<block s="doStopThis">' + emitOptionSlot(choice) + '</block>';
            }
            if (fnName === 'snap.ask' && args.length === 1) {
                return '<block s="doAsk">' + emitValueOrExpr(args[0], scopeVars) + '</block>';
            }
            if (fnName === 'snap.reset_timer' && args.length === 0) {
                return '<block s="doResetTimer"/>';
            }
            if (fnName === 'snap.show_var' && args.length === 1 && args[0].type === 'Constant') {
                return '<block s="doShowVar"><l>' + xmlEscape(String(args[0].value)) + '</l></block>';
            }
            if (fnName === 'snap.hide_var' && args.length === 1 && args[0].type === 'Constant') {
                return '<block s="doHideVar"><l>' + xmlEscape(String(args[0].value)) + '</l></block>';
            }

            // User-defined command custom block
            if (existingCustomSpecs.has(fnName)) {
                const info = existingCustomSpecs.get(fnName);
                if (info.type === 'command') {
                    return '<custom-block s="' + xmlEscape(info.semanticSpec) + '">' +
                        args.map(a => emitValueOrExpr(a, scopeVars)).join('') +
                        '</custom-block>';
                }
            }

            return null;
        }

        // Build top-level scripts and custom block definitions
        const scriptXMLChunks = [];
        let pendingFreeStmts = [];
        let scriptY = 20;

        function flushPendingFreeStmts() {
            if (!pendingFreeStmts.length) {
                return;
            }
            const scopeVars = new Set();
            const newLocals = [];
            const bodyXML = emitStmtList(pendingFreeStmts, scopeVars, newLocals);
            pendingFreeStmts = [];
            if (!bodyXML) {
                return;
            }
            const declXML = newLocals.length ?
                '<block s="doDeclareVariables"><list>' +
                newLocals.map(v => '<l>' + xmlEscape(v) + '</l>').join('') +
                '</list></block>' : '';
            scriptXMLChunks.push(
                '<script x="20" y="' + scriptY + '">' + declXML + bodyXML + '</script>'
            );
            scriptY += 120;
        }

        function emitHatHeader(hatInfo, fnParams) {
            switch (hatInfo.selector) {
                case 'receiveGo':
                    return '<block s="receiveGo"/>';
                case 'receiveOnClone':
                    return '<block s="receiveOnClone"/>';
                case 'receiveInteraction':
                    return '<block s="receiveInteraction">' +
                        emitOptionSlot(hatInfo.option || 'clicked') + '</block>';
                case 'receiveKey':
                    return '<block s="receiveKey">' +
                        emitOptionSlot(hatInfo.option || 'space') + '</block>';
                case 'receiveMessage': {
                    const msgXML = '<l>' + xmlEscape(hatInfo.message || 'go') + '</l>';
                    if (fnParams && fnParams.length > 0) {
                        return '<block s="receiveMessage">' + msgXML +
                            '<list><l>' + xmlEscape(fnParams[0]) + '</l></list></block>';
                    }
                    return '<block s="receiveMessage">' + msgXML + '</block>';
                }
                case 'receiveCondition':
                    return '<block s="receiveCondition">' +
                        emitValueOrExpr(hatInfo.condExpr, new Set(), { literalSlot: true }) +
                        '</block>';
                default:
                    return '<block s="receiveGo"/>';
            }
        }

        ast.body.forEach(stmt => {
            if (stmt.type === 'ScriptSeparator') {
                flushPendingFreeStmts();
                return;
            }

            if (stmt.type === 'FunctionDef' && !stmt.hasComplexParams) {
                let hatInfo = null;
                let hasCustomDec = false;
                stmt.decorators.forEach(d => {
                    const info = classifySnapDecorator(d);
                    if (!info) {
                        hasCustomDec = true;
                    } else if (info.kind === 'hat') {
                        hatInfo = info;
                    }
                });

                if (hatInfo && !hasCustomDec) {
                    flushPendingFreeStmts();
                    const scopeVars = new Set(stmt.params);
                    const newLocals = [];
                    const hatXML = emitHatHeader(hatInfo, stmt.params);
                    const bodyXML = emitStmtList(stmt.body, scopeVars, newLocals);
                    const declXML = newLocals.length ?
                        '<block s="doDeclareVariables"><list>' +
                        newLocals.map(v => '<l>' + xmlEscape(v) + '</l>').join('') +
                        '</list></block>' : '';
                    scriptXMLChunks.push(
                        '<script x="20" y="' + scriptY + '">' +
                        hatXML + declXML + bodyXML + '</script>'
                    );
                    scriptY += 160;
                    return;
                }

                if (!hasCustomDec && existingCustomSpecs.has(stmt.name)) {
                    const cbInfo = existingCustomSpecs.get(stmt.name);
                    const scopeVars = new Set(stmt.params);
                    const newLocals = [];
                    const bodyXML = emitStmtList(stmt.body, scopeVars, newLocals);
                    const declXML = newLocals.length ?
                        '<block s="doDeclareVariables"><list>' +
                        newLocals.map(v => '<l>' + xmlEscape(v) + '</l>').join('') +
                        '</list></block>' : '';
                    const inputsXML = stmt.params.map(p => {
                        const dflt = stmt.defaults.find(d => d.name === p);
                        const dfltText = (dflt && dflt.value.type === 'Constant' &&
                            dflt.value.value !== null) ?
                            xmlEscape(String(dflt.value.value)) : '';
                        return '<input type="%s">' + dfltText + '</input>';
                    }).join('');
                    customDefsXML.push(
                        '<block-definition s="' + xmlEscape(cbInfo.defSpec) +
                        '" type="' + xmlEscape(cbInfo.type) +
                        '" category="' + xmlEscape(cbInfo.category) + '">' +
                        '<header></header><code></code><translations></translations>' +
                        '<inputs>' + inputsXML + '</inputs>' +
                        '<script>' + declXML + bodyXML + '</script>' +
                        '</block-definition>'
                    );
                    return;
                }
            }

            pendingFreeStmts.push(stmt);
        });

        flushPendingFreeStmts();

        const scriptsXML = '<scriptsonly app="Snap! 12.3.6, https://snap.berkeley.edu" version="2">' +
            scriptXMLChunks.join('') +
            '</scriptsonly>';

        const blocksXML = customDefsXML.length ?
            '<blocks app="Snap! 12.3.6, https://snap.berkeley.edu" version="2">' +
            customDefsXML.join('') +
            '</blocks>' : '';

        return {
            ok: true,
            scriptsXML,
            blocksXML,
            needsPythonModule,
            pythonModuleXML: PYTHON_MODULE_BLOCKS_XML,
            declaredGlobals: Array.from(declaredGlobals),
            customBlockSpecs: Array.from(existingCustomSpecs.values()),
            scriptCount: scriptXMLChunks.length
        };
    }

    const NAMED_COLORS = {
        red: '230,25,25,1',
        green: '30,180,50,1',
        blue: '30,100,235,1',
        yellow: '245,215,20,1',
        orange: '245,140,20,1',
        purple: '150,45,210,1',
        cyan: '0,200,220,1',
        magenta: '225,30,180,1',
        black: '0,0,0,1',
        white: '255,255,255,1',
        gray: '128,128,128,1',
        grey: '128,128,128,1',
        pink: '255,130,180,1',
        brown: '140,80,30,1'
    };

    function namedOrHexToSnapColor(str) {
        const s = String(str || '').trim().toLowerCase();
        if (NAMED_COLORS[s]) {
            return NAMED_COLORS[s];
        }
        const m6 = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
        if (m6) {
            return [
                parseInt(m6[1], 16),
                parseInt(m6[2], 16),
                parseInt(m6[3], 16),
                1
            ].join(',');
        }
        return null;
    }

    function rgbToHex(r, g, b) {
        const clamp = n => Math.max(0, Math.min(255, Math.round(+n || 0)));
        return '#' + [clamp(r), clamp(g), clamp(b)]
            .map(v => v.toString(16).padStart(2, '0'))
            .join('');
    }

    // =========================================================================
    // 4. Lightweight XML Parser (used when Snap!'s XML_Element is absent)
    // =========================================================================

    function parseSimpleXML(xmlStr) {
        if (typeof XML_Element !== 'undefined') {
            const el = new XML_Element();
            el.parseString(xmlStr);
            return el;
        }
        const src = String(xmlStr || '').trim();
        let pos = 0;

        function parseAttrs(attrText) {
            const attrs = {};
            const re = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
            let m;
            while ((m = re.exec(attrText)) !== null) {
                attrs[m[1]] = xmlUnescape(m[2] !== undefined ? m[2] : m[3]);
            }
            return attrs;
        }

        function parseNode() {
            while (pos < src.length && src[pos] !== '<') {
                pos += 1;
            }
            if (pos >= src.length) {
                return null;
            }
            const openEnd = src.indexOf('>', pos);
            if (openEnd < 0) {
                return null;
            }
            const inside = src.slice(pos + 1, openEnd);
            pos = openEnd + 1;

            if (inside.startsWith('?') || inside.startsWith('!')) {
                return parseNode();
            }
            const selfClosing = inside.endsWith('/');
            const clean = selfClosing ? inside.slice(0, -1).trim() : inside.trim();
            const spaceIdx = clean.search(/\s/);
            const tag = spaceIdx < 0 ? clean : clean.slice(0, spaceIdx);
            const attrStr = spaceIdx < 0 ? '' : clean.slice(spaceIdx + 1);
            const node = {
                tag,
                attributes: parseAttrs(attrStr),
                children: [],
                contents: '',
                childNamed(name) {
                    return this.children.find(c => c.tag === name) || null;
                }
            };
            if (selfClosing) {
                return node;
            }

            let textBuf = '';
            const closeTag = '</' + tag + '>';
            while (pos < src.length) {
                if (src.startsWith(closeTag, pos)) {
                    pos += closeTag.length;
                    break;
                }
                if (src[pos] === '<') {
                    const child = parseNode();
                    if (child) {
                        node.children.push(child);
                    }
                } else {
                    const nextLt = src.indexOf('<', pos);
                    if (nextLt < 0) {
                        textBuf += src.slice(pos);
                        pos = src.length;
                    } else {
                        textBuf += src.slice(pos, nextLt);
                        pos = nextLt;
                    }
                }
            }
            node.contents = xmlUnescape(textBuf);
            return node;
        }

        return parseNode();
    }

    // =========================================================================
    // 5. Snap! XML / Live SpriteMorph -> Idiomatic Python 3 + Source Map
    // =========================================================================

    function parseCustomSpecWords(spec) {
        // Extract visible words (excluding %s / %n / %br / %'param') to build a Python identifier
        const parts = String(spec || '').trim().split(/\s+/);
        const words = parts.filter(p => p && !p.startsWith('%') && !p.startsWith('$'));
        return sanitizeIdentifier(words.join('_'), 'custom_block');
    }

    function xmlToPython(xmlInput, options) {
        const opts = options || {};
        const root = typeof xmlInput === 'string' ? parseSimpleXML(xmlInput) : xmlInput;
        if (!root) {
            return { code: '', sourceMap: [] };
        }

        const usedImports = new Set();
        const customSpecToPyName = new Map(); // semanticSpec -> pyFnName
        const customDefNodes = [];

        function registerBlockDefNode(defNode) {
            const rawSpec = defNode.attributes.s || '';
            const inputNodes = (defNode.children.find(c => c.tag === 'inputs') || { children: [] })
                .children.filter(c => c.tag === 'input');
            const paramNames = [];
            let idx = 0;
            const semParts = rawSpec.trim().split(/\s+/).map(tok => {
                if (tok === '$nl') {
                    return '%br';
                }
                if (tok.startsWith('%') && tok.length > 1) {
                    const rawParam = tok.slice(1).replace(/^'|'$/g, '');
                    const inp = inputNodes[idx];
                    idx += 1;
                    paramNames.push(sanitizeIdentifier(rawParam, 'arg' + idx));
                    return (inp && inp.attributes.type) ? inp.attributes.type : '%s';
                }
                return tok;
            });
            const semanticSpec = semParts.join(' ');
            if (PYTHON_HELPER_SPEC_SET.has(semanticSpec)) {
                return;
            }
            const pyName = parseCustomSpecWords(rawSpec);
            customSpecToPyName.set(semanticSpec, {
                pyName,
                paramNames,
                type: defNode.attributes.type || 'command',
                category: defNode.attributes.category || 'other',
                defNode
            });
            customDefNodes.push(semanticSpec);
        }

        // Collect custom block definitions if present in <project>, <scene>, or <blocks>
        let scriptsNode = root;
        if (root.tag === 'project') {
            const scenes = root.children.find(c => c.tag === 'scenes');
            const scene = scenes && scenes.children.find(c => c.tag === 'scene');
            if (scene) {
                const blocks = scene.children.find(c => c.tag === 'blocks');
                if (blocks) {
                    blocks.children
                        .filter(c => c.tag === 'block-definition')
                        .forEach(registerBlockDefNode);
                }
                const stage = scene.children.find(c => c.tag === 'stage');
                if (stage) {
                    if (opts.spriteName && opts.spriteName !== 'Stage') {
                        const sprites = stage.children.find(c => c.tag === 'sprites');
                        const sp = sprites && sprites.children.find(
                            c => c.tag === 'sprite' && c.attributes.name === opts.spriteName
                        );
                        if (sp) {
                            const localBlocks = sp.children.find(c => c.tag === 'blocks');
                            if (localBlocks) {
                                localBlocks.children
                                    .filter(c => c.tag === 'block-definition')
                                    .forEach(registerBlockDefNode);
                            }
                            scriptsNode = sp.children.find(c => c.tag === 'scripts') || { children: [] };
                        }
                    } else {
                        scriptsNode = stage.children.find(c => c.tag === 'scripts') || { children: [] };
                    }
                }
            }
        } else if (root.tag === 'blocks') {
            root.children
                .filter(c => c.tag === 'block-definition')
                .forEach(registerBlockDefNode);
            scriptsNode = { children: [] };
        }

        if (Array.isArray(opts.extraBlockDefsXML)) {
            opts.extraBlockDefsXML.forEach(bxml => {
                const parsed = parseSimpleXML(bxml);
                if (parsed && parsed.tag === 'blocks') {
                    parsed.children
                        .filter(c => c.tag === 'block-definition')
                        .forEach(registerBlockDefNode);
                } else if (parsed && parsed.tag === 'block-definition') {
                    registerBlockDefNode(parsed);
                }
            });
        }

        // Convert an input XML node to Python expression string
        function slotOptionOrText(node) {
            if (!node) {
                return '';
            }
            if (node.tag === 'l') {
                const opt = node.children.find(c => c.tag === 'option');
                if (opt) {
                    return opt.contents || '';
                }
                const bool = node.children.find(c => c.tag === 'bool');
                if (bool) {
                    return (bool.contents || '').trim() === 'true' ? 'True' : 'False';
                }
                return node.contents || '';
            }
            return '';
        }

        function isEmptySlotNode(node) {
            return !node || (node.tag === 'l' && node.children.length === 0 && node.contents === '');
        }

        function exprFromNode(node, ctx) {
            if (!node) {
                return 'None';
            }
            if (node.tag === 'l') {
                const opt = node.children.find(c => c.tag === 'option');
                if (opt) {
                    return pyStringLiteral(opt.contents || '');
                }
                const bool = node.children.find(c => c.tag === 'bool');
                if (bool) {
                    return (bool.contents || '').trim() === 'true' ? 'True' : 'False';
                }
                const raw = node.contents || '';
                if (raw === '') {
                    if (ctx && ctx.implicitRingParams) {
                        const pName = '_x' + (ctx.implicitRingParams.length ? (ctx.implicitRingParams.length + 1) : '');
                        ctx.implicitRingParams.push(pName);
                        return pName;
                    }
                    return '""';
                }
                if (/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw.trim()) &&
                        !(ctx && ctx.forceString)) {
                    return raw.trim();
                }
                return pyStringLiteral(raw);
            }
            if (node.tag === 'color') {
                const parts = (node.contents || '0,0,0,1').split(',');
                return pyStringLiteral(rgbToHex(parts[0], parts[1], parts[2]));
            }
            if (node.tag === 'list') {
                return '[' + node.children.map(c => exprFromNode(c, ctx)).join(', ') + ']';
            }
            if (node.tag === 'autolambda' && node.children[0]) {
                return exprFromNode(node.children[0], ctx);
            }
            if (node.tag === 'script' && node.children[0]) {
                return exprFromNode(node.children[0], ctx);
            }
            if (node.tag === 'custom-block') {
                return customBlockExpr(node, ctx);
            }
            if (node.tag !== 'block') {
                return 'None';
            }

            if (Object.prototype.hasOwnProperty.call(node.attributes, 'var')) {
                return sanitizeIdentifier(node.attributes['var'], '_var');
            }

            const sel = node.attributes.s;
            const ch = node.children.filter(c => c.tag !== 'comment' && c.tag !== 'variables');

            switch (sel) {
                case 'reportBoolean': {
                    if (ch[0]) {
                        const b = slotOptionOrText(ch[0]);
                        return (b === 'True' || b === 'true') ? 'True' : 'False';
                    }
                    return 'True';
                }
                case 'reportFalse':
                    return 'False';

                case 'reifyReporter':
                case 'reifyPredicate': {
                    const info = extractRingInfo(node, ctx);
                    return 'lambda ' + info.params.join(', ') + ': ' + info.bodyExpr;
                }

                case 'reportMap': {
                    const ringNode = ch[0];
                    const seqNode = ch[1];
                    if (ringNode && ringNode.tag === 'block' &&
                            (ringNode.attributes.s === 'reifyReporter' ||
                             ringNode.attributes.s === 'reifyPredicate')) {
                        const mapInfo = extractRingInfo(ringNode, ctx);
                        if (mapInfo.params.length === 1) {
                            const v = mapInfo.params[0];
                            // Detect map(ring, keep(predRing, seq)) -> [elt for v in seq if cond]
                            if (seqNode && seqNode.tag === 'block' &&
                                    seqNode.attributes.s === 'reportKeep') {
                                const keepCh = seqNode.children.filter(c => c.tag !== 'comment');
                                if (keepCh[0] && keepCh[0].tag === 'block') {
                                    const keepInfo = extractRingInfo(keepCh[0], ctx);
                                    if (keepInfo.params.length === 1 && keepInfo.params[0] === v) {
                                        return '[' + mapInfo.bodyExpr + ' for ' + v + ' in ' +
                                            exprFromNode(keepCh[1], ctx) + ' if ' + keepInfo.bodyExpr + ']';
                                    }
                                }
                            }
                            return '[' + mapInfo.bodyExpr + ' for ' + v + ' in ' +
                                exprFromNode(seqNode, ctx) + ']';
                        }
                    }
                    return 'list(map(' + exprFromNode(ringNode, ctx) + ', ' +
                        exprFromNode(seqNode, ctx) + '))';
                }

                case 'reportKeep': {
                    const ringNode = ch[0];
                    const seqNode = ch[1];
                    if (ringNode && ringNode.tag === 'block' &&
                            (ringNode.attributes.s === 'reifyPredicate' ||
                             ringNode.attributes.s === 'reifyReporter')) {
                        const keepInfo = extractRingInfo(ringNode, ctx);
                        if (keepInfo.params.length === 1) {
                            const v = keepInfo.params[0];
                            return '[' + v + ' for ' + v + ' in ' +
                                exprFromNode(seqNode, ctx) + ' if ' + keepInfo.bodyExpr + ']';
                        }
                    }
                    return 'list(filter(' + exprFromNode(ringNode, ctx) + ', ' +
                        exprFromNode(seqNode, ctx) + '))';
                }

                case 'reportCombine': {
                    usedImports.add('from functools import reduce');
                    return 'reduce(' + exprFromNode(ch[1], ctx) + ', ' +
                        exprFromNode(ch[0], ctx) + ')';
                }

                case 'reportFindFirst': {
                    usedImports.add('import snap');
                    return 'snap.find_first(' + exprFromNode(ch[0], ctx) + ', ' +
                        exprFromNode(ch[1], ctx) + ')';
                }

                case 'evaluate': {
                    const fnNode = ch[0];
                    const argItems = (ch[1] && ch[1].tag === 'list') ? ch[1].children : [];
                    const argsPy = argItems.map(a => exprFromNode(a, ctx)).join(', ');
                    if (fnNode && fnNode.tag === 'block' &&
                            Object.prototype.hasOwnProperty.call(fnNode.attributes, 'var')) {
                        return sanitizeIdentifier(fnNode.attributes['var']) + '(' + argsPy + ')';
                    }
                    if (fnNode && fnNode.tag === 'block' &&
                            (fnNode.attributes.s === 'reifyReporter' ||
                             fnNode.attributes.s === 'reifyPredicate')) {
                        return '(' + exprFromNode(fnNode, ctx) + ')(' + argsPy + ')';
                    }
                    usedImports.add('import snap');
                    return 'snap.call(' + exprFromNode(fnNode, ctx) +
                        (argsPy ? ', ' + argsPy : '') + ')';
                }

                case 'reportVariadicSum':
                case 'reportSum': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    if (!items.length) {
                        return '0';
                    }
                    if (items.length === 1) {
                        return exprFromNode(items[0], ctx);
                    }
                    return '(' + items.map(i => exprFromNode(i, ctx)).join(' + ') + ')';
                }

                case 'reportDifference': {
                    if (ch[0] && ch[0].tag === 'l' && (ch[0].contents || '').trim() === '0') {
                        return '(-' + exprFromNode(ch[1], ctx) + ')';
                    }
                    return '(' + exprFromNode(ch[0], ctx) + ' - ' + exprFromNode(ch[1], ctx) + ')';
                }

                case 'reportVariadicProduct':
                case 'reportProduct': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    if (!items.length) {
                        return '1';
                    }
                    if (items.length === 1) {
                        return exprFromNode(items[0], ctx);
                    }
                    return '(' + items.map(i => exprFromNode(i, ctx)).join(' * ') + ')';
                }

                case 'reportQuotient':
                    return '(' + exprFromNode(ch[0], ctx) + ' / ' + exprFromNode(ch[1], ctx) + ')';

                case 'reportModulus':
                    return '(' + exprFromNode(ch[0], ctx) + ' % ' + exprFromNode(ch[1], ctx) + ')';

                case 'reportPower':
                    return '(' + exprFromNode(ch[0], ctx) + ' ** ' + exprFromNode(ch[1], ctx) + ')';

                case 'reportRound':
                    return 'round(' + exprFromNode(ch[0], ctx) + ')';

                case 'reportMonadic': {
                    const op = slotOptionOrText(ch[0]);
                    const arg = exprFromNode(ch[1], ctx);
                    if (op === 'abs') { return 'abs(' + arg + ')'; }
                    if (op === 'neg') { return '(-' + arg + ')'; }
                    if (op === 'sqrt') { usedImports.add('import math'); return 'math.sqrt(' + arg + ')'; }
                    if (op === 'floor') { usedImports.add('import math'); return 'math.floor(' + arg + ')'; }
                    if (op === 'ceiling') { usedImports.add('import math'); return 'math.ceil(' + arg + ')'; }
                    if (op === 'ln') { usedImports.add('import math'); return 'math.log(' + arg + ')'; }
                    if (op === 'log') { usedImports.add('import math'); return 'math.log10(' + arg + ')'; }
                    if (op === 'e^') { usedImports.add('import math'); return 'math.exp(' + arg + ')'; }
                    if (['sin', 'cos', 'tan', 'asin', 'acos', 'atan'].includes(op)) {
                        usedImports.add('import snap');
                        return 'snap.' + op + '_deg(' + arg + ')';
                    }
                    usedImports.add('import math');
                    return 'math.sqrt(' + arg + ')';
                }

                case 'reportVariadicMin':
                case 'reportMin': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    return 'min(' + items.map(i => exprFromNode(i, ctx)).join(', ') + ')';
                }

                case 'reportVariadicMax':
                case 'reportMax': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    return 'max(' + items.map(i => exprFromNode(i, ctx)).join(', ') + ')';
                }

                case 'reportRandom': {
                    usedImports.add('import random');
                    return 'random.randint(' + exprFromNode(ch[0], ctx) + ', ' +
                        exprFromNode(ch[1], ctx) + ')';
                }

                case 'reportVariadicEquals':
                case 'reportEquals':
                    return emitVariadicCompare(ch, '==', ctx);
                case 'reportVariadicNotEquals':
                    return emitVariadicCompare(ch, '!=', ctx);
                case 'reportVariadicLessThan':
                case 'reportLessThan':
                    return emitVariadicCompare(ch, '<', ctx);
                case 'reportVariadicLessThanOrEquals':
                    return emitVariadicCompare(ch, '<=', ctx);
                case 'reportVariadicGreaterThan':
                case 'reportGreaterThan':
                    return emitVariadicCompare(ch, '>', ctx);
                case 'reportVariadicGreaterThanOrEquals':
                    return emitVariadicCompare(ch, '>=', ctx);
                case 'reportVariadicIsIdentical':
                    return emitVariadicCompare(ch, 'is', ctx);

                case 'reportVariadicAnd':
                case 'reportAnd': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    if (!items.length) { return 'True'; }
                    return '(' + items.map(i => exprFromNode(i, ctx)).join(' and ') + ')';
                }

                case 'reportVariadicOr':
                case 'reportOr': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    if (!items.length) { return 'False'; }
                    return '(' + items.map(i => exprFromNode(i, ctx)).join(' or ') + ')';
                }

                case 'reportNot':
                    return '(not ' + exprFromNode(ch[0], ctx) + ')';

                case 'reportIfElse':
                    return '(' + exprFromNode(ch[1], ctx) + ' if ' +
                        exprFromNode(ch[0], ctx) + ' else ' + exprFromNode(ch[2], ctx) + ')';

                case 'reportJoinWords': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
                    if (items.length === 0) {
                        return '""';
                    }
                    if (items.length === 1) {
                        if (items[0].tag === 'l') {
                            return exprFromNode(items[0], ctx);
                        }
                        return 'str(' + exprFromNode(items[0], ctx) + ')';
                    }
                    return '(' + items.map(i => {
                        if (i.tag === 'l') {
                            return pyStringLiteral(i.contents || '');
                        }
                        return 'str(' + exprFromNode(i, ctx) + ')';
                    }).join(' + ') + ')';
                }

                case 'reportTextSplit':
                    return exprFromNode(ch[0], ctx) + '.split(' +
                        exprFromNode(ch[1], Object.assign({}, ctx, { forceString: true })) + ')';

                case 'reportTextAttribute':
                case 'reportStringSize': {
                    const txt = sel === 'reportStringSize' ? ch[0] : ch[1];
                    return 'len(' + exprFromNode(txt, ctx) + ')';
                }

                case 'reportUnicode':
                    return 'ord(' + exprFromNode(ch[0], Object.assign({}, ctx, { forceString: true })) + ')';

                case 'reportUnicodeAsLetter':
                    return 'chr(' + exprFromNode(ch[0], ctx) + ')';

                case 'reportNewList': {
                    const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : [];
                    return '[' + items.map(i => exprFromNode(i, ctx)).join(', ') + ']';
                }

                case 'reportNumbers': {
                    const a = exprFromNode(ch[0], ctx);
                    const b = addOnePyStr(ch[1], ctx);
                    return 'list(range(' + a + ', ' + b + '))';
                }

                case 'reportListItem': {
                    const pyIdx = minusOnePyStr(ch[0], ctx);
                    return exprFromNode(ch[1], ctx) + '[' + pyIdx + ']';
                }

                case 'reportCDR':
                    return exprFromNode(ch[0], ctx) + '[1:]';

                case 'reportListAttribute':
                case 'reportListLength': {
                    const lst = sel === 'reportListLength' ? ch[0] : ch[1];
                    const attr = sel === 'reportListLength' ? 'length' : slotOptionOrText(ch[0]);
                    if (!attr || attr === 'length') {
                        return 'len(' + exprFromNode(lst, ctx) + ')';
                    }
                    usedImports.add('import snap');
                    return 'snap.list_attr(' + pyStringLiteral(attr) + ', ' + exprFromNode(lst, ctx) + ')';
                }

                case 'reportListContainsItem':
                    return '(' + exprFromNode(ch[1], ctx) + ' in ' + exprFromNode(ch[0], ctx) + ')';

                case 'reportListIsEmpty':
                    return '(len(' + exprFromNode(ch[0], ctx) + ') == 0)';

                // Turtle & Snap! reporters
                case 'xPosition':
                    usedImports.add('import turtle');
                    return 'turtle.xcor()';
                case 'yPosition':
                    usedImports.add('import turtle');
                    return 'turtle.ycor()';
                case 'direction':
                    usedImports.add('import turtle');
                    return 'turtle.heading()';
                case 'getPosition':
                    usedImports.add('import turtle');
                    return 'turtle.position()';
                case 'getPenDown':
                    usedImports.add('import turtle');
                    return 'turtle.isdown()';
                case 'reportShown':
                    usedImports.add('import turtle');
                    return 'turtle.isvisible()';
                case 'getScale':
                    usedImports.add('import snap');
                    return 'snap.size()';
                case 'getCostumeIdx':
                    usedImports.add('import snap');
                    return 'snap.costume_number()';
                case 'getLastAnswer':
                case 'reportLastAnswer':
                    usedImports.add('import snap');
                    return 'snap.answer()';
                case 'reportMouseX':
                    usedImports.add('import snap');
                    return 'snap.mouse_x()';
                case 'reportMouseY':
                    usedImports.add('import snap');
                    return 'snap.mouse_y()';
                case 'reportMouseDown':
                    usedImports.add('import snap');
                    return 'snap.mouse_down()';
                case 'getTimer':
                case 'reportTimer':
                    usedImports.add('import snap');
                    return 'snap.timer()';
                case 'reportKeyPressed':
                    usedImports.add('import snap');
                    return 'snap.key_pressed(' + exprFromNode(ch[0], Object.assign({}, ctx, { forceString: true })) + ')';
                case 'reportTouchingObject':
                    usedImports.add('import snap');
                    return 'snap.touching(' + exprFromNode(ch[0], Object.assign({}, ctx, { forceString: true })) + ')';

                case 'reportApplyExtension': {
                    const extName = slotOptionOrText(ch[0]);
                    const extArgs = (ch[1] && ch[1].tag === 'list') ? ch[1].children : [];
                    if (extName.startsWith('py_eval') && extArgs[0]) {
                        return '(' + (slotOptionOrText(extArgs[0]) || 'None') + ')';
                    }
                    if (extName.startsWith('py_call') && extArgs[0]) {
                        const fn = slotOptionOrText(extArgs[0]) || 'fn';
                        const callArgs = (extArgs[1] && extArgs[1].tag === 'list') ?
                            extArgs[1].children.map(a => exprFromNode(a, ctx)).join(', ') : '';
                        return fn + '(' + callArgs + ')';
                    }
                    usedImports.add('import snap');
                    return 'snap.extension(' + pyStringLiteral(extName) +
                        (extArgs.length ? ', ' + extArgs.map(a => exprFromNode(a, ctx)).join(', ') : '') + ')';
                }

                default: {
                    usedImports.add('import snap');
                    const args = ch.map(c => exprFromNode(c, ctx)).join(', ');
                    return 'snap.primitive(' + pyStringLiteral(sel) + (args ? ', ' + args : '') + ')';
                }
            }
        }

        function emitVariadicCompare(ch, pyOp, ctx) {
            const items = (ch[0] && ch[0].tag === 'list') ? ch[0].children : ch;
            if (items.length < 2) {
                return 'True';
            }
            return '(' + items.map(i => exprFromNode(i, ctx)).join(' ' + pyOp + ' ') + ')';
        }

        function extractRingInfo(ringNode, outerCtx) {
            const ch = ringNode.children.filter(c => c.tag !== 'comment');
            const bodyNode = ch[0];
            const paramsListNode = ch[1];
            const explicitParams = (paramsListNode && paramsListNode.tag === 'list') ?
                paramsListNode.children
                    .map(c => sanitizeIdentifier(slotOptionOrText(c), ''))
                    .filter(Boolean) : [];
            if (explicitParams.length > 0) {
                return {
                    params: explicitParams,
                    bodyExpr: exprFromNode(bodyNode, outerCtx)
                };
            }
            const implicitRingParams = [];
            const bodyExpr = exprFromNode(
                bodyNode,
                Object.assign({}, outerCtx, { implicitRingParams })
            );
            return {
                params: implicitRingParams.length ? implicitRingParams : ['_x'],
                bodyExpr
            };
        }

        function addOnePyStr(node, ctx) {
            if (!node) {
                return '1';
            }
            if (node.tag === 'l' && /^-?\d+$/.test((node.contents || '').trim())) {
                return String(parseInt(node.contents.trim(), 10) + 1);
            }
            if (node.tag === 'block' && node.attributes.s === 'reportDifference') {
                const c = node.children.filter(x => x.tag !== 'comment');
                if (c[1] && c[1].tag === 'l' && (c[1].contents || '').trim() === '1') {
                    return exprFromNode(c[0], ctx);
                }
            }
            return '(' + exprFromNode(node, ctx) + ' + 1)';
        }

        function minusOnePyStr(node, ctx) {
            if (!node) {
                return '0';
            }
            if (node.tag === 'l' && /^-?\d+$/.test((node.contents || '').trim())) {
                return String(parseInt(node.contents.trim(), 10) - 1);
            }
            if (node.tag === 'block' &&
                    (node.attributes.s === 'reportVariadicSum' || node.attributes.s === 'reportSum')) {
                const c = node.children.filter(x => x.tag !== 'comment');
                const items = (c[0] && c[0].tag === 'list') ? c[0].children : c;
                if (items.length === 2 && items[1].tag === 'l' &&
                        (items[1].contents || '').trim() === '1') {
                    return exprFromNode(items[0], ctx);
                }
            }
            return '(' + exprFromNode(node, ctx) + ' - 1)';
        }

        function customBlockExpr(node, ctx) {
            const spec = node.attributes.s || '';
            const ch = node.children.filter(c => c.tag !== 'comment' && c.tag !== 'variables');
            if (spec === PYTHON_HELPER_SPECS.EVAL) {
                return '(' + (slotOptionOrText(ch[0]) || 'None') + ')';
            }
            if (spec === PYTHON_HELPER_SPECS.CALL) {
                const fn = slotOptionOrText(ch[0]) || 'fn';
                const args = (ch[1] && ch[1].tag === 'list') ?
                    ch[1].children.map(a => exprFromNode(a, ctx)).join(', ') : '';
                return fn + '(' + args + ')';
            }
            if (customSpecToPyName.has(spec)) {
                const info = customSpecToPyName.get(spec);
                return info.pyName + '(' + ch.map(c => exprFromNode(c, ctx)).join(', ') + ')';
            }
            const fallbackName = parseCustomSpecWords(spec);
            return fallbackName + '(' + ch.map(c => exprFromNode(c, ctx)).join(', ') + ')';
        }

        // Line writer with exact sourceMap tracking
        const bodyLines = [];
        const rawSourceMap = []; // { startLine, endLine, scriptIndex, blockIndex, selector, blockPath }

        function pushLines(text, indentLevel, meta) {
            const pad = '    '.repeat(indentLevel);
            const rawLines = String(text).replace(/\r\n|\r/g, '\n').split('\n');
            const startLine = bodyLines.length + 1;
            rawLines.forEach(line => {
                bodyLines.push(line.length ? (pad + line) : '');
            });
            const endLine = bodyLines.length;
            if (meta) {
                rawSourceMap.push(Object.assign({ startLine, endLine }, meta));
            }
        }

        function emitScriptBlocks(blockNodes, indentLevel, scriptIndex) {
            if (!blockNodes || !blockNodes.length) {
                pushLines('pass', indentLevel, { scriptIndex, blockIndex: 0, selector: 'pass' });
                return;
            }
            let emittedAny = false;
            blockNodes.forEach((bNode, bIdx) => {
                const meta = {
                    scriptIndex,
                    blockIndex: bIdx,
                    selector: bNode.attributes && bNode.attributes.s ?
                        bNode.attributes.s : bNode.tag,
                    blockRef: bNode._liveBlock || null
                };
                const didEmit = emitBlockStmt(bNode, indentLevel, meta, scriptIndex);
                if (didEmit) {
                    emittedAny = true;
                }
            });
            if (!emittedAny) {
                pushLines('pass', indentLevel, { scriptIndex, blockIndex: 0, selector: 'pass' });
            }
        }

        function emitBlockStmt(node, indentLevel, meta, scriptIndex) {
            if (!node) {
                return false;
            }
            if (node.tag === 'custom-block') {
                const spec = node.attributes.s || '';
                const ch = node.children.filter(c => c.tag !== 'comment' && c.tag !== 'variables');
                if (spec === PYTHON_HELPER_SPECS.CLASS) {
                    const clsName = sanitizeIdentifier(slotOptionOrText(ch[0]), 'MyClass');
                    const bases = (slotOptionOrText(ch[1]) || '').trim();
                    const body = slotOptionOrText(ch[2]) || 'pass';
                    const header = 'class ' + clsName + (bases ? '(' + bases + ')' : '') + ':';
                    pushLines(header + '\n' + indentLines(body, 4), indentLevel, meta);
                    return true;
                }
                if (spec === PYTHON_HELPER_SPECS.DECORATED) {
                    const decs = (slotOptionOrText(ch[0]) || '@decorator').trim();
                    const body = (slotOptionOrText(ch[1]) || 'def fn():\n    pass').trim();
                    pushLines(decs + '\n' + body, indentLevel, meta);
                    return true;
                }
                if (spec === PYTHON_HELPER_SPECS.IMPORT) {
                    const imp = (slotOptionOrText(ch[0]) || '').trim();
                    if (imp) {
                        pushLines(imp, indentLevel, meta);
                        return true;
                    }
                    return false;
                }
                if (spec === PYTHON_HELPER_SPECS.PRINT) {
                    const items = (ch[0] && ch[0].tag === 'list') ?
                        ch[0].children.map(c => exprFromNode(c, {})) : [];
                    pushLines('print(' + items.join(', ') + ')', indentLevel, meta);
                    return true;
                }
                if (spec === PYTHON_HELPER_SPECS.EXEC) {
                    const rawCode = (slotOptionOrText(ch[0]) || 'pass').trim();
                    pushLines(rawCode, indentLevel, meta);
                    return true;
                }
                pushLines(customBlockExpr(node, {}), indentLevel, meta);
                return true;
            }

            if (node.tag !== 'block') {
                return false;
            }

            if (Object.prototype.hasOwnProperty.call(node.attributes, 'var')) {
                pushLines(sanitizeIdentifier(node.attributes['var']), indentLevel, meta);
                return true;
            }

            const sel = node.attributes.s;
            const ch = node.children.filter(c => c.tag !== 'comment' && c.tag !== 'variables');

            switch (sel) {
                case 'doDeclareVariables':
                    // Handled implicitly by Python variable assignment
                    return false;

                case 'doSetVar': {
                    const varName = sanitizeIdentifier(slotOptionOrText(ch[0]), '_var');
                    pushLines(varName + ' = ' + exprFromNode(ch[1], {}), indentLevel, meta);
                    return true;
                }

                case 'doChangeVar': {
                    const varName = sanitizeIdentifier(slotOptionOrText(ch[0]), '_var');
                    pushLines(varName + ' += ' + exprFromNode(ch[1], {}), indentLevel, meta);
                    return true;
                }

                case 'doShowVar': {
                    usedImports.add('import snap');
                    pushLines('snap.show_var(' + pyStringLiteral(slotOptionOrText(ch[0])) + ')', indentLevel, meta);
                    return true;
                }

                case 'doHideVar': {
                    usedImports.add('import snap');
                    pushLines('snap.hide_var(' + pyStringLiteral(slotOptionOrText(ch[0])) + ')', indentLevel, meta);
                    return true;
                }

                case 'doReport':
                    pushLines('return ' + (isEmptySlotNode(ch[0]) ? '' : exprFromNode(ch[0], {})).trim(), indentLevel, meta);
                    return true;

                case 'doIf': {
                    const cond = exprFromNode(ch[0], {});
                    pushLines('if ' + cond + ':', indentLevel, meta);
                    const cBlocks = (ch[1] && ch[1].tag === 'script') ? ch[1].children : [];
                    emitScriptBlocks(cBlocks, indentLevel + 1, scriptIndex);
                    // Handle Snap! v10+ variadic elseif pairs in ch[2] if present
                    if (ch[2] && ch[2].tag === 'list' && ch[2].children.length) {
                        for (let i = 0; i < ch[2].children.length; i += 2) {
                            const elifCond = exprFromNode(ch[2].children[i], {});
                            const elifScript = ch[2].children[i + 1];
                            pushLines('elif ' + elifCond + ':', indentLevel, meta);
                            emitScriptBlocks(
                                (elifScript && elifScript.tag === 'script') ? elifScript.children : [],
                                indentLevel + 1,
                                scriptIndex
                            );
                        }
                    }
                    return true;
                }

                case 'doIfElse': {
                    const cond = exprFromNode(ch[0], {});
                    pushLines('if ' + cond + ':', indentLevel, meta);
                    const thenBlocks = (ch[1] && ch[1].tag === 'script') ? ch[1].children : [];
                    emitScriptBlocks(thenBlocks, indentLevel + 1, scriptIndex);
                    const elseBlocks = (ch[2] && ch[2].tag === 'script') ? ch[2].children : [];
                    if (elseBlocks.length === 1 && elseBlocks[0].tag === 'block' &&
                            (elseBlocks[0].attributes.s === 'doIf' ||
                             elseBlocks[0].attributes.s === 'doIfElse')) {
                        // Emit clean `elif` instead of nested `else: if:`
                        emitElifChain(elseBlocks[0], indentLevel, scriptIndex);
                    } else {
                        pushLines('else:', indentLevel);
                        emitScriptBlocks(elseBlocks, indentLevel + 1, scriptIndex);
                    }
                    return true;
                }

                case 'doRepeat': {
                    pushLines('for _ in range(' + exprFromNode(ch[0], {}) + '):', indentLevel, meta);
                    const body = (ch[1] && ch[1].tag === 'script') ? ch[1].children : [];
                    emitScriptBlocks(body, indentLevel + 1, scriptIndex);
                    return true;
                }

                case 'doFor': {
                    const v = sanitizeIdentifier(slotOptionOrText(ch[0]), 'i');
                    const startPy = exprFromNode(ch[1], {});
                    const endPlusOne = addOnePyStr(ch[2], {});
                    pushLines('for ' + v + ' in range(' + startPy + ', ' + endPlusOne + '):', indentLevel, meta);
                    const body = (ch[3] && ch[3].tag === 'script') ? ch[3].children : [];
                    emitScriptBlocks(body, indentLevel + 1, scriptIndex);
                    return true;
                }

                case 'doForEach': {
                    const v = sanitizeIdentifier(slotOptionOrText(ch[0]), 'item');
                    pushLines('for ' + v + ' in ' + exprFromNode(ch[1], {}) + ':', indentLevel, meta);
                    const body = (ch[2] && ch[2].tag === 'script') ? ch[2].children : [];
                    emitScriptBlocks(body, indentLevel + 1, scriptIndex);
                    return true;
                }

                case 'doForever': {
                    pushLines('while True:', indentLevel, meta);
                    const body = (ch[0] && ch[0].tag === 'script') ? ch[0].children : [];
                    emitScriptBlocks(body, indentLevel + 1, scriptIndex);
                    return true;
                }

                case 'doUntil': {
                    let whileCond;
                    if (ch[0] && ch[0].tag === 'block' && ch[0].attributes.s === 'reportNot') {
                        const inner = ch[0].children.filter(c => c.tag !== 'comment')[0];
                        whileCond = exprFromNode(inner, {});
                    } else {
                        whileCond = 'not (' + exprFromNode(ch[0], {}) + ')';
                    }
                    pushLines('while ' + whileCond + ':', indentLevel, meta);
                    const body = (ch[1] && ch[1].tag === 'script') ? ch[1].children : [];
                    emitScriptBlocks(body, indentLevel + 1, scriptIndex);
                    return true;
                }

                case 'doWarp': {
                    usedImports.add('import snap');
                    pushLines('with snap.warp():', indentLevel, meta);
                    const body = (ch[0] && ch[0].tag === 'script') ? ch[0].children : [];
                    emitScriptBlocks(body, indentLevel + 1, scriptIndex);
                    return true;
                }

                // Turtle & Motion commands
                case 'forward':
                    usedImports.add('import turtle');
                    pushLines('turtle.forward(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'turn':
                    usedImports.add('import turtle');
                    pushLines('turtle.right(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'turnLeft':
                    usedImports.add('import turtle');
                    pushLines('turtle.left(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'gotoXY':
                    usedImports.add('import turtle');
                    pushLines('turtle.goto(' + exprFromNode(ch[0], {}) + ', ' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;
                case 'doGotoObject':
                    usedImports.add('import snap');
                    pushLines('snap.goto(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'doGlide':
                    usedImports.add('import snap');
                    pushLines('snap.glide(' + exprFromNode(ch[0], {}) + ', ' + exprFromNode(ch[1], {}) + ', ' + exprFromNode(ch[2], {}) + ')', indentLevel, meta);
                    return true;
                case 'setXPosition':
                    usedImports.add('import turtle');
                    pushLines('turtle.setx(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'setYPosition':
                    usedImports.add('import turtle');
                    pushLines('turtle.sety(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'changeXPosition':
                    usedImports.add('import snap');
                    pushLines('snap.change_x(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'changeYPosition':
                    usedImports.add('import snap');
                    pushLines('snap.change_y(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'setHeading':
                    usedImports.add('import turtle');
                    pushLines('turtle.setheading(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doFaceTowards':
                    usedImports.add('import snap');
                    pushLines('snap.point_towards(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'bounceOffEdge':
                    usedImports.add('import snap');
                    pushLines('snap.bounce_on_edge()', indentLevel, meta);
                    return true;

                // Pen commands
                case 'down':
                    usedImports.add('import turtle');
                    pushLines('turtle.pendown()', indentLevel, meta);
                    return true;
                case 'up':
                    usedImports.add('import turtle');
                    pushLines('turtle.penup()', indentLevel, meta);
                    return true;
                case 'clear':
                    usedImports.add('import turtle');
                    pushLines('turtle.clear()', indentLevel, meta);
                    return true;
                case 'setSize':
                    usedImports.add('import turtle');
                    pushLines('turtle.pensize(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'changeSize':
                    usedImports.add('import snap');
                    pushLines('snap.change_pen_size(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'setColor':
                    usedImports.add('import turtle');
                    pushLines('turtle.pencolor(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doStamp':
                    usedImports.add('import turtle');
                    pushLines('turtle.stamp()', indentLevel, meta);
                    return true;
                case 'floodFill':
                    usedImports.add('import turtle');
                    pushLines('turtle.fill()', indentLevel, meta);
                    return true;
                case 'write':
                    usedImports.add('import turtle');
                    pushLines('turtle.write(' + exprFromNode(ch[0], {}) + ', size=' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;

                // Looks, Sound, Control, Sensing, List commands
                case 'bubble':
                    usedImports.add('import snap');
                    pushLines('snap.say(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doSayFor':
                    usedImports.add('import snap');
                    pushLines('snap.say(' + exprFromNode(ch[0], {}) + ', ' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;
                case 'doThink':
                    usedImports.add('import snap');
                    pushLines('snap.think(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doThinkFor':
                    usedImports.add('import snap');
                    pushLines('snap.think(' + exprFromNode(ch[0], {}) + ', ' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;
                case 'show':
                    usedImports.add('import turtle');
                    pushLines('turtle.showturtle()', indentLevel, meta);
                    return true;
                case 'hide':
                    usedImports.add('import turtle');
                    pushLines('turtle.hideturtle()', indentLevel, meta);
                    return true;
                case 'doSwitchToCostume':
                    usedImports.add('import snap');
                    pushLines('snap.switch_costume(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'doWearNextCostume':
                    usedImports.add('import snap');
                    pushLines('snap.next_costume()', indentLevel, meta);
                    return true;
                case 'setScale':
                    usedImports.add('import snap');
                    pushLines('snap.set_size(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'changeScale':
                    usedImports.add('import snap');
                    pushLines('snap.change_size(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'setEffect':
                    usedImports.add('import snap');
                    pushLines('snap.set_effect(' + exprFromNode(ch[0], { forceString: true }) + ', ' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;
                case 'changeEffect':
                    usedImports.add('import snap');
                    pushLines('snap.change_effect(' + exprFromNode(ch[0], { forceString: true }) + ', ' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;
                case 'clearEffects':
                    usedImports.add('import snap');
                    pushLines('snap.clear_effects()', indentLevel, meta);
                    return true;
                case 'playSound':
                    usedImports.add('import snap');
                    pushLines('snap.play_sound(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'doPlaySoundUntilDone':
                    usedImports.add('import snap');
                    pushLines('snap.play_sound_until_done(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'doStopAllSounds':
                    usedImports.add('import snap');
                    pushLines('snap.stop_all_sounds()', indentLevel, meta);
                    return true;
                case 'doPlayNote':
                    usedImports.add('import snap');
                    pushLines('snap.play_note(' + exprFromNode(ch[0], {}) + ', ' + exprFromNode(ch[1], {}) + ')', indentLevel, meta);
                    return true;
                case 'doRest':
                    usedImports.add('import snap');
                    pushLines('snap.rest(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doWait':
                    usedImports.add('import snap');
                    pushLines('snap.wait(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doWaitUntil':
                    usedImports.add('import snap');
                    pushLines('snap.wait_until(lambda: ' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doBroadcast':
                    usedImports.add('import snap');
                    pushLines('snap.broadcast(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'doBroadcastAndWait':
                    usedImports.add('import snap');
                    pushLines('snap.broadcast_and_wait(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'createClone':
                    usedImports.add('import snap');
                    pushLines('snap.clone(' + exprFromNode(ch[0], { forceString: true }) + ')', indentLevel, meta);
                    return true;
                case 'removeClone':
                    usedImports.add('import snap');
                    pushLines('snap.delete_clone()', indentLevel, meta);
                    return true;
                case 'doStopThis': {
                    const choice = slotOptionOrText(ch[0]) || 'all';
                    if (choice === 'this block') {
                        pushLines('break', indentLevel, meta);
                    } else {
                        usedImports.add('import snap');
                        pushLines('snap.stop(' + pyStringLiteral(choice) + ')', indentLevel, meta);
                    }
                    return true;
                }
                case 'doAsk':
                    usedImports.add('import snap');
                    pushLines('snap.ask(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doResetTimer':
                    usedImports.add('import snap');
                    pushLines('snap.reset_timer()', indentLevel, meta);
                    return true;

                // List mutation commands
                case 'doAddToList':
                    pushLines(exprFromNode(ch[1], {}) + '.append(' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doInsertInList':
                    pushLines(exprFromNode(ch[2], {}) + '.insert(' + minusOnePyStr(ch[1], {}) + ', ' + exprFromNode(ch[0], {}) + ')', indentLevel, meta);
                    return true;
                case 'doDeleteFromList': {
                    const opt = slotOptionOrText(ch[0]);
                    if (opt === 'last') {
                        pushLines(exprFromNode(ch[1], {}) + '.pop()', indentLevel, meta);
                    } else {
                        pushLines('del ' + exprFromNode(ch[1], {}) + '[' + minusOnePyStr(ch[0], {}) + ']', indentLevel, meta);
                    }
                    return true;
                }
                case 'doReplaceInList':
                    pushLines(exprFromNode(ch[1], {}) + '[' + minusOnePyStr(ch[0], {}) + '] = ' + exprFromNode(ch[2], {}), indentLevel, meta);
                    return true;

                case 'doApplyExtension': {
                    const extName = slotOptionOrText(ch[0]);
                    const extArgs = (ch[1] && ch[1].tag === 'list') ? ch[1].children : [];
                    if (extName.startsWith('py_exec') && extArgs[0]) {
                        pushLines(slotOptionOrText(extArgs[0]) || 'pass', indentLevel, meta);
                        return true;
                    }
                    if (extName.startsWith('py_print') && extArgs[0]) {
                        const listItems = extArgs[0].tag === 'list' ?
                            extArgs[0].children.map(a => exprFromNode(a, {})) :
                            [exprFromNode(extArgs[0], {})];
                        pushLines('print(' + listItems.join(', ') + ')', indentLevel, meta);
                        return true;
                    }
                    usedImports.add('import snap');
                    pushLines('snap.extension(' + pyStringLiteral(extName) +
                        (extArgs.length ? ', ' + extArgs.map(a => exprFromNode(a, {})).join(', ') : '') + ')', indentLevel, meta);
                    return true;
                }

                default: {
                    // Reporter block placed directly on canvas or unmapped primitive
                    pushLines(exprFromNode(node, {}), indentLevel, meta);
                    return true;
                }
            }
        }

        function emitElifChain(ifBlock, indentLevel, scriptIndex) {
            const sel = ifBlock.attributes.s;
            const ch = ifBlock.children.filter(c => c.tag !== 'comment' && c.tag !== 'variables');
            const meta = {
                scriptIndex,
                blockIndex: 0,
                selector: sel,
                blockRef: ifBlock._liveBlock || null
            };
            pushLines('elif ' + exprFromNode(ch[0], {}) + ':', indentLevel, meta);
            const thenBlocks = (ch[1] && ch[1].tag === 'script') ? ch[1].children : [];
            emitScriptBlocks(thenBlocks, indentLevel + 1, scriptIndex);
            if (sel === 'doIfElse') {
                const elseBlocks = (ch[2] && ch[2].tag === 'script') ? ch[2].children : [];
                if (elseBlocks.length === 1 && elseBlocks[0].tag === 'block' &&
                        (elseBlocks[0].attributes.s === 'doIf' ||
                         elseBlocks[0].attributes.s === 'doIfElse')) {
                    emitElifChain(elseBlocks[0], indentLevel, scriptIndex);
                } else {
                    pushLines('else:', indentLevel);
                    emitScriptBlocks(elseBlocks, indentLevel + 1, scriptIndex);
                }
            }
        }

        // 1. Emit user-defined custom block definitions first (`def ...:`)
        customDefNodes.forEach((semSpec, idx) => {
            const info = customSpecToPyName.get(semSpec);
            const defScript = info.defNode.children.find(c => c.tag === 'script');
            if (bodyLines.length > 0) {
                bodyLines.push('');
            }
            pushLines(
                'def ' + info.pyName + '(' + info.paramNames.join(', ') + '):',
                0,
                { scriptIndex: -1 - idx, blockIndex: 0, selector: 'customDef:' + info.pyName }
            );
            emitScriptBlocks(defScript ? defScript.children : [], 1, -1 - idx);
        });

        // 2. Emit sprite scripts (hats -> @snap.when_* defs; free stacks -> top-level sections)
        const scriptElements = (scriptsNode.children || []).filter(c => c.tag === 'script');
        let hatCounter = 0;
        let emittedFreeScriptCount = 0;

        scriptElements.forEach((scriptEl, sIdx) => {
            const blocks = scriptEl.children || [];
            if (!blocks.length) {
                return;
            }
            const first = blocks[0];
            const firstSel = (first.tag === 'block') ? first.attributes.s : '';
            const firstCh = (first.children || []).filter(c => c.tag !== 'comment');

            const isHat = [
                'receiveGo', 'receiveKey', 'receiveInteraction',
                'receiveMessage', 'receiveCondition', 'receiveOnClone'
            ].includes(firstSel);

            if (bodyLines.length > 0) {
                bodyLines.push('');
            }

            if (isHat) {
                usedImports.add('import snap');
                hatCounter += 1;
                let decoratorLine = '@snap.when_flag_clicked';
                let fnHeader = 'def on_flag_' + hatCounter + '():';

                if (firstSel === 'receiveGo') {
                    decoratorLine = '@snap.when_flag_clicked';
                    fnHeader = 'def on_flag_' + hatCounter + '():';
                } else if (firstSel === 'receiveKey') {
                    const keyName = slotOptionOrText(firstCh[0]) || 'space';
                    decoratorLine = '@snap.when_key_pressed(' + pyStringLiteral(keyName) + ')';
                    fnHeader = 'def on_key_' + sanitizeIdentifier(keyName, 'key') + '_' + hatCounter + '():';
                } else if (firstSel === 'receiveInteraction') {
                    const inter = slotOptionOrText(firstCh[0]) || 'clicked';
                    if (inter === 'clicked') {
                        decoratorLine = '@snap.when_clicked';
                    } else {
                        decoratorLine = '@snap.when_interaction(' + pyStringLiteral(inter) + ')';
                    }
                    fnHeader = 'def on_' + sanitizeIdentifier(inter, 'event') + '_' + hatCounter + '():';
                } else if (firstSel === 'receiveMessage') {
                    const msg = slotOptionOrText(firstCh[0]) || 'go';
                    const payloadParam = (firstCh[1] && firstCh[1].tag === 'list' && firstCh[1].children[0]) ?
                        sanitizeIdentifier(slotOptionOrText(firstCh[1].children[0]), '') : '';
                    decoratorLine = '@snap.when_message(' + pyStringLiteral(msg) + ')';
                    fnHeader = 'def on_message_' + sanitizeIdentifier(msg, 'msg') + '_' + hatCounter +
                        '(' + payloadParam + '):';
                } else if (firstSel === 'receiveCondition') {
                    decoratorLine = '@snap.when_condition(lambda: ' + exprFromNode(firstCh[0], {}) + ')';
                    fnHeader = 'def on_condition_' + hatCounter + '():';
                } else if (firstSel === 'receiveOnClone') {
                    decoratorLine = '@snap.when_cloned';
                    fnHeader = 'def on_clone_' + hatCounter + '():';
                }

                const hatMeta = {
                    scriptIndex: sIdx,
                    blockIndex: 0,
                    selector: firstSel,
                    blockRef: first._liveBlock || null
                };
                pushLines(decoratorLine + '\n' + fnHeader, 0, hatMeta);
                emitScriptBlocks(blocks.slice(1), 1, sIdx);
            } else {
                if (emittedFreeScriptCount > 0) {
                    pushLines('# --- script ---', 0);
                }
                emittedFreeScriptCount += 1;
                emitScriptBlocks(blocks, 0, sIdx);
            }
        });

        // Prepend auto-imports in deterministic order and shift sourceMap line numbers
        const importOrder = [
            'import snap',
            'import turtle',
            'import math',
            'import random',
            'from functools import reduce'
        ];
        const headerLines = importOrder.filter(imp => usedImports.has(imp));
        let lineOffset = 0;
        let finalLines = bodyLines;
        if (headerLines.length > 0 && bodyLines.length > 0) {
            lineOffset = headerLines.length + 1;
            finalLines = headerLines.concat([''], bodyLines);
        } else if (headerLines.length > 0) {
            finalLines = headerLines;
        }

        const sourceMap = rawSourceMap.map(entry => ({
            startLine: entry.startLine + lineOffset,
            endLine: entry.endLine + lineOffset,
            scriptIndex: entry.scriptIndex,
            blockIndex: entry.blockIndex,
            selector: entry.selector,
            blockMorph: entry.blockRef || null
        }));

        const code = finalLines.join('\n') + (finalLines.length ? '\n' : '');
        return { code, sourceMap };
    }

    // =========================================================================
    // 6. Live Snap! IDE Integration Helpers (`spriteToPython` & `applyPythonToSprite`)
    // =========================================================================

    function attachLiveBlocksToXMLNode(scriptXMLNode, topBlockMorph) {
        if (!scriptXMLNode || !topBlockMorph) {
            return;
        }
        const seq = typeof topBlockMorph.blockSequence === 'function' ?
            topBlockMorph.blockSequence() : [topBlockMorph];
        scriptXMLNode.children.forEach((bNode, i) => {
            if (seq[i]) {
                bNode._liveBlock = seq[i];
            }
        });
    }

    function spriteToPython(sprite, ide, options) {
        if (!sprite) {
            return { code: '', sourceMap: [] };
        }
        const serializer = (ide && ide.serializer) ? ide.serializer : null;
        const scriptsXML = sprite.scriptsOnlyXML();
        const parsedScripts = parseSimpleXML(scriptsXML);

        // Attach live top-level command sequence references for instant cursor->block highlighting
        const liveTopScripts = (sprite.scripts && sprite.scripts.children || [])
            .filter(m => typeof BlockMorph !== 'undefined' && m instanceof BlockMorph);
        if (parsedScripts && parsedScripts.children) {
            const xmlScripts = parsedScripts.children.filter(c => c.tag === 'script');
            xmlScripts.forEach((sNode, i) => {
                if (liveTopScripts[i]) {
                    attachLiveBlocksToXMLNode(sNode, liveTopScripts[i]);
                }
            });
        }

        // Gather user-defined custom blocks (excluding bootstrapped primitives & python helpers)
        const extraBlockDefsXML = [];
        if (serializer) {
            const stage = (ide && ide.stage) || (sprite.parentThatIsA && sprite.parentThatIsA(sprite.constructor));
            const allDefs = []
                .concat((stage && stage.globalBlocks) || [])
                .concat(sprite.customBlocks || []);
            const seen = new Set();
            allDefs.forEach(def => {
                if (!def || (def.isBootstrapped && def.isBootstrapped())) {
                    return;
                }
                const sem = typeof def.blockSpec === 'function' ? def.blockSpec() : '';
                if (!sem || seen.has(sem) || PYTHON_HELPER_SPEC_SET.has(sem)) {
                    return;
                }
                seen.add(sem);
                if (typeof def.toXML === 'function') {
                    extraBlockDefsXML.push(def.toXML(serializer));
                }
            });
        }

        return xmlToPython(parsedScripts, Object.assign({}, options, {
            spriteName: sprite.name,
            extraBlockDefsXML
        }));
    }

    function applyPythonToSprite(pythonCode, sprite, ide, options) {
        if (!sprite || !ide) {
            throw new Error('applyPythonToSprite requires a target sprite and IDE_Morph');
        }
        const stage = ide.stage;
        const knownVars = new Set(
            [].concat(
                (stage && stage.variables && stage.variables.names()) || [],
                (sprite.variables && sprite.variables.names()) || []
            )
        );

        // Gather existing custom blocks already on the stage/sprite so callers can reference them
        const existingCustomBlocks = [];
        const allDefs = []
            .concat((stage && stage.globalBlocks) || [])
            .concat(sprite.customBlocks || []);
        allDefs.forEach(def => {
            if (!def || (def.isBootstrapped && def.isBootstrapped())) {
                return;
            }
            const sem = typeof def.blockSpec === 'function' ? def.blockSpec() : '';
            if (!sem || PYTHON_HELPER_SPEC_SET.has(sem)) {
                return;
            }
            existingCustomBlocks.push({
                fnName: parseCustomSpecWords(def.spec),
                semanticSpec: sem,
                type: def.type || 'command',
                category: def.category || 'other'
            });
        });

        const result = pythonToSnapXML(pythonCode, Object.assign({}, options, {
            knownVars: Array.from(knownVars),
            customBlocks: existingCustomBlocks
        }));

        // Ensure any `global x` variables exist on stage
        if (stage && stage.variables) {
            result.declaredGlobals.forEach(gName => {
                if (!stage.variables.names().includes(gName)) {
                    stage.variables.addVar(gName, 0);
                }
            });
        }

        function installGlobalBlocksXML(blocksXmlString) {
            const loaded = ide.serializer.loadBlocks(blocksXmlString, stage);
            const globals = (loaded && loaded.global) ? loaded.global : [];
            globals.forEach(def => {
                def.receiver = stage;
                stage.globalBlocks.push(def);
                if (typeof stage.replaceDoubleDefinitionsFor === 'function') {
                    stage.replaceDoubleDefinitionsFor(def);
                }
            });
        }

        // Install Python helper blocks if needed and not already present
        if (result.needsPythonModule && stage) {
            const hasPyClass = (stage.globalBlocks || []).some(
                d => typeof d.blockSpec === 'function' &&
                    d.blockSpec() === PYTHON_HELPER_SPECS.CLASS
            );
            if (!hasPyClass) {
                installGlobalBlocksXML(PYTHON_MODULE_BLOCKS_XML);
            }
        }

        // Install or update user `def` custom blocks
        if (result.blocksXML && stage) {
            installGlobalBlocksXML(result.blocksXML);
        }

        // SnapSerializer.loadBlocks() resets `serializer.scene = new Scene()` (whose `.stage`
        // is a fresh empty StageMorph), and `SpriteMorph.prototype.synchScriptsFrom` only sets
        // `scene.stage` if `!this.scene.stage`. Bind `serializer.scene` to the live `stage`
        // so `<custom-block>` references resolve against `stage.globalBlocks`.
        if (ide.serializer && stage) {
            if (typeof Scene === 'function') {
                ide.serializer.scene = new Scene(stage);
            } else if (ide.scene) {
                ide.serializer.scene = ide.scene;
            }
            if (ide.serializer.scene) {
                ide.serializer.scene.stage = stage;
                ide.serializer.scene.targetStage = stage;
            }
        }

        // Synchronize sprite scripts!
        sprite.synchScriptsFrom(result.scriptsXML);
        if (sprite.scripts && typeof sprite.scripts.cleanUp === 'function') {
            sprite.scripts.cleanUp();
        }
        if (ide.flushPaletteCache) {
            ide.flushPaletteCache();
        }
        if (ide.refreshPalette) {
            ide.refreshPalette();
        }
        if (ide.setAccessibleScripts) {
            ide.setAccessibleScripts();
        }

        return result;
    }

    return {
        PySyntaxError,
        PYTHON_HELPER_SPECS,
        PYTHON_MODULE_BLOCKS_XML,
        tokenizePython,
        parsePython,
        pythonToSnapXML,
        xmlToPython,
        spriteToPython,
        applyPythonToSprite
    };
}));
