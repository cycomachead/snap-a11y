/*
    language-client.js — the page's handle on a language service worker

    const ls = new LanguageClient({workerURL});
    await ls.toBlocks(source, context) -> {ok, xml, diagnostics, …}
    await ls.toText(bundleXML, context) -> source text
*/

export class LanguageClient {

    constructor (options = {}) {
        this.workerURL = options.workerURL ||
            'python/worker/language-worker.js';
        this.options = options;
        this.worker = null;
        this.pending = new Map();
        this.nextId = 1;
        this.ready = null;
        this.pythonVersion = null;
    }

    start () {
        if (this.ready) {return this.ready; }
        this.worker = new Worker(this.workerURL, {type: 'module'});
        this.worker.onmessage = event => {
            const msg = event.data;
            if (msg.type === 'ready') {
                this.pythonVersion = msg.pythonVersion;
                return;
            }
            const waiter = this.pending.get(msg.id);
            if (!waiter) {return; }
            this.pending.delete(msg.id);
            if (msg.ok) {
                waiter.resolve(msg.result);
            } else {
                waiter.reject(new Error(msg.error));
            }
        };
        this.worker.onerror = event => {
            const error = new Error(event.message || 'worker failed');
            this.pending.forEach(waiter => waiter.reject(error));
            this.pending.clear();
        };
        this.ready = this.send({type: 'init',
                                options: this.options.pyodide || {}});
        return this.ready;
    }

    send (msg) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, {resolve, reject});
            this.worker.postMessage(Object.assign({id}, msg));
        });
    }

    async toBlocks (source, context = {}) {
        await this.start();
        return this.send({type: 'toBlocks', source, context});
    }

    async toText (xml, context = {}) {
        await this.start();
        return this.send({type: 'toText', xml, context});
    }
}
