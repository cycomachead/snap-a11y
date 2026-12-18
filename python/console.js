// Snap! + Python - the console
//
// One pane for everything a terminal would show: program output, error
// tracebacks, the interactive prompt (>>>) and answers to input().
//
// Accessibility notes
// - the output is a role="log" live region: screen readers speak new lines
//   as they arrive, without moving focus. Each completed line is one <div>,
//   so that browse-mode navigation goes line by line
// - text is rendered at most once per animation frame, and the log keeps a
//   bounded number of lines, so a runaway print loop cannot freeze the page
//   (or the screen reader)
// - "File "x.py", line n" in a traceback becomes a button that moves the
//   editor to that line

(function () {
    'use strict';

    var SnapPython = window.SnapPython = window.SnapPython || {};

    var MAX_LINES = 2000,
        FRAME_RE = /^(\s*File ")([^"]+)(", line )(\d+)(.*)$/;

    function Console(elements, handlers) {
        // elements: {output, form, input, prompt}
        // handlers: {onLine(text), onLocate(file, line), isProjectFile(name)}
        this.output = elements.output;
        this.form = elements.form;
        this.input = elements.input;
        this.prompt = elements.prompt;
        this.handlers = handlers || {};

        this.queue = []; // [kind, text] not yet rendered
        this.scheduled = false;
        this.openLine = null; // the <div> of an unterminated line
        this.openKind = null;

        this.history = [];
        this.historyIndex = 0;
        this.draft = '';
        this.defaultPrompt = '>>>';
        this.pendingInput = null; // resolver while Python waits in input()

        this.form.addEventListener('submit', event => {
            event.preventDefault();
            this.submit();
        });
        this.input.addEventListener('keydown', event => this.onKey(event));
        this.input.addEventListener('input', () => this.fitInput());
        this.output.addEventListener('click', event => {
            var button = event.target.closest('button.traceback-link');
            if (button && this.handlers.onLocate) {
                this.handlers.onLocate(
                    button.dataset.file,
                    +button.dataset.line
                );
            }
        });
    }

    // output ------------------------------------------------------------

    Console.prototype.write = function (text, kind) {
        // kind: 'stdout' | 'stderr' | 'echo' | 'result' | 'system'
        if (!text) {return; }
        this.queue.push([kind || 'stdout', String(text)]);
        if (!this.scheduled) {
            this.scheduled = true;
            requestAnimationFrame(() => this.render());
        }
    };

    Console.prototype.writeLine = function (text, kind) {
        this.write(text + '\n', kind);
    };

    Console.prototype.render = function () {
        var fragment = document.createDocumentFragment(),
            atBottom = this.output.scrollHeight - this.output.scrollTop -
                this.output.clientHeight < 8,
            excess;
        this.scheduled = false;
        this.queue.forEach(([kind, text]) => {
            var parts = text.split('\n');
            parts.forEach((part, i) => {
                var last = i === parts.length - 1;
                if (this.openLine && this.openKind !== kind) {
                    // a different stream interrupts an unfinished line
                    this.openLine = null;
                }
                if (part || !last) {
                    if (!this.openLine) {
                        this.openLine = document.createElement('div');
                        this.openLine.className = kind;
                        this.openKind = kind;
                        fragment.appendChild(this.openLine);
                    }
                    this.openLine.appendChild(document.createTextNode(part));
                }
                if (!last) {
                    this.finishLine(this.openLine, kind);
                    this.openLine = null;
                }
            });
        });
        this.queue = [];
        this.output.appendChild(fragment);
        excess = this.output.childElementCount - MAX_LINES;
        while (excess > 0) {
            this.output.firstElementChild.remove();
            excess -= 1;
        }
        if (atBottom) {
            this.output.scrollTop = this.output.scrollHeight;
        }
    };

    Console.prototype.finishLine = function (line, kind) {
        // turn traceback frames that point into the project into buttons
        var match, button;
        if (kind !== 'stderr' || !line) {return; }
        match = FRAME_RE.exec(line.textContent);
        if (!match || !this.handlers.isProjectFile ||
                !this.handlers.isProjectFile(match[2])) {
            return;
        }
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'traceback-link';
        button.dataset.file = match[2];
        button.dataset.line = match[4];
        button.textContent = 'File "' + match[2] + '", line ' + match[4];
        button.title = 'Show this line in the editor';
        line.textContent = '';
        line.append(match[1].replace('File "', ''), button, match[5]);
    };

    Console.prototype.clear = function () {
        this.queue = [];
        this.openLine = null;
        this.output.textContent = '';
    };

    Console.prototype.text = function () {
        // everything shown so far, including text not rendered yet
        if (this.queue.length) {this.render(); }
        return Array.from(this.output.children)
            .map(line => line.textContent)
            .join('\n');
    };

    // input -------------------------------------------------------------

    Console.prototype.setPrompt = function (text) {
        this.defaultPrompt = text;
        if (!this.pendingInput) {this.prompt.textContent = text; }
    };

    Console.prototype.requestInput = function (promptText) {
        // Python called input(): show its prompt at the input line and
        // answer with a Promise of the line the user enters
        return new Promise(resolve => {
            this.pendingInput = resolve;
            this.pendingPrompt = promptText || '';
            this.prompt.textContent = promptText || 'input:';
            document.body.dataset.waitingForInput = 'true';
            this.input.setAttribute(
                'aria-label',
                'The program asks: ' + (promptText || 'input')
            );
            this.input.focus();
        });
    };

    Console.prototype.cancelInput = function () {
        if (!this.pendingInput) {return; }
        this.pendingInput = null;
        this.endInput();
    };

    Console.prototype.endInput = function () {
        delete document.body.dataset.waitingForInput;
        this.input.removeAttribute('aria-label');
        this.prompt.textContent = this.defaultPrompt;
    };

    Console.prototype.submit = function () {
        var text = this.input.value,
            resolve = this.pendingInput;
        this.input.value = '';
        this.fitInput();
        if (resolve) {
            this.pendingInput = null;
            this.writeLine(this.pendingPrompt + text, 'echo');
            this.endInput();
            resolve(text);
            return;
        }
        if (text.trim()) {
            if (this.history[this.history.length - 1] !== text) {
                this.history.push(text);
            }
        }
        this.historyIndex = this.history.length;
        this.writeLine(this.defaultPrompt + ' ' + text, 'echo');
        if (this.handlers.onLine) {this.handlers.onLine(text); }
    };

    Console.prototype.onKey = function (event) {
        var input = this.input,
            value = input.value,
            onFirstLine = value.lastIndexOf('\n', input.selectionStart - 1) < 0,
            onLastLine = value.indexOf('\n', input.selectionEnd) < 0;
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            this.submit();
        } else if (event.key === 'ArrowUp' && onFirstLine &&
                this.historyIndex > 0) {
            event.preventDefault();
            if (this.historyIndex === this.history.length) {
                this.draft = value;
            }
            this.historyIndex -= 1;
            this.showHistory();
        } else if (event.key === 'ArrowDown' && onLastLine &&
                this.historyIndex < this.history.length) {
            event.preventDefault();
            this.historyIndex += 1;
            this.showHistory();
        }
    };

    Console.prototype.showHistory = function () {
        this.input.value = this.historyIndex === this.history.length ?
            this.draft : this.history[this.historyIndex];
        this.fitInput();
        this.input.setSelectionRange(
            this.input.value.length,
            this.input.value.length
        );
    };

    Console.prototype.fitInput = function () {
        this.input.rows = Math.min(
            8,
            Math.max(1, this.input.value.split('\n').length)
        );
    };

    Console.prototype.focus = function () {
        this.input.focus();
    };

    SnapPython.Console = Console;
}());
