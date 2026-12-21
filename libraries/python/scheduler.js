/*

    scheduler.js

    cooperative scheduling of Python scripts in the browser's main thread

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
    Python runs in the main thread (decision D4), so nothing may run for
    long. Every script is a *green thread*: a Python call entered with
    WebAssembly stack switching (JSPI), which lets it be suspended anywhere
    and resumed later (decision D5). This file decides who runs when.

    Once per animation frame - right after Snap! has stepped and drawn -
    the pump lets the threads that are ready run, one after the other,
    within a time budget. A thread stops running when

        its time slice is over      Pyodide polls an "interrupt buffer";
                                    ours is an object whose element 0 turns
                                    into SIGINT when the deadline has
                                    passed. Python's handler (_snaprt.py)
                                    then suspends the thread.
        it wants the next frame     a loop that talked to the stage
        it sleeps or waits          wait(), input(), a timed Snap! block
        it ends

    and the next one is started from a microtask, so two threads never sit
    on each other's stacks. New threads are queued, never started from
    inside another thread.

    Without JSPI nothing can be suspended: threads then run to completion
    in the order they were started (the "blocking" mode), and a watchdog
    offers to interrupt one that runs for a long time.

    This object is also `host` in _snaprt.py: the functions Python calls.

    prerequisites:
    --------------
    needs init.js; Pyodide is supplied by runtime.js

*/

/*global SnapPython*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var scheduler;

    if (SnapPython.scheduler) {return; } // loaded twice

    scheduler = SnapPython.scheduler = {
        pyodide: null,
        python: null,       // the _snaprt module (a PyProxy)
        threads: new Map(), // id -> thread
        queue: [],          // threads ready to run, in order
        current: null,      // the thread that is running
        nextId: 1,
        isPumping: false,
        frameBudget: 12,    // ms of Python per frame, shared by all threads
        slice: 12,          // ms a thread may run before it has to yield
        warpSlice: 500,     // ... inside "with warp():", like Snap!
        blockingSlice: 250, // ms between watchdog looks in blocking mode
        deadline: Infinity, // when the running thread's slice is over
        pending: false,     // a stop is to be delivered to Python
        frameEnd: 0,
        frameBegun: false,  // has a thread really run since the last pump?
        ranThisFrame: 0,
        frames: 0,          // number of pumps so far (for tests)
        // can Python be suspended (WebAssembly stack switching, JSPI)?
        canSuspend: typeof WebAssembly !== 'undefined' &&
            typeof WebAssembly.Suspending === 'function' &&
            !SnapPython.config.forceBlocking,
        listeners: {}       // 'idle', 'error', 'output' ...
    };

    // the interrupt buffer ///////////////////////////////////////////////

    // Pyodide reads element 0 of whatever setInterruptBuffer() was given,
    // every few dozen loop iterations / calls, and raises that signal in
    // Python. Answering SIGINT (2) exactly once per deadline is what makes
    // a time slice end.
    scheduler.interruptBuffer = {};
    Object.defineProperty(scheduler.interruptBuffer, '0', {
        get: function () {
            if (scheduler.pending ||
                    performance.now() >= scheduler.deadline) {
                scheduler.pending = false;
                scheduler.deadline = Infinity; // re-armed when a thread runs
                return 2;
            }
            return 0;
        },
        set: function () {
            return true; // Pyodide clears the element after reading it
        }
    });

    scheduler.rearm = function () {
        // the signal reached Python outside the user's code: ask again soon
        this.deadline = performance.now() + 2;
    };

    scheduler.arm = function (thread) {
        var now = performance.now();
        if (!this.canSuspend) {
            this.deadline = now + this.blockingSlice;
        } else if (thread && thread.isWarped) {
            this.deadline = now + this.warpSlice;
        } else {
            this.deadline = now + Math.max(
                2,
                Math.min(this.slice, this.frameEnd - now)
            );
        }
    };

    scheduler.running = function (id) {
        // Python says so when a thread really runs: at its start, and
        // when it is back from a wait. That is later than start() and
        // resume(), which only ask for it: the browser continues a
        // suspended stack in a task of its own, and Snap!'s frame may
        // well come first - and take all of its 17 ms when scripts of
        // Snap!'s are busy. A slice that was counted from the pump would
        // be over before it began. So the time Python has in a frame is
        // counted from the moment the first thread runs in it.
        var thread = this.threads.get(id);
        if (!thread || this.current !== thread) {return; }
        if (!this.frameBegun) {
            this.frameBegun = true;
            this.frameEnd = performance.now() + this.frameBudget;
        }
        this.arm(thread);
    };

    // events of the scheduler itself /////////////////////////////////////

    scheduler.on = function (name, callback) {
        (this.listeners[name] = this.listeners[name] || []).push(callback);
    };

    scheduler.emit = function (name) {
        var args = Array.prototype.slice.call(arguments, 1);
        (this.listeners[name] || []).forEach(callback => {
            try {
                callback.apply(this, args);
            } catch (err) {
                window.console.error('SnapPython scheduler ' + name, err);
            }
        });
    };

    // threads ////////////////////////////////////////////////////////////

    scheduler.spawn = function (fn, args, receiver, options) {
        // queue a Python callable as a new thread; answers the thread's id.
        // `fn` and `args` may be PyProxies - they are kept alive until the
        // thread has ended.
        var thread = {
            id: this.nextId,
            fn: fn && fn.copy ? fn.copy() : fn,
            args: this.copyArgs(args),
            receiver: receiver || (this.current && this.current.receiver) ||
                null,
            receivers: [],      // pushReceiver() stack
            state: 'new',
            wait: null,
            isWarped: false,
            onEnd: (options && options.onEnd) || null
        };
        this.nextId += 1;
        thread.finished = new Promise(resolve => {
            thread.resolveFinished = resolve;
        });
        this.threads.set(thread.id, thread);
        this.queue.push(thread);
        this.ensurePump();
        return thread.id;
    };

    scheduler.copyArgs = function (args) {
        // Python hands over a tuple (a PyProxy that dies with the call)
        var list, copies;
        if (!args) {return []; }
        if (args instanceof Array) {return args; }
        if (typeof args.toJs === 'function') {
            list = args.toJs({depth: 1, create_pyproxies: true});
            copies = Array.from(list);
            return copies;
        }
        return [];
    };

    scheduler.isAlive = function (id) {
        return this.threads.has(id);
    };

    scheduler.finishedPromise = function (ids) {
        // a promise that settles when all the threads have ended
        return Promise.all(Array.from(ids || []).map(id => {
            var thread = this.threads.get(id);
            return thread ? thread.finished : null;
        }));
    };

    scheduler.start = function (thread) {
        var runThread = this.python.run_thread,
            result;
        this.current = thread;
        thread.state = 'running';
        this.ranThisFrame += 1;
        this.arm(thread);
        try {
            if (this.canSuspend) {
                result = runThread.callPromising(
                    thread.id,
                    thread.fn,
                    ...thread.args
                );
            } else {
                runThread(thread.id, thread.fn, ...thread.args);
                result = Promise.resolve();
            }
        } catch (err) {
            result = Promise.reject(err);
        }
        Promise.resolve(result).then(
            () => this.ended(thread),
            err => {
                // run_thread() reports Python errors itself; what arrives
                // here is a failure of the machinery
                this.emit('error', {
                    text: String(err && err.message || err),
                    summary: 'internal error'
                });
                this.ended(thread);
            }
        );
    };

    scheduler.resume = function (thread) {
        var wait = thread.wait;
        this.current = thread;
        thread.state = 'running';
        thread.wait = null;
        this.ranThisFrame += 1;
        this.arm(thread);
        if (wait.error !== undefined) {
            wait.reject(wait.error);
        } else {
            wait.resolve(wait.value);
        }
    };

    scheduler.ended = function (thread) {
        this.threads.delete(thread.id);
        thread.state = 'done';
        if (thread.fn && thread.fn.destroy) {
            thread.fn.destroy();
        }
        thread.args.forEach(arg => {
            if (arg && arg.destroy) {arg.destroy(); }
        });
        if (this.current === thread) {
            this.current = null;
            this.deadline = Infinity;
        }
        thread.resolveFinished();
        if (thread.onEnd) {
            thread.onEnd(thread);
        }
        this.later();
        if (!this.threads.size) {
            this.emit('idle');
        }
    };

    // called from Python (host.*) ////////////////////////////////////////

    scheduler.suspend = function (id, kind, argument) {
        // the running thread gives up control; answer the promise it
        // sleeps on. Python calls run_sync() on it right after we return.
        var thread = this.threads.get(id),
            wait = {kind: kind};
        if (!thread) {
            return Promise.resolve();
        }
        thread.state = 'waiting';
        thread.wait = wait;
        wait.promise = new Promise((resolve, reject) => {
            wait.resolve = resolve;
            wait.reject = reject;
        });
        if (kind === 'sleep') {
            wait.until = performance.now() +
                Math.max(0, (+argument || 0) * 1000);
        } else if (kind === 'pending' || kind === 'promise') {
            Promise.resolve(
                kind === 'pending' ? this.takePending() : argument
            ).then(
                value => {
                    wait.value = value;
                    wait.settled = true;
                },
                error => {
                    wait.error = error === undefined ? new Error('failed') :
                        error;
                    wait.settled = true;
                }
            );
        }
        if (this.current === thread) {
            this.current = null;
            this.deadline = Infinity;
        }
        this.later(); // someone else's turn, once this stack is parked
        return wait.promise;
    };

    scheduler.never = function () {
        return new Promise(() => null);
    };

    scheduler.setPending = function (promise) {
        // bridge.js: the primitive just called takes time; Python will
        // suspend('pending') on it
        this.pendingPromise = promise;
    };

    scheduler.takePending = function () {
        var promise = this.pendingPromise;
        this.pendingPromise = null;
        return promise;
    };

    scheduler.setWarp = function (id, bool) {
        var thread = this.threads.get(id);
        if (thread) {
            thread.isWarped = !!bool;
            if (this.current === thread) {
                this.arm(thread);
            }
        }
    };

    scheduler.receiver = function () {
        // the sprite the running code acts on
        var thread = this.current;
        if (this.override.length) {
            return this.override[this.override.length - 1];
        }
        if (!thread) {return this.defaultReceiver || undefined; }
        return (thread.receivers.length ?
            thread.receivers[thread.receivers.length - 1] : thread.receiver) ||
                undefined; // (never null: Python would see `jsnull`)
    };

    scheduler.override = []; // receivers of code running outside a thread

    scheduler.setReceiver = function (receiver) {
        if (this.current) {
            this.current.receiver = receiver;
        } else {
            this.defaultReceiver = receiver;
        }
    };

    scheduler.pushReceiver = function (receiver) {
        (this.current ? this.current.receivers : this.override)
            .push(receiver);
    };

    scheduler.popReceiver = function () {
        (this.current ? this.current.receivers : this.override).pop();
    };

    scheduler.watchdog = function () {
        // blocking mode only: a script has been running for a while
        return window.confirm(
            'A Python script has been running for a while and this ' +
            'browser cannot pause it.\n\nStop it?'
        );
    };

    // the pump ///////////////////////////////////////////////////////////

    scheduler.ensurePump = function () {
        if (this.isPumping) {return; }
        this.isPumping = true;
        window.requestAnimationFrame(() => this.pump());
    };

    scheduler.pump = function () {
        var now = performance.now();
        this.isPumping = false;
        this.frames += 1;
        this.frameEnd = now + this.frameBudget;
        this.frameBegun = false; // see running()
        this.ranThisFrame = 0;
        // whose wait is over?
        this.threads.forEach(thread => {
            var wait = thread.wait;
            if (thread.state !== 'waiting' || !wait || wait.queued) {return; }
            if (wait.kind === 'frame' || wait.kind === 'slice' ||
                    (wait.kind === 'sleep' && now >= wait.until) ||
                    wait.settled || thread.isStopping) {
                wait.queued = true;
                this.queue.push(thread);
            }
        });
        this.emit('frame');
        this.runNext();
        if (this.threads.size || this.keepPumping) {
            this.ensurePump();
        }
    };

    scheduler.later = function () {
        // let the next thread run once the current stack has unwound
        if (this.laterQueued) {return; }
        this.laterQueued = true;
        Promise.resolve().then(() => {
            this.laterQueued = false;
            this.runNext();
        });
    };

    scheduler.runNext = function () {
        var thread;
        if (this.current) {return; } // one at a time
        while (this.queue.length) {
            if (this.ranThisFrame > 0 && !this.isStopping &&
                    performance.now() >= this.frameEnd) {
                return; // the rest of the queue runs in the next frame
            }
            thread = this.queue.shift();
            if (thread.state === 'new') {
                if (thread.isStopping) {
                    this.ended(thread); // never ran, never will
                } else {
                    this.start(thread);
                    return;
                }
            } else if (thread.state === 'waiting') {
                this.resume(thread);
                return;
            }
        }
        this.isStopping = false;
    };

    // stopping ///////////////////////////////////////////////////////////

    scheduler.stopAll = function () {
        // every thread has to end: Python raises KeyboardInterrupt in each
        // as soon as it runs again (_snaprt.stop_all bumps the epoch), so
        // run them all now
        if (!this.python) {return; }
        this.python.stop_all();
        this.isStopping = true;
        this.threads.forEach(thread => {
            thread.isStopping = true;
            if (thread.state === 'waiting' && thread.wait &&
                    !thread.wait.queued) {
                thread.wait.queued = true;
                this.queue.push(thread);
            }
        });
        if (this.current) {
            this.pending = true; // deliver to the thread that is running
        }
        this.later();
        this.ensurePump();
    };

    scheduler.stopOthers = function (sameReceiverOnly) {
        // stop("all but this script") / stop("other scripts in sprite")
        var me = this.current,
            receiver = me ? me.receiver : null,
            victims = [];
        this.threads.forEach(thread => {
            if (thread !== me &&
                    (!sameReceiverOnly || thread.receiver === receiver)) {
                victims.push(thread);
            }
        });
        victims.forEach(thread => this.kill(thread));
    };

    scheduler.kill = function (thread) {
        // end one thread without touching the others: it is dropped from
        // the schedule; a suspended stack is simply never resumed
        this.queue = this.queue.filter(each => each !== thread);
        if (thread.state === 'waiting' || thread.state === 'new') {
            this.ended(thread);
        }
    };

    scheduler.reset = function () {
        // forget everything (before a new run)
        this.queue = [];
        this.threads.forEach(thread => thread.resolveFinished());
        this.threads.clear();
        this.current = null;
        this.deadline = Infinity;
        this.pending = false;
        this.isStopping = false;
        this.override = [];
        this.pendingPromise = null;
    };
}());
