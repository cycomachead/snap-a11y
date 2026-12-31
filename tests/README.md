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
- **The Python code pane** — a morph docked beside the IDE, drawn by
  Morphic, with the editor and the console as real text elements in it
  (`docs/python/`): what is canvas and what is HTML, layout, semantics,
  keyboard, axe (`86`, `88`–`99`, `helpers/python.js`). Its buttons, tabs
  and menus are clicked through their parallel elements with
  `press(locator)`: a real mouse click at the element's place, which the
  canvas receives.

## Running

```sh
(cd libraries/python && npm ci)   # one-time: Python, the editor, packages
(cd docs/python/manual && npm ci) # one-time, optional: the manual's builder
cd tests
npm install
npx playwright install chromium   # one-time browser download
npm test                          # starts a local server automatically
```

The config serves the repository root with `python3 -m http.server` and
blocks Snap!'s service worker so the working tree is always what's tested.
The Python code pane's third-party components (Pyodide, Monaco, a few
Python packages) are installed into `libraries/python/vendor/` by the
first command — the same folder a site serves them from — so a test run
needs no network afterwards, and `npm test` says so if the folder is
missing. The builder of the manual (MyST) is needed by one test of
`88-python-docs`, which prints the manual's pages to PDF; without it that
test is skipped. GitHub Actions runs the same commands
(`.github/workflows/tests.yml`).
`loadSnap` also dismisses the "CAUTION! Development Version" dialog that
dev builds open at startup (pass `{ keepNag: true }` to keep it).

Useful variants:

```sh
npm run test:headed               # watch the browser
npx playwright test 50            # one spec file
npx playwright test --grep @spec  # only the executable-spec tests
npm run report                    # open the HTML report
```

Three tools make files by driving the real page, like the tests do
(`tools/`); specs 87 and 88 fail when what is checked in is not what they
make today:

```sh
npm run examples:build            # libraries/python/examples/*.xml, from src/
npm run docs:reference            # the manual's table of blocks
npm run docs:screenshots          # the manual's pictures
```

The example projects fetch from two public addresses. In the tests those
are answered from `fixtures/web/` (`helpers/python-examples.js`,
`routeWeb`), and spec 87 fails on any other request.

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
| `specs/85-python-trust.spec.js` | passing | Python that comes with a project asks before it runs: what is made in the page is the user's own (the start project, a new project, a new scene; kept through `setBlocksScale` and `refreshIDE`), a project that was opened asks once before a block, **Run** or the prompt runs Python — one Snap<em>!</em> dialog however many scripts wait, nothing runs while it is up, "No" runs nothing and a key does not ask again, a script stopped meanwhile stays stopped, a "Yes" that comes at once does not count; imported blocks ask again, a `.py` file does not; *JavaScript extensions*; `#run:` and `#open:` links; axe on the dialog |
| `specs/86-codepane-morphic.spec.js` | passing | the pane is drawn by Morphic: a morph next to the IDE, nothing but the two texts takes the mouse, the canvas shows the theme's colours; help bubbles, icons in a narrow pane, tabs that scroll and a menu of all documents; menus, dialogs and dragged blocks are in front of the texts (clipping, who gets the mouse), a drag across the editor stays a drag, file drops anywhere on the pane; mouse presses and **Tab**, **Enter** that closes a dialog; closing the pane under the mouse; **Tab** from the list of problems; **F6** out of a menu; the pane stays docked through new / opened projects, `refreshIDE` and presentation mode, and gives way anew when the IDE's needs change; narrow windows; a pane too low for its console; the tabs' order when the pane is opened again; Snap<em>!</em>'s magnification; the pane without the accessibility layer |
| `specs/87-python-examples.spec.js` | passing | the example projects: the index, every built file is what its sources build today, the *File* menu and `python.html?example=<id>`, an unknown id and a non-id, each example run under **both** engines (no errors, console text, a drawn stage, only the two fixture addresses fetched); Matplotlib on the stage (`plt.show()` paints and describes, *clear*, a figure with a size of its own, a new figure after `show()`, a dense screen); axe |
| `specs/88-python-docs.spec.js` | passing | the documentation in `docs/python`: chapters, links and pictures exist, every picture is described and made by the screenshot script, the table of blocks is up to date, the PDF copies of the chapters are the pages MyST compiles (with their figures), plans have outcomes, named files exist |
| `specs/89-codepane-languages.spec.js` | passing | the pane is language-neutral: the registry, the Language menu, Snap<em>!</em>'s Lisp notation as a second language (both ways, console), a generate-only language |
| `specs/90-python-pane.spec.js` | passing | the Python code pane (`libraries/codepane`, `libraries/python`): the three ways in, `snap.html` untouched, the geometry of IDE and pane sharing the world (sides, resizing, views, the stage's share), document tabs |
| `specs/90-stage-play.spec.js` | passing | playing a project (`src/stage-accessibility.js`): the Stage as a Tab stop that passes keys to the project (key down / up, release on blur, Tab never trapped, mouse users unaffected), sprites with click scripts as buttons (Enter / Space / AT click, show / hide, clones), `ask` named by its question, presentation mode |
| `specs/91-python-a11y.spec.js` | passing | accessibility of the pane: axe in both themes (pane, dialogs, whole page), the contrast of what Morphic draws computed from its colours, roles and names (ARIA snapshot), toolbar / tabs / separators / F6 with the keyboard, the help dialog, one Tab ring with Snap!'s own controls |
| `specs/92-python-editor.spec.js` | passing | the Monaco editor in the pane: name / description, typing, undo, Tab / Escape contract, markers, themes, axe, fallback to the text area |
| `specs/93-python-generate.spec.js` | passing | blocks → Python: the block map, ≈ 120 block / text cases (`helpers/python-cases.js`, also run backwards by `95`), the whole palette and the fixtures compile as Python, live view, block ⇄ text highlighting |
| `specs/94-python-runtime.spec.js` | passing | running Python in the browser: loading, output, the standard library, CPython tracebacks and markers, scheduling (frame sync, slices, warp, stop), the stage API through the bridge, **separate variables** (a run sees and changes none of Snap!'s, `snap_variables`, `my` per sprite and clone, watchers of Python variables), events, the fallback without JSPI |
| `specs/95-python-parse.spec.js` | passing | Python → blocks and the two directions together: the case tables backwards, Python as people write it, code without blocks kept in "python" blocks **with what crosses made explicit** (`with name = value` pairs, read-backs, the call forms `python(...)` / `python_value(...)`, numbers, lists, the Global document's Python as a prelude), `def` as custom blocks, the palette and the fixtures round-trip, the blocks run in Snap!'s engine, live two-way editing |
| `specs/96-python-console.spec.js` | passing | the interactive console: values, continuation lines, errors, history, the program's namespace (Python's variables only; Snap!'s through `snap_variables`), the receiver, Stop; **the prompt is interactive mode only** — `input()` asks on the stage like the *ask* block (speech bubble, a named answer field, the transcript in the log, the keyboard returned), the prompt keeps running Python meanwhile, `input()` without a prompt, a list of choices, `ask()`, the *ask* block run by Snap!, the browser's dialog without stack switching; axe |
| `specs/97-python-turtle.spec.js` | passing | Python's `turtle` module on the stage: positions and headings, pixels on the pen trails (lines, fill, dot, text, background), several turtles, speed, Stop, keys / clicks / timers, questions |
| `specs/98-python-files.spec.js` | passing | Python files: the File menu — one of Snap!'s menus (keyboard, axe) —, the name of a new file asked in a Snap! dialog, opening a `.py` into a sprite, files of the project (modules, data, written files), saving, drops, files saved with the project |
| `specs/99-python-project.spec.js` | passing | the project: typed text, files and view saved in the standard project file and restored (also through a mocked cloud, also in `snap.html`), blocks changed behind the text, one project after another (the pane shows a project as soon as Snap! has it; text typed for one never becomes blocks of the next), a project saved by the first version (python blocks without inputs are updated in place), the views, the green flag and the stop sign |

**Executable specification pattern:** tests tagged `@spec` assert the
contract in `docs/ACCESSIBILITY.md` §2.1 but are marked `test.fixme()`, so
Playwright lists them without failing the suite. When implementing a
feature, delete the `test.fixme()` line for its tests — they become the
acceptance criteria. Baseline tests (untagged) assert *current* behavior,
including two designed to break the moment the parallel DOM appears, as a
reminder to promote the corresponding specs.

Keep contract changes in this order: `docs/ACCESSIBILITY.md` first, specs
second, implementation third.
