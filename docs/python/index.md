# Use Snap! and Python side by side

Open the Python page to turn a program into editable Snap! blocks, experiment with the blocks and run the resulting Python in your browser. The regular Snap! page stays unchanged.

## Start the prototype

From the repository root, with Node.js, npm and Python 3 installed, run these commands.

```sh
npm ci --prefix python
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local Python workspace](http://127.0.0.1:8000/python/) and wait for **Ready**. The static server delivers files, including the pinned Pyodide runtime. Python runs in a browser worker. The embedded Snap! page still makes its normal network requests. Only run trusted code. Python can use browser APIs and make network requests.

## Change the sample square

1. Choose **Run**. The console shows the squares of zero through five. The turtle draws four teal lines.
2. Enter `double(squares[-1])` at the **>>>** prompt and press Enter. The result is `50`.
3. Choose **Python → blocks**. Find the repeat block on the selected sprite. Change its count to **3** and the turn angle to **120**.
4. Choose **Blocks → Python**. Check that you are replacing the intended file before accepting. Run the edited program to draw a triangle.

![Snap! scripts beside the Python sample. The list comprehension and lambda have editable inputs. The console shows 50 and the turtle draws a teal square.](split.png)

Transfers are explicit. Typing unfinished code leaves the other pane alone. A transfer replaces the selected sprite's scripts and comments or the current editor buffer after confirmation if occupied. Save important work first. An invalid program or unsupported selector produces a console diagnostic. Blank lines, quote style, parentheses and layout can change.

## Work with the keyboard

Follow **Skip to Python source** at the start of the page. The labelled native text area supports browser selection, undo and assistive technology. Use spaces to indent. Tab and Shift+Tab move between controls. Ctrl+Enter or Command+Enter runs the current file. **Python only** hides the Snap! pane and transfer buttons. On narrow screens Python appears above Snap!.

The console is a focusable live log. Review Python tracebacks there, including the file and line number. The turtle image has a text summary of the segment count and endpoint. Use the prompt to inspect values after a run. For a compound statement, enter one line at a time with indentation and submit a blank line to finish. **Clear** clears the log. **Stop & reset** replaces the interpreter, keeping the editor buffers.

![Python-only workspace with file selector, Run and reset controls, source editor, interactive console and turtle output.](editor.png)

## Open files and import modules

Choose **Open .py** and select one or more UTF-8 files. Switch files using **Current Python file**. For example, open a file named `helper.py` containing `data = [6, 7]` alongside this program, then run the program.

```python
import helper
import statistics

print(statistics.mean(helper.data))
```

Each run writes all open files into one virtual directory and starts fresh top-level variables. Module names must be unique. Avoid filenames such as `turtle.py` and `snap.py` that conflict with the adapters. Packages in nested folders and dependency installation are outside this prototype. Standard library modules bundled with Pyodide are available subject to browser restrictions. Desktop windows, subprocesses, blocking terminal input and unrestricted sockets are unavailable. The worker limits output to 5,000 messages per request and the console keeps 500 entries.

**Download** saves only the current file. Download each file before reloading or closing the page.

## Try events

```python
import snap

@snap.when('green flag')
def on_green_flag():
    snap.broadcast('hello')

@snap.when('hello')
def on_message():
    snap.say('Hello from Python')
    print('Received hello')
```

Run once to register handlers and dispatch the green flag. Python broadcasts call Python handlers synchronously. The Snap! green flag and Snap! broadcasts also signal the last registered Python handlers while the worker is idle. A Python broadcast stays in Python. Use `snap.say` to show a bubble on the current sprite. Event names are case sensitive. Use **Run** again after changing the source.

After transferring this example, look for the native green flag and message hats. Different function names use a Python hat. Snap! still runs ordinary native scripts on its own stage. Stacks with Python syntax need **Blocks → Python** followed by **Run**. Clicking them directly does not execute Python. A native-only hat and its Python translation can both respond to an event.

## What converts

| Construct | Representation |
| --- | --- |
| Assignment, single-argument print, simple for and if | Editable commands with expressions and nested stacks |
| Lambda or list comprehension as an assignment value or print argument | Reporter with separate parameter and body or element and iteration fields |
| Addition, subtraction, multiplication, division and simple comparisons with less than, greater than or equality | Native operator blocks for supported expression positions |
| `for _ in range(4)` | Native repeat with a literal count |
| `turtle.forward(30)`, right, left, pen up, pen down and clear | Native motion and pen blocks for literal arguments |
| Classes, other decorators, imports, commented or unrecognized statements | Editable Python source blocks |
| Snap! scripts | Read top to bottom on the selected sprite. Unsupported blocks, message payloads and targeted broadcasts can prevent export. |

Find the extra templates at the end of **Control** on a sprite. Python expression slots take Python syntax, including quotes around strings. Python and Snap! have different coercion, coordinate and execution rules. Review the generated file before running. The converter covers a subset of Snap! and cannot guarantee identical semantics for arbitrary programs.

The canvas implements a small `turtle` module with `Turtle`, forward, backward, left, right, goto, penup, pendown, color, pencolor, pensize, clear, reset and done. Angles are degrees, the origin is centered and the turtle starts facing right. Colors are CSS strings. Tk windows and event loops are unavailable.

## Project storage and design notes

Use **Python → blocks** before exporting a Snap! project XML. Reopen it in this prototype and choose **Blocks → Python**. The test suite checks an in-memory XML save and reload. The Python-specific selectors require this page. Ordinary Snap! may show unknown blocks. Unsynchronized source, additional files, console state and turtle drawings are outside the XML. Live Snap!Cloud save and load remain unverified. A future project format should store versioned source files, entry point and sprite association and preserve those fields through the cloud service.

The native editor keeps keyboard conventions and avoids loading a separate editor framework. Pyodide supplies CPython's parser, compiler and interactive console. The worker can be terminated even during an infinite loop. The converter exchanges ordered stacks of selectors and inputs with a small Morphic adapter. Snap! supplies palette buttons, broadcast listeners and project serialization. The adapter also registers templates and hooks event dispatch inside the embedded frame because extension primitives alone do not define these syntax shapes. A future language could supply a different parser and worker while retaining the file controls and Snap! adapter.

## Verify the prototype

From the repository root, install the Python dependencies as above, then run the browser suite.

```sh
npm ci --prefix tests
cd tests
npx playwright install chromium
npm test -- python.spec.js --workers=2
```

GitHub Actions runs these checks on pushes and pull requests. Axe scans the Python workspace in split, Python-only and narrow layouts, excluding the existing Snap! frame. Keyboard tests check navigation, execution and console interaction. Manual screen reader and cross-browser testing are still needed.
