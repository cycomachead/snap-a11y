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

The line at the bottom of the pane is a Python prompt.

:::{figure} images/console.png
:alt: The console of the code pane. After the prompt someone typed 2 + 2 and got 4, called a function of the program, and answered a question the program asked with input.
:label: fig-console

The console: values, functions of the program, questions.
:::

* **Enter** runs what you typed; the value of an expression is shown.
* A statement that is not finished — `for i in range(3):` — continues on
  the next line; an empty line ends it. **Shift+Enter** adds a line
  yourself.
* **Up** and **Down** bring back earlier input; **Ctrl+L** clears the log.
* It runs in the program's namespace: after **Run**, the program's
  variables and functions are there. Before any run, the project's global
  variables are.
* It acts on the sprite whose tab is showing: `move(10)` moves that one.

A program that calls `input()` asks in the same place: the question
appears in the log, the prompt turns into `?`, and what you enter is the
answer.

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
still work: their code is run by Python, sees the script's variables and
can set them.

## The snap module

The functions for the blocks — `move`, `say`, `broadcast`, `pick_random`
and some 250 more — are in the module `snap`. The documents of a project
can use them without importing anything; a file of the project says
`from snap import *` ([](files.md)).

A few things of the module have no block:

`my`
: The sprite's own variables: `my.lives = 3`.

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
