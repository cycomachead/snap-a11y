// Snap! + Python - Python inside blocks
//
// Two Snap! extension primitives (docs/Extensions.md) let a script run
// Python in the shared interpreter:
//
//     py_run(code)    command:  execute statements
//     py_eval(code)   reporter: evaluate an expression and report it
//
// They are what makes translation lossless: Python that has no blocks
// counterpart (a class, try/except, a dict...) is kept verbatim in a
// "Python" block that calls one of these, so the blocks still run from the
// green flag.
//
// The blocks users see are two ordinary global custom blocks with a
// multi-line code slot, whose definitions call the primitives:
//
//     Python [code]               (command)
//     Python value [expression]   (reporter)
//
// They are added to a project the first time they are needed and are saved
// with it. Stock Snap! opens such a project fine; the blocks just report a
// missing extension when run there.
//
// Variables: the Snap! variables visible where the block is used (script
// variables, sprite variables, globals) are copied into Python before the
// code runs, and those the code changed are copied back afterwards.

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    var RUN = 'py_run(code)',
        EVAL = 'py_eval(code)',
        blocks = {
            RUN: RUN,
            EVAL: EVAL,
            commandSpec: "Python %'code'",
            reporterSpec: "Python value %'expression'",
            // how instances of the two blocks appear in script XML
            commandCall: 'Python %code',
            reporterCall: 'Python value %code'
        };

    blocks.definitionsXML = function () {
        var common = '<header></header><code></code>' +
            '<translations></translations>' +
            '<inputs><input type="%code"></input></inputs>';
        return '<block-definition s="' + blocks.commandSpec.replace(/'/g,
            '&apos;') + '" type="command" category="other">' +
            '<comment x="0" y="0" w="200" collapsed="false">' +
            'Runs Python code. Part of Snap! + Python (python.html).' +
            '</comment>' + common +
            '<script><block s="doApplyExtension"><l>' + RUN + '</l><list>' +
            '<block var="code"/></list></block></script>' +
            '</block-definition>' +
            '<block-definition s="' + blocks.reporterSpec.replace(/'/g,
                '&apos;') + '" type="reporter" category="other">' +
            '<comment x="0" y="0" w="200" collapsed="false">' +
            'Reports the value of a Python expression. Part of ' +
            'Snap! + Python (python.html).</comment>' + common +
            '<script><block s="doReport"><block s="reportApplyExtension">' +
            '<l>' + EVAL + '</l><list><block var="expression"/></list>' +
            '</block></block></script></block-definition>';
    };

    blocks.isPythonSpec = function (spec) {
        return spec === blocks.commandSpec || spec === blocks.reporterSpec;
    };

    blocks.ensureDefinitions = function (ide) {
        // add the two custom blocks to the project unless they are there
        var stage = ide.stage,
            serializer = ide.serializer,
            has = spec => stage.globalBlocks.some(def => def.spec === spec),
            loaded;
        if (has(blocks.commandSpec) && has(blocks.reporterSpec)) {
            return false;
        }
        loaded = serializer.loadBlocks(
            '<blocks app="' + serializer.app + '" version="' +
                serializer.version + '">' + blocks.definitionsXML() +
                '</blocks>',
            stage
        );
        loaded.global.forEach(def => {
            if (has(def.spec)) {return; }
            def.receiver = stage;
            stage.globalBlocks.push(def);
            stage.replaceDoubleDefinitionsFor(def);
        });
        ide.flushPaletteCache();
        ide.refreshPalette();
        return true;
    };

    // --- the primitives ----------------------------------------------------

    function plain(value, depth) {
        // a Snap! value as JSON, or undefined if it cannot cross over
        var items, i, item;
        depth = depth || 0;
        if (typeof value === 'number' || typeof value === 'boolean') {
            return value;
        }
        if (typeof value === 'string') {
            // what was typed into a slot is text in Snap!, but "3" is 3
            // there - the same rule the translator applies to literals
            return SnapPython.translateUtil.isNumeric(value) ?
                Number(value) : value;
        }
        if (value instanceof List && depth < 20) {
            items = value.itemsArray();
            if (items.length > 10000) {return undefined; }
            for (i = 0; i < items.length; i += 1) {
                item = plain(items[i], depth + 1);
                if (item === undefined) {return undefined; }
                items[i] = item;
            }
            return items.slice();
        }
        return undefined;
    }

    function toSnap(value) {
        if (Array.isArray(value)) {return new List(value.map(toSnap)); }
        return value === null || value === undefined ? '' : value;
    }

    function scopeOf(proc) {
        // the variables visible where the Python block sits: when called
        // through the custom block wrapper that is the *caller's* scope
        var symbol = Symbol.for('caller'),
            holder = proc.context.variables.silentFind(symbol),
            caller = holder ? holder.vars[symbol].value : null;
        return caller && caller.variables ? caller.variables :
            proc.context.variables;
    }

    function visibleVariables(frame) {
        var values = {};
        frame.allNames().forEach(name => {
            var value;
            if (typeof name !== 'string' || /^__python/.test(name) ||
                    !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
                return;
            }
            try {
                value = plain(frame.getVar(name));
            } catch (err) {
                return;
            }
            if (value !== undefined) {values[name] = value; }
        });
        return values;
    }

    function primitive(mode) {
        return function (code, proc) {
            // the standard pattern for an asynchronous primitive: start
            // the work once, then yield until it is done
            var app = SnapPython.app,
                state = proc.context.accumulator,
                frame;
            if (!state) {
                frame = scopeOf(proc);
                state = proc.context.accumulator = {done: false};
                app.runtime.evaluate(
                    String(code),
                    mode,
                    this.name,
                    visibleVariables(frame)
                ).then(reply => {
                    state.reply = reply || {};
                    state.frame = frame;
                    state.done = true;
                });
            }
            if (state.done) {
                if (state.reply.stopped) {return ''; }
                Object.keys(state.reply.variables || {}).forEach(name => {
                    try {
                        state.frame.setVar(
                            name,
                            toSnap(state.reply.variables[name])
                        );
                    } catch (err) { /* the variable is gone */ }
                });
                if (state.reply.error) {
                    throw new Error(
                        typeof state.reply.error === 'string' ?
                            state.reply.error :
                            state.reply.error.message
                    );
                }
                return mode === 'eval' ? toSnap(state.reply.value) : null;
            }
            proc.pushContext('doYield');
            proc.pushContext();
        };
    }

    SnapPython.installBlocks = function () {
        SnapExtensions.primitives.set(RUN, primitive('exec'));
        SnapExtensions.primitives.set(EVAL, primitive('eval'));
    };

    SnapPython.pythonBlocks = blocks;
}());
