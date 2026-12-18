// Snap! + Python - the Python worker (a *module* worker: Pyodide no longer
// supports classic workers)
//
// Hosts CPython (Pyodide) and python/py/snapide.py, and translates between
// postMessage and Python calls. The protocol is documented in
// python/runtime.js, which is the only code that talks to this file.

let pyodide = null,
    snapide = null,
    interruptBuffer = null,
    requestCounter = 0,
    stopCount = 0;

const pending = new Map(), // request id -> resolve
    ready = [];

// the object Python sees as snapide.host
const host = {
    post(json) {
        self.postMessage(JSON.parse(json));
    },

    // ask the page something; resolves with a JSON string
    request(kind, json) {
        const id = ++requestCounter;
        return new Promise(resolve => {
            pending.set(id, resolve);
            self.postMessage({
                type: 'request',
                id: id,
                kind: kind,
                payload: JSON.parse(json)
            });
        });
    },

    // resolves once the page has applied all operations sent so far and
    // has had a chance to draw (an animation frame on the main thread)
    frame() {
        return this.request('frame', '{}');
    },

    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    },

    // run a Python callable as a task of its own (stack switching lets it
    // wait without blocking the others)
    spawn(proxy) {
        const done = () => proxy.destroy();
        if (proxy.callPromising) {
            proxy.callPromising().then(done, done);
        } else {
            try {proxy(); } finally {done(); }
        }
    }
};

function promising(pyFunction, ...args) {
    // call into Python so that it may block on promises (JSPI); without
    // JSPI fall back to a plain call - blocking features then raise
    try {
        return Promise.resolve(pyFunction.callPromising(...args));
    } catch (err) {
        return Promise.resolve().then(() => pyFunction(...args));
    }
}

async function init(message) {
    const base = message.pyodideURL,
        {loadPyodide} = await import(base + 'pyodide.mjs'),
        sources = await Promise.all(message.modules.map(async name => {
            const response = await fetch(
                new URL('py/' + name + '.py', import.meta.url)
            );
            if (!response.ok) {
                throw new Error('cannot load ' + name + '.py');
            }
            return [name, await response.text()];
        }));

    pyodide = await loadPyodide({indexURL: base});
    pyodide.FS.mkdirTree('/lib/snapide');
    sources.forEach(([name, text]) =>
        pyodide.FS.writeFile('/lib/snapide/' + name + '.py', text)
    );
    pyodide.runPython(
        'import sys\nsys.path.insert(0, "/lib/snapide")\n'
    );
    snapide = pyodide.pyimport('snapide');
    snapide.attach(host);
    if (message.api) {
        pyodide.pyimport('snap')._define(JSON.stringify(message.api));
    }
    if (self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
        // lets the page interrupt even a tight loop without a restart
        interruptBuffer = new Uint8Array(new SharedArrayBuffer(1));
        pyodide.setInterruptBuffer(interruptBuffer);
    }
    self.postMessage({
        type: 'ready',
        version: pyodide.runPython('import sys; sys.version.split()[0]'),
        pyodide: pyodide.version,
        blocking: pyodide.runPython(
            'from pyodide.ffi import can_run_sync; True'
        ) && typeof WebAssembly.Suspending === 'function',
        interruptBuffer: interruptBuffer ? interruptBuffer.buffer : null
    });
}

async function loadImports(sources) {
    // fetch packages that Pyodide distributes (numpy, ...) when a program
    // imports them; the standard library needs nothing
    for (const source of sources) {
        try {
            await pyodide.loadPackagesFromImports(source, {
                messageCallback: text => self.postMessage(
                    {type: 'system', text: text + '\n'}
                ),
                errorCallback: text => self.postMessage(
                    {type: 'stderr', text: text + '\n'}
                )
            });
        } catch (err) {
            // a syntax error or an unknown / unavailable package: running
            // the program will report it properly
        }
    }
}

const handlers = {
    async run(message) {
        const stops = stopCount;
        if (interruptBuffer) {interruptBuffer[0] = 0; }
        snapide.write_files(JSON.stringify(message.files));
        await loadImports(Object.values(message.files));
        if (stops !== stopCount) {
            return; // stopped while packages were being fetched
        }
        await promising(
            snapide.run,
            message.id,
            JSON.stringify(message.options)
        );
    },

    files(message) {
        snapide.write_files(JSON.stringify(message.files));
    },

    async repl(message) {
        if (interruptBuffer) {interruptBuffer[0] = 0; }
        await loadImports([message.line]);
        await promising(snapide.repl, message.id, message.line);
    },

    async evaluate(message) {
        await promising(
            snapide.evaluate,
            message.id,
            message.code,
            message.mode,
            message.sprite || null,
            JSON.stringify(message.variables || {})
        );
    },

    parse(message) {
        self.postMessage({
            type: 'parsed',
            id: message.id,
            result: JSON.parse(snapide.parse(message.source, message.filename))
        });
    },

    event(message) {
        promising(
            snapide.dispatch,
            message.event,
            JSON.stringify(message.payload || {})
        );
    },

    reply(message) {
        const resolve = pending.get(message.id);
        if (resolve) {
            pending.delete(message.id);
            resolve(JSON.stringify(message.reply));
        }
    },

    stop() {
        stopCount += 1;
        snapide.stop();
        // wake every waiting task; they notice the stop and unwind
        pending.forEach(resolve => resolve('{"stopped": true}'));
        pending.clear();
        self.postMessage({type: 'stopped'});
    }
};

self.onmessage = event => {
    const message = event.data,
        handle = () => Promise.resolve(handlers[message.type](message))
            .catch(err => self.postMessage({
                type: 'internal-error',
                id: message.id,
                text: String(err && err.message || err)
            }));
    if (message.type === 'init') {
        init(message).then(
            () => {
                ready.splice(0).forEach(queued => queued());
                ready.done = true;
            },
            err => self.postMessage({
                type: 'failed',
                text: String(err && err.message || err)
            })
        );
    } else if (ready.done) {
        handle();
    } else {
        ready.push(handle);
    }
};
