# Snap! memory and performance audit

Start with linked-list traversal, allocation-free reductions over array-backed lists, and two small canvas/video fixes. Profile real projects before changing the global repaint policy. The default IDE handled hundreds of simple moving clones well here, but a single synchronous list operation or effect can occupy the main thread for many frames.

## How to reproduce

At repository root run `python3 -m http.server 8113 --bind 127.0.0.1`. In another terminal run

```sh
cd tests
npm ci
npx playwright install chromium
node performance-audit.js
```

Baseline **9c30fe76**, headless Chromium 161.0.8219.4 on Linux, 1280 × 720 at device scale 1. The [manual probe](../tests/performance-audit.js) loads the local snap.html with service workers and external traffic blocked. It needs no camera or cloud account. This is a diagnostic tool outside the normal test suite. It runs expensive work synchronously in a disposable page.

Unless labeled otherwise, numbers below are median milliseconds per call in one run, after one warm-up and 11 timed samples, batching fast operations. Compare on the same machine and browser. Tiny timings approach timer resolution. The synchronous measurements include JS and canvas API calls but exclude deferred presentation and the rest of the event loop. [snap.html](../snap.html) targets 60 Hz, so stepping, scripts, paint and browser work together have about 16.7 ms per frame. A long synchronous primitive can block input even if the interpreter yields between blocks.

## Data paths

### 1. Walk linked lists once

[Process.reportListAttribute](../src/threads.js) exposes rank, size and flatten. In [List.rank](../src/lists.js), each one-based `at(i)` starts at the head. A linked list of 20,000 items costs roughly 200 million link traversals. The array case is already cheap. The probe builds the same integer sequence in both representations using `cons` and `cdr`.

| Items | Array rank | Linked rank | Linked rank prototype using itemsArray |
| ---: | ---: | ---: | ---: |
| 5,000 | 0.016 | 27.3 | 0.085 |
| 10,000 | 0.032 | 109.4 | 0.125 |
| 20,000 | 0.062 | 465.3 | 0.160 |

**Quick win.** Use a single non-mutating traversal in rank and audit the same indexed loop in width. The measured prototype materializes a temporary array on linked inputs. A cursor over the linked prefix and array tail avoids that allocation too. Avoid `asArray()` here because it changes representation. Preserve maximum depth across ragged rows, shared tails, empty lists and wrapping mode. Require near-linear scaling when doubling the input and no regression for arrays.

[TableMorph.update](../src/tables.js) checks `List.version` before it can skip unchanged cells. With 20,000 linked scalar rows and a 25-row argument (inclusive endpoint), just the version check took 0.10 ms at row 1 and 1.45 ms at row 19,970. It scans for length and repeatedly seeks to visible rows. Seek once and advance until the range or list ends. Preserve the nested cell and costume checks. Caching solely by outer timestamp would miss edits inside a row. Test scrolling and editing the last page of a large linked table.

### 2. Stop constructing discarded list trees

On 1,000 distinct rows of 1,000 numeric twos, size took **10.7 ms**, ssum 9.1 and ravel 12.5. Each calls deepMap for side effects. Its map allocates 1,001 result lists and arrays with 1,001,000 slots in total, even though none are returned by these callers. Ravel also builds its required output.

**Quick win.** Add a leaf visitor for those three methods. Keep deepMap for operations that actually return the mapped tree. The probe's visitor counted the same million leaves in **4.4 ms**. Check traversal order, repeated references, sparse arrays, linked tails, empty rows and ssum's number coercion. On deeply nested data consider an explicit stack. Avoid changing circular-list semantics as a side effect of optimization.

### 3. Bound export work

The same matrix took **42.2 ms** for asCSV and **76.8 ms** for SnapSerializer.serialize on the list alone. These are separate measurements. [List.toXML](../src/store.js) tests atomicity and uses CSV for eligible rows. asCSV maps cells to strings and joins rows. Quoted fields additionally allocate character arrays. Try replacing the character loop with quote doubling via string replacement and benchmark long quoted fields separately. The numeric fixture never hits that branch. For larger gains, investigate chunked export with a consistent snapshot, testing delimiters, multiline text, XML escaping and shared identities on round-trip. Project saves also encode canvases synchronously with toDataURL. Profile media-heavy saves before redesigning the serializer.

## Rendering and video

### 4. Balance the canvas stack first

**Small correctness fix.** [Morph.drawOn](../src/morphic.js) saves context state and sets alpha, then exits on cached source width or height below one without restoring. Drawing a cached morph at alpha 0.5 through a 0.5 × 1 clip left a fresh context at **0.5**, expected **1**. This can accumulate saved states and interfere with enclosing transforms. World.updateBroken's four defensive restores cannot guarantee balance. Validate dimensions before save or guarantee restore on every exit. Test repeated fractional clips, scale and alpha followed by a normal sibling draw. The probe demonstrates imbalance. Its frequency in typical projects remains unknown.

### 5. Limit repeated scene traversal

The probe submits separated 4 × 4 dirty rectangles on a 40-column grid over the real IDE. It calls updateBroken with an isolated damage queue. The total includes condensing.

| Regions | Condense only | Total repaint |
| ---: | ---: | ---: |
| 1 | <0.1 | 0.1 |
| 100 | 0.06 | 2.3 |
| 1,000 | 2.46 | 45.2 |
| 1,001 | <0.1 | 2.2 |

[WorldMorph.condenseDamages](../src/morphic.js) searches existing rectangles within 20 pixels, up to 499,500 comparisons for 1,000 isolated regions. Above 1,000 it takes a single bounding union. Most of the measured cost comes after merging because each surviving region triggers fullDrawOn and repeated tree traversal. Optimizing the proximity test alone leaves most of the stall.

Prototype an early limit on **surviving** regions with a fallback to tile unions or a stage-sized repaint for stage-local damage. Record region count, union area, morph visits and p95 frame time. Compare scattered pen marks, overlapping clones, scrolling scripts and sparse edits at opposite corners. A single large union can increase pixel work. Verify pixel equality including shadows, clipping, the hand and high-DPI zoom before adopting a cutoff.

### 6. Avoid full-frame copies and repeated pixel math

| Effect on a filled canvas | 480 × 360 | 960 × 720 |
| --- | ---: | ---: |
| Disabled | <0.1 | <0.1 |
| Negative 50 | 1.4 | 5.0 |
| Fisheye 50 | 21.85 | 86.9 |

[SpriteMorph.applyGraphicsEffects](../src/objects.js) reads pixels, runs transforms and writes back. Fisheye allocates a second image and computes powers and trigonometry per pixel. At 960 × 720 those two RGBA buffers alone represent 5.27 MiB per invocation. SpriteMorph.getImage already caches rendered images. These timings apply to recomputation, not every frame of a moving sprite.

For repeated fixed-strength effects on changing imagery, trial a bounded source-index map keyed by dimensions and effect value. One 32-bit map at the larger size costs 2.64 MiB. Skip caching continuously changing parameters and compare pixel output, effect order and retained memory. For animated strengths, profile eliminating redundant trigonometry before considering a shader backend.

**Quick win.** [VideoMotion.addFrame](../src/video.js) copies the entire RGBA buffer with slice, reads one byte per pixel and already has reusable current/previous planes. Reading every fourth byte directly matched both planes in the probe and took **0.68 vs 1.69 ms** for 960 × 720. That removes 2.64 MiB of copying per frame, about 79 MiB/s at 30 Hz. The estimate excludes the remaining getImageData readback in StageMorph.updateProjection. Test two distinct frames, channel order, offsets, resizing and motion vectors. Also investigate a Uint32Array view over the private readback in SpriteMorph.getImageData instead of copying on cache misses. Verify alignment, byte offset, lifetime and collision results.

## Retention and memory limits

The probe forces garbage collection through Chromium DevTools before each Runtime.getHeapUsage reading. Values are live JS heap in decimal MB. They exclude peak temporary allocations, native canvas surfaces and GPU memory.

* Baseline **6.97 MB**, one million sequential integers in a List **10.97 MB**, keeping that list and its cdr **75.03 MB**, both released **6.99 MB**. Array-backed cdr constructs nearly a million cons cells, each with a List object and empty contents array. Linked cdr shares the tail. Avoid repeated array-to-linked conversion in consumers that only need to iterate. A shared array slice needs a mutation and aliasing design before it can replace these semantics.
* Moving 0, 100 and 500 default turtle clones by two pixels back and forth gave 16.7–16.8 ms p95 requestAnimationFrame gaps over 60 samples per trial after warm-up. No gap exceeded 25 ms. This measures callback cadence, not presented frames. Three 500-clone trials used **9.18 / 9.19 / 9.21 MB** live and **7.13 / 7.14 / 7.16 MB** after removeAllClones, three frames and GC, versus 7.01 MB idle. Most heap returned. The small drift needs a longer soak before drawing leak conclusions. SpriteMorph.fullCopy copies cached canvases, so large costumes need a separate native-memory run.
* **Static risk in optional Blocks only mode.** [ExecutionLogEntry](../src/execution-log.js) retains script copies, receiver, result references and sometimes stage pictures. The 500-entry limit bounds count. At 320 × 240, 500 distinct RGBA pictures alone imply about **146 MiB** of raw pixels at 1×, excluding results. This is a capacity estimate, not measured residency. Test repeated unique large results, eviction, clear and project replacement with heap retaining paths and browser process memory. Consider a configurable history budget with visible eviction behavior that preserves export for retained entries.

## Rollout and checks

Land the canvas balance fix, list traversal changes, visitor and video copy removal independently with focused regression tests. Rerun the probe after each and compare medians across multiple launches. The alternatives here are isolated experiments, not production patches. Next, capture browser traces on actual student projects with large costumes, live tables and pen drawing. Include a lower-power device, high-DPI display and another browser engine. Track input delays, long tasks, frame gaps, GC pauses and process memory alongside JS heap. Use those traces to decide whether repaint batching, effect caching or asynchronous export merits the additional complexity.
