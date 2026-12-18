# Bidirectional Editing: Blocks, Lambdas, Comprehensions, and OOP

The Snap*!* ↔ Python 3 transpiler (`SnapPythonTranspiler`) translates directly between Snap*!* script/block XML and a real Python 3 Abstract Syntax Tree (AST). Rather than restricting learners to a toy subset, it maps shared concepts natively in both directions while preserving advanced Python constructs such as classes and custom decorators through dedicated Snap*!* blocks.

## Events, Control Flow, and Sprite Commands

Snap*!* hat blocks map cleanly to readable `@snap.*` event decorators on top-level Python functions:

| Snap*!* Block | Python 3 Syntax |
| :--- | :--- |
| `when green flag clicked` | `@snap.when_flag_clicked` |
| `when [space] key pressed` | `@snap.when_key_pressed("space")` |
| `when I am [clicked]` | `@snap.when_clicked` |
| `when I receive [go]` | `@snap.when_message("go")` |
| `when I start as a clone` | `@snap.when_cloned` |
| `when (timer > 10)` | `@snap.when_condition(lambda: snap.timer() > 10)` |
| `broadcast [go]` / `broadcast [go] and wait` | `snap.broadcast("go")` / `snap.broadcast_wait("go")` |

Standard commands and control structures round-trip idempotently:

- **Control**: `if` / `elif` / `else`, `for i in range(n):`, `for item in items:`, `while cond:`, `time.sleep(secs)` ↔ `wait (secs) secs`, `return val` ↔ `report (val)`.
- **Motion & Pen (`turtle`)**: `turtle.forward(d)`, `turtle.backward(d)`, `turtle.right(deg)`, `turtle.left(deg)`, `turtle.goto(x, y)`, `turtle.setheading(h)`, `turtle.pendown()`, `turtle.penup()`, `turtle.pensize(w)`, `turtle.pencolor("#rrggbb")`, `turtle.clear()`, `turtle.stamp()`.
- **Looks, Sound & Sensing (`snap`)**: `snap.say(msg)`, `snap.say_for(msg, secs)`, `snap.think(msg)`, `snap.show()`, `snap.hide()`, `snap.set_size(pct)`, `snap.play_note(note, beats)`, `snap.ask(prompt)` + `snap.answer()`, `snap.key_pressed("space")`, `snap.mouse_x()`, `snap.mouse_y()`.

```{important}
**Automatic 0-Based ↔ 1-Based List Index Translation**: Python uses 0-based indexing (`items[0]`, `items[i]`), whereas Snap*!* lists are 1-based (`item (1) of (items)`, `item (i + 1) of (items)`). The bidirectional transpiler automatically converts constant and symbolic indices (`0` ↔ `1`, `i` ↔ `i + 1`, `items[-1]` ↔ `item (last) of (items)`) so both representations behave idiomatically!
```

## First-Class Functions (`lambda`) and List Comprehensions

Snap*!* is famous for first-class functions (gray rings) and higher-order list reporters (`map`, `keep`, `combine`). Python's `lambda` expressions and list comprehensions map directly to these first-class Snap*!* primitives:

```python
# Python 3
nums = [1, 2, 3, 4]
evens = [x for x in nums if (x % 2) == 0]
doubled = [x * 2 for x in evens]
combine_fn = lambda a, b: a + b
total = combine_fn(doubled[0], doubled[1])
```

- `[expr for x in items]` ↔ Snap*!* `map ((expr) input names: (x)) over (items)`
- `[x for x in items if pred]` ↔ Snap*!* `keep items ((pred) input names: (x)) from (items)`
- `[expr for x in items if pred]` ↔ Composed `map` over `keep` (and simplifies back to a single Python `[expr for x in items if pred]` comprehension when converted from blocks to Python!)
- `lambda a, b: a + b` ↔ Snap*!* reporter `RingMorph` with formal parameters `a`, `b`, invoked via Snap*!*'s `call (ring) with inputs (...)`.

## Custom Functions (`def`), Classes (`class`), and `@decorators`

Top-level `def name(arg1, arg2):` functions automatically generate or update **Snap*!* custom blocks** (`CustomBlockDefinition`), distinguishing command blocks from reporter blocks based on whether the body contains a `return` value.

What about full Python **Object-Oriented Programming (`class`)**, **custom `@decorators`**, `*args`/`**kwargs`, or `try` / `except`? Rather than rejecting advanced Python or losing code on a block edit, Snap*!* provides the **Python Helper Library** (`libraries/python_module.xml`), automatically loaded on demand:

- **`python class [Name] ( [Bases] ) [Body]`**: Preserves complete Python class definitions (`__init__`, methods, inheritance, properties) as a structured Snap*!* block that executes in Pyodide and round-trips cleanly back to Python `class Name(Bases): ...`.
- **`python decorated [@decorator] [def ...]`**: Preserves custom Python function or class decorators (beyond Snap*!*'s built-in `@snap.when_*` event hats) without losing decorator arguments or stacked decorators.
- **`python import [...]`**, **`python exec [...]`**, and **`python eval (...)`**: Structured escape-hatch blocks for arbitrary Python imports, context managers, and expressions.

```{figure} images/python-oop-decorators.png
:name: fig-python-oop-decorators
:alt: Side-by-Side view showing a Python custom decorator @log_action and class PolygonArtist synced to Snap! custom and python class/decorated blocks on the left, a cyan five-pointed turtle star on the Snap! Stage, and Pyodide trace output plus interactive REPL tuple inspection on the right.
:width: 100%

**OOP Classes and Custom Decorators**: `class PolygonArtist` and `@log_action` materialize as structured `python class` and `python decorated` blocks in Snap*!*, round-trip losslessly back to Python, and run directly on the Snap*!* Stage via Pyodide.
```
