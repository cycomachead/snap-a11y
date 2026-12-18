# Keyboard and screen readers

The Python mode is built to be used without a mouse and with a screen
reader. It is tested automatically with [axe](https://github.com/dequelabs/axe-core)
and Playwright on every change.

## Layout

The page has landmarks you can jump to with your screen reader: the
header with the **Python mode** toolbar, **Files** (navigation), the
**Python editor**, the **Snap! blocks and stage**, the **Console**, and
the status bar. Messages such as "Blocks updated from Python" or "The
program is waiting for input" are announced through a status region;
program output is a log region.

## Keys

| Keys | Action |
|---|---|
| {kbd}`F6` / {kbd}`Shift`+{kbd}`F6` | move between toolbar, files, editor, blocks and console |
| {kbd}`F5` or {kbd}`Ctrl`+{kbd}`Enter` | run |
| {kbd}`Shift`+{kbd}`F5` or {kbd}`Ctrl`+{kbd}`.` | stop |
| {kbd}`Alt`+{kbd}`1` / {kbd}`2` / {kbd}`3` | side by side / Python only / blocks only |
| {kbd}`Ctrl`+{kbd}`Shift`+{kbd}`O` | open `.py` files |
| {kbd}`Ctrl`+{kbd}`S` | save the project |
| {kbd}`Alt`+{kbd}`H` | keyboard help |
| arrow keys | move within the toolbar and the file list |

## The editor

The editor is [Monaco](https://microsoft.github.io/monaco-editor/), the
editor of Visual Studio Code, with its screen reader support switched on.
In the editor:

* {kbd}`Tab` indents. Press {kbd}`Ctrl`+{kbd}`M` to make {kbd}`Tab` move focus
  instead (and again to switch back), or use {kbd}`F6`.
* {kbd}`Alt`+{kbd}`F1` opens Monaco's own accessibility help.
* Syntax errors are also listed below the editor as buttons that move the
  cursor to the error.

If Monaco can't be loaded (for example offline), a plain text area is used
instead; {kbd}`Tab` indents there too and {kbd}`Escape` then {kbd}`Tab`
leaves it. Add `?editor=textarea` to the address to choose it.

## The blocks

The Snap! editor in the page is the accessible Snap! of this project:
press {kbd}`F6` until you reach it, then {kbd}`Tab` through palette,
scripts, stage and sprites as described in the Snap! accessibility
documentation.

```{figure} images/help-dialog.png
:alt: The Python mode help dialog listing the keyboard shortcuts in a table.

The help dialog ({kbd}`Alt`+{kbd}`H`).
```
