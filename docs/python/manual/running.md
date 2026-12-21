---
title: Running, the console, errors
short_title: Running
---

## Run and Stop

**Run** (Ctrl+Enter in the editor) runs the project's Python: first the
*Global* document, then the stage's, then each sprite's — all in one
namespace, so a function defined for one sprite can be called from
another. Then the functions decorated with `@when_flag_clicked` start, and
the program keeps listening for keys, clicks and messages until **Stop**
(Ctrl+.) or Snap<em>!</em>'s stop sign ends it.

Python here is CPython 3, compiled to WebAssembly (Pyodide), running in
the page. The standard library is there — `math`, `random`, `json`,
`itertools`, `dataclasses`, `re`, `datetime` … — and no server is
involved.

Scripts run side by side the way Snap<em>!</em>'s do. A loop that moves a
sprite runs **one round per frame**, so you see the animation; a loop that
only computes runs at full speed. `wait(1)` pauses one script and lets the
others go on. `with warp():` runs a block of code without pauses, like
Snap<em>!</em>'s *warp*.

## The console

The line at the bottom of the pane is Python's prompt — `>>>`, the
*interactive mode* you get when you start `python` in a terminal. It is
that and nothing else: a program that asks its user something does so on
the stage ([](#asking-input)).

:::{figure} images/console.png
:alt: The console of the code pane, titled Console, interactive Python. After the prompt someone typed 2 + 2 and got 4 and called a function of the program. A line above shows a question the program asked on the stage together with its answer.
:label: fig-console

The console: values, functions of the program — and, in the log, what the
program asked on the stage.
:::

* **Enter** runs what you typed; the value of an expression is shown.
* A statement that is not finished — `for i in range(3):` — continues on
  the next line; an empty line ends it. **Shift+Enter** adds a line
  yourself.
* **Up** and **Down** bring back earlier input; **Ctrl+L** clears the log.
* It runs in the program's namespace: after **Run**, the program's
  variables and functions are there. Before any run, what the *Global*
  document imports and defines in Python is.
* Snap<em>!</em>'s variables are not Python's
  ([](#two-sets-of-variables)): `snap_variables["score"]` reads one from
  the prompt.
* It acts on the sprite whose tab is showing: `move(10)` moves that one.

(asking-input)=
## Asking: `input()` is the *ask* block

`input("What is your name?")` and the block *ask (What is your name?) and
wait* are one and the same. The sprite asks in a speech bubble, the
answer is typed into the field at the bottom of the stage, and `input()`
returns it. It does not matter who runs the program — Python or
Snap<em>!</em> — and it does not matter whether the line is in a program
or typed at the prompt.

```python
name = input("What is your name?")     # ask, then: set name to (answer)
input("Ready?")                        # ask ... and wait
if answer() == "yes":                  # the block (answer)
    say(f"Go, {name}!")
```

:::{figure} images/input.png
:alt: The stage while a Python program waits at input. The sprite says the question in a speech bubble and an answer field with a check mark button is open at the bottom of the stage. Beside it the code pane's status line reads Waiting for an answer on the stage, and the console still shows the Python prompt.
:label: fig-input

`input()` asks on the stage; the console's prompt stays Python's.
:::

* While the program waits, the status line says *Waiting for an answer on
  the stage*. The console's prompt is still Python's: what you type there
  is run, it is not taken for the answer.
* When the answer is in, question and answer are written to the console's
  log — `What is your name? Ada` — so the log reads like a terminal.
* `input()` without a prompt asks all the same: the answer field appears
  by itself.
* As with the block, a list offers choices: `input(["red", "green"])`.
* If you were typing in the editor or at the prompt when the question
  came, the keyboard returns there after you answered.

## Errors

Error messages are Python's own.

:::{figure} images/error.png
:alt: The code pane after an error. The console shows a Python traceback ending in ZeroDivisionError: division by zero, the status line repeats the last line, and the line of the error is marked in the editor.
:label: fig-error

A traceback in the console, the line marked in the text.
:::

* While you type, a **syntax error** is shown in the status line and
  marked in the text. The blocks wait.
* When the program stops with an **exception**, the traceback is printed
  in the console, the line is marked in the document it happened in (that
  tab is brought to the front), and the message is announced to screen
  readers.
* A mistake in the use of a block is an exception as well:
  `move(1, 2)` raises `TypeError: move() takes 1 argument but 2 were
  given`.

## Two engines, one at a time

A project can be run by Snap<em>!</em> — the blocks — or by Python — the
text. They do the same thing; Python is the one that knows all of Python.

| | *Blocks and code* | *Code only* |
| --- | --- | --- |
| **Run** in the pane | Python | Python |
| the green flag | the blocks | Python |
| clicking a script | that script, by Snap<em>!</em> | — |
| the stop sign, **Stop** | stops whatever runs | stops whatever runs |

While a Python program is running, Snap<em>!</em>'s own hat blocks keep
quiet, so a key press is not handled twice. Starting one engine ends the
other.

When the blocks are run by Snap<em>!</em>, the *python* blocks in them
still work: their code is run by Python, with the values the block hands
to it ([](#what-a-python-block-is-handed)).

(two-sets-of-variables)=
## Two sets of variables

Snap<em>!</em> and Python each have their own variables. `score = 0` and
*set [score] to (0)* are the same line of the same program — but when
Python runs it, `score` is a Python variable, and when Snap<em>!</em>
runs it, *score* is a Snap<em>!</em> variable. Nothing copies one to the
other:

* After **Run**, Snap<em>!</em>'s variables — and their watchers on the
  stage — are what they were before.
* After the green flag ran the blocks, Python's variables are what they
  were before.

| | Python's | Snap<em>!</em>'s |
| --- | --- | --- |
| project-wide | the names of the program (`score`) | global variables |
| per sprite | `my.lives` | sprite variables |
| per script | the locals of a function | script variables |
| shown on the stage by | `show_variable("score")` | the variable's checkbox, *show variable* |

A value crosses only where the program says so:

`snap_variables`
: From Python, Snap<em>!</em>'s variables as the current sprite sees
  them: `snap_variables["high score"]` reads one,
  `snap_variables["high score"] = 12` sets it (a new name makes a global
  variable), `"lives" in snap_variables` asks. Lists are copied.

*python ⟨code⟩ with ⟨name⟩ = ⟨value⟩*
: From blocks, a value is handed to Python code under a name; *python
  value ⟨name⟩* reads a Python variable. When text becomes blocks this is
  written for you ([](#what-a-python-block-is-handed)).

`show_variable("score")` in a Python program puts a watcher for the
*Python* variable on the stage. It follows the variable while the program
runs, is not saved with the project, and is gone at the next run.

## The snap module

The functions for the blocks — `move`, `say`, `broadcast`, `pick_random`
and some 250 more — are in the module `snap`. The documents of a project
can use them without importing anything; a file of the project says
`from snap import *` ([](files.md)).

A few things of the module have no block:

`my`
: What Python keeps for this sprite: `my.lives = 3`. A clone starts with
  a copy.

`snap_variables`
: Snap<em>!</em>'s variables, by name ([](#two-sets-of-variables)).

`python(code, name=value, …)`, `python_value(code, name=value, …)`
: Run Python code that is handed values by name — the text form of a
  *python* block with inputs.

`Sprite("name")`
: Another sprite as an object: `Sprite("Ball").move(10)`.

`wait(seconds)`, `wait_until(lambda: …)`
: Pause this script.

`warp()`
: `with warp():` — no pauses inside.

`rgb(r, g, b)`
: A colour, for `set_pen_color`.

`SnapError`
: The exception a block raises when it cannot do what it is asked.
