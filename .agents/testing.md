# Testing: harness layout, quirks, and patterns

Full usage docs are in `tests/README.md`; this file records the
non-obvious things.

## Running

```sh
cd tests && npm install && npx playwright install chromium && npm test
```

The config self-serves the repo root (`python3 -m http.server`) and
**blocks the service worker** so the working tree is always what's tested.
`tests.html` (repo root) opens the fixture projects manually in a browser.

## The executable-spec pattern

Tests tagged `@spec` assert the parallel DOM contract
(docs/ACCESSIBILITY.md §2.1) but carry `test.fixme()` so they're listed
without failing. Implementing a feature = deleting its `test.fixme()`
lines. Two baseline tests are deliberate canaries that will start failing
the moment the parallel DOM exposes anything (`60-aria-snapshot` "AX tree
exposes almost nothing", `40-focus` "focus starts on the hidden keyboard
handler") — when they break, update them and activate the matching specs.

## Quirks discovered the hard way

- **axe-core**: the default document context throws "No elements found
  for include in page Context" on this page — use
  `new AxeBuilder({ page }).include('body')`. `<html>`-level rules are
  covered by `10-document.spec.js` instead. Known-broken rules live in an
  explicit allowlist in `70-axe.spec.js` (currently just `region`,
  resolved by Phase 1).
- **Keyboard timing**: `page.keyboard.type()` at full speed loses
  characters in keyboard-entry mode because the block-search field takes
  a world cycle to grab focus. Use `{ delay: 100 }` and `expect.poll`.
  (See `.agents/architecture.md` on the 60 fps world loop.)
- **Reaching Morphic state**: assert application state via
  `page.evaluate` into `world` (helper `snapEval` in
  `tests/helpers/snap.js`); assert semantics via `getByRole` / ARIA
  snapshots; inspect the raw Chromium AX tree via the CDP helper
  `getAXTree`.
- **Readiness**: don't rely on `load` events — wait for
  `world.children[0].palette.contents.children.length > 0` (helper
  `loadSnap`), or `getProjectName()` when opening a fixture.
- **The dev-version nag dialog**: dev builds open a "CAUTION! Development
  Version" `DialogBoxMorph` at startup. Since dialogs are real ARIA dialogs
  it takes DOM focus, and `getByRole('dialog')` would match it too —
  `loadSnap` destroys it (`{ keepNag: true }` keeps it).
- **Clicking parallel elements**: they are `pointer-events: none`, so
  `locator.click()` fails its actionability check. Activate like assistive
  tech does — `locator.dispatchEvent('click')` — or drive the keyboard.
- **Dialogs**: helpers `openExamplesDialog` / `openLibrariesDialog` open
  the Open Project (examples source) / Import library dialogs populated,
  acting as a keyboard user (`world.lastInputWasKeyboard = true`, so a
  focused input field starts editing).

## Fixtures (`tests/fixtures/`)

Real projects of increasing size plus two made for the tests, opened via
`snap.html#open:tests/fixtures/<file>`:

| File | Project name | Size | Use |
|---|---|---|---|
| `Snap_v11_Map_Colors.xml` | Snap! v11 Map Colors | 24 KB | quick non-empty project; known sprites "Map Colors", "Report Scripts" |
| `manual_cover_scripts.xml` | manual cover scripts | 162 KB | medium project |
| `CS10_SP22_Final_Main.xml` | CS10 SP22 Final Main | 4.2 MB | stress/perf; loading takes tens of seconds — tests use a 90 s timeout |
| `Execution_Log_Demo.xml` | Execution Log Demo | 10 KB | opens in "Blocks only" mode with the Execution Log on |
| `Stage_Play_Demo.xml` | Stage Play Demo | 17 KB | made for `90-stage-play.spec.js`: key scripts (arrows, Space, A = `ask`, L = `ask` with a list, G / X show / hide Ghost, C / K clone / delete), a polled key (H), click targets Alonzo (`clicked`) and Bell (`pressed`), Rock without scripts |

`05-fixtures.spec.js` keeps them all loading successfully and keeps
`tests.html` itself accessible. `tests.html` also lists "Projects for
playing": the fixture above, the bundled `Examples/` that take input, and
BJC starter projects that open from the curriculum's servers (links only;
the tests never fetch them).

## Playing a project (`90-stage-play.spec.js`)

- Use the `openProject(page, path, name)` helper to load a fixture.
- The stage re-checks its click targets every 250 ms
  (`StageMorph.a11ySyncInterval`), so wait with auto-retrying assertions
  (`expect(locator).toHaveCount`, `expect.poll`), never a fixed sleep.
- Press one key at a time and wait for its effect: Snap! does not restart
  a `when _ key pressed` script that is still running, so two fast presses
  of the same key can count as one (this made the suite flaky under
  parallel load once).
- `locator.focus()` puts real focus on a parallel element, which is what
  makes keys take the new path. After a `page.mouse.click()` on the canvas
  the hidden textarea has focus and keys take Morphic's own path.
- `stage.a11ySync()` forces a check from `page.evaluate` if a test needs
  one immediately.
