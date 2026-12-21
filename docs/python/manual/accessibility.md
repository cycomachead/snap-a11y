---
title: Keyboard and screen readers
---

The code pane is ordinary HTML next to Snap<em>!</em>'s canvas: a
landmark region named *Code* with a toolbar, a list of tabs, the editor, a
status line and the console. Everything in it can be reached and used
without a mouse.

## Getting around

| Key | What it does |
| --- | --- |
| **F6** / **Shift+F6** | next / previous area: Snap<em>!</em>, the editor, the console |
| **Tab** | from control to control; the toolbar and the tabs are one stop each |
| **Left** / **Right** | within the toolbar and the tabs |
| **Down** on a menu button | open its menu; **Up** / **Down**, **Home** / **End** move in it, **Escape** closes it |
| **Escape**, then **Tab** | leave the editor (**Tab** alone indents) |
| **Ctrl+Enter** | run the program (in the editor) |
| **Ctrl+.** | stop |
| arrow keys on a separator | resize the pane or the console; **Home** / **End**: largest / smallest |
| **Enter** in the console | run the input; **Shift+Enter**: a new line |
| **Up** / **Down** in the console | earlier / later input |
| **Ctrl+L** in the console | clear the log |

The *Keys* button of the toolbar shows this list in the pane.

## The editor

The editor is Monaco, the editor of Visual Studio Code, with its screen
reader support. It is a text box named after what it shows — *Python code
for Sprite* — with the hint *Press Escape, then Tab, to leave the editor*.

| Key | What it does |
| --- | --- |
| **Alt+F1** | the editor's own accessibility help |
| **Ctrl+M** | switch **Tab** between indenting and moving on |
| **F8** | go to the next problem |

If Monaco cannot be loaded, the pane falls back to a plain text area with
the same keys for indenting and leaving.

## What is announced

* The **status line** is a status region: *Blocks are up to date*,
  *Running…*, *Finished*, the message of a syntax error.
* An **error that stops the program** is announced at once, with its line.
* The **console** is a log: what the program prints and the value of
  what you entered are read as they appear. Its input line is called
  *Python prompt (interactive mode)*, always.
* When a program asks a question — `input()`, or the *ask* block — the
  question is announced and the keyboard moves to the **answer field on
  the stage**, a text box that is named by the question. **Enter**
  accepts the answer. Question and answer are then added to the log, and
  if you were typing in the editor or at the prompt, the keyboard returns
  there.

## Blocks and text point at each other

Move the cursor in the text and the block it stands for is outlined in
the scripting area. Move Snap<em>!</em>'s keyboard focus (or the mouse)
onto a block and its text is highlighted in the editor.

## Seeing

The pane follows Snap<em>!</em>'s theme, bright or dark; both are checked
for contrast. *Dock below* puts the pane under Snap<em>!</em> — at high
zoom that leaves more room for each. The separators can be dragged or
moved with the arrow keys.

:::{figure} images/bright.png
:alt: Snap! in its bright theme with the code pane docked below the scripting area instead of beside it.
:label: fig-bright

The bright theme, with the pane docked below.
:::

## Testing

Every part of the pane is covered by automated checks with
[axe](https://github.com/dequelabs/axe-core) (WCAG 2.1 A and AA and best
practices) in both themes and in its different states — a menu open, an
error showing, a question pending — and by keyboard-only tests. See
`tests/README.md`.
