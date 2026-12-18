"""The message channel between Python (in the runtime worker) and the page.

* :func:`post` queues a render command (a dict) for the page; commands are
  sent in batches by :func:`flush`, which happens automatically every few
  milliseconds, before sleeping, and at the end of a run.
* :func:`request` asks the page something *synchronously* (``input()``,
  the mouse position, …). This needs ``SharedArrayBuffer`` (the page must
  be cross-origin isolated); without it a clear ``RuntimeError`` explains
  why.
* :func:`sleep` blocks the worker without burning CPU when possible, in
  small slices so that **Stop** (a ``KeyboardInterrupt``) is noticed.

Outside the browser (tests, a plain ``python3``) the module falls back to
a no-op page so the runtime modules can still be imported and used.
"""

import json
import time as _time

try:  # running inside the Pyodide runtime worker
    from js import snapBridge as _js  # type: ignore
except ImportError:  # plain CPython
    _js = None

_queue = []
_last_flush = _time.monotonic()
FLUSH_INTERVAL = 0.03


def available():
    return _js is not None


def post(command):
    global _last_flush
    _queue.append(command)
    now = _time.monotonic()
    if now - _last_flush > FLUSH_INTERVAL or len(_queue) > 500:
        flush()


def flush():
    global _last_flush
    _last_flush = _time.monotonic()
    if not _queue:
        return
    batch = json.dumps(_queue)
    _queue.clear()
    if _js is not None:
        _js.post(batch)


def request(kind, **payload):
    """Synchronously ask the page; returns the decoded JSON answer."""
    flush()
    if _js is None:
        raise RuntimeError('%s() needs the Snap! page' % kind)
    if not _js.hasSync:
        raise RuntimeError(
            '%s() needs a cross-origin isolated page (SharedArrayBuffer) '
            'to wait for the Snap! page. Serve python.html with the headers '
            '"Cross-Origin-Opener-Policy: same-origin" and '
            '"Cross-Origin-Embedder-Policy: credentialless".' % kind)
    answer = json.loads(_js.request(kind, json.dumps(payload)))
    if answer.get('interrupted'):
        raise KeyboardInterrupt
    if 'error' in answer:
        raise RuntimeError(answer['error'])
    return answer.get('value')


def sleep(seconds):
    """time.sleep() replacement for the worker (interruptible)."""
    flush()
    if seconds is None or seconds <= 0:
        return
    end = _time.monotonic() + seconds
    while True:
        left = end - _time.monotonic()
        if left <= 0:
            return
        if _js is not None and _js.hasSync:
            _js.pause(min(left, 0.05) * 1000)
        elif _js is None:
            _real_sleep(min(left, 0.05))
        # else: busy-wait; Stop terminates the worker in that case


_real_sleep = _time.sleep


def status(state, **extra):
    flush()
    if _js is not None:
        _js.status(state, json.dumps(extra))
