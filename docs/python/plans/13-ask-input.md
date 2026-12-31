# Step 13 — `ask` is `input`; interactive mode is something else

*Status: done.*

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

Done as planned; the decision is D16. What the plan did not foresee:

* **An empty question.** Snap<em>!</em>'s *ask* does not ask when the
  question is empty; Python's `input()` always reads a line. `input()`
  and `input("")` therefore put up the answer field by itself
  (`library.askPlain`), in both engines; the block without a question is
  written `ask("")` and asks nothing, as in Snap<em>!</em>.
* **A list as the question.** The block offers the items as a menu. Text
  → blocks cannot know what `input(options)` will hold, so `input()`
  does the same when it is handed a list.
* **One primitive for both engines.** Instead of teaching the Python
  side to drive the prompter, the library got `py_input(prompt)`; the
  *input* block of the library calls it and Python's `input()` runs the
  very same primitive in a Snap<em>!</em> process. What the two engines
  do cannot drift apart, because there is one of it.
* **The transcript is written when the answer is in**, as one line
  (`Who are you? Ada`), not the question first: the question is already
  announced by the answer field, and a second announcement by the log
  would have read it twice to a screen reader.
* **The keyboard comes back.** A question takes the keyboard to the
  stage (that is *ask*). Whoever was typing in the pane gets it back
  after the last answer of a row of questions.

### Checks

| Check | Result |
|---|---|
| `96-python-console` "a program that calls input() asks the way the ask block does" (bubble, named field, key receiver named, status line, log, focus returned, not in the prompt's history) | pass |
| `96-python-console` "the prompt goes on being Python while a program waits for an answer" | pass |
| `96-python-console` "Stop withdraws the question" | pass |
| `96-python-console` "input() at the prompt asks on the stage too, and gives the keyboard back" | pass |
| `96-python-console` "input() without a prompt still asks; a list offers its items; answer() has the answer" | pass |
| `96-python-console` "ask() is input() under the block's name; the stage asks in the answer box itself" | pass |
| `96-python-console` "the ask block run by Snap! is the same thing: named, and in the log" | pass |
| `96-python-console` "the pane and the answer field are accessible with a question showing" (axe on the pane and on the answer field; roles and names) | pass |
| `96-python-console` without stack switching: the browser's own dialog | pass |
| `93-python-generate` / `95-python-parse`: four new statement cases (ask ⇄ `input`, ask + set ⇄ `v = input(q)`, a set that does not follow directly, a list, no question) and two "Python as people write it" cases, both directions | pass |
| `95-python-parse` "print writes to the console; input asks on the stage, as the ask block it is" (run by Snap<em>!</em>) | pass |
| `97-python-turtle` "textinput and numinput ask on the stage, like input()" | pass |
| `89`, `91` (names of the console's parts) | pass |
| the whole suite (311 tests) | 288 passed, 22 skipped (the `fixme`s that were there before), 1 failed: `88-python-docs` found the generated table of blocks stale (*ask* is now written `input(…)`) |
| `npm run docs:reference`, then `88-python-docs` again (8 tests) | pass |
| the manual, built strictly | 8 pages, no warnings |

### Limits

* Without WebAssembly stack switching `input()` uses the browser's
  prompt dialog.
* `input(q)` with a `q` that is empty only at run time: asks in Python,
  does not in the block.
* *set [v] to (input ⟨q⟩)* built by hand comes back from the text as
  *ask* + *set*.
* What is typed between the question appearing and being noticed goes
  into the answer field (as with any *ask*).
* The accessible name of the answer field comes from the extension
  (`bridge.js`); plain `snap.html` without the extension does not name
  it. Proposed for `src/accessibility.js` in `EXTENSION-API.md`.
  (No longer so since main was merged in on 2026-12-31: the fork names
  the field of every *ask* in `src/stage-accessibility.js`, and the
  extension gives the same names — see the amendment of D16.)
* Not tried with a screen reader by a person; the names and roles are
  asserted, the speech is not.
