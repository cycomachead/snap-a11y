// Snap! + Python - main-thread client of the Python worker
//
//     var runtime = new SnapPython.PythonRuntime(host);
//     runtime.start()                      -> Promise, resolved when ready
//     runtime.run(files, options)          -> Promise of {error} | {stopped}
//     runtime.stop()                       -> Promise
//     runtime.repl(line)                   -> Promise of {more}
//     runtime.parse(source)                -> Promise of {ast, comments} |
//                                             {error}
//     runtime.evaluate(code, mode, sprite) -> Promise of {value} | {error}
//     runtime.sendEvent(event, payload)
//
// `host` receives what the program does (all optional):
//
//     onOutput(kind, text)     kind: stdout | stderr | result | system
//     onState(state)           loading | idle | running | listening | failed
//     onRequest(kind, payload) a blocking call from Python; return the
//                              answer or a Promise of it
//     onOps(ops)               stage operations to apply, in order
//     onError(info)            an uncaught exception {name, message, file,
//                              line, traceback, ...}
//     onSubscribe(event, arg)  the program registered an event handler
//
// Worker protocol (every message is {type, ...}):
//
//     page -> worker   init, run, files, repl, evaluate, parse, event,
//                      reply, stop
//     worker -> page   ready, failed, stdout, stderr, result, system, ops,
//                      request, error, subscribe, listening, done,
//                      repl-done, evaluated, parsed, stopped, internal-error
//
// This is the "Runtime" interface of the language registry
// (python/languages.js): another language provides an object with the same
// methods.

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    var STOP_GRACE = 500; // ms a worker gets to acknowledge "stop"

    function PythonRuntime(host) {
        this.host = host || {};
        this.worker = null;
        this.state = 'loading';
        this.info = null; // {version, pyodide, blocking}
        this.counter = 0;
        this.waiting = new Map(); // id -> resolve, for run/repl/parse/...
        this.currentRun = null;
        this.readyPromise = null;
        this.interrupt = null;
        this.stopping = null;
    }

    PythonRuntime.prototype.setState = function (state) {
        if (this.state === state) {return; }
        this.state = state;
        if (this.host.onState) {this.host.onState(state); }
    };

    PythonRuntime.prototype.start = function () {
        if (this.readyPromise) {return this.readyPromise; }
        this.setState('loading');
        this.readyPromise = new Promise((resolve, reject) => {
            var worker = new Worker(
                new URL('python/worker.js', document.baseURI),
                {type: 'module', name: 'snap-python'}
            );
            this.worker = worker;
            worker.onmessage = event => {
                var message = event.data;
                if (worker !== this.worker) {return; } // a terminated one
                if (message.type === 'ready') {
                    this.info = message;
                    this.interrupt = message.interruptBuffer ?
                        new Uint8Array(message.interruptBuffer) : null;
                    this.setState('idle');
                    resolve(message);
                } else if (message.type === 'failed') {
                    this.setState('failed');
                    reject(new Error(message.text));
                } else {
                    this.receive(message);
                }
            };
            worker.onerror = event => {
                if (worker !== this.worker) {return; }
                this.setState('failed');
                reject(new Error(event.message || 'the Python worker failed'));
            };
            worker.postMessage({
                type: 'init',
                pyodideURL: new URL(
                    window.SnapPythonConfig.pyodideURL,
                    document.baseURI
                ).href,
                modules: ['snapide', 'snap', 'turtle'],
                api: this.host.api || null
            });
        });
        return this.readyPromise;
    };

    PythonRuntime.prototype.send = function (message) {
        return this.start().then(() => this.worker.postMessage(message));
    };

    PythonRuntime.prototype.call = function (message) {
        // send a message that the worker answers with the same id
        var id = ++this.counter;
        message.id = id;
        return new Promise(resolve => {
            this.waiting.set(id, resolve);
            this.send(message).catch(err => {
                this.waiting.delete(id);
                resolve({error: {name: 'Error', message: err.message}});
            });
        });
    };

    PythonRuntime.prototype.settle = function (id, value) {
        var resolve = this.waiting.get(id);
        if (resolve) {
            this.waiting.delete(id);
            resolve(value);
        }
    };

    PythonRuntime.prototype.receive = function (message) {
        var host = this.host;
        switch (message.type) {
        case 'stdout':
        case 'stderr':
        case 'result':
        case 'system':
            if (host.onOutput) {host.onOutput(message.type, message.text); }
            break;
        case 'ops':
            if (host.onOps) {host.onOps(message.ops); }
            break;
        case 'request':
            this.answer(message);
            break;
        case 'error':
            if (host.onError) {host.onError(message.error); }
            break;
        case 'subscribe':
            if (host.onSubscribe) {
                host.onSubscribe(message.event, message.argument);
            }
            break;
        case 'listening':
            if (message.run === this.currentRun) {
                this.setState('listening');
            }
            break;
        case 'done':
            if (message.run === this.currentRun) {
                this.currentRun = null;
                this.setState('idle');
            }
            this.settle(message.run, {error: message.error || null});
            break;
        case 'repl-done':
            this.settle(message.id, {more: message.more});
            break;
        case 'evaluated':
            this.settle(message.id, message);
            break;
        case 'parsed':
            this.settle(message.id, message.result);
            break;
        case 'stopped':
            if (this.stopping) {this.stopping.acknowledge(); }
            break;
        case 'internal-error':
            if (host.onOutput) {
                host.onOutput('stderr', message.text + '\n');
            }
            if (message.id === this.currentRun) {
                this.currentRun = null;
                this.setState('idle');
            }
            this.settle(message.id, {
                error: {name: 'Error', message: message.text}
            });
            break;
        }
    };

    PythonRuntime.prototype.answer = function (message) {
        // a blocking call from Python
        var worker = this.worker,
            reply = value => {
                if (worker === this.worker) {
                    worker.postMessage({
                        type: 'reply',
                        id: message.id,
                        reply: value
                    });
                }
            },
            timer;
        if (message.kind === 'frame') {
            // after the next repaint; a hidden tab gets no animation
            // frames, so do not wait for one forever
            timer = setTimeout(() => reply({}), 120);
            requestAnimationFrame(() => {
                clearTimeout(timer);
                reply({});
            });
            return;
        }
        Promise.resolve()
            .then(() => this.host.onRequest ?
                this.host.onRequest(message.kind, message.payload) : null)
            .then(
                value => reply({value: value === undefined ? null : value}),
                err => reply({error: String(err && err.message || err)})
            );
    };

    // running -------------------------------------------------------------

    PythonRuntime.prototype.run = function (files, options) {
        // files: {name: text}; options: {main, sprite, also}
        var stopped = this.currentRun === null && this.state !== 'listening' ?
            Promise.resolve() : this.stop();
        return stopped.then(() => {
            var promise = this.call({
                type: 'run',
                files: files,
                options: options
            });
            this.currentRun = this.counter;
            this.setState('running');
            return promise;
        });
    };

    PythonRuntime.prototype.isBusy = function () {
        return this.state === 'running' || this.state === 'listening';
    };

    PythonRuntime.prototype.stop = function () {
        // Ask politely first: a program that is waiting (for a frame, a
        // timer, input, an event) unwinds immediately. One that is busy
        // computing cannot hear us - terminate the worker and start anew.
        var worker = this.worker;
        if (this.stopping) {return this.stopping.promise; }
        if (!worker || this.state === 'loading' || this.state === 'failed') {
            return Promise.resolve();
        }
        this.stopping = {};
        this.stopping.promise = new Promise(resolve => {
            var finish = () => {
                clearTimeout(timer);
                this.stopping = null;
                this.currentRun = null;
                // whoever waits for a run, a prompt line or a Python
                // block gets {stopped: true}
                this.abandon();
                if (this.state !== 'loading') {this.setState('idle'); }
                resolve();
            },
            timer = setTimeout(() => {
                this.restart();
                finish();
            }, STOP_GRACE);
            this.stopping.acknowledge = finish;
        });
        if (this.interrupt) {this.interrupt[0] = 2; } // SIGINT
        worker.postMessage({type: 'stop'});
        return this.stopping.promise;
    };

    PythonRuntime.prototype.abandon = function () {
        // nobody will answer the calls that were in flight
        var waiting = this.waiting;
        this.waiting = new Map();
        waiting.forEach(resolve => resolve({stopped: true}));
    };

    PythonRuntime.prototype.restart = function () {
        if (this.worker) {this.worker.terminate(); }
        this.worker = null;
        this.readyPromise = null;
        this.interrupt = null;
        if (this.host.onOutput) {
            this.host.onOutput('system', 'Python was restarted.\n');
        }
        this.start().catch(() => null);
    };

    // other services ------------------------------------------------------

    PythonRuntime.prototype.writeFiles = function (files) {
        return this.send({type: 'files', files: files});
    };

    PythonRuntime.prototype.repl = function (line) {
        return this.call({type: 'repl', line: line});
    };

    PythonRuntime.prototype.parse = function (source, filename) {
        return this.call({
            type: 'parse',
            source: source,
            filename: filename || '<editor>'
        });
    };

    PythonRuntime.prototype.evaluate = function (code, mode, sprite,
        variables) {
        // variables: {name: value} copied into Python before the code
        // runs; the answer's `variables` holds those that changed
        return this.call({
            type: 'evaluate',
            code: code,
            mode: mode || 'exec',
            sprite: sprite || null,
            variables: variables || {}
        });
    };

    PythonRuntime.prototype.sendEvent = function (event, payload) {
        if (this.isBusy() && this.worker) {
            this.worker.postMessage({
                type: 'event',
                event: event,
                payload: payload || {}
            });
        }
    };

    SnapPython.PythonRuntime = PythonRuntime;
}());
