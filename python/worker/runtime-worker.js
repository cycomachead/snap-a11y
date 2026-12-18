/*
    runtime-worker.js — runs Python programs for the Python mode

    CPython (Pyodide) in a Web Worker, so a busy program never freezes the
    Snap! world. Talks to python/js/runtime-client.js:

    in:   {type: 'init', options, sync: {control, data, interrupt}}
          {type: 'run', files, main, context}
          {type: 'repl', line}
          {type: 'event', kind, data}
    out:  {type: 'ready', pythonVersion, sync}
          {type: 'stdout' | 'stderr', text}
          {type: 'render', commands}          batched drawing commands
          {type: 'status', state, extra}      running / done / listening …
          {type: 'request', kind, payload}    a synchronous question; the
                                              answer comes back through the
                                              SharedArrayBuffer channel
          {type: 'replResult', more}
          {type: 'fatal', error}

    The synchronous channel (input(), mouse position, …) and Stop as a real
    KeyboardInterrupt both need SharedArrayBuffer, i.e. a cross-origin
    isolated page. Without it, the page stops programs by terminating and
    restarting this worker, and input() explains why it can't work.
*/

/* global self, Atomics, TextDecoder */

import {bootPyodide} from './pyodide-loader.js';

var pyodide = null,
    runner = null,
    sync = null, // {control: Int32Array, data: Uint8Array}
    pauseCell = null,
    markReady,
    queue = new Promise(resolve => markReady = resolve);

function post(msg) {
    self.postMessage(msg);
}

function makeWriter(type) {
    var decoder = new TextDecoder('utf-8');
    return {
        write: function (buffer) {
            var text = decoder.decode(buffer, {stream: true});
            if (text) {post({type: type, text: text}); }
            return buffer.length;
        },
        isatty: false
    };
}

// the API Python's _snap_bridge.py sees as `js.snapBridge`
self.snapBridge = {
    hasSync: false,
    post: function (json) {
        post({type: 'render', commands: JSON.parse(json)});
    },
    status: function (state, extraJSON) {
        post({type: 'status', state: state, extra: JSON.parse(extraJSON)});
    },
    request: function (kind, payloadJSON) {
        var control = sync.control,
            length;
        Atomics.store(control, 0, 0);
        post({type: 'request', kind: kind, payload: JSON.parse(payloadJSON)});
        while (Atomics.load(control, 0) === 0) {
            Atomics.wait(control, 0, 0, 100);
        }
        length = Atomics.load(control, 1);
        Atomics.store(control, 0, 0);
        return new TextDecoder().decode(sync.data.slice(0, length));
    },
    pause: function (ms) {
        Atomics.wait(pauseCell, 0, 0, ms);
    }
};

async function init(msg) {
    pyodide = await bootPyodide(Object.assign(
        {sources: ['language', 'runtime']},
        msg.options
    ));
    pyodide.setStdout(makeWriter('stdout'));
    pyodide.setStderr(makeWriter('stderr'));
    if (msg.sync && typeof SharedArrayBuffer !== 'undefined') {
        sync = {
            control: new Int32Array(msg.sync.control),
            data: new Uint8Array(msg.sync.data)
        };
        pauseCell = new Int32Array(new SharedArrayBuffer(4));
        pyodide.setInterruptBuffer(new Uint8Array(msg.sync.interrupt));
        self.snapBridge.hasSync = true;
    }
    runner = pyodide.pyimport('_snap_runner');
    markReady();
    post({
        type: 'ready',
        pythonVersion: pyodide.runPython(
            'import sys; sys.version.split()[0]'
        ),
        sync: self.snapBridge.hasSync
    });
}

function handle(msg) {
    var state;
    switch (msg.type) {
    case 'run':
        post({type: 'status', state: 'running'});
        state = runner.run(
            JSON.stringify(msg.files),
            msg.main,
            JSON.stringify(msg.context || {})
        );
        post({type: 'status', state: state});
        break;
    case 'event':
        post({type: 'status', state: 'running'});
        state = runner.dispatch(msg.kind, JSON.stringify(msg.data || {}));
        post({type: 'status', state: state});
        break;
    case 'repl':
        post({type: 'status', state: 'running'});
        state = runner.repl(msg.line);
        post({type: 'replResult', more: !!state});
        post({type: 'status', state: 'idle'});
        break;
    case 'eval':
        post({
            type: 'evalResult',
            id: msg.id,
            result: JSON.parse(runner.evaluate(msg.code, msg.mode))
        });
        break;
    case 'resetConsole':
        runner.reset_console();
        break;
    }
}

self.onmessage = function (event) {
    var msg = event.data;
    if (msg.type === 'init') {
        init(msg).catch(err => post({type: 'fatal', error: String(err)}));
        return;
    }
    // serialize everything after init; Python is single-threaded anyway
    queue = queue.then(() => {
        try {
            handle(msg);
        } catch (err) {
            post({type: 'stderr', text: String(err) + '\n'});
            post({type: 'status', state: 'error'});
        }
    });
};
