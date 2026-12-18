# Accessibility and keyboard reference

The Python side of the page is ordinary HTML — a toolbar, a text editor,
a console — built to be used without a mouse and with a screen reader.
The blocks side is the Snap<em>!</em> editor with this fork's
accessibility layer (see `docs/ACCESSIBILITY.md`).

## Page structure

| Landmark | Contents |
|---|---|
| Skip links | *Skip to Python editor*, *Skip to console*, *Skip to Snap! blocks* — the first three {kbd}`Tab` stops |
| Banner | heading, **Run Python** and **Stop Python**, the *View* choice, file buttons, and the status line |
| Region *Snap! blocks* | the Snap<em>!</em> editor (its own toolbar, palette, scripting area, stage, sprites) |
| Region *Python editor* | the file tabs, the sync status line, the editor |
| Region *Console* | the output log and the input line |

Three places speak without moving focus:

* the **status line** in the banner (`role="status"`): *Running…*,
  *Finished main.py*, *ZeroDivisionError on line 2: division by zero*,
  *The program is waiting for input*;
* the **sync status line** above the editor: *In sync with the blocks of
  Sprite*, *Updated Sprite.py from the blocks*, *Line 4: SyntaxError:
  expected ':' — blocks not updated*;
* the **console output** (`role="log"`): each completed line of output.

## Keys

| Keys | Where | Action |
|---|---|---|
| {kbd}`Ctrl`+{kbd}`Enter` ({kbd}`⌘`+{kbd}`Enter`) | editor, console, toolbar | Run the open file |
| {kbd}`Ctrl`+{kbd}`.` ({kbd}`⌘`+{kbd}`.`) | editor, console, toolbar | Stop |
| {kbd}`F6` / {kbd}`Shift`+{kbd}`F6` | anywhere | Next / previous pane: blocks, editor, console |
| {kbd}`←` {kbd}`→` {kbd}`Home` {kbd}`End` | file tabs | Switch file |
| {kbd}`F2`, {kbd}`Delete` | file tabs | Rename, remove a file |
| arrow keys, {kbd}`Home`, {kbd}`End` | a splitter | Resize the panes ({kbd}`Shift` for bigger steps) |
| {kbd}`Enter` | console input | Run the line / answer `input()` |
| {kbd}`Shift`+{kbd}`Enter` | console input | New line without running |
| {kbd}`↑` {kbd}`↓` | console input | Earlier / later input |
| {kbd}`Esc` | help dialog | Close |

In the editor (Monaco, the editor of VS Code):

| Keys | Action |
|---|---|
| {kbd}`Alt`+{kbd}`F1` | Accessibility help for the editor |
| {kbd}`Ctrl`+{kbd}`M` ({kbd}`Ctrl`+{kbd}`Shift`+{kbd}`M` on macOS) | Toggle whether {kbd}`Tab` indents or moves focus. {kbd}`F6` always leaves the editor. |
| {kbd}`F8` / {kbd}`Shift`+{kbd}`F8` | Next / previous error |
| {kbd}`F1` | All editor commands |
| {kbd}`Ctrl`+{kbd}`G` | Go to line |

The *Run Python* and *Stop Python* shortcuts are not active while focus is
inside Snap<em>!</em>, where {kbd}`Ctrl`+{kbd}`Enter` already means "green
flag".

## Screen readers

* The editor announces itself as *Python editor, \<file\>*. Monaco
  detects a screen reader and switches to its accessible mode; if it does
  not, {kbd}`Alt`+{kbd}`F1` offers to turn it on.
* Errors are marked in the text and read when the cursor reaches them;
  {kbd}`F8` goes to the next one and reads it.
* In a traceback in the console, every *File "main.py", line 4* is a
  button; activating it moves the editor to that line.
* While a program waits in `input()`, the console's input field is
  labelled with the program's question.
* Snap<em>!</em>'s own **Stop** and **Green flag** are separate buttons
  inside the *Snap! blocks* region; the page's buttons are named *Run
  Python* and *Stop Python* to tell them apart.

## Vision

* Light, dark and high-contrast colours follow the operating system
  (`prefers-color-scheme`, `prefers-contrast`, forced colours), in the
  page and in the editor.
* Text and controls meet WCAG AA contrast in all of them.
* The page can be zoomed; panes can be resized, and either half can be
  hidden with the *View* choice.
* The focus indicator is always visible.

## If the editor cannot be loaded

Without Monaco (offline, a blocked CDN) the editor is replaced by a plain
text area. Everything else keeps working.

## How this is checked

`tests/specs/91-python-axe.spec.js` runs axe-core (WCAG 2.0, 2.1 and 2.2
A/AA plus best practices) against the page in every view, in light, dark
and forced-colours mode, with a program and its output, with a traceback,
while waiting for input, with a syntax error, with the help dialog open
and with the fallback editor. There is **no list of exempted rules**.
`90-python-shell.spec.js` covers landmarks, focus order, {kbd}`F6`, the
splitters and the file tabs from the keyboard.

Automated checks do not replace testing with assistive technology; see
[](limitations.md) for what has not been verified with a screen reader
yet.
