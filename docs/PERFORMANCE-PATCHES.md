# Snap! performance: draft patches

Companion to [PERFORMANCE-AUDIT.md](PERFORMANCE-AUDIT.md). These are drafts
for review; none of them is applied to `src/`.

## Status of these drafts

Patches 4–8 (accessibility) and 12 (text indexing) have since been opened as
pull requests #9–#14, each measured on its own against `main`. Patch 5 there
omits the hunk that depends on patch 3. #15 is a follow-up to patch 12 that
counts text by grapheme cluster.

- All 23 patches were applied, in order, to a scratch copy of this repository
  and tested there. The combined diff applies cleanly to `main` with
  `git apply`.
- **Order matters for a few.** Patch 5 edits lines added by patch 3, and patch
  8 edits lines added by patch 4. Patches 9–23 are independent of each other
  and of 1–8.
- Patches 1–3, 15 and 20 touch upstream Morphic code. The rest of
  `morphic.js` changes (4, 5, 8) are to the fork's accessibility hooks.
- Line counts are small: only patch 3 is over 50 added lines (63).

## How they were checked

| Check | Result |
|---|---|
| Existing Playwright suite in `tests/` | 39 passed, 22 skipped, before and after (same as unpatched) |
| Canvas after each of 22 editor and stage operations, compared with the unpatched build, at device pixel ratio 1 and 2 | Identical with patches 1–3. With all 23, identical except a sub-pixel anti-aliasing difference in one 60-px tile over the logo after moving a dialog; the unpatched build shows the same kind of run-to-run variation in that area |
| Return values of every patched primitive, compared with the unpatched build on the same inputs | Identical, except `getGlobalPixelColor` (see patch 20) |
| Syntax (`node --check`) on all of `src/` | Clean |

Not checked: real screen readers, browsers other than Chrome, touch input,
sound playback (patch 19) and camera hardware (patch 9) beyond calling the
code paths.

## Combined effect

Headless Chrome, 1440×900. "Script" is one stack of 1000 blocks (200 groups of
5) unless stated. Before and after were run back to back on an otherwise idle
machine.

| Operation | Before, ratio 1 | After, ratio 1 | Before, ratio 2 | After, ratio 2 |
|---|---|---|---|---|
| Load the script into the scripting area | 1.08 s | 0.35 s | 1.04 s | 0.33 s |
| Load a 2500-block script | 5.5 s | 0.80 s | 5.6 s | 0.81 s |
| One mouse-move while dragging the script | 157 ms | 3 ms | 160 ms | 7 ms |
| Duplicate the script | 237 ms | 104 ms | 245 ms | 100 ms |
| Reload a project with one 500-block script (what a zoom change does) | 18.3 s | 1.6 s | 18.3 s | 1.7 s |
| Pick the script up (builds the drag image) | 0.53 s | 0.55 s | 1.0 s | 1.0 s |
| "Running" highlight | 0.31 s | 0.31 s | 0.74 s | 0.79 s |

With the accessibility layer having tagged the same script (ratio 1):

| Operation | Before | After |
|---|---|---|
| Scroll the scripting area one step | 604 ms | 34 ms |
| One mouse-move while dragging | 243 ms | 3 ms |
| Duplicate | 206 ms | 101 ms |
| Drop | 136 ms | 96 ms |
| First tagging pass | 104 ms | 58 ms |
| `ide.fixLayout()` | 32 ms | 26 ms |
| Edit a slot in the top block | 41 ms | 41 ms |

Picking up and highlighting are unchanged because their cost is drawing the
whole script into a canvas (audit finding C3), which none of these patches
addresses. Interpreter and list benchmarks that the patches do not touch
(`map`, `for each`, warped loops, pen drawing) are unchanged within noise.

## Indexing text by character

`letter (i) of text` and `length of text` must count Unicode characters, not
JavaScript's UTF-16 code units, or emoji and other characters outside the
Basic Multilingual Plane are split in half. Snap! does this today with
`Array.from(str)`, which is correct but copies the whole string on every
call.

Patch 12 keeps exactly the same answers and removes the copying:

1. **Test once whether the string contains any surrogate** (`/[\uD800-\uDFFF]/`).
   If it does not, every character is one code unit, so `str[i - 1]` and
   `str.length` are already correct. This covers nearly all text.
2. **If it does, build the code-point array once** and remember it together
   with the string. Later calls with the same string reuse the array.
3. The remembered entry is a single slot, replaced when a different string is
   indexed, so memory is bounded by one string.

What "character" means is unchanged: a code point, as `Array.from` defines it.
A lone surrogate is still one character. A sequence such as a family emoji
joined with zero-width joiners is still several characters. Counting those as
one would need `Intl.Segmenter` (grapheme clusters); that is a behaviour
change for existing projects and is not part of this patch, but
`indexableText` is the one place it would go.

Limits: the cache helps when the same string is indexed repeatedly, which is
the loop case. Alternating between two long emoji-bearing strings on every
call rebuilds the array each time, which is no worse than today. Strings over
100 million characters keep the existing fallback in `safeStringArray`.

## Patches

| # | Patch | Files | Lines | Audit finding |
|---|---|---|---|---|
| 1 | Iterative root, allParents and visibleBounds | `src/morphic.js` | +16 −8 | A1 |
| 2 | Stop the no-op childChanged walk | `src/morphic.js` | +12 −3 | A1 |
| 3 | One damage rectangle per moveBy | `src/morphic.js` | +63 −3 | A1 |
| 4 | a11y: skip the subtree walk for morphs that are not in a world | `src/morphic.js` | +6 −3 | B3 |
| 5 | a11y: write geometry to the DOM once per frame | `src/accessibility.js`, `src/morphic.js` | +43 −7 | B1 |
| 6 | a11y: throttle script tagging and skip unchanged labels | `src/gui.js` | +26 −5 | B2 |
| 7 | a11y: only rewrite aria-selected on list items that changed | `src/accessibility.js` | +4 −3 | B4 |
| 8 | a11y: no DOM nodes for morphs while they are being dragged | `src/morphic.js` | +4 −2 | B1/B3 |
| 9 | Remove the leaking cameraDisabled listeners | `src/gui.js` | +18 −17 | C1 |
| 10 | Fast path in XML_Element.escape | `src/xml.js` | +3 −0 | D1 |
| 11 | Linear uniqueness test in List.asJSON | `src/lists.js` | +2 −5 | E1 |
| 12 | Index text by code point without copying it on every call | `src/threads.js` | +24 −6 | E1 |
| 13 | Do not index into linked lists inside loops | `src/lists.js`, `src/threads.js` | +14 −13 | E1 |
| 14 | Iterative concatenateLinkedLists | `src/threads.js` | +14 −19 | E2 |
| 15 | Short-circuit the autoscroll check while dragging | `src/morphic.js` | +1 −1 | A2 |
| 16 | Render each stage child once in fancyThumbnail | `src/objects.js` | +1 −1 | F1 |
| 17 | Rebuild a sprite watcher's label only when the sprite is renamed | `src/objects.js` | +5 −3 | F3 |
| 18 | Do not re-render a sprite when an effect is set to its current value | `src/objects.js` | +6 −2 | F4 |
| 19 | Release finished sounds in doPlaySoundAtRate | `src/threads.js` | +6 −2 | F5 |
| 20 | Draw one pixel, not the whole world, in getGlobalPixelColor | `src/morphic.js` | +11 −8 | A3 |
| 21 | Return early from positionTalkBubble when there is no bubble | `src/objects.js` | +10 −6 | F7 |
| 22 | Stop corral icons from re-rendering once a second forever | `src/objects.js` | +4 −1 | A6 |
| 23 | Cap the undo history at 100 steps per scripting area | `src/blocks.js` | +12 −1 | C2 |

### Patch 1. Iterative root, allParents and visibleBounds

- **Finding:** A1
- **Files:** `src/morphic.js` (+16 −8)

**Why.** `root()` recursed, and `visibleBounds()` called `allParents()`, which recursed and `concat`-ed a new array at every level. Both run on every `changed()`. The three functions keep their signatures and results; they just walk `parent` pointers in a loop.

**Effect.** On its own (runtime-patched in the first pass): 1000-block script load 1.2 s → 0.63 s.

**Risk and checks.** None expected. Same return values, including the order of `allParents()`.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -3171,10 +3171,11 @@ Node.prototype.removeChild = function (aNode) {
 // Node functions:
 
 Node.prototype.root = function () {
-    if (this.parent === null) {
-        return this;
+    var node = this;
+    while (node.parent !== null) {
+        node = node.parent;
     }
-    return this.parent.root();
+    return node;
 };
 
 Node.prototype.depth = function () {
@@ -3236,9 +3237,11 @@ Node.prototype.allLeafs = function () {
 
 Node.prototype.allParents = function () {
     // includes myself
-    var result = [this];
-    if (this.parent !== null) {
-        result = result.concat(this.parent.allParents());
+    var result = [],
+        node = this;
+    while (node) {
+        result.push(node);
+        node = node.parent;
     }
     return result;
 };
@@ -3520,8 +3523,13 @@ Morph.prototype.fullBoundsNoShadow = function () {
 Morph.prototype.visibleBounds = function () {
     // answer which part of me is not clipped by a Frame
     var visible = this.bounds,
-        frames = this.allParents().filter(p => p instanceof FrameMorph);
-    frames.forEach(f => visible = visible.intersect(f.bounds));
+        morph = this;
+    while (morph) {
+        if (morph instanceof FrameMorph) {
+            visible = visible.intersect(morph.bounds);
+        }
+        morph = morph.parent;
+    }
     return visible;
 };
```

### Patch 2. Stop the no-op childChanged walk

- **Finding:** A1
- **Files:** `src/morphic.js` (+12 −3)

**Why.** `changed()` called `parent.childChanged()`, whose default implementation only calls its own parent, all the way to the world. Nothing in `src/` or `libraries/` overrides it. The patch keeps the hook working for any morph that does override it, but skips the inert default with a pointer loop.

**Effect.** With patch 1 (runtime-patched in the first pass): 500-block project reload 17 s → 5.5 s.

**Risk and checks.** An override now receives its nearest changed descendant exactly as before. An override that relies on being called through `Morph.prototype.childChanged.call(...)` from a subclass still works, because the default method is unchanged.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -3985,7 +3985,9 @@ Morph.prototype.rerender = function () {
 };
 
 Morph.prototype.changed = function () {
-    var w = this.root();
+    var w = this.root(),
+        child = this,
+        parent = this.parent;
     if (w instanceof WorldMorph) {
         w.broken.push(this.visibleBounds().spread());
     }
@@ -3997,8 +3999,15 @@ Morph.prototype.changed = function () {
             w.lastInputWasKeyboard) {
         w.updateFocusRing(true);
     }
-    if (this.parent) {
-        this.parent.childChanged(this);
+    // notify the nearest ancestor that actually overrides childChanged(),
+    // instead of recursing all the way up through the inert default
+    while (parent) {
+        if (parent.childChanged !== Morph.prototype.childChanged) {
+            parent.childChanged(child);
+            break;
+        }
+        child = parent;
+        parent = parent.parent;
     }
 };
```

### Patch 3. One damage rectangle per moveBy

- **Finding:** A1
- **Files:** `src/morphic.js` (+63 −3)

**Why.** `moveBy()` called `changed()` twice for every descendant. Moving a block moves every block below it, so each move cost (descendants × depth). The patch reports the morph itself as before, reports all submorphs as one clipped rectangle before and after the move, and translates the submorphs without per-morph damage. Submorphs with their own `moveBy` (sprites, the stage, the hand) still get it called.

**Effect.** See the before/after table above: dragging a 1000-block script goes from 157 ms to 3 ms per mouse-move, and loading it from 1.08 s to 0.35 s (patches 1–3 together).

**Risk and checks.** This is the one core patch that changes *which* rectangles are repainted, so it is the one to eyeball. In testing, the canvas after each of 22 editor and stage operations was compared against the unpatched build at pixel ratio 1 and 2 and was identical. Subclass overrides of `changed()` on a *submorph* (only `PenMorph`, which suppresses damage under warp) are no longer consulted when an ancestor moves; the ancestor's single rectangle covers them.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -3536,14 +3536,74 @@ Morph.prototype.visibleBounds = function () {
 // Morph accessing - simple changes:
 
 Morph.prototype.moveBy = function (delta) {
-    var children = this.children,
-        i = children.length;
+    // report my submorphs as one damaged area before and after the move,
+    // instead of twice for every single descendant
+    var hasChildren = this.children.length > 0,
+        world,
+        focus;
     this.changed();
+    if (hasChildren) {
+        this.childrenChanged();
+    }
     this.bounds = this.bounds.translateBy(delta);
     this.changed();
+    if (hasChildren) {
+        this.translateChildrenBy(delta);
+        this.childrenChanged();
+        // accessibility: keep the focus ring glued to a focused submorph
+        world = this.root();
+        focus = world instanceof WorldMorph && world.lastInputWasKeyboard ?
+                world.focusedMorph : null;
+        while (focus && focus !== this) {
+            focus = focus.parent;
+        }
+        if (focus && world.focusedMorph !== this) {
+            world.updateFocusRing(true);
+        }
+    }
+};
+
+Morph.prototype.translateChildrenBy = function (delta) {
+    // private - move all my submorphs without reporting damages
+    var children = this.children,
+        i = children.length,
+        child;
     for (i; i > 0; i -= 1) {
-        children[i - 1].moveBy(delta);
+        child = children[i - 1];
+        if (child.moveBy !== Morph.prototype.moveBy) {
+            child.moveBy(delta); // respect customized behavior, e.g. sprites
+        } else {
+            child.bounds = child.bounds.translateBy(delta);
+            if (child.a11yElement) {
+                child.syncAccessibleGeometry();
+            }
+            if (child.children.length) {
+                child.translateChildrenBy(delta);
+            }
+        }
+    }
+};
+
+Morph.prototype.childrenChanged = function () {
+    // private - report the area covered by my submorphs as damaged
+    var world = this.root(),
+        morph = this,
+        damaged = null;
+    if (!(world instanceof WorldMorph)) {return; }
+    this.children.forEach(child => {
+        if (child.isVisible) {
+            damaged = damaged ? damaged.merge(child.fullBounds())
+                    : child.fullBounds();
+        }
+    });
+    if (!damaged) {return; }
+    while (morph) { // clip
+        if (morph instanceof FrameMorph) {
+            damaged = damaged.intersect(morph.bounds);
+        }
+        morph = morph.parent;
     }
+    world.broken.push(damaged.spread());
 };
 
 Morph.prototype.setPosition = function (aPoint) {
```

### Patch 4. a11y: skip the subtree walk for morphs that are not in a world

- **Finding:** B3
- **Files:** `src/morphic.js` (+6 −3)

**Why.** The a11y hooks in `addChild` / `removeChild` walked the whole added or removed subtree even when it was not attached to a world, where no DOM node can exist. `fullCopy` builds its copy bottom-up while detached, so duplicating a script paid for a subtree walk at every level.

**Effect.** Duplicating a tagged 1000-block script: 206 ms → 101 ms (patches 1–8 together).

**Risk and checks.** A morph that carries its own `world` property (menus) still resolves its world through `a11yWorld()`, so menus built before being popped up behave as before.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -3141,7 +3141,8 @@ Node.prototype.addChild = function (aNode) {
     // accessibility: build parallel DOM nodes for accessible morphs once
     // they're attached under a world (a no-op for plain decorative leaves)
     if (aNode.createAccessibleElementTree &&
-            (aNode.isAccessible || aNode.children.length)) {
+            (aNode.isAccessible || aNode.children.length) &&
+            aNode.a11yWorld()) { // skip subtrees that aren't on screen
         aNode.createAccessibleElementTree();
     }
 };
@@ -3150,7 +3151,8 @@ Node.prototype.addChildFirst = function (aNode) {
     this.children.splice(0, null, aNode);
     aNode.parent = this;
     if (aNode.createAccessibleElementTree &&
-            (aNode.isAccessible || aNode.children.length)) {
+            (aNode.isAccessible || aNode.children.length) &&
+            aNode.a11yWorld()) { // skip subtrees that aren't on screen
         aNode.createAccessibleElementTree();
     }
 };
@@ -3163,7 +3165,8 @@ Node.prototype.removeChild = function (aNode) {
     // accessibility: tear down the removed subtree's parallel DOM nodes
     // (aNode may be null - the original removeChild tolerates that)
     if (aNode && aNode.destroyAccessibleElementTree &&
-            (aNode.a11yElement || (aNode.children && aNode.children.length))) {
+            (aNode.a11yElement || (aNode.children && aNode.children.length)) &&
+            aNode.a11yWorld()) { // off-screen subtrees have no DOM nodes
         aNode.destroyAccessibleElementTree();
     }
 };
```

### Patch 5. a11y: write geometry to the DOM once per frame

- **Finding:** B1
- **Files:** `src/accessibility.js`, `src/morphic.js` (+43 −7)

**Why.** `changed()` wrote the morph's geometry to its DOM node synchronously: four style writes, a parent walk for visibility and a second `visibleBounds()`. A layout pass or scroll step calls `changed()` many times per morph. The patch queues the morph and writes once per display cycle, after the canvas is repainted, and skips the style writes when the rectangle has not changed.

**Effect.** Scrolling a tagged 1000-block script by one step: 604 ms → 34 ms (patches 1–8 together).

**Risk and checks.** DOM positions now lag the canvas by at most one frame. Nothing in the fork reads them back synchronously: the focus ring is drawn from morph bounds, and the test suite passes unchanged. `syncAccessibleGeometry()` can still be called directly when an immediate write is needed (element creation and `hide` / `show` still do).

```diff
--- a/src/accessibility.js
+++ b/src/accessibility.js
@@ -323,6 +323,32 @@ Morph.prototype.updateAccessibleElement = function () {
     }
 };
 
+// geometry changes are queued and written to the DOM once per frame, because
+// a single layout pass or scroll step calls changed() many times per morph
+
+var a11yDirtyMorphs = [];
+
+Morph.prototype.a11yGeometryChanged = function () {
+    if (!this._a11yGeometryDirty) {
+        this._a11yGeometryDirty = true;
+        a11yDirtyMorphs.push(this);
+    }
+};
+
+WorldMorph.prototype.a11yFlushGeometry = function () {
+    // called once per display cycle, after the canvas has been repainted
+    var dirty = a11yDirtyMorphs,
+        i;
+    if (!dirty.length) {return; }
+    a11yDirtyMorphs = [];
+    for (i = 0; i < dirty.length; i += 1) {
+        dirty[i]._a11yGeometryDirty = false;
+        if (dirty[i].a11yIsTagged()) {
+            dirty[i].syncAccessibleGeometry();
+        }
+    }
+};
+
 Morph.prototype.syncAccessibleGeometry = function () {
     // position the parallel node over the morph. Positions are relative to the
     // a11y root (which already sits at the canvas' document position), so we
@@ -334,6 +360,7 @@ Morph.prototype.syncAccessibleGeometry = function () {
         par,
         ox = 0,
         oy = 0,
+        geometry,
         visible;
     if (!el) {return; }
     box = this.a11yBounds();
@@ -347,16 +374,24 @@ Morph.prototype.syncAccessibleGeometry = function () {
         ox = par.a11yBounds().origin.x;
         oy = par.a11yBounds().origin.y;
     }
-    el.style.left = ((origin.x - ox) * zoom) + 'px';
-    el.style.top = ((origin.y - oy) * zoom) + 'px';
-    el.style.width = (box.width() * zoom) + 'px';
-    el.style.height = (box.height() * zoom) + 'px';
+    geometry = 'left:' + ((origin.x - ox) * zoom) + 'px;top:' +
+        ((origin.y - oy) * zoom) + 'px;width:' + (box.width() * zoom) +
+        'px;height:' + (box.height() * zoom) + 'px';
+    if (geometry !== el._a11yGeometry) { // only touch the DOM if I moved
+        el._a11yGeometry = geometry;
+        el.style.left = ((origin.x - ox) * zoom) + 'px';
+        el.style.top = ((origin.y - oy) * zoom) + 'px';
+        el.style.width = (box.width() * zoom) + 'px';
+        el.style.height = (box.height() * zoom) + 'px';
+    }
 
     // hide from AT when hidden (or inside a hidden morph), or when fully
     // clipped out of view by a scroll frame
     visible = this.a11yIsShowing() ? this.visibleBounds() : null;
     if (!visible || visible.width() <= 0 || visible.height() <= 0) {
-        el.setAttribute('aria-hidden', 'true');
+        if (el.getAttribute('aria-hidden') !== 'true') {
+            el.setAttribute('aria-hidden', 'true');
+        }
     } else if (el.getAttribute('aria-hidden') === 'true') {
         el.removeAttribute('aria-hidden');
     }
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -3578,7 +3578,7 @@ Morph.prototype.translateChildrenBy = function (delta) {
         } else {
             child.bounds = child.bounds.translateBy(delta);
             if (child.a11yElement) {
-                child.syncAccessibleGeometry();
+                child.a11yGeometryChanged();
             }
             if (child.children.length) {
                 child.translateChildrenBy(delta);
@@ -4056,7 +4056,7 @@ Morph.prototype.changed = function () {
     }
     // accessibility: keep my parallel DOM node and the focus ring glued to me
     if (this.a11yElement) {
-        this.syncAccessibleGeometry();
+        this.a11yGeometryChanged();
     }
     if (w instanceof WorldMorph && w.focusedMorph === this &&
             w.lastInputWasKeyboard) {
@@ -12395,6 +12395,7 @@ WorldMorph.prototype.doOneCycle = function () {
     this.stepFrame();
     this.stepAnimations();
     this.updateBroken();
+    this.a11yFlushGeometry();
 };
 
 WorldMorph.prototype.fillPage = function () {
```

### Patch 6. a11y: throttle script tagging and skip unchanged labels

- **Finding:** B2
- **Files:** `src/gui.js` (+26 −5)

**Why.** `setAccessibleScripts()` ran on every `IDE_Morph.fixLayout()`: each window-resize event, each frame of the stage-size animation, each palette refresh. It walks every block of the current sprite. The patch runs it at most once per 100 ms from layout (immediately the first time, so nothing is delayed in the ordinary case), computes each script's line list once instead of twice, and leaves an unchanged `aria-label` alone. Focus, clicks and keyboard navigation still tag immediately.

**Effect.** First tagging of a 1000-block script: 104 ms → 58 ms. `ide.fixLayout()` with that script: 32 ms → 26 ms.

**Risk and checks.** During a continuous resize, a block added in the last 100 ms may get its DOM node up to 100 ms later. Screen-reader users do not resize and edit at the same time.

```diff
--- a/src/gui.js
+++ b/src/gui.js
@@ -3101,7 +3101,7 @@ IDE_Morph.prototype.setAccessibleRegions = function () {
     }
     this.setAccessibleButtons();
     this.setAccessiblePalette();
-    this.setAccessibleScripts();
+    this.scheduleAccessibleScripts();
     if (added) {
         this.orderAccessibleRegions(); // keep landmark reading order stable
     }
@@ -3622,10 +3622,28 @@ IDE_Morph.prototype.scriptOfItem = function (item) {
     return (m instanceof BlockMorph) ? m : null;
 };
 
+IDE_Morph.prototype.scheduleAccessibleScripts = function () {
+    // tagging walks every block of the current sprite, so limit bursts of
+    // layout changes (window resizing, the stage-size animation, palette
+    // refreshes) to one pass per 100 ms. Focus and clicks still tag right away.
+    if (this._a11yScriptsScheduled) {return; }
+    if (Date.now() - (this._a11yScriptsTagged || 0) > 100) {
+        this.setAccessibleScripts();
+        return;
+    }
+    this._a11yScriptsScheduled = true;
+    setTimeout(() => {
+        this._a11yScriptsScheduled = false;
+        this.setAccessibleScripts();
+    }, 100);
+};
+
 IDE_Morph.prototype.setAccessibleScripts = function () {
     var scripts = this.spriteEditor && this.spriteEditor.contents,
-        myself = this;
+        myself = this,
+        lines;
     if (!scripts || scripts.constructor.name !== 'ScriptsMorph') {return; }
+    this._a11yScriptsTagged = Date.now();
     if (!scripts.isAccessible) {
         scripts.isAccessible = true;
         // 'group' (rather than 'tree') so each script's header can be a
@@ -3651,11 +3669,12 @@ IDE_Morph.prototype.setAccessibleScripts = function () {
     // block (as buttons) and every input (as textboxes), all flattened under
     // the scripting-area element
     this.scriptList().forEach((top, i) => {
+        lines = myself.scriptLines(top);
         myself.tagScriptItem(top, scripts, 'region',
             localize('script') + ' ' + (i + 1) + ': ' +
             myself.blockAccessibleLabel(top) + ', ' +
-            myself.scriptLines(top).length + ' ' + localize('blocks'));
-        myself.scriptLines(top).forEach(line => {
+            lines.length + ' ' + localize('blocks'));
+        lines.forEach(line => {
             if (line !== top) {
                 myself.tagScriptItem(line, scripts, 'button',
                     myself.blockAccessibleLabel(line));
@@ -3695,7 +3714,9 @@ IDE_Morph.prototype.updateScriptsLabel = function () {
 
 IDE_Morph.prototype.tagScriptItem = function (morph, parent, role, label) {
     if (morph._a11yScriptItem && morph.a11yIsTagged()) {
-        morph.setAriaLabel(label); // keep the label fresh
+        if (morph._ariaLabel !== label) {
+            morph.setAriaLabel(label); // keep the label fresh
+        }
         return;
     }
     morph.a11yElement = null;
```

### Patch 7. a11y: only rewrite aria-selected on list items that changed

- **Finding:** B4
- **Files:** `src/accessibility.js` (+4 −3)

**Why.** Selecting a list item rewrote `aria-selected` on every item. The patch only writes the items whose value changed.

**Effect.** Not timed. Two DOM writes per selection instead of one per item.

**Risk and checks.** None expected.

```diff
--- a/src/accessibility.js
+++ b/src/accessibility.js
@@ -1374,9 +1374,10 @@ ListMorph.prototype.updateActiveDescendant = function () {
         active = this.a11yActiveItem();
     if (!this.a11yElement) {return; }
     this.accessibleItems().forEach(item => {
-        if (item.a11yElement) {
-            item.a11yElement.setAttribute('aria-selected',
-                item === active ? 'true' : 'false');
+        var selected = item === active ? 'true' : 'false';
+        if (item.a11yElement && // only touch the items that changed
+                item.a11yElement.getAttribute('aria-selected') !== selected) {
+            item.a11yElement.setAttribute('aria-selected', selected);
         }
     });
     if (active) {
```

### Patch 8. a11y: no DOM nodes for morphs while they are being dragged

- **Finding:** B1/B3
- **Files:** `src/morphic.js` (+4 −2)

**Why.** Picking a script up destroyed its DOM nodes, then re-created them under the hand, then kept them in sync on every mouse-move, then destroyed and re-created them again on drop. A morph on the hand is being dragged with the mouse and has no use for a DOM node. The patch skips creation while on the hand; the drop creates them as before.

**Effect.** One mouse-move while dragging a tagged 1000-block script: 243 ms → 3 ms (patches 1–8 together).

**Risk and checks.** A morph on the hand has no DOM node until it is dropped. The test suite's keyboard and drag tests pass. If a keyboard feature ever needs to announce what is on the hand, it should describe it through the live region rather than a node.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -3142,7 +3142,8 @@ Node.prototype.addChild = function (aNode) {
     // they're attached under a world (a no-op for plain decorative leaves)
     if (aNode.createAccessibleElementTree &&
             (aNode.isAccessible || aNode.children.length) &&
-            aNode.a11yWorld()) { // skip subtrees that aren't on screen
+            aNode.a11yWorld() && // skip subtrees that aren't on screen
+            !(this instanceof HandMorph)) { // or that are being dragged
         aNode.createAccessibleElementTree();
     }
 };
@@ -3152,7 +3153,8 @@ Node.prototype.addChildFirst = function (aNode) {
     aNode.parent = this;
     if (aNode.createAccessibleElementTree &&
             (aNode.isAccessible || aNode.children.length) &&
-            aNode.a11yWorld()) { // skip subtrees that aren't on screen
+            aNode.a11yWorld() && // skip subtrees that aren't on screen
+            !(this instanceof HandMorph)) { // or that are being dragged
         aNode.createAccessibleElementTree();
     }
 };
```

### Patch 9. Remove the leaking cameraDisabled listeners

- **Finding:** C1
- **Files:** `src/gui.js` (+18 −17)

**Why.** Every `WardrobeMorph.updateList()` and every `createCorral()` added a `cameraDisabled` listener to `document` and never removed it. Each listener kept its button, wardrobe, sprite and costumes alive. The patch removes the listeners. When the camera is found to be unavailable, the dialog disables the camera buttons that are on screen; buttons built later already check the `enabled` flag (the corral button now does too). The event is still dispatched for anyone else listening.

**Effect.** 30 wardrobe refreshes and 5 corral rebuilds: 28 listeners added → 0.

**Risk and checks.** None expected. Checked that both camera buttons end up disabled after `disable()`.

```diff
--- a/src/gui.js
+++ b/src/gui.js
@@ -2577,14 +2577,11 @@ IDE_Morph.prototype.createCorralBar = function () {
             padding
         );
         this.corralBar.add(cambutton);
-        document.addEventListener(
-            'cameraDisabled',
-            event => {
-                cambutton.disable();
-                cambutton.hint =
-                    CamSnapshotDialogMorph.prototype.notSupportedMessage;
-            }
-        );
+        if (!CamSnapshotDialogMorph.prototype.enabled) {
+            cambutton.disable();
+            cambutton.hint =
+                CamSnapshotDialogMorph.prototype.notSupportedMessage;
+        }
     }
 
     // trash button
@@ -14450,15 +14447,6 @@ WardrobeMorph.prototype.updateList = function () {
             cambutton.hint =
             	CamSnapshotDialogMorph.prototype.notSupportedMessage;
         }
-
-        document.addEventListener(
-            'cameraDisabled',
-            () => {
-                cambutton.disable();
-                cambutton.hint =
-                    CamSnapshotDialogMorph.prototype.notSupportedMessage;
-            }
-        );
     }
 
     txt = new TextMorph(localize(
@@ -15784,7 +15772,20 @@ CamSnapshotDialogMorph.prototype.ok = function () {
 };
 
 CamSnapshotDialogMorph.prototype.disable = function () {
+    // disable the camera buttons that are on screen right now; buttons built
+    // later check the flag themselves. (This used to be a document listener
+    // per button, which was never removed and kept old projects alive.)
+    var world = this.world();
     CamSnapshotDialogMorph.prototype.enabled = false;
+    if (world) {
+        world.forAllChildren(morph => {
+            if (morph instanceof PushButtonMorph &&
+                    morph.action === 'newFromCam') {
+                morph.disable();
+                morph.hint = CamSnapshotDialogMorph.prototype.notSupportedMessage;
+            }
+        });
+    }
     document.dispatchEvent(new Event('cameraDisabled'));
 };
```

### Patch 10. Fast path in XML_Element.escape

- **Finding:** D1
- **Files:** `src/xml.js` (+3 −0)

**Why.** `escape()` built its result one character at a time, including for multi-megabyte base64 costumes and sounds that contain nothing to escape.

**Effect.** Escaping a 5 MB string: 254 ms → 8 ms.

**Risk and checks.** None. Strings that do contain a special character take the old path. Output compared for mixed input, empty, `null` and numbers, with and without `ignoreQuotes`.

```diff
--- a/src/xml.js
+++ b/src/xml.js
@@ -274,6 +274,9 @@ XML_Element.prototype.escape = function (string, ignoreQuotes) {
         result = '',
         i,
         ch;
+    if (!/['"<>&\n~]/.test(src)) { // nothing to escape, e.g. base64 media
+        return src;
+    }
     for (i = 0; i < src.length; i += 1) {
         ch = src[i];
         switch (ch) {
```

### Patch 11. Linear uniqueness test in List.asJSON

- **Finding:** E1
- **Files:** `src/lists.js` (+2 −5)

**Why.** `canBeObject` tested each key for uniqueness with `indexOf` + `lastIndexOf`, which is quadratic in the number of rows.

**Effect.** `asJSON` on 20,000 `[key, value]` rows: 1.7 s → 18 ms.

**Risk and checks.** None expected. Keys are already required to be strings. Output compared for unique keys, duplicate keys and non-string keys.

```diff
--- a/src/lists.js
+++ b/src/lists.js
@@ -1188,15 +1188,12 @@ List.prototype.asJSON = function () {
             element => element instanceof List && (element.length() === 2)
         )) {
             keys = array.map(each => each.at(1));
-            return keys.every(each => isString(each) && isUniqueIn(each, keys));
+            return keys.every(each => isString(each)) &&
+                new Set(keys).size === keys.length; // all keys are unique
         }
         return false;
     }
 
-    function isUniqueIn(element, array) {
-        return array.indexOf(element) === array.lastIndexOf(element);
-    }
-
     return JSON.stringify(objectify(this), null, 4);
 };
```

### Patch 12. Index text by code point without copying it on every call

- **Finding:** E1
- **Files:** `src/threads.js` (+24 −6)

**Why.** See "Indexing text by character" above. `letter (i) of text` and `length of text` called `Array.from(str)` on the whole string on every call.

**Effect.** Looping over the letters of a 20,000-character text: 2.2 s → 2 ms. Same loop over text with emoji: 2.5 s → 1.5 ms. `length of text` in the same loop: 2.2 s → 7 ms.

**Risk and checks.** Results compared with the original for plain text, accented text, emoji, mathematical letters, a lone surrogate, joined emoji sequences, the empty string, out-of-range indices, `last` and `all`.

```diff
--- a/src/threads.js
+++ b/src/threads.js
@@ -5829,21 +5829,39 @@ Process.prototype.safeStringArray = function (str) {
     return Array.from(str.toString());
 };
 
+Process.prototype.lastIndexedText = {str: '', chars: null};
+
+Process.prototype.indexableText = function (str) {
+    // Snap! indexes text by Unicode code point ("character"), whereas
+    // JavaScript strings are indexed by UTF-16 code unit. The two only differ
+    // for text containing surrogates (emoji, rare CJK, etc.), so answer the
+    // string itself if it can be indexed directly, otherwise an array of its
+    // code points. The most recent answer is remembered, which makes looping
+    // over the letters of a text linear instead of quadratic.
+    var cache = Process.prototype.lastIndexedText;
+    if (cache.str !== str) {
+        cache.str = str;
+        cache.chars = /[\uD800-\uDFFF]/.test(str) ?
+                this.safeStringArray(str) : null;
+    }
+    return cache.chars || str;
+};
+
 Process.prototype.reportBasicLetter = function (idx, string) {
     var str = isNil(string) ? '' : string.toString(),
-        char_array = this.safeStringArray(str),
+        chars = this.indexableText(str),
         i;
     if (this.inputOption(idx) === 'all') {
-        return new List(char_array);
+        return new List(this.safeStringArray(str));
     }
     if (this.inputOption(idx) === 'random') {
-        idx = this.reportBasicRandom(1, char_array.length);
+        idx = this.reportBasicRandom(1, chars.length);
     }
     if (this.inputOption(idx) === 'last') {
-        idx = char_array.length;
+        idx = chars.length;
     }
     i = +(idx || 0);
-    return char_array[i - 1] || '';
+    return chars[i - 1] || '';
 };
 
 Process.prototype.reportTextAttribute = function (choice, text) {
@@ -5868,7 +5886,7 @@ Process.prototype.reportTextAttribute = function (choice, text) {
 
 Process.prototype.reportStringSize = function (data) {
     return this.hyper(
-        str => isString(str) ? this.safeStringArray(str).length
+        str => isString(str) ? this.indexableText(str).length
                 : (parseFloat(str) === +str ? str.toString().length : 0),
         data
     );
```

### Patch 13. Do not index into linked lists inside loops

- **Finding:** E1
- **Files:** `src/lists.js`, `src/threads.js` (+14 −13)

**Why.** `item.at(i)` on a linked list walks from the head, so `for i in 1..n: list.at(i)` is quadratic. `itemsArray()` walks once and does not convert the list.

**Effect.** On 40,000 linked items: `combine` with sum 3.2 s → 13 ms; `append` with a linked later input 3.2 s → 5 ms; `rank` 3.1 s → 5 ms.

**Risk and checks.** None expected. Results compared for sum, product, min and max on linked, arrayed, single-item and empty lists. The same pattern remains in `width`, `shape`, `reportUniqueValues` and `reportDistribution`, which were not patched here.

```diff
--- a/src/lists.js
+++ b/src/lists.js
@@ -697,11 +697,12 @@ List.prototype.rank = function () {
     // answer the number of my dimensions
     // traverse the whole structure for irregularly shaped nested lists
     var rank = 1,
-        len = this.length(),
+        items = this.itemsArray(), // avoid indexing into linked lists
+        len = items.length,
         item, i;
 
-    for (i = 1; i <= len; i += 1) {
-        item = this.at(i);
+    for (i = 0; i < len; i += 1) {
+        item = items[i];
         if (item instanceof List) {
             rank = Math.max(rank, 1 + item.rank());
         }
--- a/src/threads.js
+++ b/src/threads.js
@@ -3043,7 +3043,7 @@ Process.prototype.reportListCombination = function (choice, lists) {
 };
 
 Process.prototype.reportConcatenatedLists = function (lists) {
-    var first, result, rows, row, rowIdx, cols, col;
+    var first, result, rows, row, rowIdx, cols, col, items;
     this.assertType(lists, 'list');
     if (lists.isEmpty()) {
         return lists;
@@ -3064,9 +3064,10 @@ Process.prototype.reportConcatenatedLists = function (lists) {
         row = lists.at(rowIdx);
         // this.assertType(row, 'list');
         if (row instanceof List) {
-            cols = row.length();
-            for (col = 1; col <= cols; col += 1) {
-                result.push(row.at(col));
+            items = row.itemsArray(); // avoid indexing into linked lists
+            cols = items.length;
+            for (col = 0; col < cols; col += 1) {
+                result.push(items[col]);
             }
         } else { // append scalar as new list item
             result.push(row);
@@ -4101,7 +4102,7 @@ Process.prototype.reportListAggregation = function (list, selector) {
     // private - used by reportCombine to optimize certain commutative
     // operations such as sum, product, min, max hyperized all at once
     var len = list.length(),
-        result, i, op;
+        result, i, op, items;
     op = {
         reportVariadicSum: 'reportSum',
         reportVariadicProduct: 'reportProduct',
@@ -4120,11 +4121,10 @@ Process.prototype.reportListAggregation = function (list, selector) {
             return 0;
         }
     }
-    result = list.at(1);
-    if (len > 1) {
-        for (i = 2; i <= len; i += 1) {
-            result = this[op](result, list.at(i));
-        }
+    items = list.itemsArray(); // avoid indexing into linked lists
+    result = items[0];
+    for (i = 1; i < len; i += 1) {
+        result = this[op](result, items[i]);
     }
     return result;
 };
```

### Patch 14. Iterative concatenateLinkedLists

- **Finding:** E2
- **Files:** `src/threads.js` (+14 −19)

**Why.** `concatenateLinkedLists` recursed once per item and overflowed the stack on a few thousand items. The patch builds the same structure back to front in a loop: a chain of cons cells that ends in the last input list itself.

**Effect.** `append` of a 100,000-item linked list: "Maximum call stack size exceeded" → 17 ms.

**Risk and checks.** Results compared for mixes of linked lists, arrayed lists, scalars and empty lists, including that the last list is still shared as the tail.

```diff
--- a/src/threads.js
+++ b/src/threads.js
@@ -3077,30 +3077,25 @@ Process.prototype.reportConcatenatedLists = function (lists) {
 };
 
 Process.prototype.concatenateLinkedLists = function (lists) {
-    var first;
+    // answer a linked list of all items, sharing the last sub-list as its
+    // tail. Built back to front in a loop, because recursing once per item
+    // overflows the JavaScript stack for a few thousand items
+    var rows, result, items, i, j;
     if (lists.isEmpty()) {
         return lists;
     }
-    first = lists.at(1);
-    // this.assertType(first, 'list');
-    if (!(first instanceof List)) {
-        first = lists.cons(first, new List());
-    }
-    if (lists.length() === 1) {
-        return first;
+    rows = lists.itemsArray();
+    result = rows[rows.length - 1];
+    if (!(result instanceof List)) {
+        result = lists.cons(result, new List());
     }
-    if (first.isEmpty()) {
-        return this.concatenateLinkedLists(lists.cdr());
+    for (i = rows.length - 2; i >= 0; i -= 1) {
+        items = rows[i] instanceof List ? rows[i].itemsArray() : [rows[i]];
+        for (j = items.length - 1; j >= 0; j -= 1) {
+            result = lists.cons(items[j], result);
+        }
     }
-    return lists.cons(
-        first.at(1),
-        this.concatenateLinkedLists(
-            lists.cons(
-                first.cdr(),
-                lists.cdr()
-            )
-        )
-    );
+    return result;
 };
 
 // Process interpolated non-HOF list primitives
```

### Patch 15. Short-circuit the autoscroll check while dragging

- **Finding:** A2
- **Files:** `src/morphic.js` (+1 −1)

**Why.** `allChildren()` built an array of every morph in the scripting area on every mouse-move during a drag, only for `.some()` to stop at the first match. `anyChild()` stops without building anything.

**Effect.** Not timed in the browser (3.3 ms per mouse-move at 16,000 morphs in the Node model).

**Risk and checks.** `anyChild` tests the morph itself first and then its children, where `allChildren().some` used the same order. No change in result.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -11900,7 +11900,7 @@ HandMorph.prototype.processMouseMove = function (event) {
         if (this.children.length > 0) {
             if (newMorph instanceof ScrollFrameMorph &&
                     newMorph.enableAutoScrolling &&
-                    newMorph.contents.allChildren().some(any => {
+                    newMorph.contents.anyChild(any => {
                         return any.wantsDropOf(this.children[0]);
                     })
             ) {
```

### Patch 16. Render each stage child once in fancyThumbnail

- **Finding:** F1
- **Files:** `src/objects.js` (+1 −1)

**Why.** `fancyThumbnail` rendered every visible stage child twice: once to check its size and again to draw it.

**Effect.** Not timed. Halves the canvases created per `touching color?`.

**Risk and checks.** None.

```diff
--- a/src/objects.js
+++ b/src/objects.js
@@ -12406,7 +12406,7 @@ StageMorph.prototype.fancyThumbnail = function (
             fimg = morph.fullImage();
             if (fimg.width && fimg.height) {
                 ctx.drawImage(
-                    morph.fullImage(),
+                    fimg,
                     fb.origin.x - this.bounds.origin.x,
                     fb.origin.y - this.bounds.origin.y
                 );
```

### Patch 17. Rebuild a sprite watcher's label only when the sprite is renamed

- **Finding:** F3
- **Files:** `src/objects.js` (+5 −3)

**Why.** `updateLabel` compared the sprite's `version` with the watcher's own `version`. They are unrelated timestamps, so the test was always true and the label morph was destroyed and rebuilt on every update. The patch compares the name, which is what the code is checking for.

**Effect.** Label rebuilds over 20 watcher updates: 20 → 0.

**Risk and checks.** Checked that renaming the sprite still updates the label.

```diff
--- a/src/objects.js
+++ b/src/objects.js
@@ -15970,11 +15970,13 @@ WatcherMorph.prototype.update = function () {
 
 WatcherMorph.prototype.updateLabel = function () {
     // check whether the target object's name has been changed
-    var obj = this.object();
+    var obj = this.object(),
+        objName;
 
     if (!obj || this.isGlobal(this.getter)) { return; }
-    if (obj.version !== this.version) {
-        this.objName = obj.name ? obj.name + ' ' : ' ';
+    objName = obj.name ? obj.name + ' ' : ' ';
+    if (objName !== this.objName) {
+        this.objName = objName;
         if (this.labelMorph) {
             this.labelMorph.destroy();
             this.labelMorph = null;
```

### Patch 18. Do not re-render a sprite when an effect is set to its current value

- **Finding:** F4
- **Files:** `src/objects.js` (+6 −2)

**Why.** `setEffect` re-rendered the sprite even when the value had not changed, which re-runs the per-pixel effect pass for scripts that set an effect every frame.

**Effect.** Not timed.

**Risk and checks.** A script that sets an effect to its current value no longer forces a repaint. `NaN` values still fall through to the old path.

```diff
--- a/src/objects.js
+++ b/src/objects.js
@@ -7603,7 +7603,8 @@ SpriteMorph.prototype.applyGraphicsEffects = function (canvas) {
 };
 
 SpriteMorph.prototype.setEffect = function (effect, value) {
-    var eff = effect instanceof Array ? effect[0] : effect.toString();
+    var eff = effect instanceof Array ? effect[0] : effect.toString(),
+        alpha;
     if (!contains(
             [
                 'color',
@@ -7625,8 +7626,11 @@ SpriteMorph.prototype.setEffect = function (effect, value) {
         throw new Error(localize('unsupported graphic effect') + ': "' + eff + '"');
     }
     if (eff === 'ghost') {
-        this.alpha = 1 - Math.min(Math.max(+value || 0, 0), 100) / 100;
+        alpha = 1 - Math.min(Math.max(+value || 0, 0), 100) / 100;
+        if (alpha === this.alpha) {return; } // unchanged
+        this.alpha = alpha;
     } else {
+        if (this.graphicsValues[eff] === +value) {return; } // unchanged
         this.graphicsValues[eff] = +value;
     }
     this.rerender();
```

### Patch 19. Release finished sounds in doPlaySoundAtRate

- **Finding:** F5
- **Files:** `src/threads.js` (+6 −2)

**Why.** `doPlaySoundAtRate` pushed every source onto `stage.activeSounds` and never removed finished ones (the other play paths do). Each entry holds an `AudioBuffer`.

**Effect.** Not measured; the list no longer grows while samples are played in a loop.

**Risk and checks.** Same filter as `doPlaySound` uses.

```diff
--- a/src/threads.js
+++ b/src/threads.js
@@ -4369,7 +4369,7 @@ Process.prototype.doStopAllSounds = function () {
 };
 
 Process.prototype.doPlaySoundAtRate = function (name, rate) {
-    var sound, samples, ctx, gain, pan, source, rcvr;
+    var sound, samples, ctx, gain, pan, source, rcvr, stage;
 
     if (!(name instanceof List)) {
         sound = name instanceof Sound ? name
@@ -4406,7 +4406,11 @@ Process.prototype.doPlaySoundAtRate = function (name, rate) {
     source.ended = false;
     source.onended = () => source.ended = true;
     source.start();
-    rcvr.parentThatIsA(StageMorph).activeSounds.push(source);
+    stage = rcvr.parentThatIsA(StageMorph);
+    stage.activeSounds.push(source);
+    stage.activeSounds = stage.activeSounds.filter(snd =>
+        !snd.ended && !snd.terminated // release finished sounds
+    );
     return source;
 };
```

### Patch 20. Draw one pixel, not the whole world, in getGlobalPixelColor

- **Finding:** A3
- **Files:** `src/morphic.js` (+11 −8)

**Why.** To read one pixel, `getGlobalPixelColor` rendered an image of the whole world at full device resolution. The patch renders the same world into a 1×1 canvas translated to the point. It still avoids reading the live world canvas, which is what the Chrome-crash comment is about.

**Effect.** 20 calls: 226 ms → 2.6 ms at pixel ratio 1; 550 ms → 4 ms at pixel ratio 2.

**Risk and checks.** Not bit-identical. Of 1,209 points sampled across the IDE, 8 differed from the original at pixel ratio 1 and 29 at pixel ratio 2, each by 1 in one or more colour channels (anti-aliased edges and gradients). On a retina display the original sampled the top-left device pixel of the point; the patch returns the colour of the whole CSS pixel. Scripts that compare a sensed colour for exact equality on an anti-aliased edge could see a difference.

```diff
--- a/src/morphic.js
+++ b/src/morphic.js
@@ -12498,14 +12498,17 @@ WorldMorph.prototype.once = function (
 
 WorldMorph.prototype.getGlobalPixelColor = function (point) {
     // answer the color at the given point.
-    // first, create a new temporary canvas representing the fullImage
-    // and sample that one instead of the actual world canvas
-    // this slows things down but keeps Chrome from crashing
-    // in v119 in the Fall of 2023
-    var dta = Morph.prototype.fullImage.call(this)
-            .getContext('2d')
-            .getImageData(point.x, point.y, 1, 1)
-            .data;
+    // sample a temporary canvas instead of the actual world canvas, which
+    // keeps Chrome from crashing (v119 in the Fall of 2023). Only the one
+    // pixel in question is drawn, instead of an image of the whole world
+    var x = Math.floor(point.x),
+        y = Math.floor(point.y),
+        img = newCanvas(new Point(1, 1), true), // non-retina
+        ctx = img.getContext('2d'),
+        dta;
+    ctx.translate(-x, -y);
+    this.fullDrawOn(ctx, new Rectangle(x, y, x + 1, y + 1));
+    dta = ctx.getImageData(0, 0, 1, 1).data;
     return new Color(dta[0], dta[1], dta[2]);
 };
```

### Patch 21. Return early from positionTalkBubble when there is no bubble

- **Finding:** F7
- **Files:** `src/objects.js` (+10 −6)

**Why.** `positionTalkBubble` runs on every motion primitive and did two parent walks and several `Point` allocations before checking whether the sprite has a bubble at all.

**Effect.** Not timed.

**Risk and checks.** None. Bubble position after a move compared with the original.

```diff
--- a/src/objects.js
+++ b/src/objects.js
@@ -7702,20 +7702,24 @@ SpriteMorph.prototype.talkBubble = function () {
 };
 
 SpriteMorph.prototype.positionTalkBubble = function () {
-    var stage = this.parentThatIsA(StageMorph),
-        stageScale = stage ? stage.scale : 1,
-        bubble = this.talkBubble(),
-        bottom = this.bottom(),
+    var bubble = this.talkBubble(),
+        stage,
+        stageScale,
+        bottom,
         step,
-        ide = this.parentThatIsA(IDE_Morph);
+        ide;
 
+    if (!bubble) {return null; } // nothing to do, the common case
+    stage = this.parentThatIsA(StageMorph);
+    stageScale = stage ? stage.scale : 1;
+    bottom = this.bottom();
+    ide = this.parentThatIsA(IDE_Morph);
     if (ide?.performerMode) { stageScale = ide.performerScale; }
 
     step = this.extent().divideBy(10)
         .max(new Point(5, 5).scaleBy(stageScale))
         .multiplyBy(new Point(-1, 1));
 
-    if (!bubble) {return null; }
     bubble.show();
     if (!bubble.isPointingRight) {
         bubble.isPointingRight = true;
```

### Patch 22. Stop corral icons from re-rendering once a second forever

- **Finding:** A6
- **Files:** `src/objects.js` (+4 −1)

**Why.** Drawing a sprite's corral icon calls `sprite.render()`, which stamps `sprite.version = Date.now()`. The icon watches that version to know when to redraw, so every icon redrew itself, rebuilt its label and re-ran its layout once a second, forever. The patch restores the version after drawing the icon.

**Effect.** Idle IDE, 300 frames: frames with repainting 19 → 4.

**Risk and checks.** The icon still updates when the sprite really changes, because real renders still bump the version.

```diff
--- a/src/objects.js
+++ b/src/objects.js
@@ -10105,7 +10105,8 @@ SpriteMorph.prototype.thumb = function (extentPoint) {
     var myself = this,
         thumb = new Morph(),
         ext = extentPoint.divideBy(3),
-        i = 0;
+        i = 0,
+        version;
 
     thumb.render = function (ctx) {
         var w = myself.width(),
@@ -10120,7 +10121,9 @@ SpriteMorph.prototype.thumb = function (extentPoint) {
         ctx.save();
         ctx.scale(scale, scale);
         ctx.translate(xOffset / scale, yOffset / scale);
+        version = myself.version;
         myself.render(ctx);
+        myself.version = version; // drawing my icon doesn't change me
         ctx.restore();
   
         if (myself.anchor) {
```

### Patch 23. Cap the undo history at 100 steps per scripting area

- **Finding:** C2
- **Files:** `src/blocks.js` (+12 −1)

**Why.** Each scripting area kept every undo record, and each record holds on to deleted blocks. The patch keeps the newest 100 and cuts the chain behind them.

**Effect.** 150 recorded drops: 151 records retained → 100.

**Risk and checks.** Undo stops after 100 steps instead of going back to the start of the session. The limit is one prototype property, `ScriptsMorph.prototype.maxDropRecords`.

```diff
--- a/src/blocks.js
+++ b/src/blocks.js
@@ -9650,6 +9650,8 @@ ScriptsMorph.prototype.clearDropInfo = function () {
     this.lastWrapParent = null;
 };
 
+ScriptsMorph.prototype.maxDropRecords = 100; // undo steps kept per sprite
+
 ScriptsMorph.prototype.recordDrop = function (lastGrabOrigin) {
     // support for "undrop" / "redrop"
     var record = {
@@ -9667,11 +9669,20 @@ ScriptsMorph.prototype.recordDrop = function (lastGrabOrigin) {
             situation: null,
             lastRecord: this.dropRecord,
             nextRecord: null
-        };
+        },
+        oldest = record,
+        i;
     if (this.dropRecord) {
         this.dropRecord.nextRecord = record;
     }
     this.dropRecord = record;
+    // forget the oldest steps, so the blocks they hold on to can be freed
+    for (i = 1; oldest && i < this.maxDropRecords; i += 1) {
+        oldest = oldest.lastRecord;
+    }
+    if (oldest) {
+        oldest.lastRecord = null;
+    }
     this.updateToolbar();
 };
```

## Fixes without a draft patch

These are recommended in the audit but are larger than a small patch, or need
a design decision first.

| Fix | Audit finding | Why there is no draft |
|---|---|---|
| Stop `fixLayout` cascading through every preceding block | A1 | Needs a rule for which ancestors' geometry depends on the next block; layout regressions are easy to introduce |
| Clip the highlight and drag image to the visible area | C3 | Changes how highlights and drag images are built; also the fix for the blank image at pixel ratio 2 |
| Tag only scripts that changed; create DOM nodes only near the active item | B2 | Needs a change signal from script edits, and a decision on how much of a script a screen reader should see at once |
| Re-parent DOM nodes instead of destroying and re-creating them | B3 | Focus bookkeeping in `destroyAccessibleElement` has to move with the node |
| Cache costume data URLs between saves | D2 | Costume canvases can be drawn into without a version change, so the cache key needs care |
| Mirror with `ctx.scale(-1, 1)` instead of `Costume.flipped()` | F2 | `fixLayout` also needs the mirrored rotation centre; touches sprite geometry |
| `List` constructor: no `Date.now()`, shared empty `contents` | E3 | `List.version()` is combined with costume timestamps |
| Sorting fast paths | E5 | Tie order may change |
| CSV parser rewrite | E4 | About 60 lines plus RFC 4180 tests |
| Cache exit blocks and block sequences per definition | E6 | Invalidation on edit is the risk |
| `touching color?` limited to the overlap rectangle | F1 | Medium rewrite of `fancyThumbnail` use |
| Video capture only when motion is queried | F6 | Needs a "recently queried" signal |
| Cache generic hat blocks per scripting area | F7 | Invalidation on edit |
| Single-pass `removeAllClones` | F7 | `destroy()` has side effects per clone; clone count is capped at 5,000, so the gain is small |
| Execution Log: virtualise entries, bound result previews | G | Medium rework of the log pane |
| Execution Log: skip `findProcess` when off | G | Dropped: upstream `startProcess` already does the same linear scan, so the saving is small |
