# Step 14 — the chrome around the editor is Morphic

*Status: done.*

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

Done; the decision is D17, which supersedes D2. What the plan did not
foresee, or got wrong:

* **Snap<em>!</em> tells the IDE to fill the world all the time** — not
  only when the window is resized and after `toggleAppMode`, as the plan
  assumed, but from `setZoom`, the scene switch, `refreshIDE` and more.
  Instead of following every caller, `dock.js` wraps
  `IDE_Morph.prototype.setExtent`: while a pane is docked, an extent the
  IDE is given is cut down to what the pane leaves.
* **The IDE has a smallest size** (about 583 pixels wide) and ignores a
  smaller one. `dock.layout` measures what the IDE really took and lets
  the pane give way (`dock.squeeze`), down to the pane's own 240 pixels;
  narrower than that, the IDE reaches under the pane. The fork's zoom
  buttons, which the IDE keeps in front of everything at its lower right,
  are moved clear of the pane after each `fixLayout`.
* **Snap<em>!</em> destroys every sibling of the IDE when it switches
  scenes** (a new project, an opened one, `refreshIDE`). The pane's
  `destroy` does nothing while it is docked.
* **Buttons are `ToggleButtonMorph`s**, not `PushButtonMorph`s: the two
  views and *Dock below* are toggles and need the look of "on". Their
  words stay as long as two rows are enough for them; in a narrower pane
  they are icons, with the name in a help bubble and, unchanged, in the
  accessibility tree.
* **Menus list what can be done.** Snap<em>!</em>'s menus have no
  disabled items: *Remove this file* is in the *File* menu only while a
  file is showing. A menu is named after its button.
* **The pane's questions are Snap<em>!</em>'s dialogs**: the keyboard
  help (an HTML dialog before) and the name of a new file
  (`window.prompt` before). `pane.askText(title, value)` answers a
  promise.
* **A press on the canvas takes the keyboard out of a text**, as it does
  everywhere in Snap<em>!</em>. A pressed button or tab becomes the place
  **Tab** goes on from (`claimFocus`).
* **Enter that closes a dialog was pressing the button the focus went
  back to** — the browser clicks a focused `<button>` on the keypress
  that follows the keydown. `pane.keyUsedUp` cancels it for the pane's
  buttons.
* **The order of the parallel elements is the order of `children`**, not
  the order on the screen: the toolbar keeps its children in reading
  order.
* **What is in front of a text is cut out without its shadow**
  (`fullBoundsNoShadow`): with it, a strip of empty background showed
  around every menu.
* **Files dropped on the pane** are caught by one listener on the window
  (capture phase), for the texts and for the part of the canvas the pane
  covers — the pane has no element of its own any more to listen on.
* **Announcements** go through the world's live region (`role="alert"`
  for the assertive ones); the pane's own two regions are gone.
* **Without the accessibility layer** there is no parallel tree to put
  the texts into: the pane makes an element for them itself
  (`useFallbackRoot`) and positions them every frame.
* **A race that the new tests found, older than this step**: the pane
  noticed that Snap<em>!</em> had replaced the project only at its next
  poll (up to 0.4 s). Text typed in between was lost — and text typed
  for the old project that had not become blocks yet could have been
  applied to a sprite of the same name in the new one. `project.js` now
  follows `IDE_Morph.prototype.switchToScene`, and `pushText` checks
  which project it is working for, before and after parsing.
* **The interface** the plan calls `dock.setSize` is `dock.resize`, as
  it was. New on the pane: `built`, `askText`, `statusText`, `morph`.

* **A review of the pane's code** (a second agent, reading and probing,
  changing nothing) found seven things, all of which could be
  reproduced, and all of which are fixed and have a test in spec 86:
  1. Closing the pane with its own button left the hand holding the
     button that the mouse was over. Snap<em>!</em>'s buttons look for
     the hand in their world when the mouse leaves them — a world the
     button no longer had: an error at every move of the mouse, and no
     highlighting or hints in Snap<em>!</em> any more until the pane was
     opened again. `dock.release` tells the pane's parts that the mouse
     has left before they go; the buttons and tabs take a late
     `mouseLeave` without a world, too.
  2. How far the pane gives way to the IDE was worked out for the mode
     the IDE was in — and kept when it went from editing to presenting
     or back (*Code only* was narrower than it had to be; back in the
     other view the pane could cover part of the IDE). The dock lays
     out again after `toggleAppMode` and `setZoom`.
  3. Opened again, the tabs' parallel elements were in the order the
     tabs had been selected in (the selected tab is drawn last), not in
     the order they are read in.
  4. The IDE's zoom buttons were placed before the pane had given way,
     and stayed that far left of the IDE's corner.
  5. A pane docked below and lower than it can be (a small window at
     twice the size) had parts of its console reaching out of it — and
     was moved off its place by `IDE_Morph.setZoom`, which keeps
     everything in the world. Such a pane now does without its console.
  6. **Tab** on the last entry of the list of problems (the plain text
     area) skipped the console's handle and its *Clear* button.
  7. **F6** out of an open menu left the menu open.
* **Two tests failed once in a full run** and passed alone. The cause
  was in the tests' helper, not in the pane: after a press on the
  canvas, Morphic gives the keyboard back to its own input "at the next
  step" (`WorldMorph.initEventListeners`) — a test that typed into the
  editor within that frame typed into nothing. `press()` waits for the
  step. (Found by repeating the test until it failed, 2 times in 25,
  with a trace of who took the focus; 40 of 40 afterwards.)

### Checks

| Check | Result |
|---|---|
| `86-codepane-morphic.spec.js` (new: what is drawn and what is HTML, what is in front of the texts, keyboard and mouse, staying docked, without the accessibility layer) | 22 passed |
| The whole suite, after the review's fixes | 340 tests: 318 passed, 22 skipped (the fork's own `fixme`s), 0 failed |
| The whole suite, before them | 334 tests: 310 passed, 22 skipped, 2 failed — the two helper races above |
| The two tests about one project after another, with the fix in `project.js` taken out | fail, 6 runs of 6 |
| The test that failed in the full run, repeated | before the fix to `press()`: 2 failed of 25; after: 40 passed of 40. The other one: 30 of 30 |
| The review's own probes, run again after the fixes | none of the seven shows any more |
| `npm run docs:screenshots` | 8 passed; the pictures of the manual show the new pane |
| The manual, built strictly | builds without warnings |

### Limits

* What is in front of a text hides a rectangle of it: where a dialog's
  corners are round, the editor's background shows, not its text; a
  shadow is not drawn on text.
* Menus leave out what cannot be done instead of showing it disabled.
* A press on a button of the pane takes the keyboard out of the editor.
* Dialogs are centred in the window and may open over the pane.
* Below 240 pixels of pane, and at the highest magnifications
  (`IDE_Morph.maxZoom` does not know about the pane), the IDE reaches
  under the pane.
* A pane docked below that is left with less than about 190 pixels of
  height has no console (and **F6** no stop there) until it has room
  again: dock it at the side.
* **Tab** past the last control of the pane leaves the page, as it does
  past the last control of Snap<em>!</em> — the layer's behaviour.
* Monaco's own pop-ups (its suggestions, its find box, its context
  menu) are part of the editor's element and are cut out with it under a
  Snap<em>!</em> menu or dialog.
* Monaco keeps its own two themes; its background is not exactly the
  colour of the IDE's panes.
* Chromium only, like the rest of the suite; not tried with a screen
  reader by a person.
