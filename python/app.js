import {connect} from './snap.js';

const get = id => document.getElementById(id);
const frame = document.querySelector('iframe');
const editor = get('editor');
const output = get('output');
const prompt = get('prompt');
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const files = new Map([['main.py', editor.value]]);
let current = 'main.py';
let worker, busy, continuation, lines;

let snap, pending;
let initialLoad = true;
function attach() {
    for (const type of ['pointerdown', 'keydown']) {
        frame.contentWindow.addEventListener(type, () => initialLoad = false, {once: true});
    }
    snap = connect(frame.contentWindow, message => {
        if (!busy) submit({action: 'event', message});
    }, () => get('source').click());
}
frame.addEventListener('load', attach);
if (frame.contentWindow.world) attach();

function transfer(action) {
    try {
        if (!snap) throw Error('Wait for Snap! to load');
        const request = action === 'blocks' ? {action, source: editor.value} :
            {action, stacks: snap.read()};
        pending = {action, current, text: editor.value, sprite: snap.sprite};
        submit(request);
    } catch (error) {
        log(error.message);
        status('See console');
    }
}

function finishTransfer(result) {
    const previous = pending;
    pending = null;
    if (!previous || result?.failed || result === undefined) return;
    if (current !== previous.current || editor.value !== previous.text || snap.sprite !== previous.sprite) {
        throw Error('File or sprite changed during transfer. Try again.');
    }
    if (previous.action === 'blocks') snap.write(result);
    else if (result !== editor.value && (!editor.value || confirm('Replace ' + current + ' with the selected sprite’s scripts?'))) {
        editor.value = result;
        files.set(current, result);
        editor.focus();
    }
}

get('blocks').onclick = () => transfer('blocks');
get('source').onclick = () => transfer('source');

function log(text) {
    output.append(document.createTextNode(text + '\n'));
    while (output.childNodes.length > 500) output.firstChild.remove();
    output.scrollTop = output.scrollHeight;
}

function display([action, x, y, endX, endY, color, width]) {
    if (action === 'say') {
        log(x);
        snap?.sprite.bubble(x);
        return;
    }
    if (action === 'clear') {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        lines = 0;
        canvas.ariaLabel = 'Empty turtle drawing';
    } else if (action === 'line') {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.moveTo(240 + x, 180 - y);
        ctx.lineTo(240 + endX, 180 - endY);
        ctx.stroke();
        canvas.ariaLabel = `Turtle drawing, ${++lines} lines, ending at ${Math.round(endX)}, ${Math.round(endY)}`;
    }
}

function status(message, locked = false) {
    busy = locked;
    get('status').textContent = message;
    for (const id of ['run', 'send', 'blocks', 'source']) get(id).disabled = locked;
}

function reset() {
    worker?.terminate();
    pending = null;
    continuation = false;
    status('Starting Python…', true);
    worker = new Worker('worker.js');
    worker.onerror = error => {
        log(error.message || 'Worker failed. Run npm ci in python/ and serve the repository over HTTP.');
        status('Startup failed', true);
    };
    worker.onmessage = ({data}) => {
        if (data.text !== undefined) log(data.text);
        if (data.event) display(data.event);
        if (data.error) log(data.error);
        // Snap! focuses its canvas on startup. Restore the skip-link tab order
        // unless the user has already started working inside the frame.
        if (data.ready && initialLoad && document.activeElement === frame) {
            document.querySelector('header').focus({preventScroll: true});
        }
        if (data.ready) initialLoad = false;
        if (data.ready || data.done) {
            try {
                finishTransfer(data.result);
            } catch (error) {
                log(error.message);
                status('See console');
                return;
            }
            continuation = data.result === true;
            status(data.error || data.result?.failed ? 'See console' :
                continuation ? 'Continue input…' : 'Ready');
        } else if (data.error) status('Startup failed', true);
    };
}

function submit(request) {
    if (busy) return;
    status('Working…', true);
    worker.postMessage(request);
}

editor.oninput = () => files.set(current, editor.value);
get('run').onclick = () => {
    log('▶ ' + current);
    submit({action: 'run', name: current, files: Object.fromEntries(files)});
};
editor.onkeydown = event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        get('run').click();
    }
};
document.querySelector('form').onsubmit = event => {
    event.preventDefault();
    if (busy) return;
    log((continuation ? '... ' : '>>> ') + prompt.value);
    submit({action: 'line', line: prompt.value});
    prompt.value = '';
    prompt.focus();
};
get('clear').onclick = () => output.textContent = '';
get('reset').onclick = reset;
get('view').onclick = () => {
    frame.hidden = !frame.hidden;
    get('view').ariaPressed = String(frame.hidden);
    get('blocks').hidden = get('source').hidden = frame.hidden;
};
function select(name) {
    current = get('files').value = name;
    editor.value = files.get(current);
    editor.focus();
}
get('files').onchange = event => select(event.target.value);
get('choose').onclick = () => get('open').click();
get('open').onchange = async event => {
    const inputs = [...event.target.files];
    event.target.value = '';
    let first;
    for (const file of inputs) {
        if (!file.name.endsWith('.py')) {
            log('Expected a .py file');
            continue;
        }
        const text = await file.text();
        if (files.has(file.name)) {
            if (!confirm('Replace the open copy of ' + file.name + '?')) continue;
        } else get('files').add(new Option(file.name));
        files.set(file.name, text);
        first ??= file.name;
    }
    if (first) select(first);
};
get('save').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([editor.value], {type: 'text/plain'}));
    link.download = current;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
reset();
