// Snap! + Python - registers Python with the language registry
//
// This file is the complete description of "Python" as far as the shell is
// concerned. Adding another text language means writing a file like this
// one (plus its runtime and, optionally, its translators).

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    SnapText.registerLanguage({
        id: 'python',
        name: 'Python',
        extensions: ['.py', '.pyw'],
        editorLanguage: 'python',
        comment: '#',
        starter: '',

        createRuntime: function (host) {
            return new SnapPython.PythonRuntime(host);
        },

        translator: {
            // Snap! scripts (see SnapPython.Sync.blocksModel) -> source
            fromBlocks: function (model, options) {
                return SnapPython.blocksToPython(model, options);
            },

            // source -> Promise of {model} | {error}
            toBlocks: function (source, runtime, options) {
                return runtime.parse(source).then(result => {
                    if (!result || result.stopped) {return null; }
                    if (result.error) {return {error: result.error}; }
                    return {
                        model: SnapPython.pythonToBlocks(
                            result.ast,
                            source,
                            Object.assign({comments: result.comments}, options)
                        )
                    };
                });
            }
        }
    });
}());
