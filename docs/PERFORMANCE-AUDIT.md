# Snap! memory and performance audit

December 2026. Covers `src/` on `main` (upstream Snap! plus the accessibility
layer and the Execution Log extension). No source code was changed.

Draft patches for 23 of the fixes recommended here, with before and after
measurements, are in [PERFORMANCE-PATCHES.md](PERFORMANCE-PATCHES.md).

## How this was done

- **Static review** of the render loop (`morphic.js`, `accessibility.js`,
  `widgets.js`, `tables.js`), the interpreter and lists (`threads.js`,
  `lists.js`, `execution-log.js`), the stage (`objects.js`, `video.js`) and
  the editor / persistence code (`blocks.js`, `byob.js`, `gui.js`, `store.js`,
  `xml.js`).
- **Measurement** in headless Chrome (1440×900, software canvas) driving the
  real `snap.html`, with the CPU profiler attached. The first pass used device
  pixel ratio 1; the matrix was then repeated at ratio 2 (see "Device pixel
  ratio 2" below). Some
  interpreter and list numbers come from code extracted verbatim and run in
  Node 24.

Each finding is tagged:

- **[measured]** – timed in the browser or in Node.
- **[read]** – confirmed by reading the code path, not timed.
- **(fork)** – introduced by this fork; everything else is also in upstream
  Snap!.

Absolute times will differ on real hardware (GPU canvas, retina). The scaling
behaviour will not.

## Summary

1. **Idle and ordinary use are fine.** A fresh IDE is 276 morphs, about 7 MB of
   JS heap, and 95% idle. Warped loops run at about 1.6 µs per block, and
   `map` / `keep` / hyper-operations over a million items are linear.
2. **The dominant problem is long scripts in the editor.** `Morph.changed()`
   walks to the root three times per call, and one of those walks builds
   arrays quadratically. Because each command block is a child of the block
   above it, tree depth equals script length. Loading, editing, scrolling,
   dragging and reloading a long script are therefore quadratic to cubic in
   its length. Reloading a project with one 500-block script takes about 17 s.
3. **The accessibility layer adds 20–200% on top of that**, depending on the
   operation, because it does synchronous DOM work inside `changed()` and
   re-tags every block on every IDE layout. It also adds about 2 DOM nodes and
   6 event listeners per block.
4. **Data operations have a handful of accidental O(n²) paths**: JSON export
   of key/value tables, `letter i of text`, and several primitives that index
   into linked lists inside loops.
5. **Two real leaks**: a document listener added every time the Costumes tab
   refreshes (it pins the whole previous project), and sound sources that are
   never pruned when playing sample lists.
6. **Yes, there are quick wins.** The first three in the table below are a few
   lines each and remove most of the editor slowness. With the drafted patches
   applied, the 500-block reload drops from 18 s to 1.6 s and a drag
   mouse-move from 157 ms to 3 ms.
7. **At device pixel ratio 2, canvas memory quadruples and canvas-bound
   operations roughly double**, while layout and data costs do not change. A
   script taller than about 32,700 CSS pixels (roughly 1,900 blocks in one
   stack) gets a blank drag image and highlight, because its canvas exceeds
   the browser's size limit.

## Baseline measurements

| Scenario | Result |
|---|---|
| Fresh IDE, idle for 5 s | 95% idle; `stepFrame` is the top function at 0.5% |
| JS heap after load | about 7 MB, 194 DOM nodes, 209 listeners |
| Warped `repeat 300000 [change a by 1]` | 478 ms |
| `numbers from 1 to 1000000` | 18 ms, about 5.5 MB |
| Hyper `list × 2`, 1M items | 28 ms |
| `map (( ) + 1) over` 1M items | 2.8 s |
| `for each` over 1M items, warped | 1.6 s |
| Warped pen drawing, 50k segments | 350 ms |
| `add i to list` × 100k, warped | 227 ms |
| 20,000 × `all but first of` on a 1M-item list | 292 ms, but the heap grows by about 58 MB (the list becomes linked) |

Editor operations on a single script made of *N* groups of 5 blocks (an `if`
with a nested predicate and two commands, about 50 morphs per group):

| Operation | N=100 (500 blocks) | N=200 (1000 blocks) | N=500 (2500 blocks) |
|---|---|---|---|
| Deserialise the script and add it to the scripting area | 0.42 s | 1.2 s | 5.4 s |
| One mouse-move while dragging it | 39 ms | 153 ms | about 1 s |
| Scroll the scripting area by 10 px | – | 0.5 s | – |
| Duplicate (`fullCopy`) | 60 ms | 186 ms | 1.0 s |
| Pick up (`hand.grab`, builds the drag image) | 0.25 s | 0.47 s | 1.3 s |
| "Running" highlight (`addHighlight`) | 0.15 s | 0.29 s | 0.77 s |
| Change block zoom, which reloads the project | 17–18 s | did not finish in 100 s | – |

Reloading the 500-block project with the accessibility hooks stubbed out still
takes 15.2 s, so about 85% of that cost is upstream.

Profile of the 1000-block script load:

| Function | Share of time |
|---|---|
| `Node.allParents` | 22% |
| `Node.root` | 17% |
| `Morph.childChanged` | 16% |
| `SyntaxElementMorph.fixLayout` (the actual layout) | 3% |

## Device pixel ratio 2

The same benchmarks, run back to back at ratio 1 and ratio 2 on an idle
machine. Headless Chrome draws canvases in software, so a real GPU will be
faster in absolute terms at both ratios.

**What does not change.** Anything bound by JavaScript rather than pixels:

| Scenario | Ratio 1 | Ratio 2 |
|---|---|---|
| Warped `repeat 300000` | 510 ms | 514 ms |
| `map` over 1M items | 2.8 s | 2.9 s |
| `for each` over 1M items | 1.6 s | 1.6 s |
| Load a 1000-block script | 1.08 s | 1.04 s |
| Load a 2500-block script | 5.5 s | 5.6 s |
| One mouse-move dragging a 1000-block script | 157 ms | 160 ms |
| Duplicate a 1000-block script | 237 ms | 245 ms |
| Reload a project with one 500-block script | 18.3 s | 18.3 s |
| JS heap after load | 6.8 MB | 6.6 MB |

So the main finding of this audit (A1) is independent of pixel ratio.

**What gets slower.** Anything that fills pixels:

| Scenario | Ratio 1 | Ratio 2 | Factor |
|---|---|---|---|
| Pick up a 1000-block script (drag image) | 0.53 s | 1.0 s | 1.9× |
| "Running" highlight on a 1000-block script | 0.31 s | 0.74 s | 2.4× |
| `color at (x, y)`, per call (A3) | 11 ms | 27 ms | 2.4× |
| Warped pen drawing, 50k segments | 357 ms | 417 ms | 1.2× |

**What uses more memory.** Canvas backing stores scale with the square of the
ratio. They are outside the JS heap, so they do not show in the heap figure.

| Canvas | Ratio 1 | Ratio 2 |
|---|---|---|
| World canvas at 1440×900 | 5.2 MB | 20.7 MB |
| Stage pen-trails canvas | 0.7 MB | 2.8 MB |
| Stage cached image | 0.7 MB | 2.8 MB |
| All canvases in a fresh IDE | 6.6 MB | 26.5 MB |
| Drag image or highlight of a 1500-block script | 20 MB | 78 MB |
| Each call to `color at (x, y)` (temporary full-world canvas, A3) | 5.2 MB | 20.7 MB |

Costume canvases are not retina-scaled, so costume memory is the same at both
ratios.

**What breaks.** Chrome limits a canvas to 65,535 device pixels per side. At
ratio 2 that is 32,767 CSS pixels. In testing, the image of a 1500-block
script (26,028 CSS px tall) drew correctly, and the images of 2000- and
2500-block scripts came back blank with no error. The same call is used for
the drag image, the highlight and "script pic". At ratio 1 the 2500-block
image still drew. This strengthens the case for clipping those images to the
visible area (C3).

**Fixing the blank images.** This is a known limit, and it is hit by
`fullImage()` (`morphic.js:3909`), which every caller uses without checking
the size. The options, from smallest to largest:

1. **Fall back to a non-retina canvas when the retina one would be too big.**
   `newCanvas(extent, true)` already exists. Checking the device-pixel size in
   `fullImage()` and dropping to ratio 1 doubles the limit (to 65,535 CSS
   pixels, about 3,800 blocks in the test script) at the cost of a slightly
   soft image for scripts that are far too long to see whole anyway. A few
   lines, no visual change for normal scripts. It does not remove the limit
   or the memory cost.
2. **Scale down further when even ratio 1 is too big**, and for "script pic",
   tell the user the picture was reduced. This makes the failure visible
   instead of silent, and is the right behaviour for exported pictures.
3. **Do not cache a drag image for oversized morphs.** The hand can draw the
   morph itself with `fullDrawOn` clipped to the damaged rectangle, which is
   what the world does for everything else. The drop shadow would be skipped
   or drawn as a plain offset rectangle. This removes both the limit and the
   78 MB canvas for dragging.
4. **Clip the highlight to the visible part of the script.** The glow is
   built from a blurred image of the whole script (`blocks.js:5840`). Building
   it only for the intersection with the scripting area's visible bounds, and
   rebuilding on scroll, bounds its size by the window. Alternatively draw the
   highlight as a stroked outline of the top-level block shapes, which needs
   no image at all but changes the look slightly.
5. **Tile "script pic" exports**: render the script in bands that fit the
   limit and either stitch them into one PNG through an `OffscreenCanvas` at
   ratio 1, or offer several images. Only needed if full-resolution pictures
   of very long scripts matter.

Options 1 and 2 are a quick, safe stopgap. Options 3 and 4 are the real fix
because they also remove the memory and time cost measured above (C3).

**Idle.** The idle profile shows about 22% of time in native browser code at
ratio 2 against about 6% at ratio 1, with identical JavaScript time. Snap! repaints the
same small area in both cases (19 of 300 frames, see A6), and fixing that
repaint did not change the figure. This looks like headless Chrome presenting
a four-times-larger canvas in software each frame rather than anything Snap!
does; it should be re-checked on real hardware before drawing conclusions.

## Findings

### A. Morphic core: `changed()` is the main bottleneck

**A1. Every `changed()` walks to the root three times** [measured]

- `Node.root()` (`morphic.js:3173`) recurses to the root.
- `visibleBounds()` (`morphic.js:3520`) calls `allParents()`
  (`morphic.js:3237`), which recurses and `concat`s a new array at every
  level. That is O(depth²) allocation per call.
- `childChanged()` (`morphic.js:4006`) recurses to the root and does nothing.
  No class anywhere in `src/` or `libraries/` overrides it.
- `moveBy()` (`morphic.js:3530`) calls `changed()` twice for every descendant.
- `SyntaxElementMorph.fixLayout` (`blocks.js:2629`) re-lays-out and
  re-`changed()`s every ancestor block, so one keystroke in the bottom slot of
  a script touches every block above it.

Runtime-patching the page to test fixes gave:

| Patch | 1000-block load | 2500-block load | Drag mouse-move (1000 blocks) | 500-block reload |
|---|---|---|---|---|
| None | 1.2 s | 5.4 s | 153 ms | 17–18 s |
| Iterative `root` and `visibleBounds` | 0.63 s | – | 118 ms | – |
| The above, plus no-op `childChanged` | – | – | – | 5.5 s |
| The above, plus `moveBy` issuing one `fullChanged()` before and after instead of two `changed()` per descendant | 0.29 s | 0.62 s | 2.6 ms | – |

The last patch also dropped the fork's geometry sync from `changed()` (see
B1), which is part of why drag improves so much.

**A2. Autoscroll check copies the whole scripting area per drag mouse-move**
[measured in Node]. `morphic.js:11817` calls
`newMorph.contents.allChildren().some(...)`. `allChildren()` builds the full
array with recursive `concat` before `.some()` looks at the first element.
`anyChild()` already exists and short-circuits.

**A3. `getGlobalPixelColor` redraws the entire world to read one pixel**
[read]. `morphic.js:12416` builds a full-window canvas and repaints every
morph. It is called by `color / hue / … at (x, y)` and `at mouse-pointer`
(`threads.js:7028`, `7038`), so a script that scans pixels repaints the IDE
once per pixel. Drawing into a 1×1 canvas translated to the point keeps the
Chrome-crash workaround described in the comment.

**A4. Idle tree walks** [measured in Node]. `stepFrame` (`morphic.js:3383`)
visits every morph each frame with a `Date.now()` and a closure, although
blocks have `step = nop`. `fullDrawOn` has no bounds rejection below a
`FrameMorph`, so every damage rect in the scripts pane visits every block.
Each costs about 1.6 ms per frame at 16k morphs. This is noise for small
projects and a steady tax for large ones.

**A5. Tables holding sprites or processes redraw every frame** [read].
`tables.js:852–855` and `877–880` re-arm `wantsUpdate` in `drawData`.

**A6. Corral icons redraw once a second, forever** [measured]. Drawing a
sprite's icon calls `sprite.render()` (`objects.js:10115`), which stamps
`sprite.version = Date.now()` (`objects.js:3665`). The icon watches that
version (`gui.js:13418`), so one second later it sees a "change", rebuilds its
thumbnail and label, re-runs its layout and draws the sprite again. In an
idle IDE with one sprite, 19 of 300 frames repainted; with the version
restored after drawing the icon, 4 did. The cost is per sprite in the corral.

### B. Accessibility layer (fork)

There is no per-frame polling, and idle cost is nil. The cost is per change
and per block.

**B1. DOM geometry sync runs synchronously inside `changed()`**
[measured in Node with a stubbed DOM, so real cost is higher].
`morphic.js:3984` calls `syncAccessibleGeometry` (`accessibility.js:326`),
which does four style writes, an `a11yIsShowing` parent walk, a second
`visibleBounds()` and a `getAttribute`. `moveBy` triggers it twice per morph,
and the first call is before the move and wasted. A drag mouse-move on a
200-block stack went from 8.9 ms to 50.9 ms. Interleaved with the
`getBoundingClientRect` in `processMouseMove` (`morphic.js:11719`), it
probably also forces layout each mouse-move; that part is not measured.

**B2. `setAccessibleScripts` re-tags every block on every IDE layout**
[measured]. It is called from `IDE_Morph.fixLayout` (`gui.js:3061`), so it
runs on resize, on each frame of the stage-size animation, on palette refresh
and on sprite selection. It also runs on every click in the scripting area
(`gui.js:3676`). Each run walks all blocks of the current sprite, rebuilds
every label and calls `setAttribute` unconditionally.

- Tagging a 1000-block script: 110 ms, and every later `ide.fixLayout()` costs
  20 ms.
- DOM growth for that script: 194 → 2,394 nodes and 209 → 6,808 listeners.

**B3. `addChild` / `removeChild` walk the whole added subtree** [measured in
a separate run on straight stacks of `forward` blocks]. `morphic.js:3138–3168`
does this even for morphs that are not under a world. `fullCopy` adds children
bottom-up, so duplicating a 1000-block stack costs 669 ms versus 148 ms with
the hook stubbed. Grabbing a tagged script destroys all its DOM nodes and
dropping recreates them (68 ms versus 4 ms at 300 blocks).

**B4. Lists and menus** [read]. Every menu item gets a DOM node and three
listeners. `ListMorph.updateActiveDescendant` (`accessibility.js:1335`) writes
`aria-selected` on every item per selection change.

**B5. Small retention issues** [read].

- `SpriteMorph.synchScriptsFrom` (`objects.js:10600`) clears `children`
  without destroying, so tagged blocks' DOM nodes stay attached and pin the
  old block trees.
- The `children.forEach(m => m.destroy())` pattern skips every other child
  because `destroy` splices during iteration (for example
  `ScrollFrameMorph.setContents`, `morphic.js:10725`). The pattern is upstream;
  with a11y it now leaves DOM nodes behind.

#### Reducing the accessibility cost without much impact

Yes. Most of the cost is the layer doing the same work repeatedly, or doing
work nobody can observe, so it can be removed without changing what a
screen-reader or keyboard user experiences. Five changes were drafted and
tested (patches 4–8 in the patches document); the existing accessibility test
suite passes unchanged with them.

| Change | What a user could notice | Measured effect (tagged 1000-block script) |
|---|---|---|
| Write geometry to the DOM once per frame instead of inside every `changed()`, and skip unchanged values | Node positions trail the canvas by at most one frame | Scroll step 604 → 34 ms |
| Do not create DOM nodes for morphs on the hand | Nothing: a morph being dragged with the mouse has no keyboard or screen-reader role | Drag mouse-move 243 → 3 ms |
| Skip the subtree walk when adding to or removing from a morph that is not in a world | Nothing: no DOM node can exist there | Duplicate 206 → 101 ms |
| Run script tagging from layout at most once per 100 ms; leave unchanged labels alone | During a continuous window resize, a just-added block may get its node up to 100 ms late | First tagging 104 → 58 ms |
| Rewrite `aria-selected` only on list items that changed | Nothing | Not timed |

The drag and scroll figures also include the Morphic fixes (patches 1–3),
which the accessibility layer benefits from more than upstream does.

What these do not fix is the size of the parallel DOM: about 2 nodes and 6
listeners per block of the current sprite. Shrinking that does affect what
assistive technology can see, so it is a design choice rather than a free
win. The options, in increasing order of impact:

1. **One delegated listener set on the overlay root** instead of three
   closures per node. No user-visible change; removes about two thirds of the
   listeners. Medium effort.
2. **Tag only scripts that changed**, using a change signal from drops and
   edits, instead of re-walking every script. No user-visible change. Medium
   effort.
3. **Create nodes for inputs only when their block is the active item.**
   Screen-reader browse mode would list blocks but not their slots until a
   block is entered. Roughly halves the node count.
4. **Create nodes only for scripts near the active item** and represent the
   rest by their header region. Browse mode would see every script's summary
   but only the current script's blocks. This bounds the DOM regardless of
   project size, and is the only option that does.

### C. Block editor and IDE

**C1. Leak: `cameraDisabled` listeners** [measured]. `gui.js:14434` adds a
`document` listener on every `WardrobeMorph.updateList`, and `gui.js:2581` on
every `createCorral`. Neither is ever removed. The closure holds the camera
button, which holds the wardrobe, the sprite and its costumes. Fifty
`updateList` calls added 50 listeners and 3.4 MB. After "New project" and a
GC, the old sprite was still alive; without ever opening the Costumes tab it
was collected.

**C2. Undo history is unbounded** [read]. `blocks.js:9653–9676` keeps a
`dropRecord` chain of deleted block trees per scripting area for the whole
session. Block trees cost about 8 KB of heap per block (measured: 2,500 blocks
is about 20 MB).

**C3. Highlight and drag images render the entire script** [measured].
`addHighlight` (`blocks.js:5840`) and `hand.grab` draw the full script into
canvases; a 2,500-block script is 188 × 43,378 px. `fixHighlight` redoes it on
every layout change while the script is running. Canvases this tall approach
browser size limits.

**C4. Custom-block "apply" scans the whole project** [read].
`byob.js:3791` and `objects.js:9085` walk every sprite and definition with the
quadratic `allChildren()`, then flush every palette cache. This is per apply
only.

### D. Serialisation

**D1. `XML_Element.escape` is a per-character concat loop** [measured].
`xml.js:272` runs over every base64 costume and sound. It costs about 70 ms
per MB. A project with 20 costumes (18.5 MB of XML) serialises in 1.45 s, and
0.30 s once strings with nothing to escape are returned unchanged.

**D2. Costumes are PNG-encoded on every serialise** [read].
`store.js:2549` calls `toDataURL` each time. Serialisation happens on save,
on `refreshIDE` and on every zoom or language change.

### E. Interpreter and lists

**E1. Accidental quadratic paths** [measured in Node]

| Operation | Size | Time | Location |
|---|---|---|---|
| `asJSON` on `[key, value]` rows (`indexOf` + `lastIndexOf` per key) | 20k rows / 80k rows | 3.3 s / 70 s | `lists.js:1182` |
| `letter (i) of text` or `length of text` in a loop (`Array.from` on the whole string per call) | 20k characters | 5.5 s | `threads.js:5819` |
| `combine` fast path (sum, product, min, max) on a linked list | 40k items | 5.7 s, versus 0.5 ms arrayed | `threads.js:4123` |
| `append` when a later input is linked | 40k items | 5.9 s | `threads.js:3063` |
| `List.rank` on a linked list | 40k items | 5.6 s | `lists.js:703` |

For text, the fix has to keep indexing by Unicode character rather than by
JavaScript's UTF-16 code unit. The approach, drafted as patch 12: test once
whether the string contains any surrogate; if not, index it directly; if so,
build the code-point array once and remember it with the string. Results are
identical to today's, including for emoji and lone surrogates, and the
20,000-letter loop drops from 2.2 s to 2 ms. The patches document has the
details and limits.

The same indexing-a-linked-list-in-a-loop pattern appears, by reading only, in
`width` (and so `columns` / `transpose`), `shape`, `reportUniqueValues` and
`reportDistribution`.

**E2. `append` on linked lists overflows the stack** [measured in Node].
`concatenateLinkedLists` (`threads.js:3078`) recurses once per element and
throws between 5k and 10k elements.

**E3. Linked lists are expensive per node** [measured]. `new List`
(`lists.js:148`) calls `Date.now()` and allocates a `contents` array that a
linked node never uses. A million `cons` cells take 320 ms versus 62 ms
without those, and cost about 58 bytes per item versus about 5.5 for an
arrayed list. Every variadic block and every ring call also goes through this
constructor.

**E4. CSV import** [measured in Node]. `rawParseCSV` (`threads.js:6012`)
appends one character at a time. An 18 MB file takes 1.7 s and retains
290 MB; a slice-based version took 0.33 s and 85 MB.

**E5. Sorting** [measured in Node]. `reportIsBefore` allocates a 14-element
array and classifies both operands on every comparison (`threads.js:2911`).
A million numbers take 0.88 s versus 0.27 s with a typed fast path. Ties
between rows call `cdr()`, which copies the row.

**E6. Per-call overhead** [read, except where noted]

- Custom-block calls run `tagExitBlocks` over the whole definition body on
  every call (`threads.js:2174`), which hurts recursive reporters most.
- Loop bodies rebuild `blockSequence()` every iteration (`threads.js:3595`).
- Every ring evaluation `fullCopy`s its blocks (`threads.js:1575`).
- `snapEquals` allocates an array and a closure per comparison: 35–65 ns
  versus about 1.5 ns with a number fast path [measured in Node].

### F. Stage and sprites

All by reading; none of these were timed.

**F1. `touching color?` draws the whole stage per call.** `objects.js:6762`
calls `fancyThumbnail` (`objects.js:12358`), which also calls
`morph.fullImage()` twice per child (lines 12406 and 12409) instead of reusing
the first. With N clones each sensing colour this is O(N²) canvases per frame.

**F2. `Costume.flipped()` allocates a canvas on every render.**
`objects.js:14237`, called from `render` at 3641. It affects any
left-right-style sprite facing left, per frame.

**F3. Sprite-owned watchers rebuild their label at 10 Hz.**
`WatcherMorph.updateLabel` (`objects.js:15971`) compares the sprite's
`version` with the watcher's own unrelated `version`, so the test is always
true and the label morph is destroyed and recreated each update.

**F4. `setEffect` always re-renders** (`objects.js:7605`), even when the value
is unchanged or the effect is ghost, which only needs alpha. The per-pixel
path allocates an array per pixel.

**F5. Leak: `activeSounds`.** `doPlaySoundAtRate` (`threads.js:4414`) pushes a
source per call and never prunes, so a loop playing sample lists grows without
bound, each entry pinning an `AudioBuffer`.

**F6. Video capture** (`objects.js:11298`, `video.js:100`) reads back and
copies the full frame every stage step, about 1.4 MB of garbage per step, even
when no motion block has been used.

**F7. Smaller items.**

- `positionTalkBubble` runs on every motion primitive and does parent walks
  before checking whether a bubble exists (`objects.js:7700`).
- Generic `when` hats are re-collected from every sprite and clone several
  times per frame (`objects.js:11326`).
- `removeAllClones` is O(N²) (`objects.js:11676`).
- Drawing with the pen invalidates `cachedPenTrailsMorph`, so each colour
  sense after a draw rebuilds a stage-size canvas (`objects.js:10951`).
- `floodFill` allocates an array per visited pixel (`objects.js:8113`).

### G. Execution Log (fork)

All by reading.

- It records one entry per clicked run, not per block, and is capped at 500
  entries, so interpreter overhead is small.
- The `startProcess` wrapper (`execution-log.js:1799`) runs `topBlock()` and a
  linear `findProcess` on every process start, even when logging is off.
  Checking `isClicked` first avoids that.
- Each entry holds a `fullCopy` of the script, a script picture, a live
  reference to the result list, the receiver (which can pin a deleted clone),
  and a 320-px stage snapshot of about 0.3 MB when the stage changed. At the
  cap that is up to roughly 150 MB.
- Every entry's morphs are stepped every frame whether or not the log is
  visible, and `fixLayout` over all entries runs twice per run.

## Recommended fixes

### Quick wins (under an hour each, low risk)

Fixes 1–17 and the talk-bubble half of 19 have a tested draft in the patches
document, which uses its own numbering. That document also has drafts for four items from the lists
below: batched geometry sync, no DOM nodes on the hand, the corral-icon loop
(A6) and the undo cap.

| # | Fix | Effect |
|---|---|---|
| 1 | Make `Node.root` and `Morph.visibleBounds` iterative parent-pointer loops with no arrays (A1) | 1000-block load 1.2 s → 0.63 s; no behaviour change |
| 2 | Stop `changed()` and `childChanged()` walking to the root when nothing overrides `childChanged` (A1) | With #1, 500-block reload 17 s → 5.5 s |
| 3 | In `Morph.moveBy`, issue one `fullChanged()` before and after and move children without per-child `changed()` (A1) | Drag mouse-move 153 ms → about 3 ms; 2500-block load 5.4 s → 0.6 s |
| 4 | Remove the `cameraDisabled` listener leak with one static listener (C1) | Old projects become collectable |
| 5 | Early-out in `XML_Element.escape` when nothing needs escaping (D1) | Save of media-heavy projects about 4.8× faster |
| 6 | `asJSON`: use a `Set` for the uniqueness test (E1) | 70 s → milliseconds at 80k rows |
| 7 | `letter of` / `length of text`: index directly when the string has no surrogate pairs, or memoise the last array (E1) | Quadratic → linear |
| 8 | Call `itemsArray()` once in `reportListAggregation`, `reportConcatenatedLists`, `rank`, `width`, `shape` (E1) | Quadratic → linear on linked lists |
| 9 | Build `concatenateLinkedLists` iteratively (E2) | No stack overflow |
| 10 | Use `anyChild` in the autoscroll check (A2) | Removes a full-tree copy per drag mouse-move |
| 11 | Reuse `fimg` in `fancyThumbnail` (F1) | Halves canvases per `touching color?` |
| 12 | Fix the `WatcherMorph.updateLabel` version comparison (F3) | Stops 10 Hz label rebuilds |
| 13 | Return early from `setEffect` on an unchanged value; skip the pixel pass for ghost (F4) | Fewer full sprite re-renders |
| 14 | Prune ended sources in `doPlaySoundAtRate` (F5) | Fixes the leak |
| 15 | Read one pixel through a 1×1 canvas in `getGlobalPixelColor` (A3) | Removes a full IDE repaint per call |
| 16 | a11y: return early in `addChild` / `removeChild` hooks when the receiver is not under a world (B3) | Duplicate 669 ms → about 150 ms at 1000 blocks |
| 17 | a11y: skip `setAttribute` when the label is unchanged; update only the previous and new item in `updateActiveDescendant` (B2, B4) | Less DOM churn |
| 18 | Execution Log: check `isClicked` and log-active before `findProcess` (G) | No cost when off |
| 19 | Move the `!bubble` check to the top of `positionTalkBubble`; single-pass `removeAllClones` (F7) | Less per-move overhead |

Fix #3 changes which damage rectangles are reported (one full-bounds rect
instead of many small ones), so it needs a visual check for redraw artefacts.
Fixes #1–#3 and #10 touch upstream `morphic.js`; they are small enough to
carry as a patch or offer upstream.

### Medium (a day or so each)

- **a11y: batch geometry sync.** Mark morphs dirty in `changed()` and flush
  once per frame after `updateBroken`; cache the last written values; skip
  morphs on the hand (B1).
- **a11y: tag scripts lazily.** Take `setAccessibleScripts` out of
  `IDE_Morph.fixLayout`; tag on focus entering the scripting area or on drop,
  and only scripts that changed (B2). Longer term, only materialise DOM nodes
  near the active item.
- **a11y: move, don't rebuild, DOM nodes on reparent** within the same world
  (B3).
- **Stop the layout cascade early.** `SyntaxElementMorph.fixLayout` could skip
  predecessors whose geometry does not depend on the next block and jump to
  the enclosing C-slot or top block (A1). This removes the remaining
  super-linear cost after fixes #1–#3.
- **Cap undo history** at around 100 records per scripting area (C2).
- **Cache costume data URLs** keyed by costume version (D2).
- **Clip highlights and drag images** to the visible area, or draw the
  highlight as an outline path (C3).
- **List constructor:** replace `Date.now()` with a global change counter and
  share one empty `contents` for linked nodes (E3). `List.version()` is
  combined with costume timestamps, so that needs care.
- **Sorting fast paths** for homogeneous numbers and text (E5); tie order may
  change.
- **CSV parser** using `indexOf` / `slice` (E4).
- **Cache per-definition exit blocks and per-block sequences**, invalidated on
  edit (E6).
- **Execution Log:** virtualise to visible entries, snapshot results to a
  bounded preview, and do not step hidden entries (G).
- **Stage:** mirror with `ctx.scale(-1, 1)` instead of `flipped()` (F2);
  restrict `touching color?` to the overlap rectangle (F1); capture video only
  when motion was recently queried (F6); cache generic hats per scripting area
  (F7).

### Large or risky (not recommended now)

- Tracking which morphs actually step, and culling in `fullDrawOn` (A4).
- Caching ring copies instead of `fullCopy` per evaluation (E6): contexts are
  user-mutable.
- Lazy capture of `caller` / `continuation` in stored closures: a ring kept in
  a global currently retains the stack that created it.

## Checked and found fine

- No per-frame accessibility work; the focus ring is an ordinary morph.
- Damage-rect condensing is capped; `TableMorph` is virtualised;
  `ListWatcherMorph` is capped at 100 cells.
- Text measurement uses a shared context and runs only in `fixLayout`.
- Sprite re-rendering is lazy; `changed()` is suppressed under warp.
- Sprite-to-sprite `touching` tests bounding boxes before reading pixels.
- Clones share costumes, sounds and usually scripts, and are released when
  removed.
- Costumes hold one canvas and no data URL.
- Watchers update at 10 Hz and corral icons at 1 fps.
- `closestAttachTarget` takes 1–6 ms at 250–1000 blocks.
- The XML parser handles 18 MB in about 5 ms; a 100k-item list adds about
  1 MB of XML.
- The serialiser's object map is reset after load; local backup is written
  only on project replacement.
- Context chains are released when a process ends; terminated processes are
  dropped each step.
- `map`, `keep`, `combine` on arrayed lists, hyper-operations, `reshape` and
  `crossproduct` are linear.

## Not covered

- GPU-backed canvas behaviour. Device pixel ratio 2 was measured, but only in
  headless Chrome with software rendering.
- Real screen-reader cost of the accessibility DOM.
- Mobile browsers, Safari and Firefox.
- Sound, microphone and video beyond reading the code.
- Fixes without a draft patch were not prototyped; their effect figures,
  where given, come from equivalent isolated code.
