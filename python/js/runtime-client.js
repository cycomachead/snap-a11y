/*
    runtime-client.js — the page's handle on the Python runtime worker

    const rt = new RuntimeClient({workerURL});
    rt.onOutput = (text, stream) => …        // 'stdout' | 'stderr'
    rt.onRender = (commands) => …            // drawing commands
    rt.onStatus = (state) => …               // running/done/listening/…
    rt.onRequest = async (kind, payload) => value   // input(), mouse, …
    await rt.start();
    rt.run(files, main, context);
    rt.repl(line) -> Promise<more>
    rt.evaluate(code, 'eval' | 'exec') -> Promise<value>
    rt.event(kind, data);
    await rt.stop();

    Stop: if the page is cross-origin isolated, Stop raises a real
    KeyboardInterrupt inside the program (Pyodide's interrupt buffer);
    otherwise the worker is terminated and a fresh one started.
*/

export const SYNC_BYTES = 1 << 20;

export class RuntimeClient {

    constructor (options = {}) {
        this.options = options;
        this.workerURL = options.workerURL || 'python/worker/runtime-worker.js';
        this.worker = null;
        this.state = 'stopped';
        this.pythonVersion = null;
        this.hasSync = false;
        this.pending = new Map();
        this.nextId = 1;
        this.onOutput = () => {};
        this.onRender = () => {};
        this.onStatus = () => {};
        this.onRequest = async () => {
            throw new Error('the page cannot answer this request');
        };
        this.onReady = () => {};
        this.onFatal = () => {};
        this.replWaiter = null;
        this.activeRequest = null;
    }

    get isolated () {
        return typeof SharedArrayBuffer !== 'undefined' &&
            globalThis.crossOriginIsolated === true;
    }

    start () {
        if (this.starting) {return this.starting; }
        this.setState('starting');
        this.worker = new Worker(this.workerURL, {type: 'module'});
        let sync = null;
        if (this.isolated) {
            this.control = new Int32Array(new SharedArrayBuffer(8));
            this.data = new Uint8Array(new SharedArrayBuffer(SYNC_BYTES));
            this.interrupt = new Uint8Array(new SharedArrayBuffer(1));
            sync = {
                control: this.control.buffer,
                data: this.data.buffer,
                interrupt: this.interrupt.buffer
            };
        }
        this.starting = new Promise((resolve, reject) => {
            this.readyResolve = resolve;
            this.readyReject = reject;
        });
        this.worker.onmessage = event => this.receive(event.data);
        this.worker.onerror = event => {
            const error = new Error(event.message || 'worker failed');
            this.setState('failed');
            this.readyReject(error);
            this.onFatal(error);
        };
        this.worker.postMessage({
            type: 'init',
            options: this.options.pyodide || {},
            sync
        });
        return this.starting;
    }

    receive (msg) {
        switch (msg.type) {
        case 'ready':
            this.pythonVersion = msg.pythonVersion;
            this.hasSync = msg.sync;
            this.setState('idle');
            this.readyResolve(this);
            this.onReady(this);
            break;
        case 'fatal':
            this.setState('failed');
            this.readyReject(new Error(msg.error));
            this.onFatal(new Error(msg.error));
            break;
        case 'stdout':
        case 'stderr':
            this.onOutput(msg.text, msg.type);
            break;
        case 'render':
            this.onRender(msg.commands);
            break;
        case 'status':
            this.setState(msg.state);
            break;
        case 'replResult':
            if (this.replWaiter) {
                this.replWaiter(msg.more);
                this.replWaiter = null;
            }
            break;
        case 'evalResult':
            this.settle(msg.id, msg.result);
            break;
        case 'request':
            this.answerRequest(msg.kind, msg.payload);
            break;
        }
    }

    setState (state) {
        this.state = state;
        this.onStatus(state);
    }

    async answerRequest (kind, payload) {
        let answer;
        const request = {kind, cancelled: false};
        this.activeRequest = request;
        try {
            answer = {value: await this.onRequest(kind, payload)};
        } catch (error) {
            answer = {error: String(error && error.message || error)};
        }
        if (request.cancelled) {return; }
        this.activeRequest = null;
        this.respond(answer);
    }

    respond (answer) {
        const bytes = new TextEncoder().encode(JSON.stringify(answer));
        if (!this.control) {return; }
        this.data.set(bytes.slice(0, this.data.length));
        Atomics.store(this.control, 1, Math.min(bytes.length,
                                                this.data.length));
        Atomics.store(this.control, 0, 1);
        Atomics.notify(this.control, 0);
    }

    settle (id, result) {
        const waiter = this.pending.get(id);
        if (!waiter) {return; }
        this.pending.delete(id);
        if (result && result.error) {
            waiter.reject(new Error(result.error));
        } else {
            waiter.resolve(result ? result.value : null);
        }
    }

    async run (files, main, context = {}) {
        await this.start();
        if (this.state === 'running' || this.state === 'listening') {
            await this.stop();
        }
        this.worker.postMessage({type: 'run', files, main, context});
    }

    async repl (line) {
        await this.start();
        return new Promise(resolve => {
            this.replWaiter = resolve;
            this.worker.postMessage({type: 'repl', line});
        });
    }

    async evaluate (code, mode = 'eval') {
        await this.start();
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, {resolve, reject});
            this.worker.postMessage({type: 'eval', id, code, mode});
        });
    }

    event (kind, data = {}) {
        if (!this.worker || this.state !== 'listening') {return false; }
        this.worker.postMessage({type: 'event', kind, data});
        return true;
    }

    resetConsole () {
        if (this.worker) {
            this.worker.postMessage({type: 'resetConsole'});
        }
    }

    /**
     * Stop the running program. Answers 'interrupted' (KeyboardInterrupt
     * raised inside Python) or 'restarted' (worker replaced).
     */
    async stop () {
        if (this.state === 'listening') {
            // nothing is executing: just forget the handlers
            this.worker.postMessage({type: 'resetConsole'});
            this.setState('done');
            return 'stopped';
        }
        if (this.state !== 'running' && this.state !== 'waiting') {
            return 'idle';
        }
        if (this.interrupt && this.hasSync) {
            Atomics.store(this.interrupt, 0, 2); // SIGINT
            if (this.activeRequest) {
                this.activeRequest.cancelled = true;
                this.activeRequest = null;
                this.respond({interrupted: true});
            }
            const settled = await this.waitForState(
                s => s !== 'running' && s !== 'waiting', 1500);
            if (settled) {return 'interrupted'; }
        }
        await this.restart();
        return 'restarted';
    }

    waitForState (test, ms) {
        return new Promise(resolve => {
            const started = Date.now(),
                poll = () => {
                    if (test(this.state)) {return resolve(true); }
                    if (Date.now() - started > ms) {return resolve(false); }
                    setTimeout(poll, 20);
                };
            poll();
        });
    }

    async restart () {
        if (this.worker) {this.worker.terminate(); }
        this.pending.forEach(waiter =>
            waiter.reject(new Error('the Python runtime was restarted')));
        this.pending.clear();
        if (this.replWaiter) {
            this.replWaiter(false);
            this.replWaiter = null;
        }
        this.activeRequest = null;
        this.worker = null;
        this.starting = null;
        this.setState('stopped');
        return this.start();
    }

    terminate () {
        if (this.worker) {this.worker.terminate(); }
        this.worker = null;
        this.starting = null;
        this.setState('stopped');
    }
}
