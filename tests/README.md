# Snap! accessibility test harness

Playwright-based tests for the screen reader / keyboard accessibility work
described in [`docs/ACCESSIBILITY.md`](../docs/ACCESSIBILITY.md). Snap!
renders into a single canvas, so real screen reader *utterances* can't be
automated — instead these tests verify the layers that determine them:

- **Roles & labels** — `getByRole` queries against the parallel DOM
  (`20-landmarks`, `30-labels`).
- **Focus** — where real DOM focus is, how it moves, dialog trapping and
  restoration (`40-focus`).
- **Keyboard behavior** — keystrokes in, Morphic state out, asserted via
  `page.evaluate` into the live `world` (`50-keyboard`).
- **Accessibility tree** — full Chromium AX-tree dumps over CDP and
  Playwright ARIA snapshots (`60-aria-snapshot`, `helpers/snap.js`).
- **WCAG rules** — axe-core scans (`70-axe`).

## Running

```sh
cd tests
npm install
npx playwright install chromium   # one-time browser download
npm test                          # starts a local server automatically
```

The config serves the repository root with `python3 -m http.server` and
blocks Snap!'s service worker so the working tree is always what's tested.
`loadSnap` also dismisses the "CAUTION! Development Version" dialog that
dev builds open at startup (pass `{ keepNag: true }` to keep it).

Useful variants:

```sh
npm run test:headed               # watch the browser
npx playwright test 50            # one spec file
npx playwright test --grep @spec  # only the executable-spec tests
npm run report                    # open the HTML report
```

## How the suite is organized

| File | Status | Purpose |
|---|---|---|
| `specs/00-smoke.spec.js` | passing | harness sanity: Snap! boots, world introspectable |
| `specs/05-fixtures.spec.js` | passing | `tests.html` launcher is accessible; the `fixtures/` projects (incl. the Execution Log demo and the Stage Play Demo) and the example projects listed under "Projects for playing" open via `#open:`; `index.html` redirects to it |
| `specs/10-document.spec.js` | passing | host-page semantics (lang, title, named keyboard textarea) |
| `specs/20-landmarks.spec.js` | `fixme` | Phase 1 spec: overlay root, landmarks, live regions |
| `specs/30-labels.spec.js` | `fixme` | Phases 1/3 spec: accessible names, speakable block labels |
| `specs/40-focus.spec.js` | mixed | baseline focus reality + Phase 2 spec: focus sync, dialogs (focus in / trap / Escape restores) |
| `specs/45-dialogs.spec.js` | passing | dialog keyboard access: Open / Save Project and Import library (search field, listbox arrows, Tab order, Escape, Enter), generic prompt |
| `specs/50-keyboard.spec.js` | mixed | baseline: today's keyboard script editing; spec: full-IDE keyboard |
| `specs/60-aria-snapshot.spec.js` | mixed | baseline: AX tree is ~empty today; spec: target tree shape |
| `specs/70-axe.spec.js` | passing | WCAG scan with an explicit known-failures allowlist |
| `specs/80-execution-log.spec.js` | passing | the Execution Log pane (`src/execution-log.js`): setting, logging, landmark + entries, keyboard/drag re-use, export, persistence |
| `specs/90-stage-play.spec.js` | passing | playing a project (`src/stage-accessibility.js`): the Stage as a Tab stop that passes keys to the project (key down / up, release on blur, Tab never trapped, mouse users unaffected), sprites with click scripts as buttons (Enter / Space / AT click, show / hide, clones), `ask` named by its question, presentation mode |

**Executable specification pattern:** tests tagged `@spec` assert the
contract in `docs/ACCESSIBILITY.md` §2.1 but are marked `test.fixme()`, so
Playwright lists them without failing the suite. When implementing a
feature, delete the `test.fixme()` line for its tests — they become the
acceptance criteria. Baseline tests (untagged) assert *current* behavior,
including two designed to break the moment the parallel DOM appears, as a
reminder to promote the corresponding specs.

Keep contract changes in this order: `docs/ACCESSIBILITY.md` first, specs
second, implementation third.

## Performance projects

`fixtures/perf_*.xml` are large synthetic projects for measuring how the
editor scales. They are not opened by the automated suite (two of them take
minutes to open); use them by hand from [`tests.html`](../tests.html) or with
`snap.html#open:tests/fixtures/<file>`. Background and measurements are in
[`docs/PERFORMANCE-AUDIT.md`](../docs/PERFORMANCE-AUDIT.md).

| File | Contents | Size | Time to open on `main` | What it stresses |
|---|---|---|---|---|
| `perf_many_scripts.xml` | 8 sprites × 40 scripts × 16 blocks (5,120 blocks) | 292 KB | 3.2 s | Typical big project: palette, sprite switching, script tagging by the accessibility layer |
| `perf_many_sprites.xml` | 60 sprites, 2 costumes each; green flag makes 300 moving clones | 369 KB | 0.7 s | Corral, wardrobe, clones, stage redraw |
| `perf_big_data.xml` | 100,000-item list, 20,000-row table, two 20,000-letter texts (one with emoji), 8 scripts | 1.9 MB | 0.8 s | List and text primitives, saving and loading data |
| `perf_long_script.xml` | One script of 1,000 blocks | 61 KB | 129 s | Layout, scrolling, dragging and highlighting of long scripts |
| `perf_very_long_script.xml` | One script of 2,500 blocks | 140 KB | not measured (much longer) | The same, and the browser's canvas size limit on high-density displays |

Times are from headless Chrome on the development machine; they are for
comparing before and after a change, not absolute figures.

Nothing runs when a project opens. In `perf_big_data.xml` and the long-script
projects every script starts with a `when I receive` hat; click a script to
run it. `perf_many_sprites.xml` starts on the green flag.

To regenerate the files (for example at different sizes), edit and run the
generator from `tests/` while a server is serving the repository root:

```bash
python3 -m http.server 8787 --directory .. &
node helpers/generate-perf-fixtures.js --no-verify
```

Without `--no-verify` the generator also opens each file again and prints how
long that took, which is a quick before/after measurement for layout changes:
`node helpers/generate-perf-fixtures.js --verify-only --only=long_script`.
