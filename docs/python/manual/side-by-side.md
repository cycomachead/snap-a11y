# Blocks and Python, side by side

Every **sprite** (and the stage) is a Python **module** named after it:
`Sprite.py`, `Stage.py`, `Turtle_2.py`. The module and the sprite's blocks
are two views of the same program.

## How the two sides correspond

| In Snap! | In Python |
|---|---|
| a script that starts with a hat block | a function with a decorator, e.g. `@when_flag_clicked` |
| a script without a hat block | statements at the top level of the module |
| a custom block "for this sprite only" | a `def` |
| a sprite-only variable | a module-level variable |
| a block such as `move (10) steps` | a function call such as `move(10)` |
| a ring | a `lambda` |
| `map`, `keep` | list comprehensions |

The functions for Snap!'s blocks come from the `snap` module, which is why
every sprite module starts with `from snap import *`. They are named after
the blocks: `move`, `turn_right`, `point_in_direction`, `say`, `pen_down`,
`set_pen_color(rgb(255, 0, 0))` and so on. The {doc}`reference` lists them
all.

Python's own vocabulary is translated where Snap! has a matching block:

```python
evens = [n for n in numbers if n % 2 == 0]      # keep items ( ) from
squares = [n * n for n in evens]                # map ( ) over
total = functools.reduce(lambda a, b: a + b, squares)   # combine
first = numbers[0]                              # item (1) of
name = input('What is your name? ')            # ask … and wait + answer
print(f'Hello, {name}!')                        # console log (join …)
```

Two differences between the languages are handled for you:

* **Counting from 0 or 1.** Python lists start at index 0, Snap! lists at
  item 1. `numbers[0]` becomes `item 1 of numbers`, and `item i of numbers`
  becomes `numbers[i - 1]`.
* **`for` loops.** Snap!'s `for i = 1 to 10` includes 10, Python's
  `range(1, 11)` stops before 11. The translation adds and removes the 1.

## When does the other side update?

With **Auto sync** on (the default):

* **Python → blocks:** a moment after you stop typing, *if the Python is
  valid*. While it has a syntax error, the blocks stay as they were and the
  error (Python's own message) is listed under the editor; activate it to
  jump to the line.
* **Blocks → Python:** right after you change a block. If you have typed
  Python that hasn't been turned into blocks yet, your text is kept and the
  status bar tells you; use **Blocks → Python** to replace it.

Turn **Auto sync** off to translate only when you press **Python → blocks**
or **Blocks → Python**.

:::{note}
Python comments are kept as long as you edit the Python. When you change
blocks, the Python is rewritten from the blocks, in a standard layout, and
comments outside *Python code* blocks are lost.
:::

## Python without blocks

Some Python has no block equivalent yet — classes, `try`/`except`, `with`,
`import`s of other modules, decorators other than the event decorators.
Such code is never dropped: it becomes a grey **python** block holding the
code exactly as you wrote it (comments included), and expressions become a
**python expression** reporter.

```{figure} images/opaque-python-and-repl.png
:alt: A class definition appears in the blocks as a grey block labelled python containing the class's source text. Below it, ask and wait, set name to answer, console log, and a map over keep script correspond to the Python lines on the left. The console shows the program's output and an interactive session.

A class kept as a *python* block; `input()`, `print()` and a list
comprehension as blocks.
```

When the blocks run in Snap!, a *python* block runs its code in the Python
runtime too (it uses the `py_exec` extension primitive).

Likewise, Snap! blocks that have no Python name yet appear in Python as
`block('selector', …)` or, for blocks with C-slots or rings,
`snap_xml('…')`. Leave them alone and they turn back into the same blocks.

## Events

| Hat block | Decorator |
|---|---|
| when green flag clicked | `@when_flag_clicked` |
| when *space* key pressed | `@when_key_pressed('space')` |
| when I receive *go* | `@when_i_receive('go')` |
| when I am *clicked* | `@when_i_am('clicked')` |
| when I start as a clone | `@when_i_start_as_clone` |

The function names (`on_green_flag`, `on_key_space`, …) are made up by
the translator, so don't rely on them.
