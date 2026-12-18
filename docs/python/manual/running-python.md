# Running Python

**Run** ({kbd}`F5` or {kbd}`Ctrl`+{kbd}`Enter`) runs the module in the editor
with **real Python** — CPython 3.14, compiled to WebAssembly
([Pyodide](https://pyodide.org)), running in your browser. Nothing is
sent to a server. The first start downloads about 10 MB; after that it
comes from the browser's cache.

Because it is real Python, almost all of the standard library works:
`math`, `random`, `statistics`, `fractions`, `collections`, `itertools`,
`dataclasses`, `json`, `re`, `datetime`, … Modules that need an operating
system (subprocesses, sockets, Tk) do not.

## The console

Output from `print()` appears in the console at the bottom. Errors appear
exactly the way Python prints them — a traceback naming your file and line:

```{figure} images/traceback.png
:alt: The console shows a Python traceback: File "Sprite.py", line 6, in module, then line 4 in f, and IndexError: list index out of range.

A real Python traceback.
```

## Input

`input()` waits for you to type in the console: the input field's prompt
changes to `?`, it is labelled with the question and focus moves to it.
Press {kbd}`Enter` to answer. Snap!'s `ask` works the same way.

## The interactive shell

When nothing is running, the input field at the bottom is a Python shell
(`>>>`). It continues where your last program stopped, so you can inspect
its variables or call its functions:

```text
>>> squares
[1, 9, 25]
>>> statistics.mean(squares)
11.666666666666666
```

Statements that need more lines (`for`, `def`, …) switch the prompt to
`...`; an empty line runs them. {kbd}`Up` and {kbd}`Down` bring back earlier
lines.

## Events and Stop

Python runs one thing at a time. First your module runs from top to bottom,
then the `@when_flag_clicked` functions. If the program has other event
handlers (keys, messages, clicks, turtle `onkey`/`ontimer`), it keeps
**listening**: pressing keys on the stage, clicking the sprite, or a Snap!
`broadcast` calls them. `broadcast('go')` in Python also starts Snap!
scripts that say `when I receive go`.

**Stop** ({kbd}`Shift`+{kbd}`F5` or {kbd}`Ctrl`+{kbd}`.`) ends the program. A
running loop stops with a `KeyboardInterrupt`, just like pressing
{kbd}`Ctrl`+{kbd}`C` in a terminal.

:::{note} Blocks and Python run separately
The green flag runs the *blocks* in Snap!; **Run** runs the *Python*.
They behave like their own languages: Snap! runs scripts in parallel, Python
runs one thing after another. They share the stage, the sprite and
messages.
:::

## For hosting: cross-origin isolation

`input()`, sensing functions (`mouse_x()`, `is_key_pressed()`, …) and the
gentle `KeyboardInterrupt` Stop need the page to be *cross-origin isolated*.
Serve `python.html` and `python/` with

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

Without them, Stop restarts Python instead, and `input()` explains what is
missing. `tests/serve.py` shows how.
