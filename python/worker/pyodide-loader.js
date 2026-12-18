/*
    pyodide-loader.js — shared by the Python mode's Web Workers

    Loads Pyodide (CPython compiled to WebAssembly) and copies the Python
    sources this prototype needs into Pyodide's in-memory file system.

    The Pyodide distribution is pinned (PYODIDE_VERSION). It is fetched from
    the jsDelivr CDN unless the page passes another base URL (e.g. a
    self-hosted copy for offline use) as `indexURL` in the init message.
*/

/* global self */

export const PYODIDE_VERSION = '314.0.8';
export const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/v' + PYODIDE_VERSION +
    '/full/';

// Python files shipped with the prototype, relative to python/py/
export const PYTHON_SOURCES = {
    language: [
        'snap_python/__init__.py',
        'snap_python/ir.py',
        'snap_python/mapping.py',
        'snap_python/py2snap.py',
        'snap_python/snap2py.py'
    ],
    runtime: [
        'runtime/_snap_bridge.py',
        'runtime/snap.py',
        'runtime/turtle.py',
        'runtime/_snap_runner.py'
    ]
};

export async function bootPyodide(options) {
    var indexURL = (options && options.indexURL) || PYODIDE_CDN,
        pyBase = (options && options.pyBase) ||
            new URL('../py/', import.meta.url).href,
        version = (options && options.version) || '',
        kinds = (options && options.sources) || ['language'],
        pyodide,
        files = [];

    // Pyodide ≥ 314 only runs in module workers, as an ES module
    const {loadPyodide} = await import(indexURL + 'pyodide.mjs');
    pyodide = await loadPyodide({indexURL: indexURL});
    kinds.forEach(kind => files.push(...PYTHON_SOURCES[kind]));
    await Promise.all(files.map(async path => {
        var response = await fetch(
                pyBase + path + (version ? '?version=' + version : '')
            ),
            target = '/home/pyodide/snap_lib/' +
                path.replace(/^runtime\//, '');
        if (!response.ok) {
            throw new Error('could not load ' + path + ': ' +
                response.status);
        }
        pyodide.FS.mkdirTree(target.slice(0, target.lastIndexOf('/')));
        pyodide.FS.writeFile(target, await response.text());
    }));
    // our directory goes first so that our turtle.py shadows the stdlib
    // one (which needs Tk)
    pyodide.runPython(
        'import sys\n' +
        "sys.path.insert(0, '/home/pyodide/snap_lib')\n"
    );
    return pyodide;
}
