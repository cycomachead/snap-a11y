/*

    python.js

    the Python plug-in for the code pane

    written by the snap-a11y contributors

    Copyright (C) 2026 by the snap-a11y contributors

    This file is part of Snap!.

    Snap! is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as
    published by the Free Software Foundation, either version 3 of
    the License, or (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <http://www.gnu.org/licenses/>.


    what this is
    ------------
    Registers Python with the code pane's language registry
    (libraries/codepane/languages.js) and ties the extension into the IDE:

    * a "Python code pane" entry in the settings menu's "Project..." submenu
      (present only once this extension has been loaded)
    * re-opening the pane when a project that uses it is opened

    The language's abilities (generate, parse, run, ...) are added to the
    registered object by the files that implement them.

    prerequisites:
    --------------
    needs init.js and libraries/codepane/*

*/

/*global CodePane, SnapPython, IDE_Morph, SymbolMorph, MorphicPreferences,
localize, nop*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var originalProjectSettingsMenu = IDE_Morph.prototype.projectSettingsMenu,
        originalAutoLoad = IDE_Morph.prototype.autoLoadExtensions;

    if (SnapPython.language) {return; } // loaded twice

    SnapPython.language = CodePane.languages.register({
        id: 'python',
        name: 'Python',
        fileExtensions: ['.py', '.pyw'],
        editorLanguage: 'python',
        prompt: '>>> ',
        continuationPrompt: '... ',
        // the console's input line is Python's interactive mode - and only
        // that: input() in a program asks on the stage (D16)
        promptLabel: localize('Python prompt (interactive mode)'),
        consoleTitle: localize('Console — interactive Python'),

        // blocks -> text (generate.js)
        generate: function (target, ide, options) {
            return SnapPython.generate(target, ide, options);
        }
    });

    // the green flag /////////////////////////////////////////////////////

    SnapPython.flagRunsPython = function () {
        // "Blocks and code" is Snap! with its Python next to it: the green
        // flag runs the blocks. "Code only" is a Python editor with a
        // stage: there it runs the Python program. (config.flag: 'python'
        // or 'blocks' settles it for both views.)
        var pane = CodePane.pane,
            wanted = SnapPython.config.flag || 'auto';
        if (!pane.isOpen() || CodePane.languages.currentId !== 'python' ||
                !SnapPython.runtime) {
            return false;
        }
        return wanted === 'python' ||
            (wanted !== 'blocks' && pane.view === 'code');
    };

    (function () {
        var original = IDE_Morph.prototype.runScripts;
        IDE_Morph.prototype.runScripts = function () {
            var runtime = SnapPython.runtime;
            if (SnapPython.ide === this && runtime) {
                // (the user is trying anew: a project that was not
                // allowed to run its Python asks again)
                SnapPython.trust.again();
                if (SnapPython.flagRunsPython()) {
                    runtime.run();
                    return;
                }
                if (runtime.isActive()) {
                    // one engine at a time: the blocks take over
                    runtime.stop(true);
                }
            }
            return original.apply(this, arguments);
        };
    }());

    // the settings menu //////////////////////////////////////////////////

    IDE_Morph.prototype.projectSettingsMenu = function () {
        // "Python code pane", a project setting like "Blocks only"
        var menu = originalProjectSettingsMenu.call(this),
            isOpen = CodePane.pane.isOpen() && SnapPython.ide === this;
        if (SnapPython.ide !== this || this.performerMode) {
            return menu;
        }
        menu.addItem(
            [
                new SymbolMorph(
                    isOpen ? 'checkedBox' : 'rectangle',
                    MorphicPreferences.menuFontSize * 0.75
                ),
                localize('Python code pane')
            ],
            () => SnapPython.toggle(),
            isOpen ?
                'uncheck to hide the\nPython code pane'
                : 'check to see and edit this\nproject as Python code\n' +
                    'next to its blocks'
        );
        return menu;
    };

    // projects ///////////////////////////////////////////////////////////

    IDE_Morph.prototype.autoLoadExtensions = function (optionalScene) {
        // Snap! calls this whenever a project or a library has been
        // opened. If what was opened asks for this extension, show the pane.
        var result = originalAutoLoad.call(this, optionalScene);
        if (SnapPython.ide !== this || optionalScene) {
            return result;
        }
        if (SnapPython.library) {
            // (a project saved by the first version of the extension)
            SnapPython.library.modernize(this).catch(nop);
        }
        if (SnapPython.isMarked(this)) {
            SnapPython.projectOpened();
        } else if (CodePane.pane.isOpen()) {
            // a plain project opened while the pane is showing: it is a
            // Python project from now on
            SnapPython.markProject(this);
        }
        return result;
    };
}());
