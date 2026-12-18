/*
    console.js — program output and the interactive Python shell (REPL)

    * output is a role="log" region: new text is announced politely by
      screen readers, stderr is marked up (and labelled) as an error;
    * one labelled input field serves both as the REPL (">>>" / "...") and,
      while a program calls input(), as the program's input line — its
      label and visible prompt change accordingly and focus moves there;
    * Up / Down walk the REPL history.
*/

const MAX_CHUNKS = 4000;

export class PythonConsole {

    constructor ({output, form, input, prompt, onLine, announce}) {
        this.output = output;
        this.form = form;
        this.input = input;
        this.prompt = prompt;
        this.onLine = onLine || (() => {});
        this.announce = announce || (() => {});
        this.history = [];
        this.historyIndex = 0;
        this.more = false;
        this.pendingInput = null; // resolve function while input() waits
        this.current = null; // the <span> receiving streamed text
        this.currentStream = null;
        this.replLabel = input.getAttribute('aria-label');

        form.addEventListener('submit', event => {
            event.preventDefault();
            this.submit();
        });
        input.addEventListener('keydown', event => this.keydown(event));
    }

    keydown (event) {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            this.submit();
        } else if (event.key === 'ArrowUp' && !this.pendingInput &&
                this.isOnFirstLine()) {
            if (this.historyIndex > 0) {
                this.historyIndex -= 1;
                this.input.value = this.history[this.historyIndex];
                event.preventDefault();
            }
        } else if (event.key === 'ArrowDown' && !this.pendingInput &&
                this.isOnLastLine()) {
            if (this.historyIndex < this.history.length) {
                this.historyIndex += 1;
                this.input.value = this.history[this.historyIndex] || '';
                event.preventDefault();
            }
        }
    }

    isOnFirstLine () {
        return !this.input.value.slice(0, this.input.selectionStart)
            .includes('\n');
    }

    isOnLastLine () {
        return !this.input.value.slice(this.input.selectionEnd)
            .includes('\n');
    }

    submit () {
        const line = this.input.value;
        this.input.value = '';
        if (this.pendingInput) {
            const resolve = this.pendingInput;
            this.pendingInput = null;
            this.setPrompt(this.more ? '...' : '>>>', this.replLabel);
            resolve(line);
            return;
        }
        this.write((this.more ? '... ' : '>>> ') + line + '\n', 'echo');
        if (line.trim()) {
            this.history.push(line);
        }
        this.historyIndex = this.history.length;
        this.onLine(line);
    }

    setMore (more) {
        this.more = !!more;
        if (!this.pendingInput) {
            this.setPrompt(this.more ? '...' : '>>>', this.more ?
                'Python shell, continue the statement' : this.replLabel);
        }
    }

    setPrompt (text, label) {
        this.prompt.textContent = text;
        this.input.setAttribute('aria-label', label);
    }

    /** input() / ask(): answer a promise for the line the user types. */
    ask (question) {
        if (this.pendingInput) {
            this.pendingInput(null);
        }
        this.setPrompt('?', 'Program input' +
            (question ? ': ' + question : ''));
        this.input.focus();
        this.announce('The program is waiting for input' +
            (question ? ': ' + question : ''));
        return new Promise(resolve => {
            this.pendingInput = resolve;
        });
    }

    cancelInput () {
        if (this.pendingInput) {
            const resolve = this.pendingInput;
            this.pendingInput = null;
            this.setPrompt(this.more ? '...' : '>>>', this.replLabel);
            resolve(null);
        }
    }

    write (text, stream = 'stdout') {
        if (!text) {return; }
        if (!this.current || this.currentStream !== stream) {
            this.current = document.createElement('span');
            this.current.className = 'out-' + stream;
            if (stream === 'stderr') {
                // announced and styled as an error, not by color alone
                this.current.setAttribute('role', 'alert');
            }
            this.currentStream = stream;
            this.output.appendChild(this.current);
            while (this.output.childNodes.length > MAX_CHUNKS) {
                this.output.removeChild(this.output.firstChild);
            }
        }
        this.current.textContent += text;
        if (text.endsWith('\n')) {
            this.current = null;
        }
        this.output.scrollTop = this.output.scrollHeight;
    }

    note (text) {
        this.current = null;
        const line = document.createElement('span');
        line.className = 'out-note';
        line.textContent = text + '\n';
        this.output.appendChild(line);
        this.output.scrollTop = this.output.scrollHeight;
    }

    clear () {
        this.output.textContent = '';
        this.current = null;
    }

    text () {
        return this.output.textContent;
    }
}
