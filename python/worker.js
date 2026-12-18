importScripts('node_modules/pyodide/pyodide.js');

const emit = data => postMessage({event: JSON.parse(data)});
async function start() {
    const print = text => postMessage({text});
    const py = await loadPyodide({stdout: print, stderr: print});
    py.registerJsModule('display_bridge', {emit});
    const response = await fetch('runtime.py');
    if (!response.ok) throw Error('Missing runtime.py');
    py.runPython(await response.text());
    py.runPython(await (await fetch('translate.py')).text());
    const dispatch = py.globals.get('dispatch');
    onmessage = ({data}) => {
        try {
            postMessage({done: true, result: JSON.parse(dispatch(JSON.stringify(data)))});
        } catch (error) {
            postMessage({done: true, error: error.message});
        }
    };
    postMessage({ready: true});
}
start().catch(error => postMessage({error: String(error)}));
