# Snap! memory & performance audit

*December 2026, against v12.3.6-a11y.2 (this fork: upstream Snap! v12.3.6
plus the accessibility layer and the Execution Log extension).*

This audit covers rendering (Morphic), the accessibility layer, data-heavy
primitives (lists, text, JSON/CSV, sorting), and project load and save. Each
finding is tagged as **measured** (profiled in headless Chromium) or
**code-read** (found by reading the code, not benchmarked). The quick wins are
implemented in this branch. The remaining findings are ranked under
[Recommended next steps](#recommended-next-steps).

## TL;DR

* **Leak: replacing a project kept the whole previous project in memory.**
  `SnapSerializer` held the last loaded scene, its object table and its media
  until the next load. After opening the 4 MB CS10 fixture and choosing
  "New project", the heap stayed at 24 MB, with all 95 custom blocks, about
  2,000 blocks and 14 costumes still reachable. It now drops to 8 MB. Fixed.
* **Scrolling or dragging a large scripting area was O(morphs × depth).**
  `moveBy()` called `changed()` twice for every morph in the moved subtree.
  Each call walked up to the root three times (`root()`, `visibleBounds()`
  via a quadratic `allParents()`, and the `childChanged()` relay). Nested
  command blocks are children of the block above them, so depth grows with
  script length. The a11y layer then restyled every parallel DOM node twice
  per move. With about 2,000 blocks, one scroll step took **223 ms; it now
  takes 42–46 ms**. Fixed.
* **Several data primitives were quadratic:**
  * `letter (i) of text` and `length of text` copied the whole string into
    an array on every call. Looping over a 20k-character text took
    **2.2 s; it now takes 2 ms**.
  * JSON export of dictionaries checked key uniqueness in O(k²):
    **312 ms → 6 ms** for 10k keys.
  * The XML parser built text nodes one character at a time: **95 ms →
    2–5 ms** for a 300k-item list.
  * XML escaping walked every character of megabytes of base64 media:
    **255 ms → 2 ms** for 2 MB.

  All fixed, with identical results.
* **Remaining large costs** (see the
  [next steps](#recommended-next-steps)):
  * The Execution Log re-lays out and rebuilds every entry, and keeps large
    objects per entry.
  * The a11y layer re-tags the whole scripting area on every IDE
    `fixLayout()` and click, and recreates DOM nodes when a script is
    dragged.
  * Scrolling large tables is still slow.

## How this was measured

* **Benchmark harness.** Playwright with headless Chromium at 1400×900 and
  the service worker blocked. Interactions were driven synchronously through
  `world.doOneCycle()`, `HandMorph.processMouseMove()` and similar calls, so
  the numbers measure JS and canvas work, not frame pacing.
* **Allocation counters.** An init script counted canvas allocations,
  `getImageData` readbacks, `createElement` and `setAttribute` calls.
* **Memory.** Heap size from CDP `Runtime.getHeapUsage` after a forced GC.
  Live instance counts from `Runtime.queryObjects`. Retainer paths from a heap
  snapshot.
* **CPU profiles.** CDP `Profiler`, sampled at 100 µs.
* **Workloads:**
  * the 4.3 MB `tests/fixtures/CS10_SP22_Final_Main.xml` (95 custom
    blocks);
  * a synthetic scripting area of 50 scripts × 20 command blocks, each with
    a nested reporter: 2,050 blocks and about 18k morphs;
  * synthetic lists, tables and texts at the sizes given below.
* **Regression checks:**
  * *Rendering:* after each interaction (scrolling, dragging, dropping,
    moving sprites, moving dialogs and menus, resizing the stage and
    palette, app mode), the incrementally redrawn canvas was compared with
    a full redraw. The old and new code give the same results, apart from
    the ±1–2 level antialiasing noise the old code also shows.
  * *Data:* the same data cases ran on the old and new builds, with
    identical outputs. These covered emoji and lone surrogates,
    out-of-range, fractional and `last` indexes, mixed-type sorts, JSON
    corner cases, escaping, nil list items, and saving the 4 MB project.
  * *Tests:* the whole Playwright suite passes, including the new
    `tests/specs/90-performance.spec.js`. All six of its tests fail on the
    old code.

## Results (before → after this branch)

| Scenario | Before | After |
|---|---:|---:|
| Heap after "New project" following the 4 MB project | 24.3 MB | **7.8 MB** (boot: 6.2 MB) |
| Old project's blocks still alive after "New project" | 2,254 blocks, 95 definitions | **0** (only the new project's) |
| Scroll step, 2,050-block scripting area | 223 ms, 7,342 `setAttribute` | **42–46 ms**, 6 |
| Idle frame, same area (≈18k morphs) | 3.0 ms | **1.4–1.6 ms** |
| Idle frame, 4 MB project | 0.134 ms | **0.057 ms** |
| `IDE_Morph.fixLayout()`, same area | 57 ms, 4,055 `setAttribute` | 50 ms, 3 |
| Palette category switch, same area | 29 ms, 4,129 `setAttribute` | **17 ms**, 78 |
| Drag: per mouse move, 2,050 blocks | 17 ms | **11 ms** |
| Build the 2,050 blocks (block construction / layout) | 528 ms | **395 ms** |
| Load the 4 MB project | 528 ms | **392 ms** |
| Save (serialize) the 4 MB project | 311 ms | **124 ms** |
| `letter i of` loop over a 20k text | 2,189 ms | **2.3 ms** |
| `length of text` ×2000 on a 20k text | 220 ms | **0.5 ms** |
| `sort` a 3000×20 table (list of lists) | 152 ms | **43 ms** |
| JSON export of a 10k-entry dictionary | 312 ms | **6 ms** |
| Serialize a 300k-item list | 95 ms | **26 ms** |
| Parse that XML (1.9 MB) | 95 ms | **2–5 ms** |
| XML-escape 2 MB of base64 (×5) | 255 ms | **2 ms** |
| `sum` (combine) of a 5k *linked* list | 28 ms | **0.8 ms** |

These were fine before and are unchanged:
* boot (≈0.8 s, 6 MB heap);
* a 100k warp-loop iteration (≈165 ms);
* numbers 1–200k, hyperized sum, sort of 200k numbers, split/join of 50k
  words, CSV export and import of 200×200 (all under 10 ms);
* opening a 5k-item list watcher (≈10 ms);
* palette scrolling (≈5 ms per step).

## Fixed in this branch

### Memory

1. **The previous project stayed alive after replacing it** — measured.
   * *Cause:* `SnapSerializer` keeps `scene`, `objects` and `mediaDict` from
     the last load. The retainer path was
     `IDE_Morph.serializer.scene.stage.globalBlocks[…]`, so the whole old
     project, with its blocks, costumes and sounds, stayed reachable until
     the next load. Saving also sets `serializer.scene` (`Scene.toXML`), so
     the last-saved scene was pinned the same way.
   * *Fix:* at the end of `IDE_Morph.openProject()`, point
     `serializer.scene` at the scene that is now current, and clear
     `objects` and `mediaDict` (`src/gui.js`).
   * *Why this is safe:* sprite export still finds a scene to number
     sprites against, and stand-alone media modules are still loaded
     *before* the project that uses them.
2. **Parallel DOM nodes leaked when a reporter was dropped into a slot** —
   measured: 10 of 10 dropped reporters left a node behind.
   * *Cause:* `SyntaxElementMorph.replaceInput()` swaps the old slot out of
     `children` without `removeChild()`. The slot's DOM node, and the three
     listeners that keep the old slot alive, stayed in the overlay. Screen
     readers still saw them as stale "textbox"es.
   * *Fix:* tear the node down with `destroyAccessibleElementTree()`
     (`src/blocks.js`). `SpriteMorph.synchScriptsFrom()` has the same
     pattern and got the same fix (`src/objects.js`).

### Rendering (Morphic core, benefits upstream too)

3. **`moveBy()` is batched** (`src/morphic.js`).
   * *Change:* a morph with children now reports its frame-clipped full
     bounds as damage once before and once after the move. Its descendants
     are translated by `silentMoveSubtreeBy()`, which still re-syncs their
     parallel DOM nodes and the focus ring.
   * *Exceptions:* descendants that override `moveBy`, `changed` or
     `childChanged` (sprites, pen trails, the hand) still get a real
     `moveBy()`.
   * *Effect:* a move now reports 3–4 damage rectangles instead of 2 per
     morph. In the regression test, a 10-block script went from 358 to 4.
4. **One owner-chain walk per `changed()`.**
   * *Change:* `changed()` now walks up once, computing the world, the
     frame-clipped bounds and the nearest owner that actually overrides
     `childChanged()`.
   * *Why:* no Snap! code overrides `childChanged()`, but every
     `changed()` relayed it all the way to the world.
   * *How the default relay is recognized:* it is marked with
     `childChanged.isDefaultRelay`. Any override, including a replacement
     of the default itself, is still called with the same argument the
     relay would have passed.
5. **`allParents()`, `allChildren()` and `visibleBounds()` no longer
   allocate quadratically.** They used to build arrays by concatenating at
   every level, so the cost was O(n·depth) or O(depth²) per call.
   * `visibleBounds()` now walks up without allocating.
   * The other two collect into a single array, in the same order as
     before.
   * `allChildren()` is used everywhere, including a11y re-tagging,
     layout and drop targets.
6. **`stepFrame()` fast path.** Morphs whose `step` is the default `nop`,
   with no `fps` and no `onNextStep`, now just step their children. That is
   almost every morph. It skips the `Date.now()` call and the closure per
   morph per frame, which halves the idle frame cost on big projects.
7. The drag auto-scroll check uses `anyChild()` instead of
   `allChildren().some()`.

### Accessibility layer

8. **`syncAccessibleGeometry()` skips unchanged writes.**
   * It writes `left/top/width/height` only when the value differs from the
     last value written, and toggles `aria-hidden` only on change.
   * It computes the parent's bounds once instead of twice.
   * Effect on scrolling the 2,050-block area: 7,342 → 6 attribute writes
     per step.
9. **`updateAccessibleElement()` skips unchanged labels.** Writing an
   attribute with its current value is still a DOM mutation and an
   accessibility-tree update. `fixLayout()` and palette refreshes re-label
   every tagged item, so this took 4,055 writes per `fixLayout()` down to 3.
10. **`setAccessibleScripts()` walks each script once.** It used to call
    `scriptLines(top)` twice per script.

### Data

11. **Text indexing** (`Process.prototype.stringCharacters()`,
    `src/threads.js`).
    * `letter i of` and `length of` used to copy the text into an array of
      code points on every call (`Array.from`).
    * Now, if the text has no surrogates, the text itself is indexed: UTF-16
      units are characters. Only texts with surrogates go through
      `safeStringArray()`.
    * The last answer is cached, so a loop over the same text is O(1) per
      letter. Results are identical, including for emoji.
12. **Sorting lists of lists** (`reportIsBefore`). It compared rows by
    recursing on `cdr()`, which copies the rest of an arrayed row for every
    column of every comparison. It is now an index loop with the same
    ordering (longer rows first, then column by column, equal rows count as
    "before").
13. **`List.asJSON()`** checks key uniqueness with a `Set`. It used
    `indexOf`/`lastIndexOf` for each key.
14. **`reportListAggregation`** (fast `combine` for sum, product, min and
    max) iterates the items array. It used `at(i)`, which is O(i) on linked
    lists.
15. **XML.**
    * `XML_Element.escape()` returns the input unchanged when there is
      nothing to escape. That is the common case for base64 costumes and
      sounds and for CSV-encoded lists, and is what makes saving much
      faster.
    * `parseStream()` copies text up to the next tag in one slice, instead
      of appending one character at a time.

## Recommended next steps

Ranked by expected impact. Effort: **S** is a few lines, **M** is a day or
less, **L** needs design.

### High

1. **Execution Log scales with the number of entries** — code-read. It is
   off by default, but in a classroom session it reaches its 500-entry cap.
   * `ExecutionLogMorph.addEntry` and `ExecutionLogEntryMorph.update` call
     `log.fixLayout()`, which repositions, resizes and re-lays out *every*
     entry, twice per clicked run (start and finish). A list result is a
     `ListWatcherMorph` of up to about 300 morphs. *Fix (M):* lay out only
     the changed entry and shift the ones below it.
   * Dragging the log's resize handle calls `ide.fixLayout()` on every
     mouse move. Every entry then re-renders its script picture and
     rebuilds its result watcher or table. *Fix (S):* move only the frame
     during the drag and rebuild on mouse-up.
   * **Memory per entry:**
     * a `fullCopy()` of the script and its rendered picture;
     * the *live* result: a million-item list stays alive for as long as
       the entry does;
     * for command scripts, a stage picture from `stage.thumbnail`, which
       is retina-sized (up to about 1.2 MB each on 2× displays), plus a
       second scaled canvas in narrow panes.

     *Fix (M):* store stage pictures non-retina or as compressed blobs,
     cap the log by total bytes as well as by count, and drop old results
     and pictures, or keep them behind a `WeakRef`.
   * Each clicked command run renders the stage twice and reads it back
     with `getImageData` to detect changes. *Fix (S):* use a non-retina
     thumbnail, and skip when no sprite or pen-trail version changed.
   * `ExecutionLogMorph.stepFrame` steps every entry (and every result
     `TableMorph.update()`) every frame, even when hidden. *Fix (S):* skip
     when the log isn't visible.
2. **The a11y layer re-tags the whole scripting area on every IDE
   `fixLayout()` and every click in it** — measured: about 7 ms of the
   50 ms `fixLayout()` with 2,050 blocks, plus labels.
   * `setAccessibleRegions()` → `setAccessibleScripts()` recomputes
     `blockAccessibleLabel` / `argLabel` for every block and input.
   * It runs on window resize and on each frame of the palette and stage
     resize animations. It also runs on `refreshPalette` (every category
     click) and on every mouse-down in the scripting area, via
     `focusFromClick` → `scriptsSetCurrentFromMorph`.
   * *Fix (M):* a dirty flag on the `ScriptsMorph`, set by
     add/drop/edit/undrop. Skip re-tagging for palette-only refreshes, and
     on a click re-tag only the clicked script.
3. **Dragging recreates the dragged script's DOM nodes, three times** —
   measured: 81 `createElement` calls each on grab and drop for a 21-block
   script; grab is about 60 ms and drop about 43 ms with 2,050 blocks.
   * `HandMorph.grab` → `add()` → `removeChild` tears the nodes down;
     `addChild` to the hand rebuilds them; the drop does it again.
   * *Fix (S):* in `createAccessibleElementTree()`, return early while the
     morph's root is the hand. *Better (M):* re-parent the existing element
     instead of rebuilding it.
4. **Tables scroll slowly** — measured: a 200×200 `TableDialogMorph` takes
   about 35–40 ms per scroll step and about 95 ms to open.
   `TableMorph.drawData()` re-renders all visible cells on every scroll.
   *Fix (M):* blit the already-rendered part and draw only the newly
   exposed rows and columns, or cache rendered cells per (row, column,
   version).

### Medium

5. **Damage handling** (upstream, code-read). There are two problems:
   * `WorldMorph.condenseDamages()` merges in a single O(n·m) pass, so
     merged rectangles can still overlap and be painted twice.
   * `Morph.fullDrawOn()` visits every child even outside the clip
     rectangle. Only `FrameMorph` prunes.

   After fix #3 there are far fewer rectangles. *Next (M):* prune subtrees
   whose `fullBounds` (cached per frame) miss the damage rectangle.
6. **`ScriptsMorph.step` computes `closestAttachTarget()` every frame while
   dragging** (upstream). It collects attach targets from every block in
   the scripting area, so it is the main remaining cost of a drag move: about
   11 ms per move with 2,050 blocks. *Fix (S/M):* compute the attach-target
   list once when the drag starts.
7. **The a11y tree hooks walk subtrees that aren't in a world.**
   * `addChild`, `addChildFirst` and `removeChild` walk the whole added or
     removed subtree, even off-world, e.g. while blocks or palettes are
     built.
   * `destroy()` walks the subtree, then `removeChild()` walks it again.
   * *Fix (S):* bail out early unless the new owner's root is the world.
8. **Three listener closures per tagged node** (a11y). Each node has its
   own `focusin`/`focusout`/`click` closures and nine inline styles, and
   palette refreshes rebuild every node. *Fix (M):* a single delegated
   listener on `world.a11yRoot` that dispatches via `event.target.morph`,
   plus a CSS class instead of inline styles. This is the biggest memory
   win for the overlay.
9. **Forced layout on mouse-down** (a11y). `focusFromClick()` calls
   `getBoundingClientRect()` right after the overlay's style writes.
   *Fix (S):* cache the canvas rectangle in `updateAccessibilityRoot()`,
   which already listens for resize and scroll.
10. **Sounds keep large decoded copies** (code-read). Once `samples` is
    reported, a `Sound` keeps three copies until the project is closed: the
    base64 source, the decoded `AudioBuffer` (about 10 MB per stereo
    minute), and `cachedSamples` as a `List` of doubles (about twice the
    buffer). That cached list is also shared, and scripts can mutate it.
    *Fix (S/M):* cache a typed array and hand out fresh lists.
11. **Undo history is unbounded** (code-read). The `ScriptsMorph.recordDrop`
    chain keeps every deleted or replaced block alive. *Fix (S):* cap it,
    e.g. at 100 records.
12. **The "atomic" (compiled) HOFs deep-copy variable frames once per item**
    (code-read). `reportAtomicMap` and its siblings call `this.capture()`
    for every element, which clones the frame chain. *Fix (S):* capture once
    before the loop. Verify the semantics of compiled reporters first.
13. **`append` with a linked first list is recursive** (code-read).
    `concatenateLinkedLists()` recurses once per element, so very long
    lists can overflow the stack, and `cdr()` on arrayed lists inside it
    makes it O(n²). *Fix (S):* build the result iteratively with a tail
    pointer.
14. **Canvas readbacks without `willReadFrequently`** (code-read).
    Touching-color checks, `isTransparentAt` hit-tests over sprites,
    graphic effects, and the Execution Log's stage signature all read
    canvases back. *Fix (S):* pass `{willReadFrequently: true}` for scratch
    canvases that are only read, never for on-screen ones.

### Low

15. `Costume.flipped()` allocates a new canvas and a new `Costume` on every
    render for left-right rotation when facing left. *Fix:* cache it per
    costume version.
16. `say` in a loop builds a new speech bubble every frame. *Fix:* skip
    when the same atomic data is already shown.
17. Each block highlight allocates two canvases, and the dragged script is
    rendered twice on grab (once for the shadow).
18. `List`'s constructor calls `Date.now()` and allocates an empty array
    even for cons cells. This matters for `Costume.pixels()` (about 173k
    lists per 480×360 costume), `asChunksOf`, `crossproduct` and `reshape`.
19. Every save re-encodes each costume as a PNG data URL. *Fix:* cache the
    URL per `costume.version`.
20. `ListWatcherMorph.update` → `CellMorph.fixLayout` cascades a full
    re-arrangement of up to 300 cells for each changed cell.
21. `XML_Serializer.flush` `delete`s the id property from every object it
    serialized. This possibly sends lists and blocks into V8 dictionary mode
    (speculative, not measured).

### Investigated and found fine

* **`WatcherMorph.updateLabel()`.** It compares an object's render
  `version` with the watcher's value `version`, which looks like it would
  rebuild the label on every update. Measured on a sprite-local variable
  watcher, it allocated no canvases per update. Worth a closer look, but not
  a confirmed problem.
* **The a11y live region.** It reuses one node, so announcements don't
  accumulate.
* **`Process` continuation capture and `VariableFrame` lookup** are cheap.
* **The Execution Log's `removeTerminatedProcesses` wrapper** is O(processes)
  per frame.
* **`video.js`** preallocates its frame buffers.

## Suggested order of work

1. Execution Log quick fixes: rebuild on resize mouse-up, non-retina stage
   pictures, skip stepping when hidden, cap by bytes (next steps 1).
2. A11y quick fixes: no element tree while held by the hand, cached canvas
   rectangle, early-out for off-world hooks (next steps 3, 7, 9).
3. A dirty flag for scripting-area re-tagging, and event delegation for the
   overlay (next steps 2, 8).
4. Caching the drag attach targets (next steps 6), then table scrolling
   (next steps 4).
5. The memory items: sounds, undo cap, compiled HOFs (next steps 10–12).

`tests/specs/90-performance.spec.js` guards the fixes in this branch. It
asserts retained objects, damage-rectangle counts, DOM-mutation counts and
stale-node counts rather than timings. Its two timing checks use limits far
above the fixed code and far below the old quadratic behavior.
