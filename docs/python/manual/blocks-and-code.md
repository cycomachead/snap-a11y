---
title: Blocks and code
---

Every document of the pane is the Python for one sprite (or the stage, or
the whole project). This page says what turns into what.

## Scripts are functions

A script is a function, and its hat block is a decorator:

| Blocks | Python |
| --- | --- |
| *when ⚑ clicked* … | `@when_flag_clicked`<br>`def on_flag():` |
| *when [space] key pressed* … | `@when_key_pressed("space")`<br>`def on_key_space():` |
| *when I am [clicked]* … | `@when_i_am("clicked")`<br>`def on_clicked():` |
| *when I receive [go]* … | `@when_i_receive("go")`<br>`def on_receive_go():` |
| *when ⟨x position > 100⟩* … | `@when(lambda: x_position() > 100)`<br>`def on_condition():` |
| a script without a hat | `@script`<br>`def script_1():` |

The name of the function is yours to choose; it is kept.

**Statements at the top level** of a sprite's document — code that is not
inside any function — are what the program does when it starts. In blocks
they are one *when ⚑ clicked* script.

## Custom blocks are `def`

A function without a decorator is a custom block: in a sprite's document a
block *for this sprite only*, in the *Global* document a block *for all
sprites*.

```python
def draw_polygon(sides: float, size: float):
    for _ in range(sides):
        move(size)
        turn_right(360 / sides)

def double(n):
    return n * 2

def is_big(n) -> bool:
    return n > 100
```

`draw_polygon` is a command block *draw polygon ( ) ( )*, `double` a
reporter (it returns a value), `is_big` a predicate. The type hints
`float`, `str`, `bool` and `list` choose the shape of the input slots.
Change the body, the parameters or their names and the block stays the
same block — every script that uses it follows.

## Control, operators, lists

| Blocks | Python |
| --- | --- |
| *repeat (10)* | `for _ in range(10):` |
| *for (i) = (1) to (10)* | `for i in range(1, 11):` |
| *for each (item) in (list)* | `for item in names:` |
| *forever* | `while True:` |
| *repeat until ⟨c⟩* | `while not c:` |
| *if* / *if else*, also with several branches | `if` / `elif` / `else` |
| *wait until ⟨c⟩* | `wait_until(lambda: c)` |
| *warp* | `with warp():` |
| *report (x)* | `return x` |
| *script variables (a)* | just assign: `a = 1` |
| *set [score] to (0)*, *change [score] by (1)* | `score = 0`, `score += 1` |
| *( ) + ( )*, *( ) < ( )*, *⟨ ⟩ and ⟨ ⟩*, *not ⟨ ⟩* | `a + b`, `a < b`, `a and b`, `not a` |
| *if ⟨c⟩ then (a) else (b)* | `a if c else b` |
| *join (hello ) (name)* | `f"hello {name}"` |
| *list (1) (2) (3)* | `[1, 2, 3]` |
| *item (1) of (names)*, *item (last) of (names)* | `names[0]`, `names[-1]` |
| *all but first of (names)* | `names[1:]` |
| *length of (names)* | `len(names)` |
| *(names) contains (x)* | `x in names` |
| *add (x) to (names)* | `names.append(x)` |
| *delete (1) of (names)* | `del names[0]` |
| *replace item (1) of (names) with (x)* | `names[0] = x` |
| *map (( ) × 2) over (numbers)* | `[n * 2 for n in numbers]` |
| *keep items ⟨( ) > 3⟩ from (numbers)* | `[n for n in numbers if n > 3]` |
| a ring | `lambda x: x + 1` — or, with several blocks in it, a `def` inside the function |

Lists count from 1 in Snap<em>!</em> and from 0 in Python: the
translation shifts the index, so `names[0]` is *item 1 of names*.

Every other block is a function named after it — `move(10)`,
`say("Hello!", 2)`, `go_to("mouse-pointer")`. [](reference.md) lists them
all.

## Variables

Assigning makes the variable, as in Python:

* at the top level of a document, or in a function after `global score`:
  a **global variable** of the project;
* inside a function: a **script variable**;
* `my.lives = 3`: a variable **of this sprite only**.

Snap<em>!</em> names may contain anything; in Python *my score* is
`my_score`.

## Python that has no blocks

Classes, `import`, `try`, dictionaries, methods of Python objects, most of
the standard library: Python has a great deal that Snap<em>!</em> has no
block for. Such code is not lost and not changed — it is kept, word for
word, in the blocks of the *Python* palette:

| Block | Holds |
| --- | --- |
| *python ⟨code⟩* | statements: `import math`, a whole `class`, a `try` |
| *python value ⟨code⟩* | an expression: `{"a": 1}`, `math.pi`, `sorted(names)` |
| *print ( )* | `print(…)` |
| *input ( )* | `input(…)` |

:::{figure} images/python-blocks.png
:alt: A script made from typed Python. Lines that have blocks are ordinary Snap! blocks; an import statement and a class definition sit in gray-blue blocks labelled python.
:label: fig-python-blocks

What has a block is a block; the rest is Python inside a block.
:::

Code is kept in the largest piece that keeps its meaning: one expression
if only that has no block, a whole loop if it contains `break`, a whole
function if it uses `yield`. The blocks can be run by Snap<em>!</em> like
any others: the code in them is handed to Python, and it sees the
variables of the script it sits in.

## The text stays yours

What you type is not tidied up behind your back. As long as the blocks of
a function are not changed, its text is kept exactly as you wrote it — the
function's name, the spacing, the comments, its place in the file, the
empty lines above it. When a block *is* changed, only that function is
written anew.

Comments belong to blocks: a comment above a statement (or after it, on
the same line) is that block's comment; a comment that stands by itself
is a note in the scripting area.

While the text is not valid Python, the blocks keep their last valid
state; the status line and a mark in the text say what Python objects to.

## Where blocks have to choose

Python decides many things when the program runs; blocks are decided
beforehand. Three cases are worth knowing:

* `a + b` is the *+* block, which adds numbers (and, in Snap<em>!</em>,
  the items of two lists). With a text on either side — `"Hello " + name`
  — it is *join*.
* `len(x)` is *length of list*, unless `x` is plainly a text;
  `len(str(x))` is always *length of text*.
* `x[i]` is *item i + 1 of x*. A name that holds a dictionary — or
  anything else only Python knows — is left alone: what is done with it
  stays Python.

Run with **Run**, the text is executed by Python as it stands, so these
choices only matter when the blocks are run by Snap<em>!</em>
([](running.md)).
