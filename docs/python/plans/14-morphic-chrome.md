# Step 14 — the chrome around the editor is Morphic

*Status: planned.*

The review: "Render the 'chrome' around the Python editor w/ Morphic."
The pane was an HTML panel docked beside a shrunken canvas (D2): its
toolbar, tabs, menus, splitter, status line and console frame were DOM
elements with their own style sheet — next to Snap<em>!</em>, but not of
it. This step supersedes D2.

## Goal

Everything around the text is drawn by Morphic, with Snap<em>!</em>'s own
widgets, colours, themes and zoom, and is exposed to assistive technology
through the fork's parallel DOM like the rest of the IDE. Only the
surfaces that *are* text stay native: the editor (Monaco or the text
area), the console's log and the `>>>` field.

## Design

* **The world fills the page again.** The wrap of
  `WorldMorph.prototype.fillPage` goes. The pane is a morph,
  `CodePaneMorph`, a child of the world next to the IDE; the IDE is given
  the rest of the world (`reactToWorldResize`, and after
  `toggleAppMode`). Side (right / below), size and the *Code only* view
  work as before.
* **Widgets.** Toolbar: `PushButtonMorph`s (Run, Stop, File, Language,
  view, side, help, close) — File and Language open ordinary `MenuMorph`s.
  Documents: `TabMorph`s, as above the scripting area; when they do not
  fit, the row scrolls to keep the current one in view and a "more"
  button lists all. A handle on the pane's inner edge resizes it (drag,
  or arrow keys); a second one divides editor and console. Status line
  and console title are `StringMorph`s.
* **Native text in Morphic holes.** The editor and the console are
  `CodePaneHoleMorph`s: plain rectangles whose *parallel DOM element is
  the real, visible element*. They take their place in the parallel tree
  (inside the pane's region, in reading order), and the layer's own
  geometry sync keeps them glued to the morph through moves, resizes and
  zoom. Nothing else is positioned by hand.
* **Morphic stays on top.** A menu, dialog, speech bubble or dragged
  block that overlaps a hole must not disappear behind the native
  element: each frame the holes clip themselves (`clip-path`) around the
  bounds of the world's other top-level morphs and of what the hand
  carries. Clipped areas show the canvas and pass pointer events to it.
* **Keyboard and focus.** The pane's morphs are stops of the world's Tab
  ring; a hole is a stop that hands native focus to its element. Inside
  the editor Tab indents, so the documented way out stays: `Esc`, then
  `Tab` / `Shift+Tab`; `F6` cycles between the regions of Snap<em>!</em>
  and of the pane. Focus rings are the layer's.
* **Roles.** Region (the pane), toolbar, buttons (with `aria-pressed` /
  `aria-haspopup`), tab list and tabs (arrow keys, `aria-selected`),
  separator (value, arrow keys), status (announced through the world's
  live region). The console log stays a `role="log"`; because the
  parallel tree is a `role="application"`, the log is wrapped in a
  `role="document"` so a screen reader can read it line by line.
* **API.** `CodePane.pane` keeps its interface (`addButton`, `addMenu`,
  `setStatus`, `print`, events …); `CodePane.dock` keeps `open`, `close`,
  `setSide`, `setSize`, `maximize`. The style sheet shrinks to the two
  native surfaces. Ids of the parallel elements stay (`cp-run`, …) so
  that tests and user scripts find the same things.

## Rejected

* Drawing the text with Morphic as well: no IME, no native selection or
  clipboard, no screen-reader text model (the reason for D2 and D3).
* Keeping the HTML panel and only painting it to look like Snap<em>!</em>:
  it would still be a second toolkit, with its own menus, focus handling
  and zoom.
* Putting the canvas above the editor with a transparent hole: every
  pointer and keyboard event would have to be forwarded by hand.

## Tests

`90-python-pane` (layout, sides, resizing by pointer and keys, views,
menus are `MenuMorph`s, holes follow the morphs and are clipped under a
menu), `91-python-a11y` (axe in both themes and states; roles, names,
states; Tab ring, `F6`, the way out of the editor; an ARIA snapshot of
the pane), `92`, `96`, `98`, `89` adapted to pointer clicks on the canvas
and to the parallel elements.

## Outcome

*(filled in when the step lands)*
