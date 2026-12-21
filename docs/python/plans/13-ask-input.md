# Step 13 — `ask` is `input`; interactive mode is something else

*Status: planned.*

The review: "ask should be like input, we should distinguish between
interactive mode like input and when the actual input function is
called."

Until now Snap<em>!</em>'s *ask* block was written `ask("…")` with a
separate `answer()`, Python's `input()` was a different thing that read
from the console's one input line, and that line was also the `>>>`
prompt — the same field, with another label, did both jobs.

## Decisions

1. **One question mechanism.** `input(prompt)` *is* Snap<em>!</em>'s
   ask: the sprite asks on the stage (speech bubble and answer field, or
   the stage's own prompt), exactly as when the block runs, and the call
   returns what was typed. `ask(question)` is the same function under
   the block's name. `answer()` reports the last answer after either.
2. **In the text, the ask block is `input`.**
   * `ask ⟨q⟩ and wait` ⇄ `input(q)`
   * `ask ⟨q⟩ and wait` directly followed by `set v to (answer)` ⇄
     `v = input(q)` — the usual way to write it in Python, and the usual
     pair of blocks in Snap<em>!</em>
   * `answer` ⇄ `answer()`
   * `input(q)` inside a larger expression (`int(input("n? "))`) ⇄ the
     library's `input ⟨q⟩` reporter (ask, then report the answer), as
     before
   * `ask(q)` is still read (as `input(q)`), but no longer written.
3. **The console is interactive mode, and only that.** Its field is the
   `>>>` prompt of Python's interactive mode — labelled so — and never
   turns into a question. While a program waits for an answer the console
   and the status line say that it is waiting *on the stage*; question
   and answer are written to the console's log, so the log reads like a
   terminal session.
4. **Accessible.** The answer field on the stage is given a name (the
   question) in the parallel DOM, and the question is announced. Without
   WebAssembly stack switching the browser's own prompt dialog is used,
   as before.

## What goes

`pane.ask` / `pane.answer` / `pane.cancelQuestions` and the "question"
state of the console input; `scheduler.readLine` goes through the ask
block instead.

## Tests

`96-python-console`: `input()` opens Snap<em>!</em>'s prompter on the
stage, the console field stays the `>>>` prompt and usable meanwhile, the
log shows question and answer, stopping a program cancels the question,
the prompter has an accessible name. `93` / `95`: the mapping in both
directions, including the `v = input(q)` pair and old `ask(...)` text.
`94`: `ask()` and `input()` return the answer, `answer()` follows both.

## Outcome

*(filled in when the step lands)*
