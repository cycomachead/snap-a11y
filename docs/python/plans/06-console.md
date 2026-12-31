# Plan 06 — The interactive console

*Status: done.* Requirements touched: R6 (an interactive Python mode),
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

## Outcome

Done as planned.

* **The console is the pane's, the Python is the language's.** `pane.js`
  knows prompts, echo, history, questions (`ask` / `answer` /
  `cancelQuestions`); `project.js` hands what was entered to the current
  language's `evaluate(source, ide, echo)` and puts an unfinished
  statement back into the input line; everything Python-specific is in
  `runtime.evaluate` and `_snaprt.console_check / console_run`. Another
  language gets a console by implementing `evaluate`.
* **"Complete?" is decided by `codeop`**, as in Python's own REPL: a
  compound statement wants its empty line, an open bracket continues.
  Several statements at once (pasted) are run as a script.
* **A console entry is a small run of its own**: a green thread like any
  script, so `wait`, animation and Stop work; it ends without the
  "Finished" ceremony. It runs in the namespace of the last program (made
  on first use), on the sprite whose document is showing.
* **The project's global variables are primed into the namespace** before
  an entry runs (and synced back after it), so the console is useful
  before anything was run.
* **`input()`**: the question is printed by Python (so the log announces
  it), the prompt turns into `?`, the input line is named "Answer for the
  program". Focus goes to it only if the user is working in the pane.
  Answers are not Python and stay out of the history. Stop withdraws the
  question.
* **Found on the way: a stopped script lost its `finally`** when the stop
  came right after it had suspended - the interrupt that ends its time
  slice arrived a second time during the clean-up, and the thread was
  parked as "does not want to stop". A stopped thread now has a quarter
  of a second to clean up before that (`_snaprt._stopped`).
* A stopped program no longer listens: its handlers are forgotten
  (`forget_handlers`), so a later console entry does not put the pane into
  "waiting for events".

### Checks

* `tests/specs/96-python-console.spec.js`, 18 tests: values and their
  repr, `_`, continuation and the empty line, Shift+Enter, errors as the
  REPL shows them (and none of them a marker in a document), history,
  Ctrl+L, the receiver follows the tab, global variables before any run
  and back, the namespace of a finished program, the console while a
  program listens, `wait` and Stop, `input()` in a program / at the
  prompt / withdrawn by Stop / without stealing focus from Snap!, the
  blocking fallback (the browser's own dialog), axe and an ARIA snapshot
  with output, an error and a question showing. Run twice in a row: 36 of
  36.
* Specs 90, 91, 94 unchanged and passing.

### Known limits

* No completion, no `help()` paging.
* While an entry runs, Snap!'s hat blocks are muted like during a program
  (D10).
