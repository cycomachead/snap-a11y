// Snap! + Python - language registry
//
// The shell (app.js) knows nothing about Python. A text language plugs in
// by registering a description of itself here. Python is registered by
// python/python-language.js; JavaScript, Lua (wasmoon), Ruby (ruby.wasm)...
// would be further registrations. See docs/python/extension-api.md.
//
// A language definition:
//
//     {
//         id: 'python',              // unique key
//         name: 'Python',            // shown to the user
//         extensions: ['.py'],       // file name extensions, first is default
//         editorLanguage: 'python',  // Monaco language id
//         comment: '#',              // line comment leader
//         starter: 'print("hi")\n',  // contents of a brand-new file
//
//         // -> a Runtime: object with the methods documented in
//         // python/runtime.js (start, run, stop, repl, parse, ...)
//         createRuntime: function (host) {...},
//
//         // optional: translation to and from Snap! blocks
//         translator: {
//             // (model of a sprite's scripts) -> source text
//             fromBlocks: function (blocksModel, options) {...},
//             // (source text, runtime) -> Promise of a blocks model or
//             // {error: {message, line, column}}
//             toBlocks: function (source, runtime, options) {...}
//         }
//     }

(function () {
    'use strict';

    var languages = new Map();

    window.SnapText = {
        registerLanguage: function (def) {
            ['id', 'name', 'extensions', 'createRuntime'].forEach(key => {
                if (!def[key]) {
                    throw new Error('language definition lacks "' + key + '"');
                }
            });
            languages.set(def.id, def);
            return def;
        },

        language: function (id) {
            return languages.get(id) || null;
        },

        languages: function () {
            return Array.from(languages.values());
        },

        // the language responsible for a file name, or null
        languageForFile: function (fileName) {
            var lower = String(fileName).toLowerCase();
            return this.languages().find(lang =>
                lang.extensions.some(ext => lower.endsWith(ext))
            ) || null;
        }
    };
}());
