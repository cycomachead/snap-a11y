# Snap! ⇄ Python — developer guide

A prototype of Snap! and Python side by side: bidirectional editing
(blocks ⇄ Python), real CPython in the browser, turtle graphics on the
Snap! stage, a REPL, `.py` files, and Python files stored in normal
Snap! projects. User documentation: [`manual/`](manual/index.md).

* [PLAN.md](PLAN.md) — requirements, architecture, steps
  ([plans/](plans/) has one plan per step, each with its outcome)
* [DECISIONS.md](DECISIONS.md) — design decisions and their rationale
* [EXTENDING.md](EXTENDING.md) — adding languages; the Snap! APIs this
  needed and what we propose upstream
* [manual/](manual/index.md) — user guide chapters (MyST, Jupyter Book 2)

![The Python mode](manual/images/side-by-side.png)

## Run it locally

```sh
python3 tests/serve.py 8787        # static server + COOP/COEP for python.html
open http://127.0.0.1:8787/python.html
```

Any static server works, but without the cross-origin isolation headers
`input()` can't wait and Stop has to restart Python (see
`manual/running-python.md`). The first load downloads Pyodide (~10 MB) and
Monaco from jsDelivr. Query parameters:

| parameter | effect |
|---|---|
| `?editor=textarea` | use the plain text area instead of Monaco |
| `?pyodide=<url>` | load Pyodide from another (e.g. self-hosted, offline) location; must end in `/` |
| `?isolate=0` / `?coi=0` | serve without COOP/COEP (tests/serve.py) / don't use the isolation service worker |

**Self-hosting / offline.** `sh python/tools/vendor.sh` downloads Pyodide
and Monaco into `python/vendor/` (git-ignored); the page uses them instead
of the CDN when present. **Static hosts without custom headers** (GitHub
Pages): `python.html` registers `python-coi-sw.js`, a tiny service worker
that adds the COOP/COEP headers for `python.html` and `python/`, and
reloads once — so `input()` and Stop work there too.

## Where things are

```
python.html                    the page (Snap!'s scripts + python/js/app.js)
src/python-mode.js             the Snap!-side extension: <python> in project
                               XML, "Python mode..." menu item, py_*
                               extension primitives (also in snap.html)
python/js/
  app.js                       page controller: files, sync, run, views, keys
  snap-bridge.js               embed Snap!, read/apply sprite bundles
  editor.js                    Monaco adapter (+ textarea fallback)
  console.js                   output log + REPL/input field
  language-client.js           ⇄ language-worker.js
  runtime-client.js            ⇄ runtime-worker.js (SharedArrayBuffer channel)
  stage-renderer.js            draws runtime commands with Snap! sprites
  languages.js                 language registry
python/worker/
  pyodide-loader.js            loads Pyodide + our Python files
  language-worker.js           text ⇄ blocks (snap_python)
  runtime-worker.js            runs programs, REPL, events, py_eval
python/py/snap_python/         the transpiler (pure stdlib Python)
  ir.py                        Snap! XML ⇄ a tiny IR
  mapping.py                   block ⇄ function table (drives the docs)
  py2snap.py, snap2py.py       the two directions
python/py/runtime/             modules for the browser runtime
  snap.py, turtle.py           the block vocabulary, turtle graphics
  _snap_bridge.py, _snap_runner.py
python/py/tools/gen_mapping_doc.py   → docs/python/manual/reference.md
python/tests/                  pytest: transpiler, runtime, docs
tests/specs/90-93-*.spec.js    Playwright + axe: page, sync, runtime, files
tests/scripts/screenshots.js   regenerates manual/images/
```

## How sync works

```
 editor change ──700 ms──▶ language worker: py2snap(text, context)
                              │ ok: bundle XML        │ SyntaxError
                              ▼                       ▼
        applyBundle(sprite) via Snap!'s serializer   markers + Problems list
        remember fingerprint(sprite)                 (blocks untouched)

 Snap! edit ─▶ IDE_Morph.recordUnsavedChanges ──400 ms──┐
 (and a 2 s fingerprint poll as a safety net) ──────────┤
                                                        ▼
        fingerprint changed and no unsynced typing? ─▶ language worker:
        snap2py(readBundle(sprite)) ─▶ editor (undoable edit)
```

A *sprite bundle* is the sprite's variables, sprite-local custom blocks
and scripts as Snap! XML (`<python-bundle>`). The fingerprint (a hash of
that XML) is what stops the two directions from triggering each other and
what tells a reopened project whether its saved Python text still matches
its blocks.

## Tests

```sh
cd python && python -m pytest          # transpiler + runtime, no browser
cd tests && npm test                   # everything, incl. axe
cd tests && npx playwright test --grep @python
cd tests && node scripts/screenshots.js http://127.0.0.1:8787
```

CI: `.github/workflows/tests.yml`.
