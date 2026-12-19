/*

    pane.js

    the code pane: a text view of a Snap! project next to its blocks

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
    The pane is plain, semantic HTML docked next to the Snap! canvas
    (dock.js). It is a landmark region made of

        toolbar     run / stop, view, dock side, help, close
        tab list    one tab per document (the project's scripts, files)
        tab panel   the text editor (editor.js)
        status      a one-line live region
        separator   resizes the console
        console     output log + input line

    It knows nothing about any particular language (languages.js) or about
    how documents relate to sprites (project.js); it shows documents, reports
    what the user does through events, and offers a few services:

        CodePane.pane.open({view: 'split' | 'code'})
        CodePane.pane.close()
        CodePane.pane.setDocuments([{id, title, text, readOnly, hint}])
        CodePane.pane.activate(id)
        CodePane.pane.setText(id, text)
        CodePane.pane.setStatus(text, kind)       kind: info | ok | busy |
                                                        warning | error
        CodePane.pane.announce(text, assertive)
        CodePane.pane.print(text, stream)         stream: out | err | in |
                                                          result | info
        CodePane.pane.addButton({id, label, ...})
        CodePane.pane.on(event, callback)

    events: open, close, view, side, activate(doc), edit(doc, text),
            cursor(doc, position), run, stop, input(text), built

    accessibility
    -------------
    * every control is a native element or follows the matching WAI-ARIA
      Authoring Practices pattern (toolbar, tabs, window splitter, log)
    * F6 / Shift+F6 cycle keyboard focus between Snap!, the editor and the
      console; Escape then Tab leaves the editor
    * status changes and errors are announced through live regions

    prerequisites:
    --------------
    needs dock.js, editor.js, languages.js

*/

/*global localize, IDE_Morph*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        pane;

    if (CodePane.pane) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    function el(tag, attributes, children) {
        // tiny DOM builder: el('button', {class: 'x', type: 'button'}, 'ok')
        var node = document.createElement(tag);
        Object.keys(attributes || {}).forEach(key => {
            var value = attributes[key];
            if (value === null || value === undefined || value === false) {
                return;
            }
            if (key === 'class') {
                node.className = value;
            } else if (key === 'text') {
                node.textContent = value;
            } else {
                node.setAttribute(key, value === true ? '' : value);
            }
        });
        [].concat(children || []).forEach(child => {
            if (child === null || child === undefined) {return; }
            node.appendChild(
                typeof child === 'string' ?
                    document.createTextNode(child) : child
            );
        });
        return node;
    }

    function icon(path) {
        // a decorative 16px icon; the button's text is its accessible name
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
            shape = document.createElementNS(
                'http://www.w3.org/2000/svg',
                'path'
            );
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.setAttribute('class', 'cp-icon');
        shape.setAttribute('d', path);
        shape.setAttribute('fill', 'currentColor');
        shape.setAttribute('fill-rule', 'evenodd');
        svg.appendChild(shape);
        return svg;
    }

    pane = CodePane.pane = {
        element: null,
        ide: null,
        editor: null,       // the editor instance (editor.js)
        editorReady: null,  // promise for it
        view: 'none',       // 'none' | 'split' | 'code'
        documents: [],
        activeId: null,
        listeners: {},
        buttons: {},
        history: [],        // console input history
        historyIndex: -1,
        questions: [],      // the program is waiting for these answers
        promptText: '>>>',  // what the console's prompt says when idle
        maxOutputNodes: 2000,
        consoleShare: 0.3,  // share of the pane's height
        stageShare: 0.3,    // the stage's largest share of the world's
                            // width while blocks and code are side by side
        minStageRatio: 0.25,
        stageBefore: null,  // the stage's scale before the pane opened
        icons: {
            run: 'M3 1.5v13l11-6.5z',
            stop: 'M2.5 2.5h11v11h-11z',
            split: 'M1 2h14v12H1zM2.5 3.5v9h4.75v-9zm6.25 0v9h4.75v-9z',
            code: 'M1 2h14v12H1zM2.5 3.5v9h11v-9z',
            below: 'M1 2h14v12H1zM2.5 3.5v4.25h11V3.5zm0 5.75v3.25h11V9.25z',
            help: 'M1 3.5h14v9H1zM2.5 5v6h11V5zM3.5 6h1.5v1.5H3.5zM6 6h1.5v1.5H6z' +
                'M8.5 6H10v1.5H8.5zM11 6h1.5v1.5H11zM4.5 8.5h7V10h-7z',
            close: 'M3.2 2.1 8 6.9l4.8-4.8 1.1 1.1L9.1 8l4.8 4.8-1.1 1.1L8 ' +
                '9.1l-4.8 4.8-1.1-1.1L6.9 8 2.1 3.2z',
            clear: 'M2 3h12v1.5H2zM3.5 5.5h9l-.7 8.5H4.2zM6 1.5h4V3H6z',
            file: 'M3 1h6.5L13 4.5V15H3zM4.5 2.5v11h7V5.5H8.5v-3z'
        }
    };

    // events /////////////////////////////////////////////////////////////

    pane.on = function (name, callback) {
        (this.listeners[name] = this.listeners[name] || []).push(callback);
        return this;
    };

    pane.emit = function (name) {
        var args = Array.prototype.slice.call(arguments, 1);
        (this.listeners[name] || []).slice().forEach(callback => {
            try {
                callback.apply(this, args);
            } catch (err) {
                // one bad listener must not break the pane
                window.console.error('CodePane listener for ' + name, err);
            }
        });
    };

    // building the DOM ///////////////////////////////////////////////////

    pane.build = function () {
        var myself = this,
            root;
        if (this.element) {return this.element; }

        this.toolbar = el('div', {
            class: 'cp-toolbar',
            role: 'toolbar',
            'aria-label': tr('Code pane'),
            'aria-orientation': 'horizontal'
        });
        this.tablist = el('div', {
            class: 'cp-tabs',
            role: 'tablist',
            'aria-label': tr('Documents')
        });
        this.editorHost = el('div', {class: 'cp-editor-host'});
        this.panel = el('div', {
            class: 'cp-panel',
            id: 'cp-panel',
            role: 'tabpanel'
        }, this.editorHost);
        this.status = el('div', {
            class: 'cp-status cp-status-info',
            id: 'cp-status',
            role: 'status'
        });
        this.alert = el('div', {
            class: 'cp-sr-only',
            id: 'cp-alert',
            role: 'alert'
        });
        this.consoleSplitter = el('div', {
            class: 'cp-console-splitter',
            id: 'cp-console-splitter',
            role: 'separator',
            tabindex: '0',
            'aria-orientation': 'horizontal',
            'aria-label': tr('Resize console'),
            'aria-valuemin': '10',
            'aria-valuemax': '80',
            'aria-controls': 'cp-console'
        });
        this.output = el('div', {
            class: 'cp-output',
            id: 'cp-output',
            role: 'log',
            tabindex: '0',
            'aria-label': tr('Console output')
        });
        this.prompt = el('label', {
            class: 'cp-prompt',
            for: 'cp-input',
            text: '>>>'
        });
        this.input = el('textarea', {
            class: 'cp-input',
            id: 'cp-input',
            rows: '1',
            spellcheck: 'false',
            autocapitalize: 'off',
            autocomplete: 'off',
            'aria-label': tr('Console input'),
            'aria-describedby': 'cp-input-hint'
        });
        this.clearButton = el('button', {
            type: 'button',
            class: 'cp-button cp-button-small',
            id: 'cp-clear'
        }, [icon(this.icons.clear), el('span', {text: tr('Clear')})]);
        this.console = el('section', {
            class: 'cp-console',
            id: 'cp-console',
            'aria-label': tr('Console')
        }, [
            el('div', {class: 'cp-console-bar'}, [
                el('span', {
                    class: 'cp-console-title',
                    'aria-hidden': 'true',
                    text: tr('Console')
                }),
                this.clearButton
            ]),
            this.output,
            el('div', {class: 'cp-input-row'}, [
                this.prompt,
                this.input,
                el('span', {
                    class: 'cp-sr-only',
                    id: 'cp-input-hint',
                    text: tr(
                        'Enter runs the input, Shift+Enter adds a line, ' +
                        'Up and Down recall earlier input.'
                    )
                })
            ])
        ]);
        this.helpDialog = this.buildHelp();

        root = el('section', {
            class: 'codepane',
            id: 'codepane',
            'aria-label': tr('Code')
        }, [
            this.toolbar,
            this.tablist,
            this.panel,
            this.status,
            this.alert,
            this.consoleSplitter,
            this.console,
            this.helpDialog
        ]);
        this.element = root;

        this.buildToolbar();
        this.wireToolbarKeys();
        this.wireTabKeys();
        this.wireConsole();
        this.wireConsoleSplitter();

        // a file dropped on the pane is the pane's, not Morphic's (which
        // listens on window and would import it as data)
        root.addEventListener('dragover', event => event.preventDefault());
        root.addEventListener('drop', event => {
            event.preventDefault();
            event.stopPropagation();
            myself.emit('drop', event.dataTransfer);
        });

        document.addEventListener('keydown', event =>
            myself.globalKeydown(event), true);

        this.setStatus(tr('Ready'), 'info');
        this.emit('built');
        return root;
    };

    pane.buildHelp = function () {
        // the keyboard shortcuts, in a native modal dialog
        var close = el('button', {
                type: 'button',
                class: 'cp-button',
                id: 'cp-help-close',
                text: tr('Close')
            }),
            rows = [
                ['F6', tr('next area: Snap!, editor, console')],
                ['Shift+F6', tr('previous area')],
                ['Escape, Tab', tr('leave the editor (Tab alone indents)')],
                ['Ctrl+M', tr('editor: switch Tab between indenting and ' +
                    'moving focus')],
                ['F8', tr('editor: go to the next problem')],
                ['Alt+F1', tr('editor: accessibility help')],
                ['Ctrl+Enter', tr('run the program (in the editor)')],
                ['Ctrl+.', tr('stop')],
                [tr('Left / Right'), tr('move within the toolbar and the tabs')],
                [tr('Down'), tr('on a menu button: open its menu')],
                ['Ctrl+L', tr('in the console: clear the log')],
                [tr('Arrow keys'), tr('on a separator: resize')],
                [tr('Home / End'), tr('on a separator: largest / smallest')],
                ['Enter', tr('in the console: run the input')],
                ['Shift+Enter', tr('in the console: new line')],
                [tr('Up / Down'), tr('in the console: earlier / later input')]
            ],
            table = el('table', {class: 'cp-help-table'}, [
                el('thead', {}, el('tr', {}, [
                    el('th', {scope: 'col', text: tr('Keys')}),
                    el('th', {scope: 'col', text: tr('Action')})
                ])),
                el('tbody', {}, rows.map(row => el('tr', {}, [
                    el('th', {scope: 'row'}, el('kbd', {text: row[0]})),
                    el('td', {text: row[1]})
                ])))
            ]),
            dialog = el('dialog', {
                class: 'cp-help',
                id: 'cp-help',
                'aria-labelledby': 'cp-help-title'
            }, [
                el('h2', {
                    id: 'cp-help-title',
                    class: 'cp-help-title',
                    text: tr('Keyboard shortcuts')
                }),
                table,
                el('div', {class: 'cp-help-actions'}, close)
            ]);
        close.addEventListener('click', () => dialog.close());
        this.helpBody = table;
        return dialog;
    };

    // toolbar ////////////////////////////////////////////////////////////

    pane.addButton = function (spec) {
        // spec: {id, label, icon, hint, action, toggle, group, before}
        // answer the <button>. `toggle` makes it a pressed-state button.
        var button = el('button', {
                type: 'button',
                class: 'cp-button' + (spec.primary ? ' cp-button-primary' : ''),
                id: 'cp-' + spec.id,
                title: spec.hint || null,
                'aria-pressed': spec.toggle ? 'false' : null,
                'aria-haspopup': spec.haspopup || null
            }, [
                spec.icon ? icon(this.icons[spec.icon] || spec.icon) : null,
                el('span', {class: 'cp-button-label', text: spec.label})
            ]),
            before = spec.before ? this.buttons[spec.before] : null;
        button.addEventListener('click', event => {
            if (button.getAttribute('aria-disabled') === 'true') {return; }
            if (spec.action) {
                spec.action.call(this, event, button);
            }
        });
        this.buttons[spec.id] = button;
        if (before && before.parentNode === this.toolbar) {
            this.toolbar.insertBefore(button, before);
        } else {
            this.toolbar.appendChild(button);
        }
        this.refreshToolbarTabStops();
        return button;
    };

    pane.addMenu = function (spec) {
        // spec: {id, label, icon, hint, before, items: function () -> [
        //     {id, label, action, disabled} | null (a separator)]}
        // A toolbar button that opens a menu (the WAI-ARIA menu button
        // pattern): Enter, Space or Down open it, Up / Down move, Home and
        // End jump, Escape closes it and goes back to the button, Tab
        // closes it and moves on.
        var myself = this,
            menu = el('div', {
                class: 'cp-menu',
                id: 'cp-menu-' + spec.id,
                role: 'menu',
                'aria-labelledby': 'cp-' + spec.id,
                hidden: ''
            }),
            button;

        function items() {
            return Array.from(menu.querySelectorAll(
                '[role=menuitem], [role=menuitemradio]'
            ));
        }

        function close(refocus) {
            if (menu.hidden) {return; }
            menu.hidden = true;
            button.setAttribute('aria-expanded', 'false');
            document.removeEventListener('mousedown', outside, true);
            if (refocus) {
                button.focus();
            }
        }

        function outside(event) {
            if (!menu.contains(event.target) &&
                    !button.contains(event.target)) {
                close(false);
            }
        }

        function open(last) {
            var box, all;
            menu.textContent = '';
            spec.items.call(myself).forEach(item => {
                var entry;
                if (!item) {
                    menu.appendChild(el('div', {
                        class: 'cp-menu-separator',
                        role: 'separator'
                    }));
                    return;
                }
                // (an item with `checked` is one of several to choose from)
                entry = el('button', {
                    type: 'button',
                    class: 'cp-menu-item',
                    id: 'cp-menu-' + spec.id + '-' + item.id,
                    role: item.checked === undefined ? 'menuitem' :
                        'menuitemradio',
                    tabindex: '-1',
                    'aria-checked': item.checked === undefined ? null :
                        String(!!item.checked),
                    'aria-disabled': item.disabled ? 'true' : null,
                    text: item.label
                });
                entry.addEventListener('click', event => {
                    if (item.disabled) {return; }
                    close(true);
                    item.action.call(myself, event);
                });
                menu.appendChild(entry);
            });
            box = button.getBoundingClientRect();
            menu.hidden = false;
            menu.style.left = Math.max(4, Math.min(
                box.left - myself.element.getBoundingClientRect().left,
                myself.element.clientWidth - menu.offsetWidth - 4
            )) + 'px';
            menu.style.top = (box.bottom -
                myself.element.getBoundingClientRect().top + 2) + 'px';
            button.setAttribute('aria-expanded', 'true');
            document.addEventListener('mousedown', outside, true);
            all = items();
            if (all.length) {
                all[last ? all.length - 1 : 0].focus();
            }
        }

        button = this.addButton({
            id: spec.id,
            label: spec.label,
            icon: spec.icon,
            hint: spec.hint,
            before: spec.before,
            haspopup: 'menu',
            action: () => (menu.hidden ? open(false) : close(true))
        });
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', menu.id);
        button.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                open(event.key === 'ArrowUp');
            }
        });
        menu.addEventListener('keydown', event => {
            var all = items(),
                index = all.indexOf(document.activeElement),
                next = null;
            switch (event.key) {
            case 'ArrowDown':
                next = all[(index + 1) % all.length];
                break;
            case 'ArrowUp':
                next = all[(index - 1 + all.length) % all.length];
                break;
            case 'Home':
                next = all[0];
                break;
            case 'End':
                next = all[all.length - 1];
                break;
            case 'Escape':
                close(true);
                break;
            case 'Tab':
                close(true);
                return; // and on to wherever Tab goes from the button
            default:
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (next) {
                next.focus();
            }
        });
        this.element.appendChild(menu);
        this.menus = this.menus || {};
        this.menus[spec.id] = {element: menu, open: open, close: close};
        return button;
    };

    pane.chooseFiles = function (options) {
        // let the user pick files from the disk; answers a promise for
        // [{name, text}] (empty if nothing was picked). options:
        // {multiple, accept}
        var input = this.fileInput;
        if (!input) {
            input = this.fileInput = el('input', {
                type: 'file',
                class: 'cp-file-input',
                id: 'cp-file-input',
                tabindex: '-1',
                'aria-hidden': 'true',
                hidden: ''
            });
            this.element.appendChild(input);
        }
        input.multiple = !!(options && options.multiple);
        input.accept = options && options.accept || '';
        input.value = '';
        return new Promise(resolve => {
            input.onchange = () => resolve(
                this.readFiles(Array.from(input.files || []))
            );
            // (no event tells that the dialog was cancelled: the promise
            // of a cancelled dialog simply stays open)
            input.click();
        });
    };

    pane.readFiles = function (files) {
        // answer a promise for [{name, text}] of File objects
        return Promise.all(files.map(file =>
            file.text().then(text => ({
                name: file.name,
                text: text.replace(/\r\n?/g, '\n')
            }))
        ));
    };

    pane.download = function (name, text, type) {
        // hand a text to the user as a file
        var url = URL.createObjectURL(new Blob(
                [text],
                {type: type || 'text/plain;charset=utf-8'}
            )),
            link = el('a', {href: url, download: name, hidden: ''});
        this.element.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    pane.setButtonLabel = function (id, label) {
        var button = this.buttons[id],
            text = button ? button.querySelector('.cp-button-label') : null;
        if (text) {
            text.textContent = label;
        }
    };

    pane.setButtonEnabled = function (id, enabled) {
        // disabled toolbar buttons stay focusable so they remain discoverable
        var button = this.buttons[id];
        if (!button) {return; }
        if (enabled) {
            button.removeAttribute('aria-disabled');
        } else {
            button.setAttribute('aria-disabled', 'true');
        }
    };

    pane.setButtonVisible = function (id, visible) {
        var button = this.buttons[id];
        if (!button) {return; }
        button.hidden = !visible;
        this.refreshToolbarTabStops();
    };

    pane.setButtonPressed = function (id, pressed) {
        var button = this.buttons[id];
        if (button) {
            button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        }
    };

    pane.buildToolbar = function () {
        this.addButton({
            id: 'run',
            label: tr('Run'),
            icon: 'run',
            primary: true,
            hint: tr('Run the program') + ' (Ctrl+Enter)',
            action: () => this.emit('run')
        });
        this.addButton({
            id: 'stop',
            label: tr('Stop'),
            icon: 'stop',
            hint: tr('Stop the program') + ' (Ctrl+.)',
            action: () => this.emit('stop')
        });
        this.addButton({
            id: 'view-split',
            label: tr('Blocks and code'),
            icon: 'split',
            toggle: true,
            hint: tr('Show the blocks and the code side by side'),
            action: () => this.setView('split')
        });
        this.addButton({
            id: 'view-code',
            label: tr('Code only'),
            icon: 'code',
            toggle: true,
            hint: tr('Show the code and the stage, hide the blocks'),
            action: () => this.setView('code')
        });
        this.addButton({
            id: 'side',
            label: tr('Dock below'),
            icon: 'below',
            toggle: true,
            hint: tr('Put the code pane below Snap! instead of beside it'),
            action: () => this.setSide(
                CodePane.dock.side === 'bottom' ? 'right' : 'bottom'
            )
        });
        this.addButton({
            id: 'help',
            label: tr('Keys'),
            icon: 'help',
            haspopup: 'dialog',
            hint: tr('Keyboard shortcuts'),
            action: () => this.showHelp()
        });
        this.addButton({
            id: 'close',
            label: tr('Close'),
            icon: 'close',
            hint: tr('Close the code pane'),
            action: () => this.close(true)
        });
        // nothing can run until a language says it can
        this.setButtonVisible('run', false);
        this.setButtonVisible('stop', false);
        this.setRunState('idle');
    };

    pane.setRunState = function (state) {
        // idle | loading | running | listening - a language reports what
        // its program is doing; the buttons follow
        var active = state === 'running' || state === 'listening';
        this.runState = state;
        this.setButtonEnabled('stop', active);
        this.setButtonEnabled('run', state !== 'loading');
        if (this.element) {
            this.element.dataset.runState = state;
        }
        this.emit('runstate', state);
    };

    pane.toolbarButtons = function () {
        return Array.from(this.toolbar.querySelectorAll('button'))
            .filter(button => !button.hidden);
    };

    pane.refreshToolbarTabStops = function () {
        // roving tabindex: exactly one button of the toolbar is a Tab stop
        var buttons = this.toolbarButtons(),
            current = buttons.find(button => button.tabIndex === 0) ||
                buttons[0];
        Array.from(this.toolbar.querySelectorAll('button')).forEach(button => {
            button.tabIndex = button === current ? 0 : -1;
        });
    };

    function rove(items, current, key) {
        // answer the item arrow / Home / End navigation leads to, or null
        var index = items.indexOf(current);
        if (!items.length) {return null; }
        switch (key) {
        case 'ArrowRight':
        case 'ArrowDown':
            return items[(index + 1) % items.length];
        case 'ArrowLeft':
        case 'ArrowUp':
            return items[(index - 1 + items.length) % items.length];
        case 'Home':
            return items[0];
        case 'End':
            return items[items.length - 1];
        default:
            return null;
        }
    }

    pane.wireToolbarKeys = function () {
        this.toolbar.addEventListener('keydown', event => {
            var buttons = this.toolbarButtons(),
                next;
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                return; // a horizontal toolbar: up / down are not ours
            }
            next = rove(buttons, document.activeElement, event.key);
            if (!next) {return; }
            buttons.forEach(button => {button.tabIndex = -1; });
            next.tabIndex = 0;
            next.focus();
            event.preventDefault();
        });
        this.toolbar.addEventListener('focusin', event => {
            // clicking a button makes it the toolbar's Tab stop
            if (event.target.tagName === 'BUTTON') {
                this.toolbarButtons().forEach(button => {
                    button.tabIndex = button === event.target ? 0 : -1;
                });
            }
        });
    };

    pane.showHelp = function () {
        if (this.helpDialog.showModal) {
            this.helpDialog.showModal();
        } else {
            this.helpDialog.setAttribute('open', '');
        }
        this.helpDialog.querySelector('button').focus();
    };

    // documents and tabs /////////////////////////////////////////////////

    pane.tabId = function (doc) {
        return 'cp-tab-' + String(doc.id).replace(/[^A-Za-z0-9_-]/g, '_');
    };

    pane.setDocuments = function (documents, activeId) {
        // replace the document list. Each document: {id, title, text,
        // readOnly, hint}. Keeps the active document if it still exists.
        var previous = this.activeId;
        this.documents = documents.slice();
        if (activeId !== undefined && this.document(activeId)) {
            this.activeId = activeId;
        } else if (!this.document(previous)) {
            this.activeId = this.documents.length ? this.documents[0].id : null;
        }
        this.renderTabs();
        this.showActiveDocument();
    };

    pane.document = function (id) {
        return this.documents.find(doc => doc.id === id) || null;
    };

    pane.activeDocument = function () {
        return this.document(this.activeId);
    };

    pane.renderTabs = function () {
        var hadFocus = this.tablist.contains(document.activeElement);
        this.tablist.textContent = '';
        this.documents.forEach(doc => {
            var selected = doc.id === this.activeId,
                tab = el('button', {
                    type: 'button',
                    class: 'cp-tab' + (doc.isFile ? ' cp-tab-file' : ''),
                    id: this.tabId(doc),
                    role: 'tab',
                    title: doc.hint || null,
                    'aria-selected': selected ? 'true' : 'false',
                    'aria-controls': 'cp-panel',
                    tabindex: selected ? '0' : '-1',
                    text: doc.title
                });
            tab.addEventListener('click', () => this.activate(doc.id, true));
            this.tablist.appendChild(tab);
        });
        if (hadFocus) {
            this.focusActiveTab();
        }
    };

    pane.focusActiveTab = function () {
        var doc = this.activeDocument(),
            tab = doc ? document.getElementById(this.tabId(doc)) : null;
        if (tab) {
            tab.focus();
        }
    };

    pane.wireTabKeys = function () {
        this.tablist.addEventListener('keydown', event => {
            var tabs = Array.from(this.tablist.querySelectorAll('[role=tab]')),
                next;
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                return;
            }
            next = rove(tabs, document.activeElement, event.key);
            if (!next) {return; }
            event.preventDefault();
            // tabs activate when they receive focus (cheap to switch)
            this.activate(
                this.documents[tabs.indexOf(next)].id,
                true
            );
            this.focusActiveTab();
        });
    };

    pane.activate = function (id, byUser) {
        var doc = this.document(id);
        if (!doc) {return; }
        if (this.activeId !== id) {
            this.activeId = id;
            this.renderTabs();
            this.showActiveDocument();
        }
        this.emit('activate', doc, !!byUser);
    };

    pane.editorLanguageFor = function (doc) {
        var current = CodePane.languages.current(),
            language = doc && doc.isFile ?
                CodePane.languages.forFileName(doc.title) : current;
        if (doc && doc.isFile && !language) {
            return 'plaintext';
        }
        return language ? language.editorLanguage || 'plaintext' :
            'plaintext';
    };

    pane.showActiveDocument = function () {
        // put the active document into the editor
        var doc = this.activeDocument(),
            tab = doc ? document.getElementById(this.tabId(doc)) : null;
        if (tab) {
            this.panel.setAttribute('aria-labelledby', tab.id);
            if (tab.scrollIntoView) {
                tab.scrollIntoView({block: 'nearest', inline: 'nearest'});
            }
        } else {
            this.panel.removeAttribute('aria-labelledby');
        }
        if (!this.editor) {return; }
        // a document switch starts a fresh undo history; an update of the
        // document that is already showing stays undoable
        this.editor.setValue(
            doc ? doc.text || '' : '',
            {reset: this.shownId !== (doc ? doc.id : null)}
        );
        this.shownId = doc ? doc.id : null;
        if (this.editor.setLanguage) {
            // a file is coloured by what it is (helpers.py, words.txt)
            this.editor.setLanguage(this.editorLanguageFor(doc));
        }
        this.editor.setReadOnly(!doc || !!doc.readOnly);
        this.editor.setLabel(this.editorLabel(doc));
        this.editor.setMarkers(doc && doc.markers ? doc.markers : []);
    };

    pane.editorLabel = function (doc) {
        var language = CodePane.languages.current(),
            name = language ? language.name : tr('Code');
        if (!doc) {return name; }
        if (doc.isFile) {
            // a file is what its name says, whatever the language
            return tr('File') + ' ' + doc.title +
                (doc.readOnly ? ', ' + tr('read only') : '');
        }
        return name + ' ' + tr('code for') + ' ' + doc.title +
            (doc.readOnly ? ', ' + tr('read only') : '');
    };

    pane.setText = function (id, text) {
        // programmatic change of a document's text (does not emit 'edit')
        var doc = this.document(id);
        if (!doc) {return; }
        doc.text = text;
        if (id === this.activeId && this.editor) {
            this.editor.setValue(text);
        }
    };

    pane.getText = function (id) {
        var doc = this.document(id === undefined ? this.activeId : id);
        return doc ? doc.text || '' : '';
    };

    pane.setMarkers = function (id, markers) {
        var doc = this.document(id);
        if (!doc) {return; }
        doc.markers = markers || [];
        if (id === this.activeId && this.editor) {
            this.editor.setMarkers(doc.markers);
        }
    };

    // the editor /////////////////////////////////////////////////////////

    pane.createEditor = function () {
        var language = CodePane.languages.current(),
            doc = this.activeDocument();
        if (this.editorReady) {return this.editorReady; }
        this.editorHost.setAttribute('aria-busy', 'true');
        this.editorReady = CodePane.editor.create(this.editorHost, {
            value: doc ? doc.text || '' : '',
            label: this.editorLabel(doc),
            language: language ? language.editorLanguage : null,
            readOnly: !doc || !!doc.readOnly,
            theme: this.isDark() ? 'dark' : 'bright'
        }).then(editor => {
            this.editor = editor;
            this.editorHost.removeAttribute('aria-busy');
            if (CodePane.editor.fellBackFrom) {
                // the richer editor could not be loaded (offline?)
                this.setStatus(
                    tr('Using the plain text editor') + ' (' +
                        CodePane.editor.fellBackFrom + ' ' +
                        tr('could not be loaded') + ')',
                    'warning'
                );
            }
            editor.onChange(text => {
                var active = this.activeDocument();
                if (!active) {return; }
                active.text = text;
                this.emit('edit', active, text);
            });
            editor.onCursor(position => {
                var active = this.activeDocument();
                if (active) {
                    this.emit('cursor', active, position);
                }
            });
            this.showActiveDocument();
            this.emit('editor', editor);
            return editor;
        });
        return this.editorReady;
    };

    // status and announcements ///////////////////////////////////////////

    pane.setStatus = function (text, kind) {
        // the visible status line is a polite live region
        if (!this.status) {return; }
        kind = kind || 'info';
        if (this.status.textContent === text &&
                this.status.dataset.kind === kind) {
            return;
        }
        this.status.className = 'cp-status cp-status-' + kind;
        this.status.dataset.kind = kind;
        this.status.textContent = text;
    };

    pane.announce = function (text, assertive) {
        // speak without changing what is on screen
        var region = assertive ? this.alert : this.status;
        if (!region) {return; }
        if (!assertive) {
            return this.setStatus(text, this.status.dataset.kind);
        }
        region.textContent = '';
        window.setTimeout(() => {region.textContent = text; }, 30);
    };

    // console ////////////////////////////////////////////////////////////

    pane.print = function (text, stream) {
        // append text to the console output. Chunks of the same stream are
        // joined; a chunk need not end with a newline.
        var out = this.output,
            last = out.lastElementChild,
            atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 8,
            node;
        if (text === null || text === undefined || text === '') {return; }
        stream = stream || 'out';
        text = String(text);
        if (last && last.dataset.stream === stream &&
                !last.textContent.endsWith('\n')) {
            last.textContent += text;
        } else {
            node = el('span', {
                class: 'cp-line cp-stream-' + stream,
                'data-stream': stream,
                text: text
            });
            out.appendChild(node);
        }
        while (out.childElementCount > this.maxOutputNodes) {
            out.removeChild(out.firstElementChild);
        }
        if (atBottom) {
            out.scrollTop = out.scrollHeight;
        }
    };

    pane.println = function (text, stream) {
        var last = this.output.lastElementChild;
        if (last && !last.textContent.endsWith('\n')) {
            last.textContent += '\n';
        }
        this.print(String(text) + '\n', stream);
    };

    pane.consoleText = function () {
        return this.output.textContent;
    };

    pane.clearConsole = function () {
        this.output.textContent = '';
        this.emit('clear');
    };

    pane.setPrompt = function (text) {
        // what stands in front of the console's input line while nothing
        // else is asked for
        this.promptText = String(text || '').trim() || '>>>';
        this.refreshPrompt();
    };

    pane.refreshPrompt = function () {
        var question = this.questions[0];
        if (!this.prompt) {return; }
        this.prompt.textContent = question ? '?' : this.promptText;
        this.input.setAttribute('aria-label', question ?
            tr('Answer for the program') : tr('Console input'));
        if (this.element) {
            this.element.dataset.asking = question ? 'true' : 'false';
        }
    };

    pane.echo = function (text, prompt, continuation) {
        // show what was entered, behind the prompt it was entered at
        var lines = String(text).split('\n'),
            shown = this.output.textContent;
        if (shown && !shown.endsWith('\n')) {
            this.print('\n', this.output.lastElementChild.dataset.stream);
        }
        this.print(lines.map((line, i) =>
            (i === 0 ? prompt : continuation || prompt) + line
        ).join('\n') + '\n', 'in');
    };

    // questions: a running program asks for a line of input

    pane.ask = function (question) {
        // answer a promise for the next line entered in the console (null
        // if the question is withdrawn, see cancelQuestions). The text of
        // the question is the caller's to print.
        return new Promise(resolve => {
            var active = document.activeElement;
            this.questions.push({question: question, resolve: resolve});
            this.refreshPrompt();
            // whoever is working in the pane is taken to the answer line;
            // whoever is elsewhere (in Snap!) hears the question and comes
            if (this.element && (this.element.contains(active) ||
                    active === document.body)) {
                this.input.focus();
            }
        });
    };

    pane.answer = function (text) {
        // the line that was entered answers the oldest open question;
        // answers false if there is none
        var question = this.questions.shift();
        if (!question) {return false; }
        this.print(text + '\n', 'in');
        this.refreshPrompt();
        question.resolve(text);
        return true;
    };

    pane.cancelQuestions = function () {
        var open = this.questions;
        this.questions = [];
        this.refreshPrompt();
        open.forEach(question => question.resolve(null));
    };

    pane.wireConsole = function () {
        var input = this.input,
            myself = this;

        function fit() {
            // grow with its content, up to a few lines
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 120) + 'px';
        }

        this.clearButton.addEventListener('click', () => this.clearConsole());
        input.addEventListener('input', fit);
        input.addEventListener('keydown', event => {
            var value = input.value,
                onFirstLine = value.lastIndexOf('\n',
                    input.selectionStart - 1) === -1,
                onLastLine = value.indexOf('\n', input.selectionEnd) === -1;
            if (event.key === 'Enter' && !event.shiftKey && !event.altKey &&
                    !event.isComposing) {
                event.preventDefault();
                myself.submitInput();
                fit();
            } else if (event.key === 'ArrowUp' && onFirstLine &&
                    myself.history.length) {
                if (myself.historyIndex === -1) {
                    myself.historyDraft = value;
                    myself.historyIndex = myself.history.length;
                }
                if (myself.historyIndex > 0) {
                    myself.historyIndex -= 1;
                    input.value = myself.history[myself.historyIndex];
                    fit();
                }
                event.preventDefault();
            } else if (event.key === 'ArrowDown' && onLastLine &&
                    myself.historyIndex !== -1) {
                myself.historyIndex += 1;
                if (myself.historyIndex >= myself.history.length) {
                    myself.historyIndex = -1;
                    input.value = myself.historyDraft || '';
                } else {
                    input.value = myself.history[myself.historyIndex];
                }
                fit();
                event.preventDefault();
            } else if (event.key === 'l' && event.ctrlKey) {
                myself.clearConsole();
                event.preventDefault();
            }
        });
    };

    pane.submitInput = function () {
        var text = this.input.value;
        this.input.value = '';
        this.historyIndex = -1;
        this.historyDraft = '';
        if (this.answer(text)) {
            return; // it was the answer to a question of the program
        }
        this.emit('input', text);
    };

    pane.remember = function (text) {
        // add to the history of console input (Up / Down)
        if (text.trim() && this.history[this.history.length - 1] !== text) {
            this.history.push(text);
            if (this.history.length > 200) {
                this.history.shift();
            }
        }
    };

    pane.setInput = function (text) {
        // put text into the console's input line, cursor at its end
        this.input.value = text;
        this.input.dispatchEvent(new Event('input'));
        this.input.selectionStart = this.input.selectionEnd = text.length;
    };

    pane.wireConsoleSplitter = function () {
        var splitter = this.consoleSplitter,
            myself = this,
            dragging = false;

        splitter.addEventListener('keydown', event => {
            var step = event.shiftKey ? 0.1 : 0.03;
            if (event.key === 'ArrowUp') {
                myself.setConsoleShare(myself.consoleShare + step);
            } else if (event.key === 'ArrowDown') {
                myself.setConsoleShare(myself.consoleShare - step);
            } else if (event.key === 'Home') {
                myself.setConsoleShare(0.8);
            } else if (event.key === 'End') {
                myself.setConsoleShare(0.1);
            } else {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
        });
        splitter.addEventListener('pointerdown', event => {
            if (event.button !== 0) {return; }
            dragging = true;
            try {
                splitter.setPointerCapture(event.pointerId);
            } catch (err) {
                dragging = true;
            }
            event.preventDefault();
        });
        splitter.addEventListener('pointermove', event => {
            var box;
            if (!dragging) {return; }
            box = myself.element.getBoundingClientRect();
            myself.setConsoleShare((box.bottom - event.clientY) / box.height);
        });
        ['pointerup', 'pointercancel'].forEach(type =>
            splitter.addEventListener(type, () => {dragging = false; }));
    };

    pane.setConsoleShare = function (share) {
        share = Math.max(0.1, Math.min(0.8, share));
        this.consoleShare = share;
        this.element.style.setProperty(
            '--cp-console-share',
            Math.round(share * 100) + '%'
        );
        this.consoleSplitter.setAttribute(
            'aria-valuenow',
            String(Math.round(share * 100))
        );
        this.consoleSplitter.setAttribute(
            'aria-valuetext',
            tr('console') + ' ' + Math.round(share * 100) + '%'
        );
        if (this.editor) {
            this.editor.layout();
        }
        this.savePreferences();
    };

    // keyboard: moving between areas /////////////////////////////////////

    pane.areas = function () {
        // the F6 ring: functions that move focus into each area
        return [
            {
                name: 'snap',
                has: () => !CodePane.dock.contains(document.activeElement),
                focus: () => CodePane.dock.focusWorld()
            },
            {
                name: 'editor',
                has: () => this.panel.contains(document.activeElement),
                focus: () => this.editor && this.editor.focus()
            },
            {
                name: 'console',
                has: () => this.console.contains(document.activeElement),
                focus: () => this.input.focus()
            }
        ];
    };

    pane.cycleArea = function (backwards) {
        var areas = this.areas(),
            current = areas.findIndex(area => area.has()),
            next;
        if (current === -1) { // toolbar, tabs, splitters: start at the editor
            current = backwards ? 2 : 0;
        }
        next = areas[(current + (backwards ? -1 : 1) + areas.length) %
            areas.length];
        next.focus();
        return next.name;
    };

    pane.globalKeydown = function (event) {
        var inPane;
        if (this.view === 'none') {return; }
        if (event.key === 'F6') {
            this.cycleArea(event.shiftKey);
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        inPane = CodePane.dock.contains(event.target);
        if (!inPane) {return; }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) &&
                this.panel.contains(event.target)) {
            this.emit('run');
            event.preventDefault();
            event.stopPropagation();
        } else if (event.key === '.' && (event.ctrlKey || event.metaKey)) {
            this.emit('stop');
            event.preventDefault();
            event.stopPropagation();
        }
    };

    // opening, closing, views ////////////////////////////////////////////

    pane.isOpen = function () {
        return this.view !== 'none';
    };

    pane.isDark = function () {
        return typeof IDE_Morph !== 'undefined' &&
            !IDE_Morph.prototype.isBright;
    };

    pane.syncTheme = function () {
        var dark = this.isDark();
        if (!this.element) {return; }
        this.element.classList.toggle('codepane-dark', dark);
        if (this.editor) {
            this.editor.setTheme(dark ? 'dark' : 'bright');
        }
    };

    pane.open = function (options) {
        var prefs = this.loadPreferences(),
            view;
        options = options || {};
        view = options.view === 'code' ? 'code' : 'split';
        this.ide = options.ide || this.ide;
        this.build();
        if (!this.isOpen()) {
            if (this.ide && !this.stageBefore) {
                this.stageBefore = {ratio: this.ide.stageRatio};
            }
            CodePane.dock.onResize = () => {
                this.savePreferences();
                this.fitStage();
            };
            CodePane.dock.onLayout = () => {
                if (this.editor) {this.editor.layout(); }
            };
            CodePane.dock.open(this.element, {
                world: this.ide ? this.ide.world() : window.world,
                side: options.side || prefs.side || 'right',
                size: options.size || prefs.size ||
                    Math.round(window.innerWidth * 0.4)
            });
            this.setConsoleShare(prefs.consoleShare || this.consoleShare);
            this.view = 'split';
            this.syncTheme();
            this.createEditor();
            this.emit('open');
        }
        this.setView(view);
        this.fitStage();
        return this;
    };

    pane.fitStage = function () {
        // Blocks, stage and code side by side need room. Snap! already
        // shrinks the stage when its world gets narrow, but only as far as
        // leaving a sliver for the scripts - here the scripting area is the
        // point, so cap the stage at a share of the world's width. Closing
        // the pane puts the stage back the way it was found.
        var ide = this.ide,
            world,
            ratio;
        if (!ide || !ide.stage || ide.isAppMode || ide.config.noSprites) {
            return;
        }
        world = ide.world();
        if (this.view === 'split' && CodePane.dock.side === 'right') {
            ratio = Math.min(
                ide.stageRatio,
                Math.max(
                    this.minStageRatio,
                    world.width() * this.stageShare / ide.stage.dimensions.x
                )
            );
        } else if (this.view === 'none' && this.stageBefore) {
            ratio = this.stageBefore.ratio;
            this.stageBefore = null;
        } else {
            return;
        }
        if (ratio !== ide.stageRatio) {
            ide.stageRatio = Math.min(1, ratio);
            ide.isSmallStage = ide.stageRatio !== 1;
            ide.setExtent(world.extent()); // re-checks the ratio, lays out
        }
    };

    pane.close = function (byUser) {
        if (!this.isOpen()) {return; }
        if (this.view === 'code') {
            this.setView('split'); // give the IDE its edit mode back
        }
        this.view = 'none';
        CodePane.dock.close();
        this.fitStage();
        this.emit('close', !!byUser);
        if (byUser) {
            CodePane.dock.focusWorld();
        }
    };

    pane.setView = function (view) {
        // 'split': blocks and code; 'code': code and the stage only
        var ide = this.ide,
            wasCode = this.view === 'code';
        if (view !== 'split' && view !== 'code') {return; }
        if (!this.isOpen()) {
            return this.open({view: view});
        }
        if (view !== this.view) {
            this.view = view;
            CodePane.dock.maximize(view === 'code');
            if (ide && ide.toggleAppMode && (view === 'code') !== wasCode) {
                ide.toggleAppMode(view === 'code');
            }
            this.emit('view', view);
        }
        this.setButtonPressed('view-split', view === 'split');
        this.setButtonPressed('view-code', view === 'code');
        this.setButtonPressed('side', CodePane.dock.side === 'bottom');
        this.fitStage();
    };

    pane.setSide = function (side) {
        CodePane.dock.setSide(side);
        this.setButtonPressed('side', side === 'bottom');
        this.fitStage();
        this.savePreferences();
        this.emit('side', side);
    };

    // preferences (the user's layout, kept in the browser) ///////////////

    pane.loadPreferences = function () {
        var ide = this.ide,
            raw;
        try {
            raw = ide && ide.getSetting ? ide.getSetting('codepane') : null;
            return raw ? JSON.parse(raw) : {};
        } catch (err) {
            return {};
        }
    };

    pane.savePreferences = function () {
        var ide = this.ide;
        if (!ide || !ide.saveSetting || !this.isOpen()) {return; }
        try {
            ide.saveSetting('codepane', JSON.stringify({
                size: CodePane.dock.size,
                side: CodePane.dock.side,
                consoleShare: this.consoleShare
            }));
        } catch (err) {
            return;
        }
    };
}());
