# Plan 06 — The interactive console

*Status: planned.* Requirements touched: R6 (an interactive Python mode),
R3 (accessible), R8 (Python behaves like Python).

## Goal

The line at the bottom of the pane becomes a Python prompt. What is typed
at `>>>` is run by CPython, in the namespace of the program — so after a
run its variables and functions are there to be inspected and called — and
on the sprite whose document is showing, so `move(10)` moves what one is
looking at. A program that calls `input()` asks its question in the same
place.

## Deliverables

1. **Python side** (`py/_snaprt.py`):
   * `console_compile(source)` — `codeop.compile_command` in *single*
     mode, so the rules for "is this statement complete?" and the syntax
     errors are the REPL's own; answers the code, `None` for "more to
     come", or raises;
   * `console_run(code)` — runs it in the program's namespace (created on
     first use) with a display hook that prints `repr(value)` and keeps
     it in `_`; errors are printed as tracebacks without the frames of the
     runtime, as in the REPL;
   * `input()` — writes the prompt, waits for a line from the pane
     (suspending the thread; with a blocking browser prompt where Python
     cannot be suspended), `EOFError` when the program is stopped.
2. **`runtime.js`** — `evaluate(source)`: load Python if need be, compile,
   run on a green thread (so `wait`, animations and Stop work as in a
   program); the receiver is the sprite of the active document. The
   console works before any run, between runs, and while a program is
   waiting for events. `readLine(prompt)` / `promptBlocking(prompt)` for
   `input()`.
3. **The pane** (`libraries/codepane`, language-neutral):
   * Enter sends the input to the language's `evaluate`; the input is
     echoed into the log behind its prompt; a statement that is not
     complete comes back into the input line with the continuation prompt
     (a blank line ends it, as in Python's REPL);
   * while the program waits for `input()`, the prompt shows that an
     answer is expected, and Enter answers;
   * earlier input with Up / Down (exists), Ctrl+L clears;
   * the log is a live region: results and questions are announced.
4. **Tests** — `tests/specs/96-python-console.spec.js`: expressions and
   statements, `_`, multi-line input, syntax and runtime errors, the
   namespace of a finished program, the receiver follows the tab,
   `wait` / Stop, `input()` in a program and at the prompt, the blocking
   fallback, history, keyboard only, axe.

## Exit criteria

* `>>> 2 + 2` shows `4`; `>>> for i in range(3):` continues on `...`.
* After *Run*, the program's functions can be called from the console.
* `name = input("Who? ")` in a program is answered in the console.
* No axe violations with output, an error and a pending question showing.

## Out of scope

Tab completion, `help()` paging, a debugger.
