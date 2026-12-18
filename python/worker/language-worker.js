/*
    language-worker.js — the Python *language service* for the Python mode

    Runs the snap_python transpiler (python/py/snap_python) on CPython in
    Pyodide, in its own worker so that translation never waits for (or is
    blocked by) a running user program.

    messages in:   {id, type: 'init', options}
                   {id, type: 'toBlocks', source, context}
                   {id, type: 'toText', xml, context}
    messages out:  {id, ok: true, result} | {id, ok: false, error}
                   {type: 'ready', pythonVersion}
*/

/* global self */

import {bootPyodide} from './pyodide-loader.js';

var pyodide = null,
    api = null,
    booting = null;

function boot(options) {
    if (!booting) {
        booting = bootPyodide(Object.assign({sources: ['language']},
            options)).then(py => {
                pyodide = py;
                api = pyodide.runPython(`
import json, sys
import snap_python

def to_blocks(source, context_json):
    context = json.loads(context_json or '{}')
    result = snap_python.to_blocks(
        source,
        known_blocks=context.get('knownBlocks', []),
        global_vars=context.get('globalVars', []),
        filename=context.get('filename', '<python>'))
    return json.dumps(result.as_dict())

def to_text(xml, context_json):
    context = json.loads(context_json or '{}')
    return snap_python.to_python(
        xml, known_blocks=context.get('knownBlocks', []))

{'to_blocks': to_blocks, 'to_text': to_text,
 'version': sys.version.split()[0]}
`);
                self.postMessage({
                    type: 'ready',
                    pythonVersion: api.get('version')
                });
            });
    }
    return booting;
}

self.onmessage = async function (event) {
    var msg = event.data;
    try {
        if (msg.type === 'init') {
            await boot(msg.options);
            self.postMessage({id: msg.id, ok: true, result: null});
            return;
        }
        await boot();
        if (msg.type === 'toBlocks') {
            self.postMessage({
                id: msg.id,
                ok: true,
                result: JSON.parse(api.get('to_blocks')(
                    msg.source,
                    JSON.stringify(msg.context || {})
                ))
            });
        } else if (msg.type === 'toText') {
            self.postMessage({
                id: msg.id,
                ok: true,
                result: api.get('to_text')(
                    msg.xml,
                    JSON.stringify(msg.context || {})
                )
            });
        } else {
            throw new Error('unknown request ' + msg.type);
        }
    } catch (err) {
        self.postMessage({id: msg.id, ok: false, error: String(err)});
    }
};
