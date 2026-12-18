importScripts('node_modules/pyodide/pyodide.js');

// Bound queued UI work even if the student's program prints forever.
let remaining = 0;
function output(message) {
    if (remaining > 0) postMessage(message);
    if (--remaining === 0) postMessage({text: 'Output limit reached. Use Stop & reset if needed.'});
}
const emit = data => output({event: JSON.parse(data)});
async function start() {
    const print = text => output({text: text.slice(0, 50000)});
    const py = await loadPyodide({stdout: print, stderr: print});
    py.registerJsModule('display_bridge', {emit});
    for (const file of ['runtime.py', 'translate.py']) {
        const response = await fetch(file);
        if (!response.ok) throw Error('Missing ' + file);
        py.runPython(await response.text());
    }
    const dispatch = py.globals.get('dispatch');
    onmessage = ({data}) => {
        remaining = 5000;
        try {
            postMessage({done: true, result: JSON.parse(dispatch(JSON.stringify(data)))});
        } catch (error) {
            postMessage({done: true, error: error.message});
        }
    };
    postMessage({ready: true});
}
start().catch(error => postMessage({error: String(error)}));
