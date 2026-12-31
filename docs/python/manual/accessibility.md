---
title: Keyboard and screen readers
---

The code pane is part of Snap<em>!</em>: its buttons, tabs, menus and
dialogs are drawn and operated the way Snap<em>!</em>'s own are, and
they are announced through the same accessibility layer. Only the texts
— the editor and the console — are ordinary text fields of the browser,
so that typing, selecting, the clipboard, input methods and a screen
reader's reading commands work in them as they do everywhere else.

To assistive technology the pane is a landmark region named *Code* with
a toolbar, a list of tabs, the editor, a status line and the console.
Everything in it can be reached and used without a mouse.

## Getting around

| Key | What it does |
| --- | --- |
| **F6** / **Shift+F6** | next / previous area: Snap<em>!</em>, the editor, the console |
| **Tab** | from control to control; the toolbar and the tabs are one stop each |
| **Left** / **Right** | within the toolbar and the tabs |
| **Down** on a menu button | open its menu; **Up** / **Down** move in it, **Enter** chooses, **Escape** closes it and returns to the button |
| **Escape**, then **Tab** | leave the editor (**Tab** alone indents) |
| **Ctrl+Enter** | run the program (in the editor) |
| **Ctrl+.** | stop |
| arrow keys on a separator | resize the pane or the console; **Home** / **End**: largest / smallest |
| **Enter** in the console | run the input; **Shift+Enter**: a new line |
| **Up** / **Down** in the console | earlier / later input |
| **Ctrl+L** in the console | clear the log |

The *Keys* button of the toolbar shows this list in a dialog; **Escape**
or **Enter** closes it and returns to the button.

**Tab** walks through Snap<em>!</em> and the pane as one window: from
Snap<em>!</em>'s last control into the pane, and from the pane's last —
the Python prompt — out of the page. A press with the mouse on one of the
pane's buttons moves the keyboard to that button: **Tab** goes on from
there.

The menus list what can be done at the moment. *Remove this file*, for
one, is in the *File* menu only while a file is showing.

## Playing the program without a mouse

The **Stage** is one of the stops of the **Tab** ring. With the keyboard
there, the keys you press go to the program: they start its
`@when_key_pressed` handlers, and `key_pressed("space")` sees them — for
a Python program as for scripts. **Tab** is never taken by the program:
it moves on.

A sprite with a `@when_i_am("clicked")` handler is a button inside the
Stage, named like the sprite; **Enter** or **Space** clicks it. And a
question that is asked while the keyboard is on the Stage gives the
keyboard back to the Stage once it is answered.

A screen reader reads the Stage with a sentence that says which keys
start something and which sprites can be clicked. The sentence is made
from the blocks, so it knows a typed program once the status line says
*Blocks are up to date*.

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

The pane has Snap<em>!</em>'s theme, bright or dark; both are checked
for contrast. It is magnified with Snap<em>!</em> (the two magnifier
buttons at the lower right of Snap<em>!</em>, or *Magnification…* in
the settings menu): buttons, tabs and text grow together. *Dock below*
puts the pane under Snap<em>!</em> — at high magnification that leaves
more room for each — and in a narrow window the buttons of the toolbar
show their icons only; their names stay what they were, and each says
its name in a help bubble when the mouse rests on it. The separators can
be dragged or moved with the arrow keys; a double click gives one its
usual place again.

:::{figure} images/bright.png
:alt: Snap! in its bright theme with the code pane docked below the scripting area instead of beside it.
:label: fig-bright

The bright theme, with the pane docked below.
:::

## Testing

Every part of the pane is covered by automated checks with
[axe](https://github.com/dequelabs/axe-core) (WCAG 2.1 A and AA and best
practices) in both themes and in its different states — a menu open, a
dialog open, an error showing, a question pending, magnified — and by
keyboard-only tests. What is drawn on the canvas cannot be seen by axe;
the contrast of the pane's buttons, tabs and status line is computed
from the colours they are drawn in, for both themes. See
`tests/README.md`.
