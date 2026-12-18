# Blocks and Python: how they correspond

Each sprite has one Python file. The translation between a sprite's
scripts and that file follows the rules on this page. The functions for
individual blocks (`forward`, `say`, …) are listed in
[](snap-functions.md).

## Scripts

| Snap<em>!</em> | Python |
|---|---|
| a script under a hat block | a function with a decorator: `@when_flag_clicked`, `@when_key_pressed("space")`, `@when_i_receive("go")`, `@when_clicked`, … |
| a script without a hat | statements at the top level of the file |
| a custom block definition | `def name(parameters):` |
| a block comment | `# comment` on the line(s) above the statement |
| a comment lying around | `# comment` at the end of the file |

```python
from snap import *

score = 0


def draw_square(size):          # custom block "draw square (size)"
    for _ in range(4):
        forward(size)
        right(90)


@when_flag_clicked              # when green flag clicked
def start():
    global score
    score = 0
    draw_square(50)


@when_key_pressed("space")      # when space key pressed
def jump():
    change_y(20)
```

Scripts appear in the file in the order they have in the scripting area,
top to bottom. The names of event functions are yours; when the file is
regenerated from blocks they are named after the event (`on_flag_clicked`,
`on_space_pressed`).

## Control

| Snap<em>!</em> | Python |
|---|---|
| repeat (10) | `for _ in range(10):` |
| forever | `while True:` |
| repeat until <c> | `while not c:` |
| for (i) = (1) to (10) | `for i in range(1, 11):` |
| for each (item) in (list) | `for item in items:` |
| if / if else / else if | `if` / `else` / `elif` |
| if <c> then (a) else (b) (reporter) | `a if c else b` |
| wait (1) secs | `wait(1)` |
| wait until <c> | `wait_until(lambda: c)` |
| report (x) | `return x` |
| stop [this script] / [this block] | `return` |
| warp | `with warp():` |
| broadcast (m) / and wait | `broadcast(m)` / `broadcast_and_wait(m)` |
| run (ring) with inputs / call | `f(a, b)` |
| launch (ring) | `launch(f, a, b)` |

## Operators

| Snap<em>!</em> | Python |
|---|---|
| `+` `−` `×` `/` `^` `mod` | `+` `-` `*` `/` `**` `%` |
| floor of (a / b) | `a // b` |
| `=` `≠` `<` `≤` `>` `≥` (any number of inputs) | `==` `!=` `<` `<=` `>` `>=`, chained: `1 < x < 10` |
| and, or, not | `and`, `or`, `not` |
| true / false | `True` / `False` |
| round, abs, min, max | `round(x)`, `abs(x)`, `min(a, b)`, `max(a, b)` |
| sqrt / floor / ceiling / ln / log / lg / e^ of | `math.sqrt(x)`, `math.floor(x)`, `math.ceil(x)`, `math.log(x)`, `math.log10(x)`, `math.log2(x)`, `math.exp(x)` |
| sin / cos / tan of (degrees) | `math.sin(math.radians(x))` … |
| asin / acos / atan of | `math.degrees(math.asin(x))` … |
| pick random (1) to (10) | `random.randint(1, 10)` |
| join | `join(a, b, …)`; f-strings and `"a" + str(b)` are read as join |
| letter (1) of (text) | `text[0]` on a string |
| length of text | `len("text")`, `len(str(x))` |
| split (text) by (sep) | `text.split(sep)` |
| unicode of / unicode as letter | `ord(c)` / `chr(n)` |
| is (x) a [number]? | `isinstance(x, (int, float))`, also `str`, `bool`, `list` |

Snap<em>!</em> slots hold text; text that is exactly a number (`42`,
`-1.5`) is written as a number in Python, anything else is quoted
(`"007"`). An empty slot is `None`.

## Variables

| Snap<em>!</em> | Python |
|---|---|
| set [x] to (v) | `x = v` |
| change [x] by (n) | `x += n` (`x -= n`) |
| script variables | local variables of the function (nothing to write) |
| a global or sprite variable | a module-level name; functions that assign it say `global x` |

`name = constant` lines at the top of the file declare variables: the
Snap<em>!</em> variable is created if it does not exist, and takes the
value when you change the constant in the text. Variable names that
Python cannot spell are adapted (`high score` ⇄ `high_score`).

## Lists

Snap<em>!</em> counts from 1, Python from 0; the translator adjusts
indices and folds constants, so *item (1) of* is `[0]` and *item (i) of*
is `[i - 1]`.

| Snap<em>!</em> | Python |
|---|---|
| list (a) (b) | `[a, b]` |
| item (1) of / item (last) of / item (random) of | `xs[0]` / `xs[-1]` / `random.choice(xs)` |
| all but first of | `xs[1:]` |
| (x) in front of (xs) | `[x, *xs]` |
| append (xs) (ys) | `[*xs, *ys]` |
| length of / is empty? | `len(xs)` / `len(xs) == 0` |
| (xs) contains (x) | `x in xs` |
| index of (x) in (xs) | `xs.index(x) + 1` |
| numbers from (1) to (10) | `list(range(1, 11))` |
| add / insert / replace / delete | `xs.append(x)` / `xs.insert(i, x)` / `xs[i] = x` / `del xs[i]`, `xs.pop()`, `xs.clear()` |
| sorted / reverse | `sorted(xs)` / `xs[::-1]` |

## Rings, lambdas and comprehensions

A reporter ring is a `lambda`. The higher-order list blocks are list
comprehensions:

| Snap<em>!</em> | Python |
|---|---|
| map ((x) × 2) over (xs) | `[x * 2 for x in xs]` |
| keep items ((x) > 2) from (xs) | `[x for x in xs if x > 2]` |
| map over keep | `[x * x for x in xs if x > 2]` |
| find first item ((x) > 2) in (xs) | `next((x for x in xs if x > 2), "")` |
| combine (xs) using ((a) + (b)) | `reduce(lambda a, b: a + b, xs)` |
| a ring with parameters | `lambda a, b: a + b` |
| a ring with empty slots | the empty slots become the parameter: `lambda value: value * 2` |
| a ring holding a script | a nested `def`; from Python, a nested `def` is a ring stored in a script variable |

```python
@when_flag_clicked
def start():
    squares = [n * n for n in range(1, 11)]
    evens = [n for n in squares if n % 2 == 0]
    total = reduce(lambda a, b: a + b, evens)

    def side(length):            # a command ring in a variable
        forward(length)
        right(90)

    for _ in range(4):
        side(total / 10)
```

## Python that has no blocks

Classes, `try` / `except`, dictionaries, tuples, `import`, keyword
arguments, `break` and everything else Snap<em>!</em> has no block for
are **kept as Python**. The smallest piece of the program that can stand
on its own is put, word for word, into a *Python* block (a statement) or a
*Python value* block (an expression).

:::{figure} images/python-blocks.png
:alt: A Snap! script in which a grey "Python" block holds three lines of Python code between ordinary blocks, and a "Python value" reporter sits inside a "say" block.

A dictionary and a loop over it have no blocks, so they stay Python
inside one *Python* block; `data["a"]` is a *Python value*.
:::

These blocks are not decoration: when the green flag runs the script,
they run in the same Python interpreter as the **Run** button uses. The
Snap<em>!</em> variables visible at that point (script variables, sprite
and global variables) are available to the code, and numbers, text,
Booleans and lists it assigns to them are passed back.

Neighbouring statements share a block, and a loop or `if` whose body would
be nothing but Python becomes Python as a whole. A function that cannot be
cut into pieces — one that uses `try` around a `return`, say — is kept as
one block containing the whole `def`.

## Blocks that have no Python name

Blocks outside the table — library and extension blocks, rarely used
primitives — are written as a call by selector, so they survive the round
trip and can be used from Python:

```python
block("doSwitchToScene", "next", [])
size = block("reportAspect", "hue", "mouse-pointer")
```

A list as an argument fills a variadic slot.

## What "the same program" means

The translation preserves structure, not every keystroke:

* Formatting and names you typed are **kept** as long as you only edit the
  text. When you edit the *blocks*, the file is regenerated in a canonical
  layout (comments attached to blocks survive; trailing comments move
  above their line).
* Some Python is normalised when it comes back from blocks: `x *= 2`
  returns as `x = x * 2`, f-strings as `join(…)`, colour names as hex.
* Snap<em>!</em> and Python are different languages. `+` adds numbers in
  Snap<em>!</em>; in Python it also joins lists and text. Division by
  zero, integer versus float, and text-that-is-a-number behave as each
  language defines them. See [](limitations.md).
