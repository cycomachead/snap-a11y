/*

    editor.js

    the text editor inside the code pane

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
    One small interface with interchangeable implementations, so the pane
    does not depend on a particular editor component:

        CodePane.editor.create(hostElement, options)   -> Promise(editor)

        editor.kind                 'textarea' | 'monaco'
        editor.getValue()
        editor.setValue(text, {reset})
                                    does not fire onChange. With reset the
                                    undo history starts over (another
                                    document is shown); without it the
                                    change is one undoable step
        editor.onChange(fn)         fn(text) after the *user* edited
        editor.onCursor(fn)         fn({line, column, offset}) 1-based line/col
        editor.getCursor()
        editor.setCursor(line, column)
        editor.focus() / hasFocus()
        editor.setLabel(text)       accessible name
        editor.setLanguage(id)
        editor.setReadOnly(bool)
        editor.setTheme('bright' | 'dark')
        editor.setMarkers([{line, column, endLine, endColumn, message,
                            severity: 'error' | 'warning' | 'info'}])
        editor.highlight({from, to} | null)   character offsets
        editor.layout()             after the host changed size
        editor.dispose()

    This file holds the interface and the plain <textarea> implementation,
    which needs nothing but the DOM and is what you get when no richer
    editor is available. See monaco.js for the Monaco implementation.

    Keyboard: Tab indents (it is a code editor). To leave the editor with the
    keyboard press Escape, then Tab or Shift+Tab. Both implementations
    follow this rule, and the pane's keyboard help says so.

*/

/*global localize*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var CodePane = window.CodePane = window.CodePane || {},
        editor;

    if (CodePane.editor) {return; } // loaded twice

    function tr(text) {
        return typeof localize === 'function' ? localize(text) : text;
    }

    editor = CodePane.editor = {
        // implementations register themselves here, best first
        implementations: [],
        indent: '    ',
        escapeHint: 'Press Escape, then Tab, to leave the editor.'
    };

    editor.register = function (implementation, first) {
        // implementation: {kind, isAvailable(): bool, create(host, options)}
        if (first) {
            this.implementations.unshift(implementation);
        } else {
            this.implementations.push(implementation);
        }
    };

    editor.create = function (host, options) {
        // answer a promise for the best available editor; if a richer one
        // fails to load, fall back to the next
        var candidates = this.implementations.filter(each =>
                each.isAvailable(options)),
            myself = this;
        function attempt(index) {
            var impl = candidates[index];
            if (!impl) {
                return Promise.reject(new Error('no editor available'));
            }
            return Promise.resolve().then(() =>
                impl.create(host, options || {})
            ).catch(err => {
                if (index + 1 >= candidates.length) {throw err; }
                myself.lastError = err;
                myself.fellBackFrom = impl.kind;
                host.textContent = '';
                return attempt(index + 1);
            });
        }
        return attempt(0);
    };

    editor.tabbables = function (root) {
        // the elements of `root` that Tab stops at, in order
        return Array.from(root.querySelectorAll(
            'a[href], button, input, select, textarea, [tabindex]'
        )).filter(node =>
            node.tabIndex >= 0 && !node.disabled && !node.hidden &&
                !node.closest('[hidden], [inert]') &&
                node.getClientRects().length > 0);
    };

    editor.leave = function (host, backwards) {
        // move focus to the control after / before the editor, the way Tab
        // would if the editor did not use it for indenting: the next stop
        // of the world's Tab ring (dock.js). Used by editors that swallow
        // the Tab key themselves; answer true if the focus has moved.
        var dock = CodePane.dock,
            hole = dock ? dock.holeOf(host) : null;
        if (hole && dock.tabFrom(hole, backwards)) {
            return true;
        }
        return dock ? dock.focusWorld() : false; // nothing else to go to
    };

    editor.offsetToPosition = function (text, offset) {
        // answer the 1-based {line, column} of a character offset
        var before = text.slice(0, Math.max(0, offset)),
            line = before.split('\n').length,
            column = before.length - before.lastIndexOf('\n');
        return {line: line, column: column, offset: offset};
    };

    editor.positionToOffset = function (text, line, column) {
        // answer the character offset of a 1-based line / column
        var lines = text.split('\n'),
            offset = 0,
            i;
        line = Math.max(1, Math.min(lines.length, line));
        for (i = 0; i < line - 1; i += 1) {
            offset += lines[i].length + 1;
        }
        return offset + Math.max(
            0,
            Math.min(lines[line - 1].length, (column || 1) - 1)
        );
    };

    // TextareaEditor /////////////////////////////////////////////////////

    function TextareaEditor(host, options) {
        this.kind = 'textarea';
        this.host = host;
        this.changeListeners = [];
        this.cursorListeners = [];
        this.markers = [];
        this.escapePending = false; // Escape was pressed: Tab leaves
        this.build(options || {});
    }

    TextareaEditor.prototype.build = function (options) {
        var area = document.createElement('textarea'),
            hint = document.createElement('span'),
            problems = document.createElement('ul'),
            myself = this;

        this.host.classList.add('cp-editor-textarea');

        hint.className = 'cp-sr-only';
        hint.id = 'cp-editor-hint';
        hint.textContent = tr(editor.escapeHint);

        area.className = 'cp-textarea';
        area.id = 'cp-textarea';
        area.setAttribute('spellcheck', 'false');
        area.setAttribute('autocapitalize', 'off');
        area.setAttribute('autocomplete', 'off');
        area.setAttribute('autocorrect', 'off');
        area.setAttribute('wrap', 'off');
        area.setAttribute('aria-label', options.label || tr('Code editor'));
        area.setAttribute('aria-describedby', hint.id);
        area.setAttribute('aria-multiline', 'true');
        area.value = options.value || '';
        area.readOnly = !!options.readOnly;

        problems.className = 'cp-problems';
        problems.setAttribute('aria-label', tr('Problems'));
        problems.hidden = true;

        area.addEventListener('input', () =>
            myself.changeListeners.forEach(fn => fn(area.value)));
        ['keyup', 'click', 'select', 'focus'].forEach(type =>
            area.addEventListener(type, () => myself.cursorMoved()));
        area.addEventListener('keydown', event => myself.keydown(event));
        area.addEventListener('blur', () => {myself.escapePending = false; });

        this.area = area;
        this.problems = problems;
        this.host.appendChild(hint);
        this.host.appendChild(area);
        this.host.appendChild(problems);
    };

    TextareaEditor.prototype.keydown = function (event) {
        var area = this.area,
            start, end, value, lineStart, line, indent, selected, lines;
        if (event.key === 'Escape') {
            this.escapePending = true; // the next Tab moves focus
            return;
        }
        if (['Shift', 'Control', 'Alt', 'Meta'].indexOf(event.key) > -1) {
            return; // on the way to Shift+Tab
        }
        if (event.key === 'Tab' && !event.ctrlKey && !event.altKey &&
                !event.metaKey) {
            if (!this.wantsTab()) {
                // (with Snap!'s accessibility layer this key never gets
                // here: the world's Tab ring has taken it, see dock.js)
                this.escapePending = false;
                event.preventDefault();
                editor.leave(this.host, event.shiftKey);
                return;
            }
            event.preventDefault();
            start = area.selectionStart;
            end = area.selectionEnd;
            value = area.value;
            if (start !== end || event.shiftKey) {
                // (un)indent the selected lines
                lineStart = value.lastIndexOf('\n', start - 1) + 1;
                selected = value.slice(lineStart, end);
                lines = selected.split('\n').map(each =>
                    event.shiftKey ?
                        each.replace(/^( {1,4}|\t)/, '') :
                        editor.indent + each
                );
                this.replace(lineStart, end, lines.join('\n'));
                area.selectionStart = lineStart;
                area.selectionEnd = lineStart + lines.join('\n').length;
            } else {
                this.replace(start, end, editor.indent);
            }
            return;
        }
        this.escapePending = false;
        if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey &&
                !event.altKey && !area.readOnly) {
            // keep the indentation; one level deeper after a colon
            start = area.selectionStart;
            value = area.value;
            lineStart = value.lastIndexOf('\n', start - 1) + 1;
            line = value.slice(lineStart, start);
            indent = (/^[ \t]*/.exec(line) || [''])[0];
            if (/:\s*(#.*)?$/.test(line)) {
                indent += editor.indent;
            }
            event.preventDefault();
            this.replace(start, area.selectionEnd, '\n' + indent);
        }
    };

    TextareaEditor.prototype.wantsTab = function () {
        // does a Tab key indent (true), or move the focus on? (It indents
        // in the text - not from one of the problems listed below it.)
        return document.activeElement === this.area &&
            !this.escapePending && !this.area.readOnly;
    };

    TextareaEditor.prototype.replace = function (from, to, text) {
        // replace a range the way typing would: undoable where the browser
        // supports it, and announced to the change listeners
        var area = this.area;
        area.focus();
        area.setSelectionRange(from, to);
        if (!document.execCommand ||
                !document.execCommand('insertText', false, text)) {
            area.setRangeText(text, from, to, 'end');
            area.dispatchEvent(new Event('input', {bubbles: true}));
        }
    };

    TextareaEditor.prototype.cursorMoved = function () {
        var pos = this.getCursor(),
            key = pos.offset + ':' + this.area.selectionEnd;
        if (key === this.lastCursorKey) {return; }
        this.lastCursorKey = key;
        this.cursorListeners.forEach(fn => fn(pos));
    };

    TextareaEditor.prototype.getValue = function () {
        return this.area.value;
    };

    TextareaEditor.prototype.setValue = function (text, options) {
        var area = this.area,
            reset = !!(options && options.reset),
            start = area.selectionStart,
            end = area.selectionEnd,
            top = area.scrollTop;
        if (area.value === text && !reset) {return; }
        area.value = text; // (a text area cannot keep this in its undo stack)
        if (reset) {
            area.setSelectionRange(0, 0);
            area.scrollTop = 0;
            return;
        }
        // keep the caret roughly where it was instead of jumping to the end
        if (document.activeElement === area) {
            area.setSelectionRange(
                Math.min(start, text.length),
                Math.min(end, text.length)
            );
        }
        area.scrollTop = top;
    };

    TextareaEditor.prototype.onChange = function (callback) {
        this.changeListeners.push(callback);
    };

    TextareaEditor.prototype.onCursor = function (callback) {
        this.cursorListeners.push(callback);
    };

    TextareaEditor.prototype.getCursor = function () {
        return editor.offsetToPosition(
            this.area.value,
            this.area.selectionStart
        );
    };

    TextareaEditor.prototype.setCursor = function (line, column) {
        var offset = editor.positionToOffset(this.area.value, line, column);
        this.area.setSelectionRange(offset, offset);
        this.revealOffset(offset);
        this.cursorMoved();
    };

    TextareaEditor.prototype.revealOffset = function (offset) {
        // scroll so the line holding the offset is visible
        var area = this.area,
            style = window.getComputedStyle(area),
            lineHeight = parseFloat(style.lineHeight) ||
                parseFloat(style.fontSize) * 1.4,
            line = editor.offsetToPosition(area.value, offset).line,
            y = (line - 1) * lineHeight;
        if (y < area.scrollTop || y > area.scrollTop + area.clientHeight -
                lineHeight * 2) {
            area.scrollTop = Math.max(0, y - area.clientHeight / 3);
        }
    };

    TextareaEditor.prototype.focus = function () {
        this.area.focus();
    };

    TextareaEditor.prototype.hasFocus = function () {
        return document.activeElement === this.area;
    };

    TextareaEditor.prototype.setLabel = function (text) {
        this.area.setAttribute('aria-label', text);
    };

    TextareaEditor.prototype.setLanguage = function () {
        return; // no syntax colouring in a textarea
    };

    TextareaEditor.prototype.setReadOnly = function (bool) {
        this.area.readOnly = !!bool;
    };

    TextareaEditor.prototype.setTheme = function () {
        return; // styled by the pane's CSS
    };

    TextareaEditor.prototype.setMarkers = function (markers) {
        // a textarea cannot draw squiggles: list the problems below it, each
        // one a button that moves the caret to the place
        var list = this.problems,
            myself = this;
        this.markers = markers || [];
        list.textContent = '';
        list.hidden = !this.markers.length;
        this.area.setAttribute(
            'aria-invalid',
            this.markers.some(m => m.severity !== 'info' &&
                m.severity !== 'warning') ? 'true' : 'false'
        );
        this.markers.forEach(marker => {
            var item = document.createElement('li'),
                button = document.createElement('button');
            button.type = 'button';
            button.className = 'cp-problem cp-problem-' +
                (marker.severity || 'error');
            button.textContent = tr('Line') + ' ' + marker.line + ': ' +
                marker.message;
            button.addEventListener('click', () => {
                myself.focus();
                myself.setCursor(marker.line, marker.column || 1);
            });
            item.appendChild(button);
            list.appendChild(item);
        });
    };

    TextareaEditor.prototype.highlight = function (range) {
        // show which text belongs to a block by selecting it - but never
        // while the user is typing in here
        if (!range || this.hasFocus()) {return; }
        this.area.setSelectionRange(range.from, range.to);
        this.revealOffset(range.from);
    };

    TextareaEditor.prototype.layout = function () {
        return; // CSS does it
    };

    TextareaEditor.prototype.dispose = function () {
        this.host.classList.remove('cp-editor-textarea');
        this.host.textContent = '';
        this.changeListeners = [];
        this.cursorListeners = [];
    };

    editor.TextareaEditor = TextareaEditor;

    editor.register({
        kind: 'textarea',
        isAvailable: () => true,
        create: (host, options) => new TextareaEditor(host, options)
    });
}());
