// Snap! + Python - Python -> blocks
//
//     SnapPython.pythonToBlocks(ast, source, options) -> model
//
// `ast` is CPython's own syntax tree as JSON (py/snapide.py: parse()), so
// this file never parses Python itself. `options`:
//
//     comments     [{line, text, own_line}] from the tokenizer
//     variables    names of the variables that exist in the Snap! project
//     definitions  [{spec, type, category, scope, inputs: ['%s', ...]}]
//                  the custom blocks that exist in the project
//
// The result mirrors the input of blocks-to-python.js:
//
//     {
//         scriptsXML:  '<scripts>...</scripts>',
//         definitions: [{spec, name, xml, scope}],   // from `def`
//         variables:   [{name, value}],              // from `x = 0`
//         verbatim:    number of statements kept as Python code blocks
//     }
//
// Python that has no blocks counterpart is not an error: the smallest
// enclosing statement (or expression) is kept, verbatim, in a "Python
// code" extension block which Snap! runs through the Python runtime.

(function (root) {
    'use strict';

    var SnapPython = root.SnapPython = root.SnapPython || {},
        mapping = SnapPython.mapping,
        util = SnapPython.translateUtil;

    var HEADER_MODULES = new Set(['snap', 'math', 'random', 'functools',
        'time']);

    var COMPARE = {
        Eq: 'reportVariadicEquals',
        NotEq: 'reportVariadicNotEquals',
        Lt: 'reportVariadicLessThan',
        LtE: 'reportVariadicLessThanOrEquals',
        Gt: 'reportVariadicGreaterThan',
        GtE: 'reportVariadicGreaterThanOrEquals'
    };

    var MATH = { // math.<name>(x) -> reportMonadic option
        sqrt: 'sqrt', ceil: 'ceiling', floor: 'floor', log: 'ln',
        log10: 'log', log2: 'lg', exp: 'e^'
    };

    var CSS_COLORS = {
        black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0],
        green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0],
        orange: [255, 165, 0], purple: [128, 0, 128], pink: [255, 192, 203],
        brown: [165, 42, 42], gray: [128, 128, 128], grey: [128, 128, 128],
        cyan: [0, 255, 255], magenta: [255, 0, 255], lime: [0, 255, 0],
        navy: [0, 0, 128], teal: [0, 128, 128], maroon: [128, 0, 0],
        olive: [128, 128, 0], silver: [192, 192, 192], gold: [255, 215, 0],
        violet: [238, 130, 238], indigo: [75, 0, 130],
        turquoise: [64, 224, 208], salmon: [250, 128, 114],
        tan: [210, 180, 140], crimson: [220, 20, 60]
    };

    // blocks-to-python.js names the functions it creates for script-valued
    // rings script, script_2, ...: at module level these stay rings (in a
    // variable) instead of becoming custom blocks
    var RING_NAME = /^script(_\d+)?$/;

    // thrown when a construct has no blocks counterpart; `escape` says how
    // far out the verbatim Python has to reach to stay valid on its own
    function Unsupported(what, escape) {
        this.what = what;
        this.escape = escape || null; // null | 'loop' | 'function'
    }

    function esc(text) {
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;')
            .replace(/\r?\n/g, '&#xD;')
            .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    }

    function L(value) {
        return value === null || value === undefined || value === '' ?
            '<l></l>' : '<l>' + esc(value) + '</l>';
    }

    function OPT(value) {
        return '<l><option>' + esc(value) + '</option></l>';
    }

    function BOOL(value) {
        return '<block s="reportBoolean"><l><bool>' +
            (value ? 'true' : 'false') + '</bool></l></block>';
    }

    function B(selector, inputs) {
        return '<block s="' + selector + '">' + (inputs || []).join('') +
            '</block>';
    }

    function LIST(items) {
        return '<list>' + items.join('') + '</list>';
    }

    function SCRIPT(blocks) {
        return '<script>' + blocks.join('') + '</script>';
    }

    function VAR(name) {
        return '<block var="' + esc(name) + '"/>';
    }

    function withComment(blockXML, text) {
        // attach a comment to (the first block of) some block XML
        var close, comment;
        if (!text || !blockXML) {return blockXML; }
        comment = '<comment w="120" collapsed="false">' + esc(text) +
            '</comment>';
        if (/^<block var="[^"]*"\/>/.test(blockXML)) {return blockXML; }
        // the first block's own closing tag: scan for the matching one
        close = matchingClose(blockXML);
        return close < 0 ? blockXML :
            blockXML.slice(0, close) + comment + blockXML.slice(close);
    }

    function matchingClose(xml) {
        // index of the close tag that ends the element starting at 0
        var re = /<(\/?)(block|custom-block)\b[^>]*?(\/?)>/g,
            depth = 0,
            match;
        while ((match = re.exec(xml))) {
            if (match[3]) {continue; } // self-closing
            if (match[1]) {
                depth -= 1;
                if (depth === 0) {return match.index; }
            } else {
                depth += 1;
            }
        }
        return -1;
    }

    // --- AST helpers ---------------------------------------------------------

    function isName(node, id) {
        return node && node._type === 'Name' && (!id || node.id === id);
    }

    function isConst(node, type) {
        return node && node._type === 'Constant' &&
            (!type || typeof node.value === type);
    }

    function isNumber(node) {
        return isConst(node, 'number') ||
            (node && node._type === 'UnaryOp' && node.op._type === 'USub' &&
                isConst(node.operand, 'number'));
    }

    function numberOf(node) {
        return node._type === 'UnaryOp' ? -node.operand.value : node.value;
    }

    function isCall(node, name, argc) {
        return node && node._type === 'Call' && isName(node.func, name) &&
            !node.keywords.length &&
            (argc === undefined || node.args.length === argc);
    }

    function isMethod(node, moduleName, method) {
        // moduleName.method(...)
        return node && node._type === 'Call' && !node.keywords.length &&
            node.func._type === 'Attribute' &&
            isName(node.func.value, moduleName) &&
            (!method || node.func.attr === method);
    }

    function walk(node, visit, boundary) {
        // visit every node below `node`; `boundary(node)` true = do not
        // descend (but the boundary node itself is visited)
        var key, value;
        if (!node || typeof node !== 'object') {return; }
        if (Array.isArray(node)) {
            node.forEach(each => walk(each, visit, boundary));
            return;
        }
        if (node._type) {
            visit(node);
            if (boundary && boundary(node)) {return; }
        }
        for (key in node) {
            value = node[key];
            if (value && typeof value === 'object') {
                walk(value, visit, boundary);
            }
        }
    }

    var isFunctionNode = node => ['FunctionDef', 'AsyncFunctionDef',
        'Lambda', 'ClassDef'].includes(node._type);

    // --- translator ----------------------------------------------------------

    function Translator(ast, source, options) {
        this.ast = ast;
        this.lines = source.split('\n');
        this.options = options || {};
        this.snapVariables = this.options.variables || [];
        this.projectDefs = this.options.definitions || [];
        this.defs = new Map(); // python name -> {spec, callSpec, params, ...}
        this.comments = (this.options.comments || []).slice()
            .sort((a, b) => a.line - b.line);
        this.usedComments = new Set();
        this.verbatimCount = 0;
        this.realCount = 0; // statements that became real blocks
        this.variableNames = new Map(); // python name -> Snap! name
    }

    Translator.prototype.snapVariable = function (pyName) {
        // an existing Snap! variable may have a name Python cannot spell
        // ("high score" <-> high_score)
        var name = this.variableNames.get(pyName);
        if (name === undefined) {
            name = this.snapVariables.find(each =>
                each !== pyName && util.identifier(each) === pyName
            ) || pyName;
            this.variableNames.set(pyName, name);
        }
        return name;
    };

    // --- source text ---------------------------------------------------------

    Translator.prototype.statementSource = function (first, last) {
        // the full lines of statements first..last, dedented
        var start = first.decorator_list && first.decorator_list.length ?
                Math.min(first.lineno,
                    first.decorator_list[0].lineno) : first.lineno,
            lines = this.lines.slice(start - 1, (last || first).end_lineno),
            indent = Math.min.apply(null, lines.filter(line => line.trim())
                .map(line => /^\s*/.exec(line)[0].length));
        return lines.map(line => line.slice(indent)).join('\n');
    };

    Translator.prototype.expressionSource = function (node) {
        var lines = this.lines.slice(node.lineno - 1, node.end_lineno),
            text;
        if (lines.length === 1) {
            return lines[0].slice(node.col_offset, node.end_col_offset);
        }
        lines[lines.length - 1] =
            lines[lines.length - 1].slice(0, node.end_col_offset);
        lines[0] = lines[0].slice(node.col_offset);
        text = lines.map((line, i) => i ? line.trim() : line).join(' ');
        return text;
    };

    Translator.prototype.verbatimStatement = function (first, last) {
        this.verbatimCount += 1;
        return '<custom-block s="' + util.PY_BLOCK + '">' +
            L(this.statementSource(first, last)) + '</custom-block>';
    };

    Translator.prototype.verbatimExpression = function (node) {
        var escaping = false,
            source;
        walk(node, each => {
            if (['Yield', 'YieldFrom', 'Await', 'NamedExpr'].includes(
                    each._type)) {
                escaping = true;
            }
        }, isFunctionNode);
        if (escaping) {
            throw new Unsupported('expression', 'statement');
        }
        this.verbatimCount += 1;
        source = this.expressionSource(node);
        if (node._type === 'Tuple' && !/^\(/.test(source)) {
            source = '(' + source + ')';
        }
        return '<custom-block s="' + util.PY_VALUE_BLOCK + '">' +
            L(source) + '</custom-block>';
    };

    Translator.prototype.escapeOf = function (node) {
        // Can this statement be cut out and run on its own? Not if it
        // returns from the surrounding function ('function') or breaks out
        // of a surrounding loop ('loop').
        var escape = null;
        if (isFunctionNode(node)) {return null; }
        walk(node, each => {
            if (['Return', 'Yield', 'YieldFrom', 'Await', 'Nonlocal']
                    .includes(each._type)) {
                escape = 'function';
            }
        }, isFunctionNode);
        if (escape) {return escape; }
        (function loops(each, inLoop) {
            var key, value;
            if (!each || typeof each !== 'object') {return; }
            if (Array.isArray(each)) {
                each.forEach(item => loops(item, inLoop));
                return;
            }
            if ((each._type === 'Break' || each._type === 'Continue') &&
                    !inLoop) {
                escape = 'loop';
            }
            if (isFunctionNode(each)) {return; }
            for (key in each) {
                value = each[key];
                if (value && typeof value === 'object') {
                    loops(value, inLoop || (['For', 'While', 'AsyncFor']
                        .includes(each._type) && key === 'body'));
                }
            }
        }(node, false));
        return escape;
    };

    // --- scopes ---------------------------------------------------------------

    function Scope(kind, parent) {
        this.kind = kind; // 'module' | 'function' | 'ring'
        this.parent = parent || null;
        this.locals = new Set(); // python names bound here
        this.globals = new Set(); // names declared `global`
        this.returnOption = 'this script';
    }

    Scope.prototype.isLocal = function (name) {
        var scope = this;
        while (scope && scope.kind !== 'module') {
            if (scope.locals.has(name) && !scope.globals.has(name)) {
                return true;
            }
            scope = scope.parent;
        }
        return false;
    };

    Scope.prototype.inFunction = function () {
        var scope = this;
        while (scope) {
            if (scope.kind === 'function') {return true; }
            scope = scope.parent;
        }
        return false;
    };

    Translator.prototype.assignedNames = function (body) {
        // -> {assigned, loops, globals}: the names a block of statements
        // binds itself (nested functions are scopes of their own)
        var result = {assigned: new Set(), loops: new Set(),
            globals: new Set()};
        walk(body, each => {
            var targets = [];
            if (each._type === 'Global') {
                each.names.forEach(name => result.globals.add(name));
            } else if (each._type === 'Assign') {
                targets = each.targets;
            } else if (each._type === 'AugAssign' ||
                    each._type === 'AnnAssign') {
                targets = [each.target];
            } else if (each._type === 'For') {
                if (isName(each.target)) {
                    result.loops.add(each.target.id);
                } else {
                    targets = [each.target];
                }
            } else if (each._type === 'FunctionDef') {
                result.assigned.add(each.name);
            } else if (each._type === 'With') {
                targets = each.items.map(item => item.optional_vars)
                    .filter(Boolean);
            }
            targets.forEach(target => walk(target, sub => {
                if (isName(sub) && sub.ctx && sub.ctx._type === 'Store') {
                    result.assigned.add(sub.id);
                }
            }));
        }, each => isFunctionNode(each));
        return result;
    };

    Translator.prototype.functionScope = function (node, parent, params) {
        // what Python would make local to this function
        var scope = new Scope('function', parent),
            names = this.assignedNames(node.body);
        scope.globals = names.globals;
        scope.params = new Set(params);
        params.forEach(name => scope.locals.add(name));
        names.loops.forEach(name => scope.locals.add(name));
        scope.declare = [];
        names.assigned.forEach(name => {
            if (!scope.globals.has(name)) {
                scope.locals.add(name);
                if (!scope.params.has(name)) {scope.declare.push(name); }
            }
        });
        // a global that is only ever used inside functions still has to
        // exist as a variable in Snap!
        names.globals.forEach(name => this.ensureVariables.add(name));
        return scope;
    };

    Translator.prototype.declarations = function (scope) {
        // a "script variables" block for the function's own locals
        return scope.declare.length ? [B('doDeclareVariables',
            [LIST(scope.declare.map(name => L(name)))])] : [];
    };

    // --- expressions -----------------------------------------------------------

    Translator.prototype.expr = function (node, scope) {
        try {
            return this.convert(node, scope);
        } catch (err) {
            if (!(err instanceof Unsupported) || err.escape) {throw err; }
            return this.verbatimExpression(node);
        }
    };

    Translator.prototype.slot = function (node, kind, scope) {
        // an argument for a slot of a known kind
        var color;
        if (kind === 'o' && isConst(node, 'string')) {
            return OPT(node.value);
        }
        if (kind === 'c') {
            color = this.color(node);
            if (color) {return color; }
        }
        return this.expr(node, scope);
    };

    Translator.prototype.color = function (node) {
        // "#rrggbb", "red", (r, g, b) or color(...) -> <color>
        var rgb = null, text, parts;
        if (isCall(node, 'color')) {
            if (node.args.length === 1) {return this.color(node.args[0]); }
            node = {_type: 'Tuple', elts: node.args};
        }
        if (isConst(node, 'string')) {
            text = node.value.trim().toLowerCase();
            if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(text)) {
                rgb = [1, 3, 5].map(i => parseInt(text.substr(i, 2), 16));
                if (text.length === 9) {
                    rgb.push(Math.round(parseInt(text.substr(7, 2), 16) /
                        255 * 100) / 100);
                }
            } else if (/^#[0-9a-f]{3}$/.test(text)) {
                rgb = [1, 2, 3].map(i => parseInt(text[i] + text[i], 16));
            } else if (CSS_COLORS[text]) {
                rgb = CSS_COLORS[text].slice();
            }
        } else if (node._type === 'Tuple' || node._type === 'List') {
            parts = node.elts;
            if ((parts.length === 3 || parts.length === 4) &&
                    parts.every(isNumber)) {
                rgb = parts.map(numberOf);
            }
        }
        if (!rgb) {return null; }
        if (rgb.length === 3) {rgb.push(1); }
        return '<color>' + rgb.join(',') + '</color>';
    };

    Translator.prototype.isTextual = function (node) {
        // certainly a string?
        return isConst(node, 'string') || node._type === 'JoinedStr' ||
            isCall(node, 'str', 1) || isCall(node, 'join') ||
            isCall(node, 'chr', 1) ||
            (node._type === 'BinOp' && node.op._type === 'Add' &&
                (this.isTextual(node.left) || this.isTextual(node.right)));
    };

    Translator.prototype.text = function (node, scope) {
        // the operand of a text block: str(x) is just x in Snap!
        return isCall(node, 'str', 1) ? this.expr(node.args[0], scope) :
            this.expr(node, scope);
    };

    Translator.prototype.index = function (node, scope) {
        // Python index (from 0) -> Snap! index (from 1)
        if (isConst(node, 'number') && Number.isInteger(node.value) &&
                node.value >= 0) {
            return L(node.value + 1);
        }
        if (node._type === 'UnaryOp' && node.op._type === 'USub' &&
                isConst(node.operand, 'number') && node.operand.value === 1) {
            return OPT('last');
        }
        if (isNumber(node)) {throw new Unsupported('negative index'); }
        if (isConst(node) || node._type === 'JoinedStr' ||
                node._type === 'Tuple') {
            throw new Unsupported('not a list index'); // a dict key, ...
        }
        if (node._type === 'BinOp' && node.op._type === 'Sub' &&
                isConst(node.right, 'number') && node.right.value === 1) {
            return this.expr(node.left, scope);
        }
        if (node._type === 'Slice') {throw new Unsupported('slice'); }
        return B('reportVariadicSum',
            [LIST([this.expr(node, scope), L(1)])]);
    };

    Translator.prototype.rangeBounds = function (call, scope) {
        // range(n) / range(a, b) -> [from, to] inclusive, as XML
        var args = call.args,
            from = args.length === 2 ? this.expr(args[0], scope) : L(0),
            end = args[args.length - 1],
            to;
        if (args.length < 1 || args.length > 2 || call.keywords.length) {
            throw new Unsupported('range with a step');
        }
        if (isNumber(end)) {
            to = L(numberOf(end) - 1);
        } else if (end._type === 'BinOp' && end.op._type === 'Add' &&
                isConst(end.right, 'number') && end.right.value === 1) {
            to = this.expr(end.left, scope);
        } else {
            to = B('reportDifference', [this.expr(end, scope), L(1)]);
        }
        return [from, to];
    };

    Translator.prototype.flatten = function (node, opType) {
        // a + b + c parses as (a + b) + c: collect the operands
        if (node._type === 'BinOp' && node.op._type === opType) {
            return this.flatten(node.left, opType).concat([node.right]);
        }
        return [node];
    };

    Translator.prototype.ring = function (node, scope, selector) {
        // a function-valued expression as a ring
        var params, inner, body;
        selector = selector || 'reifyReporter';
        if (node._type === 'Lambda') {
            params = this.simpleParams(node.args);
            if (!params) {throw new Unsupported('lambda signature'); }
            inner = new Scope('ring', scope);
            params.forEach(name => inner.locals.add(name));
            body = this.ringBody(node.body, inner);
            return B(selector, [
                '<autolambda>' + body + '</autolambda>',
                LIST(params.map(name => L(name)))
            ]);
        }
        return this.expr(node, scope);
    };

    Translator.prototype.ringBody = function (node, scope) {
        // What a ring holds is a block; a bare constant gets the smallest
        // block that reports it: a sum / join of one item
        var xml = this.expr(node, scope);
        if (!/^<l>/.test(xml)) {return xml; }
        if (xml === '<l></l>') {return ''; }
        return B(isNumber(node) ? 'reportVariadicSum' : 'reportJoinWords',
            [LIST([xml])]);
    };

    Translator.prototype.simpleParams = function (args) {
        // parameter names if the signature is plain positional, else null
        if (args.vararg || args.kwarg || args.kwonlyargs.length ||
                args.posonlyargs.length || args.defaults.length ||
                args.kw_defaults.length) {
            return null;
        }
        return args.args.map(arg => arg.arg);
    };

    Translator.prototype.comprehension = function (node, scope) {
        var generator = node.generators[0],
            inner, variable, list, conditions, keep;
        if (node.generators.length !== 1 || generator.is_async ||
                !isName(generator.target)) {
            throw new Unsupported('comprehension');
        }
        variable = generator.target.id;
        inner = new Scope('ring', scope);
        inner.locals.add(variable);
        list = isCall(generator.iter, 'range') ?
            B('reportNumbers', this.rangeBounds(generator.iter, scope)) :
            this.expr(generator.iter, scope);
        if (generator.ifs.length) {
            conditions = generator.ifs.map(each => this.expr(each, inner));
            keep = B('reportKeep', [
                B('reifyPredicate', [
                    '<autolambda>' + (conditions.length === 1 ?
                        (/^<l>/.test(conditions[0]) ?
                            this.ringBody(generator.ifs[0], inner) :
                            conditions[0]) :
                        B('reportVariadicAnd', [LIST(conditions)])) +
                        '</autolambda>',
                    LIST([L(variable)])
                ]),
                list
            ]);
            if (isName(node.elt, variable)) {return {keep: keep, variable}; }
            list = keep;
        }
        return {map: B('reportMap', [
            B('reifyReporter', [
                '<autolambda>' + this.ringBody(node.elt, inner) +
                    '</autolambda>',
                LIST([L(variable)])
            ]),
            list
        ]), variable: variable};
    };

    Translator.prototype.convert = function (node, scope) {
        var e = each => this.expr(each, scope),
            value, items, op, result, match;

        switch (node._type) {
        case 'Constant':
            value = node.value;
            if (value === true || value === false) {return BOOL(value); }
            if (value === null) {return L(''); }
            if (typeof value === 'number' || typeof value === 'string') {
                return L(value);
            }
            throw new Unsupported('constant');

        case 'Name':
            if (/^__/.test(node.id)) {throw new Unsupported('dunder name'); }
            if (!scope.isLocal(node.id) && this.defs.has(node.id)) {
                // a function used as a value: a ring around its block
                value = this.defs.get(node.id);
                return B(value.type === 'command' ? 'reifyScript' :
                    'reifyReporter', [
                    value.type === 'command' ?
                        SCRIPT([this.customBlock(value,
                            value.params.map(() => L('')))]) :
                        '<autolambda>' + this.customBlock(value,
                            value.params.map(() => L(''))) + '</autolambda>',
                    LIST([])
                ]);
            }
            return VAR(this.snapVariable(node.id));

        case 'BinOp':
            op = node.op._type;
            if (op === 'Add') {
                // x.index(v) + 1 is "index of v in x"
                if (isConst(node.right, 'number') && node.right.value === 1 &&
                        node.left._type === 'Call' &&
                        node.left.func._type === 'Attribute' &&
                        node.left.func.attr === 'index' &&
                        node.left.args.length === 1) {
                    return B('reportListIndex', [
                        e(node.left.args[0]), e(node.left.func.value)
                    ]);
                }
                items = this.flatten(node, 'Add');
                if (items.some(each => this.isTextual(each))) {
                    return B('reportJoinWords', [LIST(items.map(each =>
                        this.text(each, scope)))]);
                }
                if (items.some(each => each._type === 'List')) {
                    return B('reportConcatenatedLists',
                        [LIST(items.map(e))]);
                }
                return B('reportVariadicSum', [LIST(items.map(e))]);
            }
            if (op === 'Mult') {
                items = this.flatten(node, 'Mult');
                if (items.some(each => this.isTextual(each) ||
                        each._type === 'List')) {
                    throw new Unsupported('sequence repetition');
                }
                return B('reportVariadicProduct', [LIST(items.map(e))]);
            }
            if (op === 'Mod' && this.isTextual(node.left)) {
                throw new Unsupported('% formatting');
            }
            result = {
                Sub: 'reportDifference', Div: 'reportQuotient',
                Mod: 'reportModulus', Pow: 'reportPower'
            }[op];
            if (result) {return B(result, [e(node.left), e(node.right)]); }
            if (op === 'FloorDiv') {
                return B('reportMonadic', [
                    OPT('floor'),
                    B('reportQuotient', [e(node.left), e(node.right)])
                ]);
            }
            throw new Unsupported('operator ' + op);

        case 'UnaryOp':
            op = node.op._type;
            if (op === 'Not') {
                // `not x in y` etc. are handled by Compare
                return B('reportNot', [e(node.operand)]);
            }
            if (op === 'USub') {
                if (isConst(node.operand, 'number')) {
                    return L(-node.operand.value);
                }
                return B('reportMonadic', [OPT('neg'), e(node.operand)]);
            }
            if (op === 'UAdd') {return e(node.operand); }
            throw new Unsupported('operator ' + op);

        case 'BoolOp':
            return B(node.op._type === 'And' ? 'reportVariadicAnd' :
                'reportVariadicOr', [LIST(node.values.map(e))]);

        case 'Compare':
            return this.compare(node, scope);

        case 'IfExp':
            return B('reportIfElse',
                [e(node.test), e(node.body), e(node.orelse)]);

        case 'List':
            if (node.elts.some(each => each._type === 'Starred')) {
                // [x, *rest] is "x in front of rest", [*a, *b] is append
                if (node.elts.every(each => each._type === 'Starred')) {
                    return B('reportConcatenatedLists', [LIST(
                        node.elts.map(each => e(each.value)))]);
                }
                if (node.elts.length === 2 &&
                        node.elts[1]._type === 'Starred' &&
                        node.elts[0]._type !== 'Starred') {
                    return B('reportCONS',
                        [e(node.elts[0]), e(node.elts[1].value)]);
                }
                throw new Unsupported('starred list');
            }
            return B('reportNewList', [LIST(node.elts.map(e))]);

        case 'Subscript':
            if (node.slice._type === 'Slice') {
                value = node.slice;
                if (isConst(value.lower, 'number') && value.lower.value === 1 &&
                        !value.upper && !value.step) {
                    return B('reportCDR', [e(node.value)]);
                }
                if (!value.lower && !value.upper && value.step &&
                        isNumber(value.step) && numberOf(value.step) === -1) {
                    return B('reportListAttribute',
                        [OPT('reverse'), e(node.value)]);
                }
                throw new Unsupported('slice');
            }
            if (this.isTextual(node.value)) {
                return B('reportLetter', [
                    this.index(node.slice, scope),
                    this.text(node.value, scope)
                ]);
            }
            return B('reportListItem',
                [this.index(node.slice, scope), e(node.value)]);

        case 'Lambda':
            return this.ring(node, scope);

        case 'ListComp':
            result = this.comprehension(node, scope);
            return result.map || result.keep;

        case 'JoinedStr':
            items = node.values.map(part => {
                if (part._type === 'Constant') {return L(part.value); }
                if (part._type === 'FormattedValue' &&
                        part.conversion === -1 && !part.format_spec) {
                    return e(part.value);
                }
                throw new Unsupported('f-string format');
            });
            return B('reportJoinWords', [LIST(items)]);

        case 'Call':
            return this.call(node, scope, false);
        }
        match = node._type;
        throw new Unsupported(match);
    };

    Translator.prototype.compare = function (node, scope) {
        var e = each => this.expr(each, scope),
            ops = node.ops.map(op => op._type),
            operands = [node.left].concat(node.comparators),
            first = ops[0],
            inner;
        // len(x) == 0  is "is x empty?"
        if (ops.length === 1 && first === 'Eq' && isCall(node.left, 'len', 1) &&
                isConst(operands[1], 'number') && operands[1].value === 0 &&
                !this.isTextual(node.left.args[0])) {
            return B('reportListIsEmpty', [e(node.left.args[0])]);
        }
        if (ops.every(op => op === first) && COMPARE[first]) {
            return B(COMPARE[first], [LIST(operands.map(e))]);
        }
        if (ops.length !== 1) {throw new Unsupported('mixed comparison'); }
        if (first === 'In' || first === 'NotIn') {
            if (this.isTextual(operands[1])) {
                throw new Unsupported('substring test');
            }
            inner = B('reportListContainsItem',
                [e(operands[1]), e(operands[0])]);
            return first === 'In' ? inner : B('reportNot', [inner]);
        }
        if (first === 'Is' || first === 'IsNot') {
            inner = B('reportVariadicIsIdentical', [LIST(operands.map(e))]);
            return first === 'Is' ? inner : B('reportNot', [inner]);
        }
        throw new Unsupported('comparison');
    };

    Translator.prototype.customBlock = function (def, args) {
        return '<custom-block s="' + esc(def.callSpec) + '"' +
            (def.scope === 'sprite' ? ' scope="local"' : '') + '>' +
            args.join('') + '</custom-block>';
    };

    Translator.prototype.tableCall = function (entry, args, scope) {
        var inputs = entry.pre.map(value => OPT(value)),
            slots = entry.slots,
            fixed = slots.replace('L', '').length,
            i;
        if (args.length > fixed && !slots.includes('L')) {
            throw new Unsupported('too many arguments');
        }
        for (i = 0; i < fixed; i += 1) {
            inputs.push(i < args.length ?
                this.slot(args[i], slots[i], scope) : L(''));
        }
        if (slots.includes('L')) {
            inputs.push(LIST(args.slice(fixed).map(arg =>
                this.expr(arg, scope))));
        }
        return B(entry.selector, inputs);
    };

    Translator.prototype.call = function (node, scope, asStatement) {
        // -> XML of a block. asStatement: a command is acceptable
        var e = each => this.expr(each, scope),
            func = node.func,
            args = node.args,
            name, entry, def, option, inner, target, result;

        if (node.keywords.length ||
                args.some(arg => arg._type === 'Starred')) {
            throw new Unsupported('keyword or starred arguments');
        }

        // --- module.function(...) and value.method(...) --------------------
        if (func._type === 'Attribute') {
            name = func.attr;
            if (isName(func.value, 'math') && !scope.isLocal('math')) {
                if (MATH[name] && args.length === 1) {
                    return B('reportMonadic', [OPT(MATH[name]), e(args[0])]);
                }
                // trigonometry: Snap! works in degrees
                if (['sin', 'cos', 'tan'].includes(name) &&
                        isMethod(args[0], 'math', 'radians')) {
                    return B('reportMonadic',
                        [OPT(name), e(args[0].args[0])]);
                }
                if (name === 'degrees' && args.length === 1 &&
                        isMethod(args[0], 'math') &&
                        ['asin', 'acos', 'atan'].includes(
                            args[0].func.attr)) {
                    return B('reportMonadic',
                        [OPT(args[0].func.attr), e(args[0].args[0])]);
                }
                throw new Unsupported('math.' + name);
            }
            if (isName(func.value, 'random') && !scope.isLocal('random')) {
                if (name === 'randint' && args.length === 2) {
                    return B('reportRandom', [e(args[0]), e(args[1])]);
                }
                if (name === 'choice' && args.length === 1) {
                    return B('reportListItem', [OPT('random'), e(args[0])]);
                }
                throw new Unsupported('random.' + name);
            }
            if (isName(func.value, 'time') && name === 'sleep' &&
                    args.length === 1) {
                return B('doWait', [e(args[0])]);
            }
            if (isName(func.value, 'functools') && name === 'reduce') {
                return this.call(Object.assign({}, node, {
                    func: {_type: 'Name', id: 'reduce'}
                }), scope, asStatement);
            }
            if (isName(func.value, 'snap') && !scope.isLocal('snap')) {
                return this.call(Object.assign({}, node, {
                    func: {_type: 'Name', id: name}
                }), scope, asStatement);
            }
            target = func.value;
            // list and text methods
            if (asStatement) {
                if (name === 'append' && args.length === 1) {
                    return B('doAddToList', [e(args[0]), e(target)]);
                }
                if (name === 'pop' && args.length === 0) {
                    return B('doDeleteFromList', [OPT('last'), e(target)]);
                }
                if (name === 'clear' && args.length === 0) {
                    return B('doDeleteFromList', [OPT('all'), e(target)]);
                }
                if (name === 'insert' && args.length === 2) {
                    return B('doInsertInList', [
                        e(args[1]), this.index(args[0], scope), e(target)
                    ]);
                }
            }
            if (name === 'index' && args.length === 1) {
                return B('reportDifference', [
                    B('reportListIndex', [e(args[0]), e(target)]), L(1)
                ]);
            }
            if (name === 'split' && args.length <= 1) {
                return B('reportTextSplit', [
                    this.text(target, scope),
                    args.length ? e(args[0]) : OPT('word')
                ]);
            }
            if (name === 'splitlines' && !args.length) {
                return B('reportTextSplit',
                    [this.text(target, scope), OPT('line')]);
            }
            if ((name === 'lower' || name === 'upper') && !args.length) {
                return B('reportTextAttribute', [
                    OPT(name + ' case'), this.text(target, scope)
                ]);
            }
            throw new Unsupported('method ' + name);
        }

        // --- (lambda ...)(...) -----------------------------------------------
        if (func._type !== 'Name') {
            if (func._type === 'Lambda') {
                return B(asStatement ? 'doRun' : 'evaluate',
                    [this.ring(func, scope), LIST(args.map(e))]);
            }
            throw new Unsupported('call');
        }
        name = func.id;

        // --- a local variable holding a ring -----------------------------------
        if (scope.isLocal(name)) {
            return B(asStatement ? 'doRun' : 'evaluate',
                [VAR(this.snapVariable(name)), LIST(args.map(e))]);
        }

        // --- custom blocks -------------------------------------------------------
        def = this.defs.get(name);
        if (def) {
            if (args.length !== def.params.length) {
                throw new Unsupported('argument count');
            }
            if (def.type === 'command' && !asStatement) {
                throw new Unsupported('command used as a value');
            }
            return this.customBlock(def, args.map(e));
        }

        // --- Python built-ins with a block ---------------------------------------
        switch (name) {
        case 'len':
            if (args.length !== 1) {break; }
            return this.isTextual(args[0]) ?
                B('reportTextAttribute',
                    [OPT('length'), this.text(args[0], scope)]) :
                B('reportListAttribute', [OPT('length'), e(args[0])]);
        case 'abs':
            if (args.length !== 1) {break; }
            return B('reportMonadic', [OPT('abs'), e(args[0])]);
        case 'round':
            if (args.length !== 1) {break; }
            return B('reportRound', [e(args[0])]);
        case 'min':
        case 'max':
            if (args.length < 2) {break; }
            return B(name === 'min' ? 'reportVariadicMin' :
                'reportVariadicMax', [LIST(args.map(e))]);
        case 'sum':
            if (args.length !== 1) {break; }
            return B('reportVariadicSum', [e(args[0])]);
        case 'ord':
            if (args.length !== 1) {break; }
            return B('reportUnicode', [e(args[0])]);
        case 'chr':
            if (args.length !== 1) {break; }
            return B('reportUnicodeAsLetter', [e(args[0])]);
        case 'str':
            if (args.length !== 1) {break; }
            return B('reportJoinWords', [LIST([e(args[0])])]);
        case 'sorted':
            if (args.length !== 1) {break; }
            return B('reportListAttribute', [OPT('sorted'), e(args[0])]);
        case 'isinstance':
            if (args.length !== 2) {break; }
            option = isName(args[1], 'str') ? 'text' :
                isName(args[1], 'bool') ? 'Boolean' :
                isName(args[1], 'list') ? 'list' :
                (isName(args[1], 'int') || isName(args[1], 'float') ||
                    (args[1]._type === 'Tuple' && args[1].elts.every(each =>
                        isName(each, 'int') || isName(each, 'float')))) ?
                    'number' : null;
            if (!option) {break; }
            return B('reportIsA', [e(args[0]), OPT(option)]);
        case 'list':
            if (args.length !== 1) {break; }
            inner = args[0];
            if (isCall(inner, 'range')) {
                return B('reportNumbers', this.rangeBounds(inner, scope));
            }
            if (isCall(inner, 'map', 2)) {
                return B('reportMap',
                    [this.ring(inner.args[0], scope), e(inner.args[1])]);
            }
            if (isCall(inner, 'filter', 2)) {
                return B('reportKeep', [
                    this.ring(inner.args[0], scope, 'reifyPredicate'),
                    e(inner.args[1])
                ]);
            }
            if (this.isTextual(inner)) {
                return B('reportTextSplit',
                    [this.text(inner, scope), OPT('letter')]);
            }
            if (inner._type === 'List') {return e(inner); }
            break;
        case 'next':
            // next((x for x in xs if cond), default)
            inner = args[0];
            if (inner && inner._type === 'GeneratorExp' &&
                    isName(inner.elt) &&
                    inner.generators.length === 1 &&
                    isName(inner.generators[0].target, inner.elt.id) &&
                    inner.generators[0].ifs.length) {
                result = this.comprehension(Object.assign({}, inner,
                    {_type: 'ListComp'}), scope);
                if (result.keep) {
                    return result.keep.replace(
                        '<block s="reportKeep">',
                        '<block s="reportFindFirst">'
                    );
                }
            }
            if (isCall(inner, 'filter', 2)) {
                return B('reportFindFirst', [
                    this.ring(inner.args[0], scope, 'reifyPredicate'),
                    e(inner.args[1])
                ]);
            }
            break;
        case 'reduce':
            if (args.length !== 2) {break; }
            return B('reportCombine',
                [e(args[1]), this.ring(args[0], scope)]);

        // --- names from `snap` that are syntax in Snap! --------------------------
        case 'join':
            return B('reportJoinWords', [LIST(args.map(arg =>
                this.text(arg, scope)))]);
        case 'pick_random':
            if (args.length !== 2) {break; }
            return B('reportRandom', [e(args[0]), e(args[1])]);
        case 'wait':
            if (args.length !== 1) {break; }
            return B('doWait', [e(args[0])]);
        case 'wait_until':
            if (args.length !== 1 || args[0]._type !== 'Lambda' ||
                    args[0].args.args.length) {
                break;
            }
            return B('doWaitUntil', [e(args[0].body)]);
        case 'broadcast':
        case 'broadcast_and_wait':
            if (args.length < 1) {break; }
            return B(name === 'broadcast' ? 'doBroadcast' :
                'doBroadcastAndWait',
                [e(args[0]), LIST(args.slice(1).map(e))]);
        case 'launch':
            if (args.length < 1) {break; }
            return B('fork', [
                this.ring(args[0], scope, 'reifyScript'),
                LIST(args.slice(1).map(e))
            ]);
        case 'color':
            result = this.color(node);
            if (result) {return result; }
            break;
        case 'block':
            // the generic form: block("selector", inputs...)
            if (!args.length || !isConst(args[0], 'string')) {break; }
            return B(args[0].value, args.slice(1).map(arg => {
                if (arg._type === 'List') {
                    return LIST(arg.elts.map(e)); // a variadic slot
                }
                if (isCall(arg, 'list', 1) && arg.args[0]._type === 'List') {
                    return e(arg.args[0]);
                }
                return this.color(arg) && isCall(arg, 'color') ?
                    this.color(arg) : e(arg);
            }));
        }

        // --- the table of plain calls ----------------------------------------------
        entry = mapping.forName(name);
        if (entry) {
            if (entry.type === 'c' && !asStatement) {
                throw new Unsupported('command used as a value');
            }
            return this.tableCall(entry, args, scope);
        }

        // --- a global variable holding a ring ----------------------------------------
        if (this.snapVariables.includes(this.snapVariable(name)) ||
                this.moduleVariables.has(name)) {
            return B(asStatement ? 'doRun' : 'evaluate',
                [VAR(this.snapVariable(name)), LIST(args.map(e))]);
        }
        throw new Unsupported('function ' + name);
    };

    // --- statements --------------------------------------------------------------

    Translator.prototype.commentFor = function (firstLine) {
        // own-line comments above a statement and a trailing comment on
        // its first line belong to that statement
        var texts = [];
        this.comments.forEach((comment, i) => {
            if (this.usedComments.has(i)) {return; }
            if ((comment.own_line && comment.line < firstLine) ||
                    (!comment.own_line && comment.line === firstLine)) {
                texts.push(comment.text);
                this.usedComments.add(i);
            }
        });
        return texts.join('\n');
    };

    Translator.prototype.claimComments = function (firstLine, lastLine) {
        // comments inside verbatim Python are part of its text
        this.comments.forEach((comment, i) => {
            if (comment.line >= firstLine && comment.line <= lastLine) {
                this.usedComments.add(i);
            }
        });
    };

    Translator.prototype.body = function (nodes, scope) {
        // -> array of block XML strings
        var blocks = [],
            run = null, // consecutive statements being kept as Python
            endRun = () => {
                if (!run) {return; }
                blocks.push(withComment(
                    this.verbatimStatement(run.first, run.last),
                    run.comment
                ));
                run = null;
            },
            keep = (node, comment) => {
                // keep the statement as Python; neighbours share a block
                this.claimComments(node.lineno, node.end_lineno);
                if (run) {
                    // comments between the statements are inside the text
                    run.last = node;
                } else {
                    run = {first: node, last: node, comment: comment};
                }
            },
            i, node, xml, comment, escape, realBefore, verbatimBefore;

        for (i = 0; i < nodes.length; i += 1) {
            node = nodes[i];
            if (node._type === 'Pass' || node._type === 'Global' ||
                    node._type === 'Nonlocal') {
                continue;
            }
            // a docstring / bare string is a comment in blocks
            if (node._type === 'Expr' && isConst(node.value, 'string') &&
                    !run) {
                this.pendingComment = (this.pendingComment ?
                    this.pendingComment + '\n' : '') + node.value.value.trim();
                continue;
            }
            comment = run ? '' : this.commentFor(node.lineno);
            if (this.pendingComment && !run) {
                comment = this.pendingComment + (comment ? '\n' + comment : '');
                this.pendingComment = '';
            }
            realBefore = this.realCount;
            verbatimBefore = this.verbatimCount;
            try {
                xml = this.statement(node, scope);
            } catch (err) {
                if (!(err instanceof Unsupported)) {throw err; }
                // keep the statement as Python - if it can stand alone
                escape = this.escapeOf(node);
                if (escape === 'loop' ||
                        (escape === 'function' && scope.inFunction())) {
                    throw new Unsupported(err.what, escape);
                }
                this.verbatimCount = verbatimBefore;
                keep(node, comment);
                continue;
            }
            if (['For', 'While', 'If', 'With'].includes(node._type) &&
                    this.realCount === realBefore &&
                    this.verbatimCount > verbatimBefore &&
                    !this.escapeOf(node)) {
                // a compound statement with nothing but Python inside is
                // better kept whole
                this.verbatimCount = verbatimBefore;
                keep(node, comment);
                continue;
            }
            endRun();
            this.realCount += 1;
            xml = Array.isArray(xml) ? xml : [xml];
            if (comment && xml.length) {
                xml[0] = withComment(xml[0], comment);
            }
            xml.forEach(each => blocks.push(each));
        }
        endRun();
        return blocks;
    };

    Translator.prototype.statement = function (node, scope) {
        var e = each => this.expr(each, scope),
            body = nodes => SCRIPT(this.body(nodes, scope)),
            target, value, name, bounds, pairs, current, params, inner,
            reports;

        switch (node._type) {
        case 'Expr':
            if (node.value._type === 'Call') {
                value = this.call(node.value, scope, true);
                if (!this.isCommandXML(value, node.value)) {
                    throw new Unsupported('value used as a statement');
                }
                return value;
            }
            throw new Unsupported('expression statement');

        case 'Assign':
            if (node.targets.length !== 1) {
                throw new Unsupported('chained assignment');
            }
            target = node.targets[0];
            if (isName(target)) {
                if (/^__/.test(target.id)) {
                    throw new Unsupported('dunder name');
                }
                name = this.snapVariable(target.id);
                // x = ask("...") is two blocks in Snap!
                if (isCall(node.value, 'ask', 1) &&
                        !scope.isLocal('ask') && !this.defs.has('ask')) {
                    return [
                        B('doAsk', [e(node.value.args[0])]),
                        B('doSetVar', [L(name), B('getLastAnswer')])
                    ];
                }
                // a value with no blocks counterpart at all (an object,
                // a dict...) cannot live in a Snap! variable: the whole
                // assignment stays Python
                return B('doSetVar',
                    [L(name), this.convert(node.value, scope)]);
            }
            if (target._type === 'Subscript' &&
                    target.slice._type !== 'Slice') {
                return B('doReplaceInList', [
                    this.index(target.slice, scope),
                    e(target.value),
                    e(node.value)
                ]);
            }
            throw new Unsupported('assignment target');

        case 'AugAssign':
            if (!isName(node.target)) {
                throw new Unsupported('augmented assignment target');
            }
            name = this.snapVariable(node.target.id);
            if (node.op._type === 'Add' && !this.isTextual(node.value) &&
                    node.value._type !== 'List') {
                return B('doChangeVar', [L(name), e(node.value)]);
            }
            if (node.op._type === 'Sub') {
                return B('doChangeVar', [L(name), isNumber(node.value) ?
                    L(-numberOf(node.value)) :
                    B('reportMonadic', [OPT('neg'), e(node.value)])]);
            }
            // x *= 2  ->  set x to x * 2
            return B('doSetVar', [L(name), this.expr({
                _type: 'BinOp',
                left: {_type: 'Name', id: node.target.id,
                    ctx: {_type: 'Load'}},
                op: node.op,
                right: node.value,
                lineno: node.lineno,
                col_offset: node.col_offset,
                end_lineno: node.end_lineno,
                end_col_offset: node.end_col_offset
            }, scope)]);

        case 'For':
            if (node.orelse.length || !isName(node.target)) {
                throw new Unsupported('for loop');
            }
            name = node.target.id;
            if (isCall(node.iter, 'range') && !scope.isLocal('range')) {
                if (name === '_' && node.iter.args.length === 1) {
                    return B('doRepeat',
                        [e(node.iter.args[0]), body(node.body)]);
                }
                bounds = this.rangeBounds(node.iter, scope);
                return B('doFor',
                    [L(name), bounds[0], bounds[1], body(node.body)]);
            }
            return B('doForEach', [L(name), e(node.iter), body(node.body)]);

        case 'While':
            if (node.orelse.length) {throw new Unsupported('while-else'); }
            if (isConst(node.test) && node.test.value === true) {
                return B('doForever', [body(node.body)]);
            }
            if (node.test._type === 'UnaryOp' &&
                    node.test.op._type === 'Not') {
                return B('doUntil', [e(node.test.operand), body(node.body)]);
            }
            return B('doUntil',
                [B('reportNot', [e(node.test)]), body(node.body)]);

        case 'If':
            pairs = [];
            current = node;
            while (current.orelse.length === 1 &&
                    current.orelse[0]._type === 'If') {
                current = current.orelse[0];
                pairs.push(e(current.test), body(current.body));
            }
            if (!current.orelse.length) {
                return B('doIf',
                    [e(node.test), body(node.body), LIST(pairs)]);
            }
            if (!pairs.length) {
                return B('doIfElse', [
                    e(node.test), body(node.body), body(current.orelse)
                ]);
            }
            pairs.push('<l><bool>true</bool></l>', body(current.orelse));
            return B('doIf', [e(node.test), body(node.body), LIST(pairs)]);

        case 'With':
            if (node.items.length === 1 && !node.items[0].optional_vars &&
                    isCall(node.items[0].context_expr, 'warp', 0)) {
                return B('doWarp', [body(node.body)]);
            }
            throw new Unsupported('with');

        case 'Return':
            if (!scope.inFunction()) {throw new Unsupported('return'); }
            if (node.value) {
                return B('doReport', [e(node.value)]);
            }
            return B('doStopThis', [OPT(this.returnOption(scope))]);

        case 'Delete':
            if (node.targets.length === 1 &&
                    node.targets[0]._type === 'Subscript' &&
                    node.targets[0].slice._type !== 'Slice') {
                return B('doDeleteFromList', [
                    this.index(node.targets[0].slice, scope),
                    e(node.targets[0].value)
                ]);
            }
            throw new Unsupported('del');

        case 'FunctionDef':
            // a nested function is a ring stored in a script variable
            params = this.simpleParams(node.args);
            if (!params || node.decorator_list.length) {
                throw new Unsupported('nested function signature');
            }
            inner = this.functionScope(node, scope, params);
            inner.returnOption = 'this block';
            reports = this.returnsValue(node);
            return B('doSetVar', [
                L(this.snapVariable(node.name)),
                B(reports ? 'reifyReporter' : 'reifyScript', [
                    SCRIPT(this.declarations(inner)
                        .concat(this.body(node.body, inner))),
                    LIST(params.map(param => L(param)))
                ])
            ]);

        case 'Break':
        case 'Continue':
            throw new Unsupported(node._type, 'loop');
        }
        throw new Unsupported(node._type);
    };

    Translator.prototype.returnOption = function (scope) {
        while (scope) {
            if (scope.kind === 'function') {return scope.returnOption; }
            scope = scope.parent;
        }
        return 'this script';
    };

    Translator.prototype.isCommandXML = function (xml, callNode) {
        // does this call's translation fit into a command sequence?
        var match = /^<block s="([^"]+)"/.exec(xml),
            selector = match && match[1],
            info, def;
        if (/^<custom-block/.test(xml)) {
            def = this.defs.get(callNode.func.id);
            return !def || def.type === 'command';
        }
        if (!selector) {return false; }
        if (/^do[A-Z]|^fork$/.test(selector)) {return true; }
        info = mapping.entries.find(entry => entry.selector === selector);
        if (info) {return info.type === 'c'; }
        // block("selector", ...): trust the selector's shape
        return !/^report|^get[A-Z]|^reify|^evaluate$/.test(selector);
    };

    Translator.prototype.returnsValue = function (node) {
        var result = false;
        walk(node.body, each => {
            if (each._type === 'Return' && each.value &&
                    !(isConst(each.value) && each.value.value === null)) {
                result = true;
            }
        }, isFunctionNode);
        return result;
    };

    // --- module level --------------------------------------------------------------

    Translator.prototype.hatFor = function (node, scope) {
        // the hat block of an event handler, or null
        var decorator = node.decorator_list[0],
            name, args = [], hat, params, condition;
        if (node.decorator_list.length !== 1) {return null; }
        if (decorator._type === 'Call' && isName(decorator.func) &&
                !decorator.keywords.length) {
            name = decorator.func.id;
            args = decorator.args;
        } else if (isName(decorator)) {
            name = decorator.id;
        } else {
            return null;
        }
        params = this.simpleParams(node.args);
        if (!params) {return null; }
        if (name === 'hat' && args.length && isConst(args[0], 'string')) {
            return B(args[0].value, args.slice(1).map(arg =>
                isConst(arg, 'string') ? OPT(arg.value) :
                    this.expr(arg, scope)));
        }
        hat = mapping.hatForDecorator(name);
        if (!hat) {return null; }
        switch (name) {
        case 'when_flag_clicked':
            return args.length || params.length ? null : B('receiveGo');
        case 'when_key_pressed':
            if (args.length > 1 || params.length > 1) {return null; }
            return B('receiveKey', [
                args.length && isConst(args[0], 'string') ?
                    OPT(args[0].value) : OPT('any key'),
                LIST(params.map(param => L(param)))
            ]);
        case 'when_clicked':
            return args.length || params.length ? null :
                B('receiveInteraction', [OPT('clicked')]);
        case 'when_i_am':
            return args.length !== 1 || !isConst(args[0], 'string') ||
                params.length ? null :
                B('receiveInteraction', [OPT(args[0].value)]);
        case 'when_i_receive':
            if (args.length > 1 || params.length > 1) {return null; }
            return B('receiveMessage', [
                !args.length ? OPT('any message') :
                    isConst(args[0], 'string') ? L(args[0].value) :
                        this.expr(args[0], scope),
                LIST(params.map(param => L(param)))
            ]);
        case 'when':
            if (args.length !== 1 || args[0]._type !== 'Lambda' ||
                    args[0].args.args.length || params.length) {
                return null;
            }
            condition = this.expr(args[0].body, scope);
            return B('receiveCondition', [condition]);
        case 'when_i_start_as_a_clone':
            return args.length || params.length ? null : B('receiveOnClone');
        }
        return null;
    };

    Translator.prototype.registerDefinitions = function (body) {
        // every plain top-level `def` becomes (or updates) a custom block
        var byName = new Map();
        this.projectDefs.forEach(def => {
            var name = util.identifier(util.labelWords(def.spec).join(' ') ||
                'block');
            if (/^Python( value)? %'/.test(def.spec)) {return; }
            if (!byName.has(name)) {byName.set(name, def); }
        });
        // custom blocks that exist in the project are callable even when
        // this file does not define them
        byName.forEach((def, name) => {
            var params = util.specParams(def.spec),
                types = def.inputs || [],
                i = 0;
            this.defs.set(name, {
                name: name,
                spec: def.spec,
                callSpec: def.spec.replace(/%'[^']*'/g, () =>
                    types[i++] || '%s'),
                params: params,
                type: def.type === 'command' ? 'command' : 'reporter',
                category: def.category || 'other',
                scope: def.scope || 'global',
                existing: true
            });
        });
        body.forEach(node => {
            var params, existing, words, spec, types, i = 0;
            if (node._type !== 'FunctionDef' || node.decorator_list.length) {
                return;
            }
            params = this.simpleParams(node.args);
            if (!params || RING_NAME.test(node.name)) {return; }
            existing = byName.get(node.name);
            if (existing &&
                    util.specParams(existing.spec).length === params.length) {
                // keep the block's wording, adopt the parameter names
                spec = existing.spec.replace(/%'[^']*'/g, () =>
                    "%'" + params[i++] + "'");
                types = existing.inputs || [];
            } else {
                words = node.name.split('_');
                if (util.identifier(words.join(' ')) !== node.name) {
                    words = [node.name];
                }
                spec = words.concat(params.map(p => "%'" + p + "'")).join(' ');
                types = [];
                existing = null;
            }
            i = 0;
            this.defs.set(node.name, {
                name: node.name,
                node: node,
                spec: spec,
                callSpec: spec.replace(/%'[^']*'/g, () => types[i++] || '%s'),
                params: params,
                inputs: params.map((p, index) => types[index] || '%s'),
                type: this.returnsValue(node) ? 'reporter' : 'command',
                category: existing ? existing.category || 'other' : 'other',
                scope: existing ? existing.scope || 'global' : 'global'
            });
        });
    };

    Translator.prototype.definitionXML = function (def, scope, comment) {
        var node = def.node,
            inner = this.functionScope(node, scope, def.params),
            blocks;
        inner.returnOption = 'this block';
        blocks = this.declarations(inner).concat(this.body(node.body, inner));
        return '<block-definition s="' + esc(def.spec) + '" type="' +
            def.type + '" category="' + esc(def.category) + '">' +
            (comment ? '<comment x="0" y="0" w="120" collapsed="false">' +
                esc(comment) + '</comment>' : '') +
            '<header></header><code></code><translations></translations>' +
            '<inputs>' + def.inputs.map(type =>
                '<input type="' + esc(type) + '"></input>').join('') +
            '</inputs>' + SCRIPT(blocks) + '</block-definition>';
    };

    Translator.prototype.constantValue = function (node) {
        // the value of `name = <constant>` at the top of the module
        if (isNumber(node)) {return {value: numberOf(node)}; }
        if (isConst(node) && ['string', 'boolean'].includes(
                typeof node.value)) {
            return {value: node.value};
        }
        if (node._type === 'List' && node.elts.every(each =>
                this.constantValue(each))) {
            return {value: node.elts.map(each =>
                this.constantValue(each).value)};
        }
        return null;
    };

    Translator.prototype.translate = function () {
        var body = this.ast.body,
            scope = new Scope('module'),
            scripts = [],
            definitions = [],
            variables = [],
            loose = [],
            looseAssigned = new Set(),
            y = 20,
            leading = true,
            flush = () => {
                var blocks, first;
                if (!loose.length) {return; }
                first = loose[0];
                blocks = this.body(loose, scope);
                loose = [];
                // variables that loose scripts set must exist in Snap!
                blocks.join('').replace(
                    /<block s="do(?:Set|Change)Var"><l>([^<]*)<\/l>/g,
                    (match, name) => looseAssigned.add(name
                        .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
                        .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
                        .replace(/&amp;/g, '&'))
                );
                if (blocks.length) {
                    scripts.push({blocks: blocks, line: first.lineno});
                }
            },
            i, node, hat, def, inner, comment, value, free;

        this.moduleVariables = new Set();
        this.ensureVariables = new Set();
        this.pendingComment = '';

        // names first: functions may be used before they are defined
        this.registerDefinitions(body);
        body.forEach(each => {
            if (each._type === 'Assign' && each.targets.length === 1 &&
                    isName(each.targets[0])) {
                this.moduleVariables.add(each.targets[0].id);
            }
        });

        for (i = 0; i < body.length; i += 1) {
            node = body[i];

            // imports that the generated header always provides
            if ((node._type === 'Import' && node.names.every(alias =>
                    HEADER_MODULES.has(alias.name) && !alias.asname)) ||
                    (node._type === 'ImportFrom' && node.level === 0 && (
                        (node.module === 'snap' &&
                            node.names[0].name === '*') ||
                        (node.module === 'functools' &&
                            node.names.every(alias =>
                                alias.name === 'reduce' && !alias.asname))
                    ))) {
                continue;
            }

            // leading `name = constant` lines declare variables
            if (leading && node._type === 'Assign' &&
                    node.targets.length === 1 && isName(node.targets[0]) &&
                    !/^__/.test(node.targets[0].id)) {
                value = this.constantValue(node.value);
                // (assigning to a name a second time is a statement)
                if (value && !variables.some(each => each.name ===
                        this.snapVariable(node.targets[0].id))) {
                    this.commentFor(node.lineno);
                    variables.push({
                        name: this.snapVariable(node.targets[0].id),
                        value: value.value
                    });
                    continue;
                }
            }
            leading = false;

            if (node._type === 'FunctionDef') {
                def = this.defs.get(node.name);
                hat = node.decorator_list.length ?
                    this.tryHat(node, scope) : null;
                if (hat || (def && def.node === node)) {
                    flush();
                    comment = this.commentFor(
                        node.decorator_list.length ?
                            node.decorator_list[0].lineno : node.lineno
                    );
                    try {
                        if (hat) {
                            inner = this.functionScope(node, scope,
                                this.simpleParams(node.args));
                            scripts.push({
                                blocks: [withComment(hat, comment)]
                                    .concat(this.declarations(inner))
                                    .concat(this.body(node.body, inner)),
                                line: node.lineno
                            });
                        } else {
                            definitions.push({
                                name: def.name,
                                spec: def.spec,
                                scope: def.scope,
                                type: def.type,
                                xml: this.definitionXML(def, scope, comment)
                            });
                        }
                        continue;
                    } catch (err) {
                        if (!(err instanceof Unsupported)) {throw err; }
                        // the function as a whole stays Python
                        if (def && def.node === node) {
                            this.defs.delete(node.name);
                        }
                        this.claimComments(node.lineno, node.end_lineno);
                        scripts.push({
                            blocks: [withComment(
                                this.verbatimStatement(node), comment)],
                            line: node.lineno
                        });
                        continue;
                    }
                }
            }
            if (isFunctionNode(node) && !RING_NAME.test(node.name || '')) {
                // a function or class kept as Python is a script of its own
                flush();
                loose.push(node);
                flush();
            } else {
                loose.push(node);
            }
        }
        flush();

        // whatever the program assigns at module level, or declares
        // `global`, has to exist as a variable in Snap!
        this.ensureVariables.forEach(pyName => {
            var name = this.snapVariable(pyName);
            if (!/^__/.test(pyName) && !this.defs.has(pyName) &&
                    !variables.some(each => each.name === name)) {
                variables.push({name: name});
            }
        });
        looseAssigned.forEach(name => {
            if (!variables.some(each => each.name === name)) {
                variables.push({name: name});
            }
        });

        // comments that belong to no statement float freely
        free = this.comments.filter((comment, index) =>
            !this.usedComments.has(index));

        scripts.sort((a, b) => a.line - b.line);
        return {
            scriptsXML: '<scripts>' + scripts.map(script => {
                var xml = '<script x="20" y="' + y + '">' +
                    script.blocks.join('') + '</script>';
                y += 40 + 30 * script.blocks.length;
                return xml;
            }).join('') + free.map(comment => {
                var xml = '<comment x="420" y="' + y +
                    '" w="160" collapsed="false">' + esc(comment.text) +
                    '</comment>';
                y += 40;
                return xml;
            }).join('') + '</scripts>',
            definitions: definitions,
            variables: variables,
            verbatim: this.verbatimCount
        };
    };

    Translator.prototype.tryHat = function (node, scope) {
        try {
            return this.hatFor(node, scope);
        } catch (err) {
            if (err instanceof Unsupported) {return null; }
            throw err;
        }
    };

    SnapPython.pythonToBlocks = function (ast, source, options) {
        return new Translator(ast, source, options).translate();
    };
}(typeof window !== 'undefined' ? window : globalThis));
