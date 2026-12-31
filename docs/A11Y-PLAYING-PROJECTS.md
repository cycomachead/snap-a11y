# Playing projects accessibly: draft design notes

*Draft for discussion, December 2026. Nothing described here is implemented.
Written against this fork (upstream baseline v12.3.6). File and function
names are given instead of line numbers because lines drift.*

These notes are about **playing** a Snap! project, not editing one: a screen
reader, keyboard-only, or switch user opens a project somebody else made and
tries to use it. The author did nothing for accessibility, so whatever access
there is has to come from the engine. The editing side (palette, scripts,
dialogs) is covered by [ACCESSIBILITY.md](ACCESSIBILITY.md); this document
fills in its §3.8, "Stage content accessibility (later)".

How to read the claims:

- **Measured** means it was run in this fork in headless Chromium (§3, §6
  and §8).
- **From source** means read from the code, with the function named.
- **Proposed** is a design suggestion. Key bindings in particular are
  placeholders.
- Bracketed keys such as [GAG] are links to the source. §18 lists every
  source and says how much of it was read.

---

## 1. Short version

| Ticket item | Recommendation | Confidence |
|---|---|---|
| Sprites with click handlers become focus targets | Yes. Expose each visible sprite that has a `when I am clicked` / `pressed` script as a button inside the Stage region; Enter or Space clicks it. The fork's activation path already does the right thing (§6). | High. Small change. |
| Control-Shift-? lists all event handlers | Yes, as a "Project controls" dialog built by reading the project's hat blocks, grouped by trigger rather than by sprite. Each row can also *fire* its handler, which makes the dialog an on-screen controller for switch and touch users (§7). | High for the list; remapping and firing are stretch goals. |
| Virtual mouse cursor, or swipe like touch VoiceOver? | Both, as **one pointer with three ways to move it**: jump to an object (the swipe model), step freely with the keyboard (the mouse-keys model), or touch. Object navigation is the default; free movement is a mode you enter on purpose. The Kaleidoscope project cannot be played without free movement, and click-target projects are miserable with only free movement (§8). | Medium. The evidence for touch is good, for keyboard pointing it is thin. Needs user testing. |
| Text on the stage (`say`, `write`) | `say` / `think`: announce through a live region and keep a reviewable log. `write`: record the text and position at the moment it is stamped, because afterwards it is only pixels (§9). | High for `say`; medium for `write` (stale-text heuristics). |
| `ask` works with a screen reader | Name the answer field with the question. Today the field takes focus but the question is never spoken. `ask` with a list is not keyboard-operable at all, even upstream (§10). | High. Very small change. |
| Sprites announce position and who they touch | On demand, not continuously. Position as coordinates plus a coarse region; touching and nearest neighbours computed when asked. Proactive announcements only for a sprite the player chooses to track (§11). | Medium. |
| Sources on accessible game design | §18. All links were fetched on 2026-12-31; quotes were checked against the fetched pages. | |

Two things are not in the ticket but everything else depends on them:

1. **Keys do not reach the project once a keyboard user has tabbed anywhere.**
   This has to be fixed first (§5).
2. **The engine can read a project's control surface before it runs**, because
   scripts are data. That is what makes "any random project" tractable (§4).

---

## 2. Scope and limits

**Who.** Blind and low-vision players using a screen reader (NVDA, JAWS,
VoiceOver, TalkBack), keyboard-only players, switch users, and people who use
screen magnification. A Chromebook or iPad with a touch screen reader is a
realistic classroom setup, so touch is in scope.

**What "playing" covers.** Presentation mode, embedded projects, and the stage
inside the IDE. In presentation mode the fork currently exposes exactly four
buttons (Presentation mode, Green flag, Pause, Stop) and an empty Stage
landmark (measured, §3).

**Two tiers.**

1. *Engine-supplied*: works for every project with no author effort. Most of
   this document.
2. *Author-supplied*: descriptions, announcements and keyboard alternatives
   that an author adds (§14). Tier 1 must not depend on tier 2.

**What we should not promise.** Not every project can be made playable. A
game has to be hard in some way; the IGDA accessibility group puts it as "All
games must contain some degree of inaccessibility in order to be a game"
([IGDA]), and an early paper on games for blind players as "Accessible games
must still be games!" ([Archambault-2007]). The engine can make a project
*perceivable* and *operable* as far as it can know what is on the stage. It
cannot know what a drawing means, and it cannot make a reflex game slow
without changing it (§12).

A useful way to organise the work comes from a survey of game accessibility
([Yuan-2011]): a disability blocks one of three steps, receiving feedback,
working out a response, or providing input. Here that maps to output (§9 to
§11, §13), knowing the controls (§7), and input (§5, §6, §8).

---

## 3. Where we are today (measured)

Measured in this fork with two small test projects and the BJC Kaleidoscope
starter project (§8.1), default IDE layout, 1280×800.

| What | Today |
|---|---|
| Stage in the parallel DOM | An empty `<section aria-label="Stage">`: no children, not a Tab stop. Of 20 Tab stops in the IDE, none is on or inside the stage. |
| Presentation mode | Control Bar with four buttons (Presentation mode, Green flag, Pause, Stop) and the empty Stage landmark. |
| Keys while native focus is on the hidden textarea | Reach the project. `space` started Kaleidoscope's four scripts; `d` put all four pens down. |
| Keys after tabbing to any parallel element | Do **not** reach the project. With focus on the Green flag button, `d` did nothing. There is no designed keyboard way back to "the stage has the keys". |
| `ask` (text) | Focus moves to the hidden textarea, which is named "Snap! keyboard input". The question is not announced and is not in the DOM. Typing and Enter work. Afterwards focus stays on the textarea. |
| `ask` (list) | The picker is exposed as a `menu` named "menu" with its items, but nothing moves focus into it and the keyboard cannot operate it. Enter on the still-focused Green flag button restarted the project. |
| `say` / `think` | Nothing exposed, nothing announced. The text is in `bubble.data`. |
| `write` | Pixels only. No record of the text anywhere. |
| Variable watchers | Not exposed. `labelText` and `currentValue` are there to read. |
| Clicking a sprite without a mouse | Not possible. But one call to the existing `IDE_Morph.tagAccessibleButton(sprite, sprite.name)` is enough to change that: the sprite gets a `button` inside the Stage region, positioned over it, joins the Tab order, and Enter or Space runs its `when I am clicked` script. |
| Driving the pointer from code | Works. Calling `world.hand.processMouseMove`, `processMouseDown` and `processMouseUp` produced `mouse-entered`, `pressed`, `clicked`, a drag with `dropped`, and `mouse-departed`, and `mouse x` / `mouse y` / `mouse down?` followed (§8.3). |

So today a screen reader user can press the green flag and stop buttons and
type an answer to a question they cannot hear.

---

## 4. What the engine can know about a project

Snap! scripts are data, so the engine can list how a project takes input
without running it. This is the main advantage over a compiled game, where an
accessibility layer has to be built by hand ([Unity], [Godot]).

### 4.1 Inputs

From source (`objects.js`, `threads.js`, `blocks.js`):

| Input | How the project receives it | What the engine can tell statically |
|---|---|---|
| Green flag | `receiveGo` hats; `StageMorph.fireGreenFlagEvent` | Whether there is one. Kaleidoscope has none; it starts with `space`. |
| Key events | `receiveKey` hats; `StageMorph.fireKeyEvent`. The hat's menu offers `any key`, the four arrows, `enter`, `space`, `+`, `-`, `a`–`z`, `0`–`9` (`InputSlotMorph.keysMenu`). | The exact set of keys, per sprite. |
| Key polling | `key _ pressed?` reads `stage.keysPressed` | Which keys are polled, when the slot holds a constant. |
| Click and pointer events on a sprite or the stage | `receiveInteraction` hats: `clicked`, `pressed`, `dropped`, `mouse-entered`, `mouse-departed`, `scrolled-up`, `scrolled-down` (`SpriteMorph.receiveUserInteraction`) | Which sprites respond to which. |
| Pointer polling | `mouse x`, `mouse y`, `mouse position`, `mouse down?`, `touching [mouse-pointer]?`, `distance / direction to [mouse-pointer]`, `go to` / `point towards [mouse-pointer]`. All read `world.hand`. | Whether the project depends on pointer position or button state at all. |
| Dragging | `isDraggable` sprites; the `dropped` interaction | Which sprites can be dragged. |
| Typed answers | `ask _ and wait`, `answer` | Whether the project asks questions. |
| Watcher sliders | Slider-style variable watchers | Which variables the player can set. |
| Generic conditions | `when <condition>` hats and custom hats | Only the condition's text. |
| Microphone, video, messages from other scenes | | Whether they are used. Not operable by keyboard. |

`SpriteMorph.allScripts()` already walks every script including custom block
definitions, and `allHatBlocksFor…` already filters hats by trigger, so the
scan is a few dozen lines.

Things the scan cannot see: key names computed at run time, scripts created
by metaprogramming, JavaScript extensions. The list should be recomputed from
the live stage when it is shown, and it should say "this project may respond
to other keys" when it finds `any key` or a computed key name.

### 4.2 An interaction profile

Proposed: reduce the scan to a small profile that picks which affordances to
offer and what to say when the player reaches the stage.

| Profile flag | Trigger | Consequence |
|---|---|---|
| uses keys | any key hat or key poll | Stage must be able to hold the keyboard (§5). |
| has click targets | any `clicked` / `pressed` hat on a visible sprite | Sprites become buttons (§6). |
| reads the pointer | any pointer-polling block, or `mouse-entered` / `mouse-departed` hats | Offer the free pointer (§8). |
| has draggables | draggable sprite | Offer pick-up and drop (§8.3). |
| asks questions | `ask` | Nothing to offer; just make it work (§10). |
| uses arrow keys, Enter or Space | those keys in hats or polls | Decides whether the engine may use those keys for its own navigation without a modifier. |

The same profile gives a one-sentence summary to speak on reaching the
stage. For Kaleidoscope: "Stage, kaleidoscope framework. Four sprites. No
green flag script. Keys: space, d, u, c. Follows the mouse pointer. Press
Control-Shift-question mark for controls." A guideline for blind-accessible
games asks for exactly this: "Provide a control that summarizes a screen"
and a prompt for what to do next ([7-128]). PhET simulations put the hint at
the end of the scene summary ("Grab balloon to play", [PhET-2018]).

The profile could also be surfaced to authors and on project pages, using the
industry's shared tag names such as "Playable with Keyboard Only"
([AGI-tags]). See §14.

---

## 5. Keys: getting them to the project

### 5.1 The problem

From source: every keystroke goes from the hidden textarea to
`world.keyboardFocus` (`WorldMorph.initKeyboardHandler`), and the stage takes
`keyboardFocus` whenever nobody else holds it (`StageMorph.step`). The
parallel DOM gives real focus to real elements, so as soon as a keyboard user
tabs to a button, the textarea no longer receives anything and the project
goes deaf (measured, §3).

### 5.2 Proposal

Make the Stage element one Tab stop. While it has focus, forward key events
to the stage.

- `handleA11yKeydown` already offers a per-morph hook (`a11yHandleKey`) that
  runs before Tab and Enter handling. The stage's hook calls
  `stage.processKeyDown(event)`.
- The hook sees keydown only. `key _ pressed?` needs keyup too
  (`StageMorph.removePressedKey`), so a matching keyup path has to be added.
- On blur, clear `stage.keysPressed`, otherwise a key held while tabbing away
  stays "pressed" forever.

Announce on arrival: the summary from §4.2. Keep the region role, add
`aria-roledescription="stage"` ([ARIA-roledescription] allows this for
containers).

### 5.3 Which keys the engine keeps for itself

A sighted player has two input channels at once, the keyboard and the
pointer. A keyboard-only player has one, so anything the engine adds has to
share the keyboard with the project. Either the engine's commands use keys
the project cannot use, or there are modes. The proposal is: chords for
one-shot commands, an explicit mode only for sustained pointer movement.

| Keys | Meaning while the stage (or a sprite in it) has focus | Why it is safe |
|---|---|---|
| Tab, Shift+Tab | Move to the next / previous stop. Never sent to the project. | Not in the key hat's menu. Guarantees there is no keyboard trap ([WCAG] 2.1.2). |
| Everything else, focus on the Stage | Sent to the project. | This is what sighted keyboard users have today. |
| Enter, Space, focus on a sprite | Click the sprite (§6). Other keys still go to the project. | Standard button behaviour. |
| Ctrl+Shift+*key* | Engine commands: controls list, where am I, repeat last speech, read status, pause, pointer mode. | The key hat cannot name a chord. Only `any key` scripts would see them, and the engine swallows them first. |

Notes:

- The whole world is already `role="application"`, so desktop screen readers
  pass single letters such as `d`, `u`, `c` through instead of treating them
  as quick-navigation keys. That solves the conflict [WCAG] 2.1.4 worries
  about at the screen reader level. Blockly makes the same choice and argues
  that single keys suit children better than chords ([Blockly-keyboard],
  [Blockly-sr]).
- The cost of `application` is that nothing inside is readable unless it is
  focusable or announced. The ARIA spec says authors "MUST" make static
  content inside an application reachable ([ARIA-application]). This shapes
  §9: putting text in the DOM is not enough.
- Chords are hard for one-handed and switch users. Every chord command must
  also be a button in the controls dialog (§7), and operating-system sticky
  keys must keep working.
- Ctrl+Shift needs a conflict audit per browser, operating system and screen
  reader before bindings are fixed. Known hazards: browsers reserve
  Ctrl+Shift+N / T / W; `event.key` for `?` depends on keyboard layout.
- In the IDE (not presentation mode) Escape stops all scripts and Ctrl+Enter
  is the green flag (`StageMorph.fireKeyEvent`). Keep both.

---

## 6. Sprites as focus targets

The ticket's first example. Proposed:

- A sprite is a **click target** if it is visible, on the stage, and has at
  least one `clicked` or `pressed` hat
  (`allHatBlocksForInteraction('clicked')`). The stage itself can be one too.
- Each click target gets a parallel element: a `button` named after the
  sprite, child of the Stage element, positioned over the sprite. Tab order
  after the Stage itself, in reading order (top to bottom, left to right) or
  in layer order; to be decided with users.
- Enter or Space activates. `WorldMorph.activateAccessible` already falls
  back to `morph.mouseClickLeft(morph.center())`, which for a sprite runs
  its `clicked` scripts. Measured: tagging a sprite with the existing
  `IDE_Morph.tagAccessibleButton` gave a working, positioned, tabbable
  button with no other change. Only `clicked` fires that way; to match a
  real click it should fire `pressed` first, then `clicked`.
- Better: activation goes through the pointer (§8.3). The engine moves the
  pointer onto the sprite and performs a real press and release there. Then
  `pressed`, `clicked`, `mouse-entered`, `touching [mouse-pointer]?` and
  `mouse x` all behave exactly as for a mouse user, from one code path.
- The focus ring is drawn on the canvas around the sprite
  (`FocusIndicatorMorph` exists). Focus must never sit on something hidden or
  off stage ([XAG-113]); when a focused sprite hides or is deleted, focus
  returns to the Stage.

Why real, positioned elements rather than a list somewhere else: the HTML
standard's own advice for canvas is "a one-to-one mapping of interactive
regions to focusable areas in the fallback content" ([HTML-canvas]). Figma
found that mirror elements must have real geometry, because magnifiers pan
to the focused element, screen readers draw their own highlight, and voice
control shows on-screen hints ([Figma]). With real geometry, touch
exploration, swipe navigation, switch item scanning and "route the mouse to
this object" in desktop screen readers ([NVDA], [VO-mac]) all work without
any pointing code of ours. The BBC's requirement for its children's games is
the same idea: "All gameplay elements are represented in the HTML with
labelling that screen readers can read" ([BBC]).

Issues:

- **Names.** In "any random project" names are poor: Kaleidoscope's sprites
  are `Sprite`, `Sprite(2)`, `Sprite(3)`, `Sprite(4)`, all the default arrow,
  differing only in pen colour. Proposed fallbacks: costume name when the
  sprite name is a default; a colour word for costume-less sprites ("blue
  arrow"); author descriptions when they exist (§14).
- **Moving targets.** Focus follows the object, not the location. In BJC's
  Click Alonzo game the whole challenge is hitting a sprite that jumps
  around; with focus on Alonzo, Enter always hits. The game becomes playable
  and trivial. That is acceptable as a default, and the free pointer (§8)
  keeps the challenge for those who want it.
- **Feedback.** Click Alonzo answers a click by flipping the costume and
  raising the ghost effect, both visual only. Proposed: after an activation,
  compare the sprite's observable state (position, costume, visibility, size,
  ghost, bubble) before and a moment after, and announce the differences:
  "Alonzo: moved to x −120, y 45. Costume 2. 25% transparent." The engine
  cannot know what a project means, but it can always say what changed after
  the player's action. PhET calls these object responses and context
  responses ([PhET-guide]).
- **Many targets.** Board games built from clones (memory, minesweeper) can
  have a hundred click targets, and Snap! allows 5000 clones
  (`SpriteMorph.createClone`). One Tab stop each is too many. Options: one
  stop per sprite family with arrow keys inside ([APG-keyboard]); detect that
  the clones form rows and columns and expose an ARIA grid ([APG-grid]); or
  Quorum's trick of keeping only two accessibility nodes and moving them
  ([Quorum]). Blocks4All found that fewer focusable items made it "harder to
  'get lost'" for children ([Blocks4All]).
- **Hover.** Moving a pointer has side effects; JAWS documents that routing
  its mouse cursor opens submenus ([JAWS]). If focusing a sprite moves the
  pointer there, `mouse-entered` scripts run. That is probably right
  (focus is the keyboard's hover), but it is a decision.

---

## 7. Listing a project's controls (Control-Shift-?)

Proposed: a "Project controls" dialog, opened with Ctrl+Shift+? and with a
visible button in the control bar. A dialog is the right container because
`DialogBoxMorph` is already an ARIA dialog with a focus trap in this fork,
and `ListMorph` is already an accessible listbox.

### 7.1 Contents

Group by trigger, not by sprite. Kaleidoscope has sixteen hat scripts and
four distinct triggers; sixteen rows would be noise.

```text
Project controls: kaleidoscope framework

Start
  (no green flag script)
Keys
  space   forever go to x: mouse x y: mouse y        4 sprites
  d       pen down                                    4 sprites
  u       pen up                                      4 sprites
  c       clear                                       4 sprites
Mouse
  This project follows the mouse pointer (mouse x, mouse y).
  Pointer mode: Control-Shift-M
Screen reader and keyboard commands
  ...
```

- The description of each handler is the script itself, read aloud. Snap!
  blocks are sentences, and the fork already turns a block into speakable
  text (`IDE_Morph.blockAccessibleLabel`). Read the first one or two blocks
  under the hat. No other game engine gets descriptions of its controls for
  free.
- Sections: Start; Keys (events and polled keys); Click targets (sprites,
  and the stage); Mouse (pointer polling, hover, scroll, draggable sprites);
  Questions; Not operable from the keyboard (microphone, video).
- `when I receive` scripts are not player controls. Leave them out.
- A row reads like any narrated control: name, role, value, position ("d
  key: pen down, 4 sprites. Button. 2 of 4"), the order [XAG-106]
  recommends.
- The project's notes (`IDE_Morph.getProjectNotes`) go at the top if
  present. That is where authors already write instructions, and a player in
  presentation mode currently cannot reach them.

Game guidelines treat this as a basic need, not a screen reader special:
"Indicate / allow reminder of controls during gameplay" ([GAG-controls]),
accessible feature documentation ([XAG]), and "Provide details of
accessibility features in-game" ([GAG]).

### 7.2 Rows that do something (stretch)

- **Fire the handler.** Activating a row sends that key or click. The dialog
  becomes an on-screen controller: one switch plus scanning can play any
  event-driven project. That is the BBC's motor requirement ("Users can play
  using a single button ... Users navigate menus or multiple choice
  selections via auto-scan", [BBC]) and the simple-scheme guideline
  ([GAG-switch]). For polled keys the row is a toggle: press to hold, press
  again to release ([GAG-holds]).
- **Remap.** Let the player give a handler a different key. For hat-block
  keys this is a lookup table in `StageMorph.processKeyEvent`. Remapping is
  rated "Basic" by the Game Accessibility Guidelines ([GAG-remap]), is one
  of the three ways to satisfy [WCAG] 2.1.4, and is an AbleGamers access
  pattern ([APX]). Save it per project.
- **Echo.** Optionally say what a key did: "d: pen down". Kaleidoscope gives
  no feedback for `d` except that lines start to appear.

Opening the dialog should pause the project and closing should resume it
(a setting). Time to read is an accessibility feature in itself: "Audio
output is linear" ([7-128]).

---

## 8. Pointing: virtual mouse cursor, or swipe?

### 8.1 Case study: the BJC Kaleidoscope

The Kaleidoscope lab comes at the end of the first Snap! lab in Berkeley's
CS10 ([Kaleidoscope]). Students get a starter project and extend it. The
starter project contains:

- Four sprites with default names and no costumes, each with a different pen
  colour.
- Each sprite has the same four scripts: `when space key pressed → forever
  go to x: (mouse x) y: (mouse y)`, `when d key pressed → pen down`, `when u
  key pressed → pen up`, `when c key pressed → clear`.
- The student's job is to change three of the `go to` blocks so that the
  sprites mirror the pointer across the axes: (x, y), (−x, y), (x, −y),
  (−x, −y).

It can be opened in this fork with
`snap.html#open:https://cs10.org/bjc-r/prog/drawing/kaleidoscope_framework.xml`.

What this project teaches us:

1. **There is nothing to swipe to.** No sprite has a click handler. The only
   pointer input is the continuous position of the mouse over the stage. An
   object-navigation model, however good, cannot play this project. A way to
   move a pointer is required.
2. **There is no green flag script.** The project starts with `space`.
   Nothing on screen says so; a sighted student reads the scripts. The
   controls list (§7) is the only way a non-visual player finds out.
3. **Bare letter keys.** `d`, `u`, `c` are screen reader quick-navigation
   keys in browse mode. This works only because the world is an
   `application` (§5.3).
4. **The output is a drawing.** No text, no meaningful names, no sound.
5. **The same four keys are bound in four sprites.** Controls must be
   grouped by trigger.
6. **Arrow keys are free here**, but in BJC's own Pong they move the paddle,
   and in the "Line Art Toy" optional project the student programs the
   arrows to draw. The engine cannot assume any key is free; it has to look
   (§4.2).

Measured: with the project running, moving Morphic's hand from code in steps
of 10 made all four sprites follow and draw, and `mouse x` / `mouse y`
reported the stepped position. The drawing is a staircase, because arrow
steps are axis-aligned. Diagonals or smooth motion need more than four keys
(§8.4).

What would a blind student get out of it? The learning goal is reflection in
the coordinate plane, and that survives without the picture:

- "Where is everyone" (§11) answers "Sprite: x 50, y 30. Sprite(2): x −50, y
  30. Sprite(3): x 50, y −30. Sprite(4): x −50, y −30." That states the idea
  of the lab more directly than the drawing does.
- The pen trails can be exported as SVG (`StageMorph.trailsLogAsSVG`) and
  embossed or printed on swell paper. This needs "Log pen vectors"
  (`enablePenLogging`), which is off by default; without it nothing but
  pixels is kept.
- Optionally, four tones whose pitch and stereo position follow the four
  sprites (§13).

The other first-month BJC projects ([BJC-U1]) cover the remaining input
styles and make a good test set (§16): Click Alonzo (a moving click target,
visual-only feedback), Gossip (`say`), Follow the Leader (`go to mouse`,
`touching`), Pong (arrow keys and timing).

### 8.2 What the evidence says

Shipping assistive technology treats object navigation as the main model and
pointing at coordinates as a fallback:

- iOS Switch Control scans items by default; the "Gliding cursor" is for
  when "you need to select a specific point, such as in Maps"
  ([SwitchControl]). Android puts point scanning behind a menu
  ([SwitchAccess]).
- The JAWS documentation says of its mouse cursor that it is "not
  necessarily the most efficient method" ([JAWS]). VoiceOver on the Mac
  ignores the mouse pointer by default and offers a command to route it to
  the current item ([VO-mac]). NVDA has the same routing command, plus a
  mouse button lock for dragging ([NVDA]).
- Touch screen readers offer both at once: drag a finger to hear what is
  under it, or swipe to the next item; a pass-through gesture sends a raw
  touch to the app ([VO-gestures], [TalkBack]). Native iOS apps can mark a
  "direct touch" region, with a game's player view as the documented example
  ([VO-direct]). The web has no equivalent, so on the web the pass-through
  gesture is what there is.
- Operating-system Mouse Keys move the pointer in eight directions and hold
  the button for drags, but take over the keyboard while active and give no
  speech ([MouseKeys-mac], [MouseKeys-win]).

Neither pure model is enough for spatial content:

- A list loses the layout. In a study with 14 blind users on a large touch
  screen, people who swiped to a target were often "puzzled about how to
  actually locate that target on the screen", and they got more layout
  questions wrong than with techniques that kept position ([AccessOverlays]).
  A study of keyboard map exploration reports "weak location awareness" from
  moving between neighbours with arrow keys ([iSonic]). In 3D games, looking
  around in a direction gave more accurate mental maps than picking from a
  menu ([NavStick]).
- A free cursor wastes effort on empty space. Unassisted touch exploration
  was slow for the same reason ([AccessOverlays]), and fine cell-by-cell
  stepping did not improve awareness and cost more keystrokes ([iSonic]).

What worked were hybrids that keep the object's identity and add position:
nearest-target snapping and edge lists on touch ([AccessOverlays]); a
recursive 3×3 keypad grid for coarse absolute pointing ([iSonic]); Quorum's
scene cursor, which speaks the name when it is on an object and "On empty
space, only x, y, and z coordinates" ([Quorum]); Blockly's move mode, which
jumps between legal places by default and moves freely with a modifier
([Blockly-keyboard]).

For moving things, an explicit two-step interaction beats an emulated drag.
Children using VoiceOver could not do its drag gesture but could do "select,
select, drop" ([Blocks4All]). PhET's balloon was skipped by users when it
was a bare `application` element, and worked once a native "Grab Yellow
Balloon" button came first, followed by the hint "Press W, A, S, or D key to
move Balloon" ([PhET-2018]). Motor guidelines say the same: "press the input
once to pick up the item, and then again to let go" ([SpecialEffect]); a
drag stacks a hold on top of precise movement ([GAG-simultaneous]); and
[WCAG] 2.5.7 asks for a non-drag alternative.

A caution on strength of evidence: the controlled comparisons are on touch
screens and game controllers. No study turned up that compares a keyboard
free pointer with keyboard object navigation for blind users on 2D content. A
Snap! forum thread from 2020 already asked the open question in one line:
"It's not obvious how the TTS should be activated - in realtime with every
mouse move or by a special key" ([Snap-forum]).

### 8.3 Proposal: one pointer, three ways to move it

Do not build two systems. Build one **virtual pointer** and several ways to
move it.

The virtual pointer is simply Morphic's hand, driven through the same entry
points the browser's mouse listeners use. Every pointer-reading block in
Snap! reads `world.hand` (§4.1), so nothing in the interpreter has to
change. Measured in this fork, with no real mouse involved:

| Call | Project-visible effect |
|---|---|
| `hand.processMouseMove({pageX, pageY})` onto a sprite | `mouse x` / `mouse y` update; the sprite's `mouse-entered` script runs |
| `hand.processMouseDown({button: 0})` | `pressed` runs; `mouse down?` is true |
| `hand.processMouseUp()` | `clicked` runs; `mouse down?` is false |
| down, then moves, then up, on a draggable sprite | the sprite is picked up, follows, and `dropped` runs where it lands |
| move away | `mouse-departed` runs |

Three ways to move it:

1. **To an object.** Tab (§6), the stage contents list (§9.4), swipe on a
   touch screen reader, or a screen reader's own "route mouse" command. The
   pointer lands on a visible, opaque point of the sprite (its centre can be
   transparent). This is the default and covers click-target projects.
2. **Freely, from the keyboard.** A *pointer mode*, entered on purpose and
   announced ("Avoid implicit mode switching", [AccessOverlays]). Offered in
   the stage summary only when the profile says the project reads the
   pointer. In the mode: arrows step the pointer; a key clicks; a key locks
   and releases the button (for `mouse down?` drawing and for dragging);
   Escape leaves. If the project itself uses the arrow keys, the same
   movement stays available as Ctrl+Shift+arrows without entering the mode,
   so pointer and project keys can be used together.
3. **By touch.** Sprite elements with real geometry give explore-by-touch
   and swipe for free. For continuous input like Kaleidoscope the player
   uses the screen reader's pass-through gesture.

What the pointer says, in pointer mode:

- Over a sprite: its name. Over empty stage: coordinates. This is Quorum's
  rule ([Quorum]).
- Speak after movement stops, not on every step. PhET's guide notes that
  "most screen readers won't alert while a user has keys pressed"
  ([PhET-guide]).
- A sound at the stage edge; the pointer is clamped to the stage.
- A visible, high-contrast marker on the canvas, for low-vision and sighted
  keyboard users.

Movement feel, to be tested: fixed steps (10 stage units, matching `move 10
steps`, with a fine step of 1) or speed-based gliding while a key is held.
PhET supports both and notes that step-based dragging feels like an
application while speed-based "is better for video game-like components"
([PhET-drag]).

To try the idea, open Kaleidoscope with the URL in §8.1, paste this into the
browser console, press `space` and `d`, then use Ctrl+Shift+arrows (tested
in this fork):

```js
(() => {
    const ide = world.children.find(m => m instanceof IDE_Morph),
        stage = ide.stage,
        steps = {ArrowLeft: [-10, 0], ArrowRight: [10, 0],
            ArrowUp: [0, 10], ArrowDown: [0, -10]};
    let x = 0, y = 0;
    document.addEventListener('keydown', event => {
        const d = steps[event.key];
        if (!d || !event.ctrlKey || !event.shiftKey) {return; }
        x = Math.max(-240, Math.min(240, x + d[0]));
        y = Math.max(-180, Math.min(180, y + d[1]));
        const p = stage.center().add(
                new Point(x * stage.scale, -y * stage.scale)),
            doc = getDocumentPositionOf(world.worldCanvas);
        world.hand.processMouseMove({
            pageX: p.x * ZOOM + doc.x,
            pageY: p.y * ZOOM + doc.y
        });
        world.announce('x ' + x + ', y ' + y);
        event.preventDefault();
        event.stopPropagation();
    }, true);
})();
```

### 8.4 Open

- Diagonals and curves. Options: eight directions on a numeric keypad, as
  Mouse Keys does; two arrows held together (excludes people who cannot
  chord); or a turtle-style pointer (left and right turn, up moves forward),
  which fits Snap! and draws curves with single key presses. BJC's Line Art
  Toy has students bind `w`, `s`, `a`, `q` to diagonal moves.
- Coarse absolute pointing: a 3×3 grid on the keypad that subdivides
  ([iSonic]) would reach any point in a few presses and gives position by
  construction. Possibly a better first step than fine stepping.
- A real mouse moving at the same time. Last writer wins is probably fine;
  small accidental mouse movements should not steal the pointer in pointer
  mode.
- Whether focusing a sprite should move the pointer (hover side effects,
  §6).
- Where the pointer starts when pointer mode is entered. The last real
  mouse position can be off stage; in Kaleidoscope with the pen already
  down, the first keyboard step then draws a line in from the edge. Start
  at the current position if it is on stage, otherwise at the centre.

---

## 9. Text on the stage

Three routes carry text to a screen reader, and stage text needs all three
because the world is an `application` (§5.3):

1. **Pushed**: a live region speaks it when it appears.
2. **Focus**: it is the name or description of something focusable.
3. **Review**: the player asks for it later.

### 9.1 `say` and `think`

From source: every bubble is created in `SpriteMorph.bubble(data, isThought,
isQuestion)` (and `StageMorph.bubble`) and removed in `stopTalking`. One
hook covers `say`, `say for`, `think`, `think for`.

Proposed:

- Announce politely: "Alonzo says: Ouch!", "Alonzo thinks: hmm". Status
  messages that do not take focus are what [WCAG] 4.1.3 is about, and the
  mobile screen reader guideline says most of the work is "announcing when
  something occurs that is not the result of a player's action"
  ([GAG-sr-mobile]).
- Use a **log**, not the single status region. `WorldMorph.announce`
  replaces the region's text after 50 ms, so two sprites speaking in the
  same frame lose one message. ARIA's `log` role is defined for this and
  lists "game log" as an example ([ARIA-log]). Entries are appended in
  order and old ones dropped.
- Keep the log reviewable (a command to repeat the last line; the whole log
  in the controls dialog). `say _ for 2 secs` disappears on a timer, and
  players should be able to take text at their own pace ([GAG-text-pace];
  "Don't auto-advance text", [IGDA-top-ten]). A log gives that without
  changing the
  project's timing. It also serves braille users and anyone who missed it.
- Non-text values: a list, a costume, a block. The fork already has value
  to text conversion for results (`IDE_Morph.resultAccessibleText`,
  `ExecutionLog.text`). A costume becomes "picture: *costume name*".
- Throttle. `forever say (timer)` creates a bubble every frame. Drop
  repeats of the same text from the same sprite; when a sprite's text
  changes many times a second, stop announcing it and treat it like a
  watcher (§9.3).
- The current bubble also belongs in the sprite's description ("Alonzo,
  saying: Ouch!") and gets a positioned element, for touch exploration and
  magnifiers.

Scratch is in the same position: its bubbles are painted on the canvas and
nothing textual reaches the DOM, though its VM emits a say-or-think event a
mirror could subscribe to ([Scratch-source], from reading the code). Bonk,
an audio-game language for blind students, made games self-voicing by
default and let users switch that off to use their own screen reader
([Bonk]); for us the screen reader is the default and self-voicing (the
existing text-to-speech library) is the author's choice.

### 9.2 `write`

From source: `SpriteMorph.write` either draws onto another sprite's costume
(`writeOn`) or calls `writeOnPenTrails`, which does a `fillText` on the pen
trails canvas and moves the sprite by the text's width. After that the text
is pixels. `trailsLog` holds line segments only, and only when pen logging
is on.

Proposed: record at the moment of writing. Each call adds `{text, x, y,
direction, size, colour, sprite}` to a text list on the stage. The width is
already measured, so each entry has a rectangle.

- `clear` (`StageMorph.clearPenTrails`) empties the list.
- A common pattern is a score display that clears and rewrites its text
  in a `forever` loop. The list is rebuilt every frame. Match entries by
  sprite and position so that unchanged text causes no DOM change, and
  changed text at the same place updates in place and is treated like a
  watcher, not announced sixty times a second.
- Text can be painted over without `clear`. The engine cannot tell cheaply.
  Heuristic: a new entry replaces older entries whose rectangles it mostly
  covers. Otherwise text is assumed visible until `clear`. This will
  sometimes be stale; say so in the review list rather than pretend.
- Announce a new entry once, politely, unless it is updating in place.
- Text written onto a sprite's costume becomes part of that sprite's
  description.
- `stamp` has the same problem and the same fix: record sprite name,
  costume and position ("3 stamps of Tree").

### 9.3 Watchers

Variable and reporter watchers are the head-up display of student games:
score, lives, timer. From source, a `WatcherMorph` knows its `labelText`,
its `currentValue` and the owning sprite's name.

Proposed:

- Each visible watcher is an element named "score: 10".
- Do not announce changes by default; a timer would never stop talking.
  Offer a "read status" command that reads all watchers. The Last of Us
  Part II has the same thing: a gesture to "request a text-to-speech
  description of your current status" ([TLOU2]).
- Let the player opt in per watcher to hear changes, rate-limited.
- Slider watchers are input: expose as sliders with arrow keys when
  focused.
- [XAG-106] asks that narration cover in-game status information, not only
  menus.

### 9.4 Reviewing the stage

Proposed first version: a "Stage contents" tab in the controls dialog. A
listbox of everything on the stage in reading order: sprites (name,
position, what they are saying), written text, watchers. Selecting a sprite
and pressing Enter closes the dialog with focus (and the pointer) on that
sprite.

This is cheap because the dialog and listbox are already accessible, it is
modal so there are no key conflicts, and the project can be paused while it
is open. It is the equivalent of VoiceOver's Item Chooser ([VO-gestures]).
Because a plain list loses layout (§8.2), each row carries position in
words and numbers, and the list is in spatial order. p5.js does this
automatically for arbitrary sketches: a summary, a list of shapes with
coarse positions ("a red circle at middle covering 3% of the canvas"), and
a grid version ([p5]).

A later version could let arrow keys move between items directly on the
stage, by direction. Directional neighbour navigation is hard to get right
on irregular layouts ([iSonic]), so the list comes first.

### 9.5 What we cannot read

- Text inside costume and background images.
- Meaning carried by drawings, colours and shapes, for example a maze drawn
  with the pen and tested with `touching color`.

Partial help: "colour under the pointer" as a query; sprite and costume
names; author descriptions (§14). One cheap idea to investigate: expose a
snapshot of the stage as an `img`, so the image-description features that
screen readers now ship can be pointed at it. The canvas itself is
`aria-hidden`.

---

## 10. `ask`

From source: `Process.doAsk` creates a `StagePrompterMorph`, adds it to the
stage and calls `inputField.edit()`. When a visible sprite asks, the
question is shown in that sprite's bubble (`isQuestion`) and the prompter
has no label; when the stage or a hidden sprite asks, the prompter has a
`label`.

Measured: focus does move to the hidden textarea, typing works, Enter
submits. But the textarea is named "Snap! keyboard input" and the question
is nowhere in the DOM. A screen reader user hears an unnamed edit field
appear, possibly while they were pressing game keys.

Proposed:

- Tag `prompter.inputField` as a `textbox` whose name is the question,
  prefixed with who asks: "Alonzo asks: What is your name?".
  `WorldMorph.a11yPrepareTextEdit` already renames the hidden textarea
  after the nearest ancestor tagged as a textbox. Dialog input fields use
  this today. This is a few lines in `doAsk`.
- Tag the ✓ button as a button named "Submit answer".
- When the answer is accepted, return focus to the Stage so that keys reach
  the project again. Today focus is left on the textarea. Announce context
  changes the player did not start ([XAG-114]).
- A question that is not text (a list, a picture) falls back to the value
  to text conversion in §9.1.

`ask` with a list (`StagePickerMorph`): it is added to the stage without
taking keyboard focus (`StagePickerMorph.popup`), so it is mouse-only even
in upstream Snap!. It inherits `MenuMorph`'s parallel element and shows up
as an unreachable menu called "menu". Proposed: name it, move focus into
it, and let arrows and Enter choose. Menus are already keyboard-navigable
and accessible in this fork once they have focus. This is a keyboard fix
worth sending upstream on its own.

Scratch has the same gap: its `ask` prompt is a real input, but the
question text is not tied to it ([Scratch-source]).

Text entry is itself a barrier for some players ([APX], "Flexible Text
Entry"). Because the answer goes through a real, focused text field,
dictation and on-screen keyboards should work; that needs checking on each
platform.

---

## 11. Position and touching

The ticket asks whether sprites should announce their position and who they
are touching, with a question mark. Suggested answer: yes, when asked.

### 11.1 Queries

Proposed commands, for the focused sprite or one the player has chosen to
track:

- **Where.** "Alonzo: x 98, y 0. Right of centre. Facing right. Saying:
  Hello." Coordinates first, because the stage's coordinate system is what
  Snap! teaches (the CS10 page that leads into Kaleidoscope is "Exploring
  the Stage: Position on the Stage"), then a coarse region. Desmos makes
  the same choice configurable:
  coordinates when axes are shown, percentages when they are not
  ([Desmos-api]). PhET prefers landmarks: "Left. Closer to sweater"
  ([PhET-2018]). Offer a verbosity setting.
- **Touching.** Other visible sprites, the stage edge, the pointer.
  `Morph.isTouching` is pixel-accurate and returns early when bounding
  boxes do not overlap, so one query costs little. Measured: every pair
  among three sprites, plus neighbours, in half a millisecond.
- **Nearby.** The nearest few sprites with direction and distance: "Wall, 93
  steps left. Far, 250 steps up and right." `SpriteMorph.neighbors` exists
  for adjacency. This matters more than touching: most student games test
  `touching` to end the game or score, so the player needs to know what is
  coming. Blind players in studies of spatial tools valued position and
  orientation information most, found that no single tool conveyed it
  well, and wanted to customise ([Nair-2022]). Game guidelines describe the
  same family: a pingable sonar-style map ([GAG-sonar]); The Last of Us
  Part II's "enhanced listen mode" scan ([TLOU2]).
- **Everyone.** All sprites with positions. For Kaleidoscope this is the
  lesson (§8.1).

### 11.2 Not continuous

A sprite that moves every frame cannot be narrated every frame. Rules:

- Sprite elements keep a name only. Position and state are computed when
  focus arrives or a query is made, not on every move.
- Proactive announcements only for a **tracked sprite**, chosen by the
  player, and only on events: started or stopped touching something,
  reached the edge, stopped moving. Announce when movement ends
  ([PhET-guide]).
- Guessing the player's sprite (the one with key scripts that move it, or
  the one that follows the pointer) is a reasonable default. The player can
  change it.

Guiding a player straight to targets removes the fun of finding them
([Surveyor]); queries the player controls keep that.

---

## 12. Time: pause and speed

- **Pause** exists (`IDE_Morph.togglePauseResume`) and is exposed in the
  control bar. Give it a chord, and pause automatically while the controls
  dialog is open. Being able to act while paused is a recognised
  alternative to precise timing ([GAG-timing]; [WCAG] 2.2.2).
- **Speed.** Snap! has turbo mode but nothing slower than normal. A speed
  setting is one of the highest-value options in game guidelines
  ("Basic" in [GAG-speed]; "Slow It Down" in [APX]) and matters twice for
  screen reader users, since listening is slower than looking. It is not
  free. Running the scheduler less often slows frame-based loops (`forever
  → move 10 steps`) but not `wait`, `glide`, `timer` or `say for`, which
  use wall-clock time. An honest slow motion needs a stage clock that
  those blocks read. Worth a separate investigation.
- **Flashing.** The engine cannot stop a project from flashing. Pause must
  always be one key away ([XAG-118], [WCAG] 2.3.1).

---

## 13. Sound

Speech is the baseline. Non-speech sound is an optional second layer:
important visual information should have a second channel ([XAG-103]; the
"Second Channel" pattern in [APX]).

Candidates, each separately switchable and previewable. Forza Motorsport's
blind driving assists are built as "a set of features, rather than a mode"
with a preview of each cue ([Forza]); The Last of Us Part II keeps an audio
glossary ([TLOU2]).

- A sound when a bubble appears, when a question is asked, when a click
  lands.
- Pointer position as sound: pitch for y, stereo for x. NVDA ships this for
  the real mouse ("The higher the mouse is on the screen, the higher the
  pitch of the beeps", [NVDA]); Desmos's audio trace uses pitch for y
  ([Desmos-guide]). A racing game study showed blind players can steer by
  sonified position ([RAD]).
- The tracked sprite's position, the same way.
- Replay of a pen drawing as sound.

Snap! already has what is needed: `Note.prototype.play` takes a gain node
and a stereo panner.

Risk: projects make their own sound, and speech competes with it. The
micro:bit guide to MakeCode's screen reader support notes that "the screen
reader output can interfere with hearing the sound" ([MakeCode-sr]). Volume
settings, and sounds off by default.

---

## 14. What authors can add

Engine access comes first. But authors, mostly students, can do better than
any heuristic, and building an accessible project is worth teaching.

Proposed, roughly in order of value:

1. **Project notes as instructions.** They exist; show them in the controls
   dialog (§7).
2. **Descriptions** for sprites and costumes, edited next to the name. The
   p5.js equivalent is `describeElement` ([p5]).
3. **An `announce` block** that speaks through the same log as `say`, for
   feedback that is otherwise only visual. Extension primitives are the
   precedent: the Execution Log adds `log_clear()` and friends through
   `SnapExtensions.primitives`.
4. **A check for authors.** The interaction profile (§4.2) can tell an
   author "this project cannot be started or played without a mouse" and
   list sprites with default names. The tag names the games industry agreed
   on ([AGI-tags]) are a ready vocabulary, and could later appear on
   community project pages. Platform-level recommendations ask for exactly
   that ([IGDA-platform]).
5. **A predicate** such as `accessibility on?`, reflecting the player's
   Snap! setting, so a project can adapt. Web pages cannot detect a screen
   reader, and should not try.

Stored descriptions change the project file format, so they need upstream
agreement before anything is built.

---

## 15. How this fits the fork

What already exists and can be reused:

| Need | Existing piece |
|---|---|
| Region for the stage | `IDE_Morph.accessibleRegions` / `tagAccessibleRegion` |
| Per-morph key hook | `a11yHandleKey` in `WorldMorph.handleA11yKeydown` (keydown only) |
| Activating a sprite | `WorldMorph.activateAccessible` → `mouseClickLeft` |
| Focus ring on the canvas | `FocusIndicatorMorph` |
| Naming the hidden textarea during text entry | `WorldMorph.a11yPrepareTextEdit` |
| Announcements | `WorldMorph.announce` (single region; needs a queue or log) |
| Dialogs and lists | `DialogBoxMorph`, `ListMorph` |
| Speakable scripts and values | `IDE_Morph.blockAccessibleLabel`, `resultAccessibleText` |
| Driving the pointer | `HandMorph.processMouseMove` / `Down` / `Up` |
| Geometry sync | `Morph.syncAccessibleGeometry` |

What is new:

- Hooks at a handful of choke points: `SpriteMorph.bubble` / `stopTalking`,
  `writeOnPenTrails` / `writeOn`, `doStamp`, `StageMorph.clearPenTrails`,
  `Process.doAsk`, `StagePickerMorph.popup`, `StageMorph.fireKeyEvent`.
  These are the "IDE-level notification channel" the API proposal asks for
  ([A11Y-API-PROPOSAL.md](A11Y-API-PROPOSAL.md), Tier 2). Each is a
  one-line `reactTo…` call that could go upstream without the rest.
- Keyup forwarding for a focused stage.
- A log-style live region.
- The profile scan, the controls dialog, pointer mode.

Performance is the main risk. Sprites move every frame, and the geometry
sync currently runs from `changed()`. For stage children:

- Create elements only for click targets, text and watchers, not for every
  sprite, and cap the count.
- Update positions a few times a second at most, and immediately when
  focus arrives.
- Build nothing until the stage is first focused or touched. Flutter makes
  its whole semantics tree opt-in for the same reason ([Flutter]).
- Clones appear and vanish at high rates. Never create an element per
  clone per frame.

The architecture is the standard one. PhET's simulations ([PhET-scenery]),
Figma ([Figma]) and Flutter all mirror a canvas into a hidden DOM; a W3C
workshop on web games noted that "There is no standard mechanism" for
canvas content otherwise ([W3C-games]); and research on game accessibility
argues it belongs in the engine or middleware, not in each game
([Porter-2013], [Archambault-2007]).

---

## 16. Suggested order of work

Each step is useful alone. Each should be tried with screen reader and
keyboard-only users before the next is designed in detail.

1. **Keys and speech.** Stage as a Tab stop that forwards keys (§5). `ask`
   named by its question, `ask` with a list operable (§10). `say` and
   `think` through a log (§9.1). Stage summary on arrival (§4.2).
   *After this, key-driven and text-driven projects are playable: Gossip,
   Pong apart from its timing, quizzes.*
2. **Click targets and the controls dialog.** Sprites as buttons with the
   "what changed" echo (§6). Control-Shift-? with the handler list and the
   stage contents list (§7, §9.4). Watchers and `write` text (§9.2, §9.3).
   *Click Alonzo and most beginner projects.*
3. **The pointer.** Activation through the hand, pointer mode, button lock,
   pick up and drop (§8.3). Where and touching queries (§11).
   *Kaleidoscope, Follow the Leader.*
4. **Beyond.** Touch screen reader pass, sound (§13), speed (§12), rows
   that fire and remap (§7.2), author features (§14).

Test projects to add as fixtures (with permission where needed): the
Kaleidoscope starter, and the BJC Unit 1 projects, which together cover a
moving click target, speech, pointer following, `touching`, and arrow-key
play with timing. A realistic bar for step 3: a blind student can complete
the first month of BJC labs alongside classmates.

Following the repo's rule, the contract table in ACCESSIBILITY.md §2.1
should gain the stage rows before any of this is implemented, then specs,
then code.

---

## 17. Open questions

1. Focus on a sprite: does the pointer move there (hover), or only on
   activation?
2. Enter and Space on a focused sprite click it. Should Space go to the
   project instead when the project has a `space` key script?
3. Tab order of click targets: reading order, layer order, or creation
   order? What about a hundred clones?
4. Pointer mode: fixed steps, gliding, 3×3 grid, or turtle-style? Which
   keys for diagonals?
5. Chord namespace: is Ctrl+Shift safe across NVDA, JAWS, VoiceOver,
   ChromeOS and common browsers? What do switch users get instead?
6. How much to say unasked. A verbosity setting is certain; the defaults
   are not.
7. Should opening the controls dialog pause the project by default?
8. `say _ for _ secs`: is a reviewable log enough, or should there be an
   option that holds timed bubbles until acknowledged, at the cost of
   changing the project's timing?
9. Stale `write` text: is "assumed visible until clear" good enough?
10. Is honest slow motion (a stage clock) worth the change to the
    interpreter?
11. Where do sprite and costume descriptions live in the project file?
12. Touch: is the pass-through gesture good enough for drawing projects on
    an iPad?
13. Which of the hooks in §15 would upstream take now?

---

## 18. Sources

All links were fetched on 2026-12-31. "Read" means the page or paper text
was read; "abstract" means only the abstract was. ACM's site blocks
automated fetching, so ACM papers were read from an author or repository
copy where one exists (linked), and otherwise from the abstract. Quotes in
this document were checked against the fetched text. Two things were
looked for and not found: any statement or issue about screen reader access
to the *stage* in Scratch or to the game window in MakeCode Arcade, and any
controlled study comparing keyboard pointing models for blind users on 2D
content.

### Accessible game design: guidelines

- **[GAG]** Game Accessibility Guidelines, full list. Read. Three levels
  (basic, intermediate, advanced) across motor, cognitive, vision, hearing,
  speech, general. Individual guidelines cited here: screen reader support
  ([GAG-sr], which explains that "engines output a single block of pixels"),
  mobile screen readers ([GAG-sr-mobile]), remapping ([GAG-remap]), game
  speed ([GAG-speed]), reminder of controls ([GAG-controls]), no required
  holds ([GAG-holds]), no required simultaneous actions such as drag
  ([GAG-simultaneous]), simple schemes for switch and eye tracking
  ([GAG-switch]), precise timing ([GAG-timing]), text at the player's pace
  ([GAG-text-pace]), sonar-style audio map ([GAG-sonar]).
- **[XAG]** Xbox Accessibility Guidelines v3.2, Microsoft, 2023. Read (the
  Microsoft Learn copies, now an archive; the current home is
  docs.xbox.com). Cited: 103 additional channels ([XAG-103]), 106 screen
  narration ([XAG-106]), 107 input ([XAG-107]), 113 focus handling
  ([XAG-113]), 114 UI context ([XAG-114]), 118 photosensitivity
  ([XAG-118]).
- **[AGI-tags]** Accessible Games Initiative tags, as specified in Xbox
  Accessibility Feature Tags v2.0.1, 2025. Read. Testable definitions of
  "Playable with Keyboard Only", "Playable without Button Holds",
  "Narrated Menus" and others.
- **[APX]** Accessible Player Experiences, AbleGamers, 2018. Read. Design
  patterns named by barrier: Second Channel, Same Controls But Different,
  Flexible Text Entry, Slow It Down, Bypass.
- **[BBC]** "How to design accessible games", BBC GEL, 2018. Read. The
  closest match to our setting: children's HTML games. Requires that
  "The gameplay can be completed using a screen reader or game audio only."
- **[IGDA]** IGDA Game Accessibility SIG, "How", and its [top
  ten][IGDA-top-ten]. Read. Accessibility as "an optimisation process".
- **[IGDA-platform]** Ellis, Voelker, Hamilton, "Platform level
  accessibility recommendations", IGDA GA-SIG, 2017. Read. What the
  platform, not the game, should supply: remapping, switch access, "Ability
  for text to speech to read in-game UI".
- **[SpecialEffect]** SpecialEffect DevKit, module 3.3 Continuous Holds.
  Read. Motor accessibility; toggle instead of hold, pick up and let go
  instead of drag.
- **[7-128]** John Bannick, "Guidelines for Building Blind-Accessible
  Computer Games", 7-128 Software (archived 2012). Read. Includes "Canvas
  controls should be navigable by keyboard. This could mean using speaking
  labels. It could also mean superimposing a speaking, keyboard accessible
  grid."

### Accessible game design: examples and research

- **[TLOU2]** The Last of Us Part II accessibility options, Sony / Naughty
  Dog, 2020, with the designers' [blog post][TLOU2-blog]. Read. Navigation
  assistance, enhanced listen mode, audio cue glossary, on-demand status.
- **[Forza]** "From Blind Driving Assists to One Touch Driving", Xbox Wire,
  2023. Read.
- **[Yuan-2011]** Yuan, Folmer, Harris, "Game accessibility: a survey",
  *Universal Access in the Information Society* 10(1), 2011. Abstract.
- **[Porter-2013]** Porter, Kientz, "An empirical study of issues and
  barriers to mainstream video game accessibility", ASSETS 2013. Abstract.
- **[Archambault-2007]** Archambault, Ossmann, Gaudy, Miesenberger,
  "Computer Games and Visually Impaired People", 2007. Read (author copy).
- **[RAD]** Smith, Nayar, "The RAD: Making Racing Games Equivalently
  Accessible to People Who Are Blind", CHI 2018. Abstract.
- **[NavStick]** Nair et al., "NavStick: Making Video Games
  Blind-Accessible via the Ability to Look Around", UIST 2021. Abstract
  ([arXiv][NavStick-arxiv]).
- **[Nair-2022]** Nair et al., "Uncovering Visually Impaired Gamers'
  Preferences for Spatial Awareness Tools Within Video Games", ASSETS
  2022. Abstract ([arXiv][Nair-2022-arxiv]).
- **[Surveyor]** Nair et al., "Surveyor: Facilitating Discovery Within
  Video Games for Blind and Low Vision Players", CHI 2024. Abstract.

### Canvas content and parallel DOMs

- **[PhET-2018]** Moore, Smith, Greenberg, "Keyboard and Screen Reader
  Accessibility in Complex Interactive Science Simulations", HCII 2018.
  Read (open access). The closest prior art: a freely movable object in a
  2D play area, made to work with a grab button and described by
  landmarks.
- **[PhET-guide]** PhET Interactive Description Technical Guide. Read.
  **[PhET-scenery]** Scenery accessibility guide (the Parallel DOM). Read.
  **[PhET-drag]** KeyboardDragListener and [GrabDragInteraction][PhET-grab]
  API pages. Read.
- **[Figma]** Winslow, Lee, "Building accessibility into a canvas-based
  product", Figma. Read.
- **[Flutter]** Flutter web accessibility. Read.
- **[p5]** p5.js `textOutput()`, with [`gridOutput()`][p5-grid] and
  [`describeElement()`][p5-describe]. Read. Automatic descriptions of
  arbitrary user-made canvas content.
- **[Desmos-api]** Desmos API v1.11 (`reportPosition`, `graphDescription`,
  `audio`). Read. **[Desmos-guide]** University of Illinois guide to the
  Desmos audio trace. Read. Desmos's own help pages could not be fetched.
- **[Quorum]** Stefik et al., "Accessible to Whom? Bringing Accessibility
  to Blocks", SIGCSE 2024. Read ([repository copy][Quorum-copy]). A
  keyboard cursor over a scene, and the two-node trick.
- **[Unity]** Unity `AssistiveSupport`. **[Godot]** Godot
  `AccessibilityServer`. **[AccessKit]** AccessKit, how it works. Read. In
  all three the author builds the accessibility tree by hand, and none
  supports the web yet.
- **[HTML-canvas]** HTML Standard, the canvas element. Read.
- **[ARIA-application]**, **[ARIA-log]**, **[ARIA-roledescription]**
  WAI-ARIA 1.2. Read. **[APG-keyboard]**, **[APG-grid]** ARIA Authoring
  Practices Guide. Read.
- **[WCAG]** WCAG 2.2. Read. Success criteria cited: 2.1.1 Keyboard, 2.1.2
  No Keyboard Trap, 2.1.4 Character Key Shortcuts, 2.2.2 Pause Stop Hide,
  2.3.1 Three Flashes, 2.5.7 Dragging Movements, 4.1.3 Status Messages.
- **[W3C-games]** Report on the W3C Workshop on Web Games, 2019. Read.

### Block languages and novice programming

- **[Blocks4All]** Milne, Ladner, "Blocks4All", CHI 2018. Read ([author
  copy][Blocks4All-copy]). Names "accessing output" as the first barrier
  and avoids it by using a robot.
- **[Bonk]** Kane, Koushik, Muehlbradt, "Bonk: Accessible Programming for
  Accessible Audio Games", IDC 2018. Read ([repository copy][Bonk-copy]).
- **[Blockly-keyboard]**, **[Blockly-sr]** Blockly keyboard navigation and
  screen reader guides, 2026. Read.
- **[MakeCode]** MakeCode accessibility, and **[MakeCode-sr]**, the
  micro:bit guide to its screen reader support, 2026. Read. Both are about
  the editor; for program output they describe tabbing between the
  simulator's controls.
- **[Scratch-source]** Scratch `question.jsx` (and `stage.jsx`,
  `TextBubbleSkin.js`), read on the `develop` branch. The statements about
  Scratch in this document are a reading of that source, not a statement
  by Scratch.
- **[Snap-forum]** "Accessibility ?", Snap! Forum, 2020. Read.
  **[Snap-3303]** "Accessibility for totally blind people via screen
  readers", jmoenig/Snap issue 3303, 2024. Read.
- **[Kaleidoscope]** "Make a Kaleidoscope", Berkeley CS10 lab page, and its
  [starter project][Kaleidoscope-xml]. Read. **[BJC-U1]** BJC Unit 1 lab
  list. Read.

### How assistive technology points

- **[VO-gestures]** VoiceOver gestures on iPhone. **[VO-direct]**
  `UIAccessibility.DirectTouchOptions`, Apple Developer. **[VO-mac]**
  VoiceOver for Mac, cursor tracking. **[TalkBack]** TalkBack gestures.
  Read.
- **[SwitchControl]** Switch Control on iPhone. **[SwitchAccess]** Android
  Switch Access point scanning. Read.
- **[MouseKeys-mac]**, **[MouseKeys-win]** Mouse Keys. Read.
- **[NVDA]** NVDA User Guide (object navigation, mouse routing, button
  lock, audio coordinates). **[JAWS]** JAWS cursor and mouse commands.
  Read.
- **[AccessOverlays]** Kane et al., "Access Overlays: Improving Non-Visual
  Access to Large Touch Screens for Blind Users", UIST 2011. Read ([author
  copy][AccessOverlays-copy]).
- **[iSonic]** Zhao, Plaisant, Shneiderman, Lazar, "Data Sonification for
  Users with Visual Impairment", ACM TOCHI 15(1), 2008. Read ([author
  copy][iSonic-copy]).

[GAG]: https://gameaccessibilityguidelines.com/full-list/
[GAG-sr]: https://gameaccessibilityguidelines.com/ensure-screenreader-support-including-menus-installers/
[GAG-sr-mobile]: https://gameaccessibilityguidelines.com/ensure-screenreader-support-for-mobile-devices/
[GAG-remap]: https://gameaccessibilityguidelines.com/allow-controls-to-be-remapped-reconfigured/
[GAG-speed]: https://gameaccessibilityguidelines.com/include-an-option-to-adjust-the-game-speed/
[GAG-controls]: https://gameaccessibilityguidelines.com/indicate-allow-reminder-of-controls-during-gameplay/
[GAG-holds]: https://gameaccessibilityguidelines.com/avoid-provide-alternatives-to-requiring-buttons-to-be-held-down/
[GAG-simultaneous]: https://gameaccessibilityguidelines.com/ensure-that-multiple-simultaneous-actions-eg-click-drag-or-swipe-are-not-required-and-included-only-as-a-supplementary-alternative-input-method/
[GAG-switch]: https://gameaccessibilityguidelines.com/provide-very-simple-control-schemes-that-are-compatible-with-assistive-technology-devices-such-as-switch-or-eye-tracking/
[GAG-timing]: https://gameaccessibilityguidelines.com/do-not-make-precise-timing-essential-to-gameplay-offer-alternatives-actions-that-can-be-carried-out-while-paused-or-a-skip-mechanism/
[GAG-text-pace]: https://gameaccessibilityguidelines.com/allow-players-to-progress-through-text-prompts-at-their-own-pace/
[GAG-sonar]: https://gameaccessibilityguidelines.com/provide-a-pingable-sonar-style-audio-map/
[XAG]: https://learn.microsoft.com/en-us/xbox/accessibility/guidelines
[XAG-103]: https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/103
[XAG-106]: https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/106
[XAG-107]: https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/107
[XAG-113]: https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/113
[XAG-114]: https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/114
[XAG-118]: https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/118
[AGI-tags]: https://docs.xbox.com/build/game-principles/accessibility/accessibility-feature-tags
[APX]: https://accessible.games/accessible-player-experiences/
[BBC]: https://www.bbc.co.uk/gel/features/how-to-design-accessible-games
[IGDA]: https://igda-gasig.org/how/
[IGDA-top-ten]: https://igda-gasig.org/how/sig-top-ten/
[IGDA-platform]: https://igda-gasig.org/how/platform-level-accessibility-recommendations/
[SpecialEffect]: https://specialeffectdevkit.info/input/3_input_interactions/3_3_continuous_holds/
[7-128]: https://web.archive.org/web/20120417131242/http://www.blindcomputergames.com/guidelines/guidelines.html
[TLOU2]: https://www.playstation.com/en-us/games/the-last-of-us-part-ii/accessibility/
[TLOU2-blog]: https://blog.playstation.com/2020/06/09/the-last-of-us-part-ii-accessibility-features-detailed
[Forza]: https://news.xbox.com/en-us/2023/04/27/forza-motorsport-accessibility-features-blind-driving/
[Yuan-2011]: https://doi.org/10.1007/s10209-010-0189-5
[Porter-2013]: https://doi.org/10.1145/2513383.2513444
[Archambault-2007]: https://cedric.cnam.fr/fichiers/RC1204.pdf
[RAD]: https://doi.org/10.1145/3173574.3174090
[NavStick]: https://doi.org/10.1145/3472749.3474768
[NavStick-arxiv]: https://arxiv.org/abs/2109.01202
[Nair-2022]: https://doi.org/10.1145/3517428.3544802
[Nair-2022-arxiv]: https://arxiv.org/abs/2208.14573
[Surveyor]: https://doi.org/10.1145/3613904.3642615
[PhET-2018]: https://doi.org/10.1007/978-3-319-92049-8_28
[PhET-guide]: https://scenerystack.org/info-sync/interactive-description-technical-guide/
[PhET-scenery]: https://scenerystack.org/learn/scenery-accessibility/
[PhET-drag]: https://scenerystack.org/reference/api/scenery/KeyboardDragListener/
[PhET-grab]: https://scenerystack.org/reference/api/scenery-phet/GrabDragInteraction/
[Figma]: https://www.figma.com/blog/building-accessibility-into-a-canvas-based-product/
[Flutter]: https://docs.flutter.dev/ui/accessibility/web-accessibility
[p5]: https://p5js.org/reference/p5/textOutput/
[p5-grid]: https://p5js.org/reference/p5/gridOutput/
[p5-describe]: https://p5js.org/reference/p5/describeElement/
[Desmos-api]: https://www.desmos.com/api/v1.11/docs/index.html
[Desmos-guide]: https://citl.illinois.edu/desmos-accessible-graphing-calculator-guide
[Quorum]: https://doi.org/10.1145/3626252.3630770
[Quorum-copy]: https://par.nsf.gov/servlets/purl/10503926
[Unity]: https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/accessibility/assistivesupport
[Godot]: https://docs.godotengine.org/en/stable/classes/class_accessibilityserver.html
[AccessKit]: https://accesskit.dev/how-it-works/
[HTML-canvas]: https://html.spec.whatwg.org/multipage/canvas.html
[ARIA-application]: https://www.w3.org/TR/wai-aria-1.2/#application
[ARIA-log]: https://www.w3.org/TR/wai-aria-1.2/#log
[ARIA-roledescription]: https://www.w3.org/TR/wai-aria-1.2/#aria-roledescription
[APG-keyboard]: https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/
[APG-grid]: https://www.w3.org/WAI/ARIA/apg/patterns/grid/
[WCAG]: https://www.w3.org/TR/WCAG22/
[W3C-games]: https://www.w3.org/2018/12/games-workshop/report.html
[Blocks4All]: https://doi.org/10.1145/3173574.3173643
[Blocks4All-copy]: https://milnel2.github.io/files/Blocks4All.pdf
[Bonk]: https://doi.org/10.1145/3202185.3202754
[Bonk-copy]: https://par.nsf.gov/servlets/purl/10062519
[Blockly-keyboard]: https://docs.blockly.com/guides/configure/keyboard-nav/
[Blockly-sr]: https://docs.blockly.com/guides/configure/screen-reader/
[MakeCode]: https://makecode.com/accessibility
[MakeCode-sr]: https://microbit.org/accessibility/makecode/screen-reader/
[Scratch-source]: https://github.com/scratchfoundation/scratch-editor/blob/develop/packages/scratch-gui/src/components/question/question.jsx
[Snap-forum]: https://forum.snap.berkeley.edu/t/accessibility/2846
[Snap-3303]: https://github.com/jmoenig/Snap/issues/3303
[Kaleidoscope]: https://cs10.org/bjc-r/cur/programming/intro/drawing/kaleidoscope-small.html
[Kaleidoscope-xml]: https://cs10.org/bjc-r/prog/drawing/kaleidoscope_framework.xml
[BJC-U1]: https://bjc.edc.org/bjc-r/topic/topic.html?topic=nyc_bjc/1-intro-loops.topic
[VO-gestures]: https://support.apple.com/guide/iphone/learn-voiceover-gestures-iph3e2e2281/ios
[VO-direct]: https://developer.apple.com/documentation/uikit/uiaccessibility/directtouchoptions
[VO-mac]: https://support.apple.com/guide/voiceover/cursor-tracking-and-wrapping-vo15534/mac
[TalkBack]: https://support.google.com/accessibility/android/answer/6151827
[SwitchControl]: https://support.apple.com/guide/iphone/select-items-perform-actions-and-more-iph8de250c54/ios
[SwitchAccess]: https://support.google.com/accessibility/android/answer/6395627
[MouseKeys-mac]: https://support.apple.com/guide/mac-help/use-your-keyboard-like-a-mouse-mh27469/mac
[MouseKeys-win]: https://support.microsoft.com/en-us/accessibility/windows/use-mouse-keys-to-move-the-mouse-pointer
[NVDA]: https://download.nvaccess.org/documentation/userGuide.html
[JAWS]: https://support.freedomscientific.com/teachers/lessons/4.2.2_JAWSCursorAndMouseCommands.htm
[AccessOverlays]: https://doi.org/10.1145/2047196.2047232
[AccessOverlays-copy]: https://faculty.washington.edu/wobbrock/pubs/uist-11.02.pdf
[iSonic]: https://doi.org/10.1145/1352782.1352786
[iSonic-copy]: https://www.cs.umd.edu/users/ben/papers/Zhao2008Data.pdf
