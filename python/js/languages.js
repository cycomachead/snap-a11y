/*
    languages.js — the text languages the side-by-side page knows

    A language is two workers that speak small message protocols:

    * a *language service* (toBlocks / toText), and
    * a *runtime* (run / repl / event / eval, streaming output and drawing
      commands for the stage renderer).

    Python is the only entry today. A JavaScript, Lua (wasmoon / Fengari)
    or Ruby (ruby.wasm) mode would add its own pair of workers and an entry
    here; the page, sync, storage, console and stage renderer are shared.
    See docs/python/EXTENDING.md.
*/

export const LANGUAGES = {
    python: {
        id: 'python',
        name: 'Python',
        extension: '.py',
        mimeType: 'text/x-python',
        monacoLanguage: 'python',
        languageWorker: 'language-worker.js',
        runtimeWorker: 'runtime-worker.js',
        moduleHeader: 'from snap import *'
    }
};
