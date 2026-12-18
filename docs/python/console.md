# Running Python: output, errors and the console

## Run and Stop

**Run** ({kbd}`Ctrl`+{kbd}`Enter`, {kbd}`⌘`+{kbd}`Enter` on macOS) runs
the file that is open in the editor.

* For a plain file: that file is the program. The other files of the
  project can be imported from it (`import helpers`).
* For a sprite's linked file: the files of the *other* sprites are loaded
  too, so that all event functions take part — the equivalent of the green
  flag.

**Stop** ({kbd}`Ctrl`+{kbd}`.`) ends Python and all Snap<em>!</em>
scripts. A program that is waiting — for input, a timer, a key — stops
immediately. One that is busy computing cannot be interrupted from
outside; Python is then restarted, which takes a couple of seconds, and
the console says *Python was restarted.*

The status line next to the buttons, which screen readers announce,
always says what is going on: *Running…*, *Running — waiting for events.
Stop to end.*, *Finished main.py*, *ZeroDivisionError on line 2: division
by zero*.

## Output

`print()` output appears in the console as it is produced. Text written
to `sys.stderr` and error messages are shown in a second colour.

The console keeps the last 2000 lines. A program that prints without end
is slowed down to what the page can show, rather than freezing it.

## Errors are Python's own

Python here is CPython, so messages are exactly what `python3` prints:

```text
Traceback (most recent call last):
  File "main.py", line 4, in <module>
    print(average([]))
          ~~~~~~~^^^^
  File "main.py", line 2, in average
    return sum(values) / len(values)
           ~~~~~~~~~~~~^~~~~~~~~~~~~
ZeroDivisionError: division by zero
```

:::{figure} images/error.png
:alt: The editor with line 2 underlined in red, and the console below showing a Python traceback in which each "File main.py, line n" is a link.

The offending line is marked in the editor. Each *File "…", line n* in the
traceback is a button that takes you there.
:::

Syntax errors are reported the same way, with line and column, before
anything runs.

## `input()`

`input("Your name? ")` shows its prompt at the console's input line, moves
the keyboard focus there and waits. The status line says *The program is
waiting for input*.

## The interactive prompt

The line at the bottom of the console is a Python prompt, like the shell
of IDLE:

```text
>>> 6 * 7
42
>>> def double(n):
...     return n * 2
...
>>> double(21)
42
```

* It shares its variables with the program that ran last, so after a run
  you can inspect what the program left behind.
* A statement that needs more lines continues at `...` until you enter an
  empty line. {kbd}`Shift`+{kbd}`Enter` inserts a line break without
  running.
* {kbd}`↑` and {kbd}`↓` recall earlier input.
* `from snap import *` works here too: `forward(50)` moves the current
  sprite.

## The standard library and packages

The whole standard library is there (`math`, `random`, `json`, `re`,
`datetime`, `collections`, `itertools`, `dataclasses`, `unittest`, …),
running in the browser; nothing is sent to a server.

Files a program creates with `open()` live in memory, next to the
project's own files, until the page is reloaded.

Packages that Pyodide distributes — `numpy`, `pandas`, `matplotlib` and
[many more](https://pyodide.org/en/stable/usage/packages-in-pyodide.html) —
are downloaded the first time a program imports them. (This needs the
network, and a self-hosted copy of Pyodide must include the packages.)

Not available, because browsers do not allow it: threads and
subprocesses, raw sockets, and `tkinter`.

## Timing: Python that moves sprites

A Snap<em>!</em> script redraws the stage once per trip around a loop,
which is why `forever [move 2 steps]` is an animation and not a jump. The
same rule applies to Python in this page: a loop iteration that changed
the stage waits for the next frame.

```python
from snap import *

for _ in range(180):     # takes 3 seconds, like the blocks would
    forward(2)
    right(2)

with warp():             # like the warp block: draw it all at once
    for _ in range(180):
        forward(2)
        right(2)
```

Loops that do not touch the stage are not slowed down, and `turtle`
programs are paced by `speed()` instead.

Event functions run interleaved, like Snap<em>!</em> scripts: while one
waits (for the next frame, `wait()`, a timed block), the others continue.
