// Snap! + Python - blocks -> Python
//
//     SnapPython.blocksToPython(model, options) -> source text
//
// `model` describes one sprite's program in Snap!'s own XML vocabulary (it
// is assembled by python/sync.js, nothing here touches Morphic):
//
//     {
//         scriptsXML:  '<scripts>...</scripts>',
//         definitions: [{xml: '<block-definition .../>', scope}],
//         variables:   [{name, value}]     // declared at the top
//     }
//
// The correspondence itself is documented in docs/python/reference.md; the
// table of plain calls is translate/mapping.js. Whatever has no Python
// counterpart is emitted as block("selector", ...), so nothing is dropped.

(function (root) {
    'use strict';

    var SnapPython = root.SnapPython = root.SnapPython || {},
        mapping = SnapPython.mapping ||
            (typeof require === 'function' ? require('./mapping.js') : null);

    // Python operator precedences (higher binds tighter)
    var P = {
        LAMBDA: 1, IFEXP: 2, OR: 3, AND: 4, NOT: 5, COMPARE: 6, ADD: 11,
        MUL: 12, UNARY: 13, POWER: 14, ATOM: 16
    };

    var KEYWORDS = new Set(('False None True and as assert async await ' +
        'break class continue def del elif else except finally for from ' +
        'global if import in is lambda nonlocal not or pass raise return ' +
        'try while with yield match case type print input len range list ' +
        'str int float bool abs min max sum round sorted map filter next ' +
        'ord chr isinstance math random reduce time snap turtle').split(' '));

    var COMPARISONS = {
        reportVariadicEquals: '==',
        reportVariadicNotEquals: '!=',
        reportVariadicLessThan: '<',
        reportVariadicLessThanOrEquals: '<=',
        reportVariadicGreaterThan: '>',
        reportVariadicGreaterThanOrEquals: '>='
    };

    var PY_EXEC = 'py_run(code)',
        PY_EVAL = 'py_eval(code)',
        // the custom blocks that wrap the two primitives, as they appear
        // in script XML (python/python-blocks.js)
        PY_BLOCK = 'Python %code',
        PY_VALUE_BLOCK = 'Python value %code';

    // --- helpers -----------------------------------------------------------

    function parseXML(text) {
        var doc = new DOMParser().parseFromString(text, 'text/xml'),
            error = doc.querySelector('parsererror');
        if (error) {
            throw new Error('invalid Snap! XML: ' + error.textContent);
        }
        return doc.documentElement;
    }

    function kids(element) {
        return Array.from(element.children);
    }

    function inputsOf(block) {
        // the input slots of a block, without attached comments etc.
        return kids(block).filter(child =>
            !['comment', 'receiver', 'variables', 'context'].includes(
                child.tagName
            )
        );
    }

    function identifier(text, reserved) {
        // a valid Python identifier that resembles a Snap! name
        var name = String(text).trim();
        if (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
            // already an identifier: keep it exactly (underscores too)
            while (KEYWORDS.has(name) || (reserved && reserved.has(name))) {
                name += '_';
            }
            return name;
        }
        name = name
            .normalize('NFKC')
            .replace(/[^\p{L}\p{N}_]+/gu, '_')
            .replace(/^_+|_+$/g, '');
        if (!name) {name = '_'; }
        if (/^\p{N}/u.test(name)) {name = '_' + name; }
        while (KEYWORDS.has(name) || (reserved && reserved.has(name))) {
            name += '_';
        }
        return name;
    }

    function pyString(text) {
        var hasDouble = text.includes('"'),
            quote = hasDouble && !text.includes("'") ? "'" : '"',
            body = text
                .replace(/\\/g, '\\\\')
                .replace(/\n/g, '\\n')
                .replace(/\r/g, '\\r')
                .replace(/\t/g, '\\t')
                .replace(/[\u0000-\u001f\u007f]/g, ch =>
                    '\\x' + ch.charCodeAt(0).toString(16).padStart(2, '0'));
        if (quote === '"') {body = body.replace(/"/g, '\\"'); }
        return quote + body + quote;
    }

    function isNumeric(text) {
        // only text that survives a round trip through a number: "007"
        // and "1e3" stay strings
        return text !== '' && text.trim() === text &&
            String(Number(text)) === text && isFinite(Number(text));
    }

    function pyValue(value) {
        // a JSON-like value as a Python literal
        if (value === null || value === undefined) {return 'None'; }
        if (value === true) {return 'True'; }
        if (value === false) {return 'False'; }
        if (typeof value === 'number') {return String(value); }
        if (Array.isArray(value)) {
            return '[' + value.map(pyValue).join(', ') + ']';
        }
        return isNumeric(String(value)) ? String(value) :
            pyString(String(value));
    }

    function isAtomic(code) {
        // can this Python expression be used as an operand without
        // parentheses? (a name, a call, a subscript, a bracketed literal)
        var depth = 0, i, ch, quote = null;
        if (/^[A-Za-z_][\w.]*$/.test(code) || /^\d+(\.\d+)?$/.test(code)) {
            return true;
        }
        if (!/^[A-Za-z_(\[{"']/.test(code) || !/[)\]}"']$/.test(code)) {
            return false;
        }
        for (i = 0; i < code.length; i += 1) {
            ch = code[i];
            if (quote) {
                if (ch === '\\') {
                    i += 1;
                } else if (ch === quote) {
                    quote = null;
                }
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if ('([{'.includes(ch)) {
                depth += 1;
            } else if (')]}'.includes(ch)) {
                depth -= 1;
            } else if (depth === 0 && !/[\w.]/.test(ch)) {
                return false; // an operator or space outside brackets
            }
        }
        return depth === 0 && !quote;
    }

    function hex(n) {
        return Math.max(0, Math.min(255, Math.round(+n)))
            .toString(16).padStart(2, '0');
    }

    function labelWords(spec) {
        // the words of a block spec that are not inputs
        return spec.split(/\s+/).filter(word =>
            word && !/^%/.test(word) && !/^\$/.test(word)
        );
    }

    function specKey(spec) {
        // definition specs ("go %'far'") and call specs ("go %n") compare
        // equal once their inputs are anonymous
        return spec.split(/\s+/).filter(Boolean).map(word =>
            /^%/.test(word) && word.length > 1 ? '%' : word
        ).join(' ');
    }

    function specParams(spec) {
        return (spec.match(/%'([^']*)'/g) || []).map(p => p.slice(2, -1));
    }

    // --- generator ---------------------------------------------------------

    function Generator(model, options) {
        this.model = model;
        this.options = options || {};
        this.imports = new Set();
        this.usesSnap = false;
        this.usedNames = new Set(); // every identifier in the output
        this.varNames = new Map(); // Snap! variable name -> identifier
        this.blockNames = new Map(); // specKey -> {name, params, type}
        this.functionNames = new Set();
        this.counter = 0;
    }

    Generator.prototype.variable = function (snapName) {
        var name = this.varNames.get(snapName);
        if (!name) {
            name = identifier(snapName, this.functionNames);
            this.varNames.set(snapName, name);
        }
        this.usedNames.add(name);
        return name;
    };

    Generator.prototype.fresh = function (stem) {
        var name = stem,
            count = 1;
        while (this.usedNames.has(name) || this.functionNames.has(name) ||
                KEYWORDS.has(name) || mapping.names().has(name)) {
            count += 1;
            name = stem + '_' + count;
        }
        this.usedNames.add(name);
        return name;
    };

    Generator.prototype.registerDefinitions = function (definitions) {
        definitions.forEach(def => {
            var element = def.element,
                spec = element.getAttribute('s'),
                stem = identifier(labelWords(spec).join(' ') || 'block'),
                name = stem,
                count = 1;
            while (this.functionNames.has(name) || mapping.names().has(name)) {
                count += 1;
                name = stem + '_' + count;
            }
            this.functionNames.add(name);
            def.name = name;
            def.params = specParams(spec);
            def.type = element.getAttribute('type');
            this.blockNames.set(specKey(spec), def);
        });
    };

    Generator.prototype.customCall = function (element) {
        var spec = element.getAttribute('s'),
            def = this.blockNames.get(specKey(spec));
        // a block defined elsewhere (another sprite): derive the same name
        // its definition would get
        return def ? def.name :
            identifier(labelWords(spec).join(' ') || 'block');
    };

    // --- literals ----------------------------------------------------------

    Generator.prototype.literal = function (element, ctx) {
        var child = element.firstElementChild,
            text;
        if (child && child.tagName === 'bool') {
            return {s: child.textContent === 'true' ? 'True' : 'False',
                p: P.ATOM};
        }
        if (child && child.tagName === 'option') {
            return {s: pyString(child.textContent), p: P.ATOM, option: true};
        }
        text = element.textContent;
        if (text === '') {
            // an empty slot: inside a ring without formal parameters it
            // is an implicit parameter, otherwise simply nothing
            if (ctx && ctx.implicit) {
                return {s: ctx.implicit.next(), p: P.ATOM};
            }
            return {s: 'None', p: P.ATOM, empty: true};
        }
        if (isNumeric(text)) {
            return {s: text, p: text[0] === '-' ? P.UNARY : P.ATOM,
                number: Number(text)};
        }
        return {s: pyString(text.replace(/\r\n?/g, '\n')), p: P.ATOM,
            string: true};
    };

    Generator.prototype.colorLiteral = function (element) {
        var parts = element.textContent.split(',').map(Number),
            code = '#' + hex(parts[0]) + hex(parts[1]) + hex(parts[2]);
        if (parts.length > 3 && parts[3] < 1) {
            code += hex(parts[3] * 255);
        }
        return pyString(code);
    };

    // --- expressions ---------------------------------------------------------

    function wrap(expression, minimum) {
        return expression.p < minimum ? '(' + expression.s + ')' :
            expression.s;
    }

    Generator.prototype.expr = function (element, ctx) {
        // -> {s: source, p: precedence, ...hints}
        var tag = element.tagName;
        if (tag === 'l') {return this.literal(element, ctx); }
        if (tag === 'color') {
            this.usesSnap = true;
            return {s: 'color(' + this.colorLiteral(element) + ')',
                p: P.ATOM};
        }
        if (tag === 'list') {
            return {s: '[' + kids(element).map(each =>
                this.expr(each, ctx).s).join(', ') + ']', p: P.ATOM};
        }
        if (tag === 'autolambda') {
            return element.firstElementChild ?
                this.expr(element.firstElementChild, ctx) :
                {s: 'None', p: P.ATOM};
        }
        if (tag === 'script') {
            // a script where a value is expected: an unnamed command ring
            return {s: this.hoist(element, [], ctx), p: P.ATOM};
        }
        if (tag === 'custom-block' &&
                element.getAttribute('s') === PY_VALUE_BLOCK) {
            return this.verbatimValue(inputsOf(element)[0], ctx);
        }
        if (tag === 'custom-block') {
            return {s: this.customCall(element) + '(' +
                inputsOf(element).map(each => this.arg(each, ctx)).join(', ') +
                ')', p: P.ATOM};
        }
        if (tag === 'block') {
            if (element.hasAttribute('var')) {
                this.noteRead(element.getAttribute('var'), ctx);
                return {s: this.variable(element.getAttribute('var')),
                    p: P.ATOM};
            }
            return this.blockExpr(element, ctx);
        }
        return {s: 'None', p: P.ATOM};
    };

    Generator.prototype.noteRead = function (snapName, ctx) {
        // a variable that is not local to the script must exist at module
        // level, or Python raises a NameError where Snap! would not
        if (ctx && !ctx.declared.has(snapName) &&
                !ctx.locals.has(snapName)) {
            this.moduleVariables.add(snapName);
        }
    };

    Generator.prototype.arg = function (element, ctx) {
        // an argument of a call: never needs parentheses, except a lambda
        // would be fine too
        return this.expr(element, ctx).s;
    };

    Generator.prototype.variadic = function (element, ctx) {
        // the items of a variadic slot, or null if a list was dropped
        // onto the whole slot ("input list:")
        return element && element.tagName === 'list' ?
            kids(element).map(each => this.expr(each, ctx)) : null;
    };

    Generator.prototype.stringOf = function (element, ctx) {
        // an operand that Python must treat as text
        var value = this.expr(element, ctx);
        if (value.string) {return value; }
        if (value.number !== undefined) {
            return {s: pyString(value.s), p: P.ATOM, string: true};
        }
        return {s: 'str(' + value.s + ')', p: P.ATOM};
    };

    Generator.prototype.index = function (element, ctx) {
        // Snap! counts from 1, Python from 0
        var value = this.expr(element, ctx),
            match;
        if (value.number !== undefined) {
            return {s: String(value.number - 1), p: P.ATOM};
        }
        match = /^(.*) \+ 1$/.exec(value.s);
        if (match && value.p === P.ADD && value.simpleSum) {
            return {s: match[1], p: value.simpleSum};
        }
        return {s: wrap(value, P.ADD) + ' - 1', p: P.ADD};
    };

    Generator.prototype.blockExpr = function (block, ctx) {
        var selector = block.getAttribute('s'),
            inputs = inputsOf(block),
            e = i => this.expr(inputs[i], ctx),
            option = i => {
                var child = inputs[i] && inputs[i].firstElementChild;
                return inputs[i] && inputs[i].tagName === 'l' ?
                    (child && child.tagName === 'option' ?
                            child.textContent : inputs[i].textContent)
                    : null;
            },
            binary = (operator, precedence, rightAssociative) => {
                var left = e(0), right = e(1);
                return {
                    s: wrap(left, precedence + (rightAssociative ? 1 : 0)) +
                        ' ' + operator + ' ' +
                        wrap(right, precedence + (rightAssociative ? 0 : 1)),
                    p: precedence
                };
            },
            chain = (operator, precedence, empty) => {
                var items = this.variadic(inputs[0], ctx);
                if (!items) {return null; }
                if (items.length === 0) {return {s: empty, p: P.ATOM}; }
                if (items.length === 1) {return items[0]; }
                return {
                    s: items.map((item, i) =>
                        wrap(item, precedence + (i ? 1 : 0))
                    ).join(' ' + operator + ' '),
                    p: precedence,
                    simpleSum: operator === '+' && items.length === 2 ?
                        items[0].p : undefined
                };
            },
            items, value, template, entry, name, result;

        switch (selector) {
        // operators
        case 'reportVariadicSum':
            result = chain('+', P.ADD, '0');
            return result || {s: 'sum(' + e(0).s + ')', p: P.ATOM};
        case 'reportVariadicProduct':
            result = chain('*', P.MUL, '1');
            if (result) {return result; }
            this.imports.add('math');
            return {s: 'math.prod(' + e(0).s + ')', p: P.ATOM};
        case 'reportDifference':
            return binary('-', P.ADD);
        case 'reportQuotient':
            return binary('/', P.MUL);
        case 'reportModulus':
            return binary('%', P.MUL);
        case 'reportPower':
            return binary('**', P.POWER, true);
        case 'reportRound':
            return {s: 'round(' + e(0).s + ')', p: P.ATOM};
        case 'reportMonadic':
            template = mapping.monadic[option(0)];
            if (!template) {break; }
            if (option(0) === 'floor' && inputs[1].tagName === 'block' &&
                    inputs[1].getAttribute('s') === 'reportQuotient') {
                items = inputsOf(inputs[1]).map(each => this.expr(each, ctx));
                return {s: wrap(items[0], P.MUL) + ' // ' +
                    wrap(items[1], P.MUL + 1), p: P.MUL};
            }
            value = e(1);
            if (template.includes('math.')) {this.imports.add('math'); }
            if (option(0) === 'neg') {
                return {s: '-' + wrap(value, P.UNARY), p: P.UNARY};
            }
            return {s: template.replace('@', value.s), p: P.ATOM};
        case 'reportVariadicMin':
        case 'reportVariadicMax':
            items = this.variadic(inputs[0], ctx);
            name = selector === 'reportVariadicMin' ? 'min' : 'max';
            return {s: name + '(' + (items ? items.map(i => i.s).join(', ') :
                e(0).s) + ')', p: P.ATOM};
        case 'reportRandom':
            this.imports.add('random');
            return {s: 'random.randint(' + e(0).s + ', ' + e(1).s + ')',
                p: P.ATOM};
        case 'reportVariadicEquals':
        case 'reportVariadicNotEquals':
        case 'reportVariadicLessThan':
        case 'reportVariadicLessThanOrEquals':
        case 'reportVariadicGreaterThan':
        case 'reportVariadicGreaterThanOrEquals':
            items = this.variadic(inputs[0], ctx);
            if (!items || items.length < 2) {break; }
            return {s: items.map(item => wrap(item, P.COMPARE + 1))
                .join(' ' + COMPARISONS[selector] + ' '), p: P.COMPARE};
        case 'reportVariadicIsIdentical':
            items = this.variadic(inputs[0], ctx);
            if (!items || items.length !== 2) {break; }
            return {s: wrap(items[0], P.COMPARE + 1) + ' is ' +
                wrap(items[1], P.COMPARE + 1), p: P.COMPARE};
        case 'reportVariadicAnd':
            result = chain('and', P.AND, 'True');
            if (result) {return result; }
            return {s: 'all(' + e(0).s + ')', p: P.ATOM};
        case 'reportVariadicOr':
            result = chain('or', P.OR, 'False');
            if (result) {return result; }
            return {s: 'any(' + e(0).s + ')', p: P.ATOM};
        case 'reportNot':
            value = inputs[0];
            if (value.tagName === 'block' &&
                    value.getAttribute('s') === 'reportListContainsItem') {
                items = inputsOf(value).map(each => this.expr(each, ctx));
                return {s: wrap(items[1], P.COMPARE + 1) + ' not in ' +
                    wrap(items[0], P.COMPARE + 1), p: P.COMPARE};
            }
            if (value.tagName === 'block' &&
                    value.getAttribute('s') === 'reportVariadicIsIdentical') {
                items = this.variadic(inputsOf(value)[0], ctx);
                if (items && items.length === 2) {
                    return {s: wrap(items[0], P.COMPARE + 1) + ' is not ' +
                        wrap(items[1], P.COMPARE + 1), p: P.COMPARE};
                }
            }
            return {s: 'not ' + wrap(e(0), P.NOT), p: P.NOT};
        case 'reportBoolean':
        case 'reportFalse':
            value = e(0);
            return value.empty ? {s: 'False', p: P.ATOM} : value;
        case 'reportIfElse':
            return {s: wrap(e(1), P.IFEXP + 1) + ' if ' +
                wrap(e(0), P.IFEXP + 1) + ' else ' + wrap(e(2), P.IFEXP),
                p: P.IFEXP};

        // text
        case 'reportJoinWords':
            items = this.variadic(inputs[0], ctx);
            this.usesSnap = true;
            return {s: 'join(' + (items ? items.map(i => i.s).join(', ') :
                '*' + e(0).s) + ')', p: P.ATOM};
        case 'reportLetter':
            return {s: wrap(this.stringOf(inputs[1], ctx), P.ATOM) + '[' +
                this.index(inputs[0], ctx).s + ']', p: P.ATOM};
        case 'reportStringSize':
            return {s: 'len(' + this.stringOf(inputs[0], ctx).s + ')',
                p: P.ATOM};
        case 'reportTextAttribute':
            if (option(0) === 'length') {
                return {s: 'len(' + this.stringOf(inputs[1], ctx).s + ')',
                    p: P.ATOM};
            }
            // .lower() / .upper() only exist on text: no str() needed
            value = this.expr(inputs[1], ctx);
            if (value.number !== undefined) {
                value = {s: pyString(value.s), p: P.ATOM};
            }
            if (option(0) === 'lower case') {
                return {s: wrap(value, P.ATOM) + '.lower()', p: P.ATOM};
            }
            if (option(0) === 'upper case') {
                return {s: wrap(value, P.ATOM) + '.upper()', p: P.ATOM};
            }
            break;
        case 'reportUnicode':
            return {s: 'ord(' + e(0).s + ')', p: P.ATOM};
        case 'reportUnicodeAsLetter':
            return {s: 'chr(' + e(0).s + ')', p: P.ATOM};
        case 'reportTextSplit':
            value = this.expr(inputs[0], ctx);
            if (value.number !== undefined) {
                value = {s: pyString(value.s), p: P.ATOM};
            }
            name = inputs[1].firstElementChild ? option(1) : null;
            if (name === null) {
                return {s: wrap(value, P.ATOM) + '.split(' + e(1).s + ')',
                    p: P.ATOM};
            }
            if (name === 'letter') {
                return {s: 'list(' + value.s + ')', p: P.ATOM};
            }
            if (name === 'word') {
                return {s: wrap(value, P.ATOM) + '.split()', p: P.ATOM};
            }
            if (name === 'line') {
                return {s: wrap(value, P.ATOM) + '.splitlines()', p: P.ATOM};
            }
            break;
        case 'reportIsA':
            template = {
                number: '(int, float)', text: 'str', Boolean: 'bool',
                list: 'list'
            }[option(1)];
            if (!template) {break; }
            return {s: 'isinstance(' + e(0).s + ', ' + template + ')',
                p: P.ATOM};

        // lists
        case 'reportNewList':
            items = this.variadic(inputs[0], ctx);
            if (!items) {return {s: 'list(' + e(0).s + ')', p: P.ATOM}; }
            return {s: '[' + items.map(i => i.s).join(', ') + ']',
                p: P.ATOM};
        case 'reportCONS':
            return {s: '[' + e(0).s + ', *' + wrap(e(1), P.UNARY) + ']',
                p: P.ATOM};
        case 'reportCDR':
            return {s: wrap(e(0), P.ATOM) + '[1:]', p: P.ATOM};
        case 'reportListItem':
            name = inputs[0].firstElementChild ? option(0) : null;
            if (name === 'last') {
                return {s: wrap(e(1), P.ATOM) + '[-1]', p: P.ATOM};
            }
            if (name === 'random' || name === 'any') {
                this.imports.add('random');
                return {s: 'random.choice(' + e(1).s + ')', p: P.ATOM};
            }
            return {s: wrap(e(1), P.ATOM) + '[' +
                this.index(inputs[0], ctx).s + ']', p: P.ATOM};
        case 'reportListAttribute':
            if (option(0) === 'length') {
                return {s: 'len(' + e(1).s + ')', p: P.ATOM};
            }
            if (option(0) === 'sorted') {
                return {s: 'sorted(' + e(1).s + ')', p: P.ATOM};
            }
            if (option(0) === 'reverse') {
                return {s: wrap(e(1), P.ATOM) + '[::-1]', p: P.ATOM};
            }
            break;
        case 'reportListContainsItem':
            return {s: wrap(e(1), P.COMPARE + 1) + ' in ' +
                wrap(e(0), P.COMPARE + 1), p: P.COMPARE};
        case 'reportListIsEmpty':
            return {s: 'len(' + e(0).s + ') == 0', p: P.COMPARE};
        case 'reportListIndex':
            return {s: wrap(e(1), P.ATOM) + '.index(' + e(0).s + ') + 1',
                p: P.ADD};
        case 'reportNumbers':
            return {s: 'list(' + this.range(inputs[0], inputs[1], ctx) + ')',
                p: P.ATOM};
        case 'reportConcatenatedLists':
            items = this.variadic(inputs[0], ctx);
            if (!items) {break; }
            return {s: '[' + items.map(i => '*' + wrap(i, P.UNARY))
                .join(', ') + ']', p: P.ATOM};
        case 'reportMap':
        case 'reportKeep':
        case 'reportFindFirst':
            return this.comprehension(selector, inputs, ctx);
        case 'reportCombine':
            this.imports.add('reduce');
            return {s: 'reduce(' +
                this.ring(inputs[1], ctx, ['a', 'b']).s + ', ' + e(0).s +
                ')', p: P.ATOM};

        // rings and calls
        case 'reifyReporter':
        case 'reifyPredicate':
        case 'reifyScript':
            return this.ring(block, ctx);
        case 'evaluate':
            return this.callRing(inputs, ctx);

        case 'reportApplyExtension':
            if (option(0) === PY_EVAL) {
                items = kids(inputs[1]);
                if (items.length === 1) {
                    return this.verbatimValue(items[0], ctx);
                }
            }
            break;
        }

        // a plain call from the table
        entry = mapping.forSelector(
            selector,
            inputs.map((input, i) => option(i)).filter(o => o !== null)
        );
        if (entry && entry.pre.every((value, i) => option(i) === value)) {
            return {s: this.tableCall(entry, inputs, ctx), p: P.ATOM};
        }
        return {s: this.genericCall(selector, inputs, ctx), p: P.ATOM};
    };

    Generator.prototype.verbatimValue = function (element, ctx) {
        // the code of a "Python value" block, as is
        var code;
        if (element && element.tagName === 'l') {
            code = element.textContent.replace(/\r\n?/g, '\n').trim();
            if (code) {
                return {s: code, p: isAtomic(code) ? P.ATOM : 0};
            }
            return {s: 'None', p: P.ATOM};
        }
        // computed code
        return {s: 'eval(' + this.expr(element, ctx).s + ')', p: P.ATOM};
    };

    Generator.prototype.verbatimLines = function (element, ctx, pad) {
        // the code of a "Python" block, as is, at the current indentation
        var lines;
        if (element && element.tagName === 'l') {
            lines = element.textContent.replace(/\r\n?/g, '\n')
                .replace(/\s+$/, '').split('\n');
            return (lines.length && lines.some(text => text.trim()) ?
                lines : ['pass']).map(text => text ? pad + text : '');
        }
        return [pad + 'exec(' + this.expr(element, ctx).s + ')'];
    };

    Generator.prototype.range = function (fromElement, toElement, ctx) {
        // range() covering Snap!'s inclusive "from a to b"
        var from = this.expr(fromElement, ctx),
            to = this.expr(toElement, ctx),
            end = to.number !== undefined ? String(to.number + 1) :
                wrap(to, P.ADD) + ' + 1',
            parts;
        if (toElement.tagName === 'block' &&
                toElement.getAttribute('s') === 'reportDifference') {
            // "to (n - 1)" is how range(n) arrives from Python
            parts = inputsOf(toElement);
            if (parts[1].tagName === 'l' && parts[1].textContent === '1') {
                end = this.expr(parts[0], ctx).s;
            }
        }
        return from.number === 0 ? 'range(' + end + ')' :
            'range(' + from.s + ', ' + end + ')';
    };

    Generator.prototype.iterable = function (element, ctx) {
        // what a loop or comprehension iterates over: "numbers from a to
        // b" needs no list() around its range there
        if (element.tagName === 'block' &&
                element.getAttribute('s') === 'reportNumbers') {
            return {s: this.range(inputsOf(element)[0],
                inputsOf(element)[1], ctx), p: P.ATOM};
        }
        return this.expr(element, ctx);
    };

    Generator.prototype.tableCall = function (entry, inputs, ctx) {
        var args = [];
        this.usesSnap = true;
        inputs.slice(entry.pre.length).forEach((input, i) => {
            var kind = entry.slots[i] || 'v';
            if (kind === 'L' && input.tagName === 'list') {
                kids(input).forEach(each => args.push(this.arg(each, ctx)));
            } else if (kind === 'c' && input.tagName === 'color') {
                args.push(this.colorLiteral(input));
            } else {
                args.push(this.arg(input, ctx));
            }
        });
        // trailing empty optional slots read better omitted
        while (args.length > entry.slots.replace('L', '').length &&
                args[args.length - 1] === 'None') {
            args.pop();
        }
        return entry.py + '(' + args.join(', ') + ')';
    };

    Generator.prototype.genericCall = function (selector, inputs, ctx) {
        // no Python counterpart: keep the block callable by its selector
        var args = [pyString(selector)];
        this.usesSnap = true;
        inputs.forEach(input => {
            var value;
            if (input.tagName === 'block' &&
                    input.getAttribute('s') === 'reportNewList') {
                // a bare [..] means "variadic slot" here, see below
                args.push('list(' + this.expr(input, ctx).s + ')');
            } else {
                value = this.expr(input, ctx);
                args.push(value.s);
            }
        });
        return 'block(' + args.join(', ') + ')';
    };

    // --- rings -----------------------------------------------------------------

    function ImplicitParameters(generator, names) {
        // empty slots of a ring without formal parameters stand for its
        // arguments: one argument fills all of them, several fill them in
        // order. `names` are the preferred parameter names.
        this.generator = generator;
        this.preferred = names || [];
        this.single = this.preferred.length === 1;
        this.names = [];
    }

    ImplicitParameters.prototype.next = function () {
        var name;
        if (this.single && this.names.length) {return this.names[0]; }
        name = this.generator.fresh(
            this.preferred[this.names.length] || 'value'
        );
        this.names.push(name);
        return name;
    };

    Generator.prototype.ringParts = function (ring) {
        var inputs = inputsOf(ring),
            body = inputs[0],
            params = inputs[1] && inputs[1].tagName === 'list' ?
                kids(inputs[1]).map(each => each.textContent) : [];
        return {body: body, params: params};
    };

    Generator.prototype.isRing = function (element) {
        return element && element.tagName === 'block' &&
            /^reify(Reporter|Predicate|Script)$/.test(
                element.getAttribute('s') || ''
            );
    };

    Generator.prototype.ring = function (ring, ctx, implicitNames) {
        // -> a lambda, or the name of a function defined just above the
        // current statement when the ring holds a script
        var parts, inner, body, params, isExpression;
        if (!this.isRing(ring)) {
            return this.expr(ring, ctx); // a variable holding a ring, ...
        }
        parts = this.ringParts(ring);
        isExpression = !parts.body || parts.body.tagName !== 'script' ||
            !parts.body.firstElementChild;
        if (!isExpression) {
            return {s: this.hoist(parts.body, parts.params, ctx,
                implicitNames), p: P.ATOM};
        }
        inner = this.ringContext(ctx, parts.params, implicitNames);
        body = parts.body && parts.body.tagName !== 'script' ?
            this.expr(parts.body, inner) : {s: 'None', p: P.ATOM};
        params = parts.params.length ?
            parts.params.map(name => this.variable(name)) :
            inner.implicit.names;
        return {
            s: 'lambda' + (params.length ? ' ' + params.join(', ') : '') +
                ': ' + wrap(body, P.IFEXP),
            p: P.LAMBDA,
            lambda: {params: params, body: body}
        };
    };

    Generator.prototype.ringContext = function (ctx, params, implicitNames) {
        var inner = Object.assign({}, ctx);
        inner.locals = new Set(ctx.locals);
        params.forEach(name => inner.locals.add(name));
        inner.implicit = params.length ? null :
            new ImplicitParameters(this, implicitNames);
        return inner;
    };

    Generator.prototype.hoist = function (script, params, ctx, implicit,
        given) {
        // define a script-valued ring as a local function before the
        // statement that uses it, and answer the function's name
        var name = given || this.fresh('script'),
            inner = this.ringContext(ctx, params, implicit),
            lines,
            names;
        inner.pending = [];
        inner.inFunction = true;
        inner.globals = new Set();
        inner.declared = this.scriptLocals(script, params);
        ctx.declared.forEach(name => inner.declared.add(name));
        lines = this.statements(script, inner, ctx.indent + 1);
        names = params.length ? params.map(each => this.variable(each)) :
            inner.implicit.names;
        ctx.pending.push(
            this.pad(ctx.indent) + 'def ' + name + '(' + names.join(', ') +
                '):'
        );
        this.globalLines(inner, ctx.indent + 1).concat(lines).forEach(line =>
            ctx.pending.push(line)
        );
        return name;
    };

    Generator.prototype.callRing = function (inputs, ctx) {
        // call / run: [ring, <list> of arguments]
        var callee = this.ring(inputs[0], ctx),
            args = this.variadic(inputs[1], ctx);
        return {
            s: wrap(callee, P.ATOM) + '(' + (args ?
                args.map(a => a.s).join(', ') :
                '*' + this.expr(inputs[1], ctx).s) + ')',
            p: P.ATOM
        };
    };

    Generator.prototype.comprehension = function (selector, inputs, ctx) {
        var ring = inputs[0],
            source = inputs[1],
            lambda, list, inner, filter, variable;
        if (this.isRing(ring)) {
            lambda = this.ring(ring, ctx, ['item']).lambda;
        }
        if (!lambda || lambda.params.length !== 1) {
            // not a one-parameter ring literal: use the functions
            list = this.expr(source, ctx).s;
            return {
                s: {
                    reportMap: 'list(map(' + this.ring(ring, ctx).s + ', ' +
                        list + '))',
                    reportKeep: 'list(filter(' + this.ring(ring, ctx).s +
                        ', ' + list + '))',
                    reportFindFirst: 'next(filter(' + this.ring(ring, ctx).s +
                        ', ' + list + '), "")'
                }[selector],
                p: P.ATOM
            };
        }
        variable = lambda.params[0];
        if (selector === 'reportMap') {
            // map over keep with the same variable is one comprehension
            if (source.tagName === 'block' &&
                    source.getAttribute('s') === 'reportKeep' &&
                    this.isRing(inputsOf(source)[0])) {
                inner = this.ringParts(inputsOf(source)[0]);
                if (inner.params.length === 1 &&
                        this.variable(inner.params[0]) === variable) {
                    filter = this.ring(inputsOf(source)[0], ctx).lambda;
                    return {
                        s: '[' + wrap(lambda.body, P.IFEXP) + ' for ' +
                            variable + ' in ' +
                            wrap(this.iterable(inputsOf(source)[1], ctx),
                                P.OR) +
                            ' if ' + wrap(filter.body, P.OR) + ']',
                        p: P.ATOM
                    };
                }
            }
            return {
                s: '[' + wrap(lambda.body, P.IFEXP) + ' for ' + variable +
                    ' in ' + wrap(this.iterable(source, ctx), P.OR) + ']',
                p: P.ATOM
            };
        }
        list = wrap(this.iterable(source, ctx), P.OR);
        if (selector === 'reportKeep') {
            return {
                s: '[' + variable + ' for ' + variable + ' in ' + list +
                    ' if ' + wrap(lambda.body, P.OR) + ']',
                p: P.ATOM
            };
        }
        return {
            s: 'next((' + variable + ' for ' + variable + ' in ' + list +
                ' if ' + wrap(lambda.body, P.OR) + '), "")',
            p: P.ATOM
        };
    };

    // --- statements ------------------------------------------------------------

    Generator.prototype.pad = function (indent) {
        return '    '.repeat(indent);
    };

    Generator.prototype.scriptLocals = function (script, params) {
        // names that are local to a script: its script variables, the
        // variables that loops and rings bind, and the given parameters
        var locals = new Set(params || []);
        script.querySelectorAll('block').forEach(block => {
            var selector = block.getAttribute('s'),
                inputs;
            if (selector === 'doDeclareVariables') {
                inputs = inputsOf(block)[0];
                if (inputs) {
                    kids(inputs).forEach(l => locals.add(l.textContent));
                }
            } else if (selector === 'doFor' || selector === 'doForEach') {
                locals.add(inputsOf(block)[0].textContent);
            } else if (/^reify/.test(selector || '')) {
                this.ringParts(block).params.forEach(p => locals.add(p));
            } else if (/^receive(Key|Message)$/.test(selector || '')) {
                inputs = inputsOf(block)[1];
                if (inputs && inputs.tagName === 'list') {
                    kids(inputs).forEach(l => locals.add(l.textContent));
                }
            }
        });
        return locals;
    };

    Generator.prototype.globalLines = function (ctx, indent) {
        var names = Array.from(ctx.globals || []).sort();
        return names.length ?
            [this.pad(indent) + 'global ' + names.join(', ')] : [];
    };

    Generator.prototype.assignTarget = function (element, ctx) {
        // the variable a "set" / "change" block writes to
        var snapName = element.textContent,
            name = this.variable(snapName);
        if (!ctx.declared.has(snapName) && !ctx.locals.has(snapName)) {
            if (ctx.inFunction) {ctx.globals.add(name); }
            this.assignedAtModuleLevel = this.assignedAtModuleLevel ||
                !ctx.inFunction;
            this.moduleVariables.add(snapName);
        }
        return name;
    };

    Generator.prototype.commentLines = function (block, indent) {
        var comment = kids(block).find(child => child.tagName === 'comment');
        if (!comment) {return []; }
        return comment.textContent.split(/\r\n?|\n/).map(line =>
            this.pad(indent) + ('# ' + line).trimEnd()
        );
    };

    Generator.prototype.statements = function (script, ctx, indent) {
        var lines = [],
            outer = ctx.indent,
            blocks = script ? kids(script) : [];
        ctx.indent = indent;
        blocks.forEach((block, i) => {
            var own, next = blocks[i + 1], value;
            if (block.tagName !== 'block' && block.tagName !== 'custom-block') {
                return;
            }
            if (block._folded) {return; }
            // "ask ... and wait" followed by "set x to answer" is
            // x = ask(...) in Python
            if (block.getAttribute('s') === 'doAsk' && next &&
                    next.getAttribute('s') === 'doSetVar' &&
                    !kids(next).some(c => c.tagName === 'comment')) {
                value = inputsOf(next)[1];
                if (inputsOf(next)[0].tagName === 'l' &&
                        value.tagName === 'block' &&
                        value.getAttribute('s') === 'getLastAnswer') {
                    next._folded = true;
                    this.usesSnap = true;
                    own = [this.pad(indent) +
                        this.assignTarget(inputsOf(next)[0], ctx) +
                        ' = ask(' + this.expr(inputsOf(block)[0], ctx).s +
                        ')'];
                }
            }
            own = own || this.statement(block, ctx, indent);
            // functions hoisted out of this statement's rings come first
            ctx.pending.splice(0).forEach(line => lines.push(line));
            this.commentLines(block, indent).forEach(l => lines.push(l));
            own.forEach(line => lines.push(line));
        });
        ctx.indent = outer;
        if (!lines.some(line => line.trim() && !/^\s*#/.test(line))) {
            lines.push(this.pad(indent) + 'pass');
        }
        return lines;
    };

    Generator.prototype.statement = function (block, ctx, indent) {
        // -> lines
        var pad = this.pad(indent),
            selector = block.getAttribute('s'),
            inputs = inputsOf(block),
            e = i => this.expr(inputs[i], ctx),
            body = i => this.statements(inputs[i], ctx, indent + 1),
            option = i => {
                var child = inputs[i] && inputs[i].firstElementChild;
                return child && child.tagName === 'option' ?
                    child.textContent : null;
            },
            line = text => [pad + text],
            lines, value, target, items, name, i, condition;

        if (block.tagName === 'custom-block' &&
                block.getAttribute('s') === PY_BLOCK) {
            return this.verbatimLines(inputs[0], ctx, pad);
        }
        if (block.tagName === 'custom-block' || block.hasAttribute('var')) {
            return line(this.expr(block, ctx).s);
        }

        switch (selector) {
        // variables
        case 'doDeclareVariables':
            return []; // Python locals need no declaration
        case 'doSetVar':
            if (inputs[0].tagName !== 'l') {break; }
            if (this.isRing(inputs[1]) &&
                    this.ringParts(inputs[1]).body &&
                    this.ringParts(inputs[1]).body.tagName === 'script' &&
                    this.ringParts(inputs[1]).body.firstElementChild) {
                // a script stored in a variable is a (nested) function
                this.hoist(
                    this.ringParts(inputs[1]).body,
                    this.ringParts(inputs[1]).params,
                    ctx,
                    null,
                    ctx.inFunction ? this.assignTarget(inputs[0], ctx) :
                        this.variable(inputs[0].textContent)
                );
                return [];
            }
            value = e(1);
            return line(this.assignTarget(inputs[0], ctx) + ' = ' + value.s);
        case 'doChangeVar':
            if (inputs[0].tagName !== 'l') {break; }
            value = e(1);
            target = this.assignTarget(inputs[0], ctx);
            if (value.number !== undefined && value.number < 0) {
                return line(target + ' -= ' + (-value.number));
            }
            return line(target + ' += ' + value.s);

        // control
        case 'doRepeat':
            return line('for _ in range(' + e(0).s + '):').concat(body(1));
        case 'doForever':
            return line('while True:').concat(body(0));
        case 'doUntil':
            condition = this.negate(inputs[0], ctx);
            return line('while ' + condition + ':').concat(body(1));
        case 'doFor':
            ctx.locals.add(inputs[0].textContent);
            return line('for ' + this.variable(inputs[0].textContent) +
                ' in ' + this.range(inputs[1], inputs[2], ctx) + ':')
                .concat(body(3));
        case 'doForEach':
            ctx.locals.add(inputs[0].textContent);
            value = this.iterable(inputs[1], ctx);
            return line('for ' + this.variable(inputs[0].textContent) +
                ' in ' + value.s + ':').concat(body(2));
        case 'doIf':
            lines = line('if ' + e(0).s + ':').concat(body(1));
            items = inputs[2] && inputs[2].tagName === 'list' ?
                kids(inputs[2]) : [];
            for (i = 0; i + 1 < items.length; i += 2) {
                value = this.expr(items[i], ctx);
                lines.push(pad + (value.s === 'True' &&
                    i + 2 >= items.length ? 'else:' :
                    'elif ' + value.s + ':'));
                this.statements(items[i + 1], ctx, indent + 1)
                    .forEach(l => lines.push(l));
            }
            return lines;
        case 'doIfElse':
            return line('if ' + e(0).s + ':').concat(body(1))
                .concat(line('else:')).concat(body(2));
        case 'doWarp':
            this.usesSnap = true;
            return line('with warp():').concat(body(0));
        case 'doReport':
            value = e(0);
            if (!ctx.inFunction) {break; }
            return line(value.empty ? 'return None' : 'return ' + value.s);
        case 'doStopThis':
            if (ctx.inFunction && (option(0) === 'this script' ||
                    option(0) === 'this block')) {
                return line('return');
            }
            break;
        case 'doWait':
            this.usesSnap = true;
            return line('wait(' + e(0).s + ')');
        case 'doWaitUntil':
            this.usesSnap = true;
            return line('wait_until(lambda: ' + wrap(e(0), P.IFEXP) + ')');
        case 'doBroadcast':
        case 'doBroadcastAndWait':
            this.usesSnap = true;
            items = this.variadic(inputs[1], ctx) || [];
            return line((selector === 'doBroadcast' ? 'broadcast' :
                'broadcast_and_wait') + '(' +
                [e(0)].concat(items).map(each => each.s).join(', ') + ')');
        case 'doRun':
            return line(this.callRing(inputs, ctx).s);
        case 'fork':
            this.usesSnap = true;
            items = this.variadic(inputs[1], ctx) || [];
            return line('launch(' + [this.ring(inputs[0], ctx)].concat(items)
                .map(each => each.s).join(', ') + ')');

        // lists
        case 'doAddToList':
            return line(wrap(e(1), P.ATOM) + '.append(' + e(0).s + ')');
        case 'doDeleteFromList':
            name = option(0);
            target = wrap(e(1), P.ATOM);
            if (name === 'last') {return line(target + '.pop()'); }
            if (name === 'all') {return line(target + '.clear()'); }
            if (name) {break; }
            return line('del ' + target + '[' +
                this.index(inputs[0], ctx).s + ']');
        case 'doInsertInList':
            name = option(1);
            target = wrap(e(2), P.ATOM);
            if (name === 'last') {
                return line(target + '.append(' + e(0).s + ')');
            }
            if (name) {break; }
            return line(target + '.insert(' + this.index(inputs[1], ctx).s +
                ', ' + e(0).s + ')');
        case 'doReplaceInList':
            name = option(0);
            target = wrap(e(1), P.ATOM);
            if (name === 'last') {
                return line(target + '[-1] = ' + e(2).s);
            }
            if (name) {break; }
            return line(target + '[' + this.index(inputs[0], ctx).s +
                '] = ' + e(2).s);

        // verbatim Python
        case 'doApplyExtension':
            value = inputs[0].tagName === 'l' ? inputs[0].textContent : '';
            items = inputs[1] && inputs[1].tagName === 'list' ?
                kids(inputs[1]) : [];
            if (value === PY_EXEC && items.length === 1) {
                return this.verbatimLines(items[0], ctx, pad);
            }
            break;
        }
        return line(this.expr(block, ctx).s);
    };

    Generator.prototype.negate = function (element, ctx) {
        // the opposite of a condition, without piling up "not"
        var inner;
        if (element.tagName === 'block' &&
                element.getAttribute('s') === 'reportNot') {
            inner = this.expr(inputsOf(element)[0], ctx);
            return inner.empty ? 'True' : inner.s;
        }
        inner = this.expr(element, ctx);
        if (inner.s === 'False' || inner.empty) {return 'True'; }
        return 'not ' + wrap(inner, P.NOT);
    };

    // --- top level ---------------------------------------------------------------

    Generator.prototype.functionContext = function (script, params) {
        return {
            locals: new Set(params || []),
            declared: this.scriptLocals(script, params),
            globals: new Set(),
            pending: [],
            inFunction: true,
            implicit: null,
            indent: 1
        };
    };

    Generator.prototype.definition = function (def) {
        // a custom block -> def
        var element = def.element,
            script = kids(element).find(child => child.tagName === 'script'),
            ctx = this.functionContext(script || element, def.params),
            names = def.params.map(param => this.variable(param)),
            lines = [],
            body = this.statements(script, ctx, 1),
            comment = kids(element).find(child => child.tagName === 'comment');
        if (comment) {
            comment.textContent.split(/\r\n?|\n/).forEach(text =>
                lines.push(('# ' + text).trimEnd())
            );
        }
        lines.push('def ' + def.name + '(' + names.join(', ') + '):');
        return lines.concat(this.globalLines(ctx, 1)).concat(body);
    };

    Generator.prototype.hatName = function (stem) {
        var name = identifier(stem),
            count = 1;
        while (this.functionNames.has(name) || this.usedNames.has(name) ||
                mapping.names().has(name)) {
            count += 1;
            name = identifier(stem) + '_' + count;
        }
        this.functionNames.add(name);
        return name;
    };

    Generator.prototype.hatScript = function (script) {
        // a script that starts with a hat block -> decorated function
        var hat = script.firstElementChild,
            selector = hat.getAttribute('s'),
            inputs = inputsOf(hat),
            ctx = this.functionContext(script, []),
            optionText = i => inputs[i] ? inputs[i].textContent : '',
            upvars = i => inputs[i] && inputs[i].tagName === 'list' ?
                kids(inputs[i]).map(l => l.textContent) : [],
            decorator, name, params = [], lines, rest, condition;

        ctx.pending = [];
        switch (selector) {
        case 'receiveGo':
            decorator = '@when_flag_clicked';
            name = 'on_flag_clicked';
            break;
        case 'receiveKey':
            decorator = '@when_key_pressed(' + pyString(optionText(0)) + ')';
            name = 'on_' + (optionText(0) || 'key') + '_pressed';
            params = upvars(1);
            break;
        case 'receiveInteraction':
            if (optionText(0) === 'clicked') {
                decorator = '@when_clicked';
                name = 'on_clicked';
            } else {
                decorator = '@when_i_am(' + pyString(optionText(0)) + ')';
                name = 'on_' + optionText(0);
            }
            break;
        case 'receiveMessage':
            decorator = inputs[0].tagName === 'l' ?
                '@when_i_receive(' + pyString(optionText(0)) + ')' :
                '@when_i_receive(' + this.expr(inputs[0], ctx).s + ')';
            name = 'on_' + (inputs[0].tagName === 'l' && optionText(0) ?
                optionText(0) : 'message');
            params = upvars(1);
            break;
        case 'receiveCondition':
        case 'receiveConditionEvent':
            condition = this.expr(inputs[0], ctx);
            decorator = '@when(lambda: ' + wrap(condition, P.IFEXP) + ')';
            name = 'on_condition';
            break;
        case 'receiveOnClone':
            decorator = '@when_i_start_as_a_clone';
            name = 'on_clone_start';
            break;
        default:
            decorator = '@hat(' + pyString(selector) + inputs.map(input =>
                ', ' + this.expr(input, ctx).s).join('') + ')';
            name = 'on_event';
        }
        this.usesSnap = true;
        params.forEach(param => ctx.locals.add(param));
        // the body is everything after the hat
        rest = script.cloneNode(true);
        rest.removeChild(rest.firstElementChild);
        lines = this.commentLines(hat, 0);
        lines.push(decorator);
        lines.push('def ' + this.hatName(name) + '(' +
            params.map(param => this.variable(param)).join(', ') + '):');
        rest = this.statements(rest, ctx, 1);
        return lines.concat(this.globalLines(ctx, 1)).concat(rest);
    };

    Generator.prototype.looseScript = function (script) {
        // a script without a hat -> statements at module level
        var ctx = {
            locals: new Set(),
            declared: new Set(),
            globals: new Set(),
            pending: [],
            inFunction: false,
            implicit: null,
            indent: 0
        };
        return this.statements(script, ctx, 0)
            .filter(line => line.trim() !== 'pass');
    };

    Generator.prototype.generate = function () {
        var model = this.model,
            scripts = parseXML(model.scriptsXML || '<scripts></scripts>'),
            definitions = (model.definitions || []).map(def => ({
                element: parseXML(def.xml),
                scope: def.scope
            })).filter(def => !["Python %'code'",
                "Python value %'expression'"].includes(
                def.element.getAttribute('s'))),
            declared = new Map(),
            sections = [],
            header = [],
            variables = [],
            position = element => [
                +element.getAttribute('y') || 0,
                +element.getAttribute('x') || 0
            ],
            ordered, scriptSections = [], comments = [];

        this.moduleVariables = new Set();
        (model.variables || []).forEach(variable =>
            declared.set(variable.name, variable.value)
        );
        // names that exist already must not be reused for the parameters
        // this generator invents
        (model.variableNames || []).forEach(name => this.variable(name));
        ((model.scriptsXML || '') + (model.definitions || [])
            .map(def => def.xml).join('')).replace(
            /<block var="([^"]*)"/g,
            (match, name) => this.variable(name.replace(/&quot;/g, '"')
                .replace(/&apos;/g, "'").replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
        );

        // names of functions first, so that variables cannot shadow them
        this.registerDefinitions(definitions);

        ordered = kids(scripts)
            .map((element, i) => ({element: element, i: i}))
            .sort((a, b) => {
                var pa = position(a.element), pb = position(b.element);
                return pa[0] - pb[0] || pa[1] - pb[1] || a.i - b.i;
            })
            .map(entry => entry.element);

        ordered.forEach(element => {
            var first = element.firstElementChild,
                selector;
            if (element.tagName === 'comment') {
                comments.push(element.textContent.split(/\r\n?|\n/)
                    .map(text => ('# ' + text).trimEnd()));
                return;
            }
            if (element.tagName !== 'script' || !first) {return; }
            selector = first.getAttribute('s') || '';
            // in the order they appear in the scripting area, so that
            // text written top to bottom comes back top to bottom
            scriptSections.push(/^receive/.test(selector) ?
                this.hatScript(element) : this.looseScript(element));
        });
        definitions = definitions.map(def => this.definition(def));

        // variables: those the model declares, plus every variable the
        // scripts use that is not local to them (Python needs it to exist
        // at module level)
        (model.variables || []).forEach(variable => {
            if (variable.declare) {this.moduleVariables.add(variable.name); }
        });
        Array.from(this.moduleVariables).sort().forEach(name => {
            var value = declared.get(name);
            variables.push(this.variable(name) + ' = ' +
                pyValue(value === undefined ? 0 : value));
        });

        header.push('from snap import *');
        if (this.imports.has('math')) {header.push('import math'); }
        if (this.imports.has('random')) {header.push('import random'); }
        if (this.imports.has('reduce')) {
            header.push('from functools import reduce');
        }
        sections.push(header);
        if (variables.length) {sections.push(variables); }
        definitions.forEach(lines => sections.push(lines));
        scriptSections.filter(lines => lines.length).forEach(lines =>
            sections.push(lines));
        comments.forEach(lines => sections.push(lines));

        return sections.map((lines, i) => {
            // two blank lines around functions, like PEP 8
            var isFunction = lines.some(line =>
                    /^(def |@|class )/.test(line)),
                previous = sections[i - 1],
                wasFunction = previous && previous.some(line =>
                    /^(def |@|class )/.test(line));
            return (i === 0 ? '' : (isFunction || wasFunction ? '\n\n' :
                '\n')) + lines.join('\n') + '\n';
        }).join('');
    };

    SnapPython.blocksToPython = function (model, options) {
        return new Generator(model, options).generate();
    };

    // shared with python-to-blocks.js
    SnapPython.translateUtil = {
        identifier: identifier,
        labelWords: labelWords,
        specKey: specKey,
        specParams: specParams,
        isNumeric: isNumeric,
        parseXML: parseXML,
        PY_EXEC: PY_EXEC,
        PY_EVAL: PY_EVAL,
        PY_BLOCK: PY_BLOCK,
        PY_VALUE_BLOCK: PY_VALUE_BLOCK
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = SnapPython;
    }
}(typeof window !== 'undefined' ? window : globalThis));
