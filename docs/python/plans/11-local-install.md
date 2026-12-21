# Step 11 — everything installed locally

*Status: done.*

Second round, first step. The review of the prototype asked that
"everything should be installed / compiled locally". Until now the page
fetched CPython (Pyodide) and the editor (Monaco) from jsDelivr at run
time, and only the test suite used local copies.

## Goal

At run time the browser talks to nobody but the server the page came
from. What the feature needs from third parties is installed once, on the
machine that serves or builds the site, from pinned and checksummed
packages.

## Design

* **One install command.** `libraries/python/package.json` (with its lock
  file) names the exact versions: `pyodide` and `monaco-editor`. `npm ci`
  there runs `tools/vendor.js` as its `postinstall` step, which builds
  `libraries/python/vendor/`:
  * `vendor/pyodide/` — the runtime (`pyodide.js`, `pyodide.asm.mjs`,
    `pyodide.asm.wasm`, `python_stdlib.zip`, `pyodide-lock.json`) copied
    from the npm package, plus the Python packages listed under
    `snapPython.packages` in `package.json` (NumPy, pandas, Matplotlib for
    the data examples of step 15) **with everything they depend on**. The
    wheels are not on npm: the script reads their file names and SHA-256
    sums from Pyodide's own lock file, downloads them once from the
    Pyodide release that matches the pinned version, verifies each sum and
    refuses a file that does not match.
  * `vendor/monaco/vs/` — Monaco's `min/vs` folder.
  * `vendor/manifest.json` — what was installed (names, versions, sizes),
    which the page reads to say what is there.
* **Defaults point at `vendor/`.** `SnapPython.config.pyodideURL` and
  `monacoURL` default to the local folders. The two keys stay — a
  deployment may put the files elsewhere on its own server — but there is
  no CDN fallback any more.
* **Missing install is said, not papered over.** If `vendor/` is not
  there the pane opens with the plain text area (as before when Monaco
  could not be loaded) and Run reports, in the console and the status
  line, that Python is not installed and which command installs it.
* **Packages on demand, from the same folder.** Before code runs, the
  runtime looks up which packages of the Pyodide distribution the code
  imports (Pyodide's `find_imports` and its lock file) and loads them
  from `vendor/pyodide/`. A package that is known to Pyodide but was not
  installed gives an error that names the package and the line of
  `package.json` to add it to.
* **Not committed.** `vendor/` and `node_modules/` are ignored by git
  (47 MB with the data packages). CI and a deployment run the install
  step; the service worker does not precache the folder (too large) but
  keeps what a page fetched from it, for offline use.
* **The test suite uses the real thing.** The specs no longer override
  the two URLs; `tests/package.json` drops its own copies of the two
  packages and gets a `pretest` hint if `vendor/` is missing. The manual's
  builder (`mystmd`) becomes a pinned dev dependency (in
  `docs/python/manual/`) instead of `npx --yes`.

## Out of scope

Compiling CPython to WebAssembly ourselves (Pyodide's build takes hours
and a dedicated toolchain; the pinned release with checksums is the
reproducible unit), and bundling Monaco with a bundler (its AMD build is
used as shipped, see D3).

## Tests

* `90-python-pane`: the defaults are local paths; no request leaves the
  origin while the pane opens, a program runs and a package is imported
  (a request listener fails the test on any other host).
* `94-python-runtime`: `import numpy` works from the local folder; a
  package that is not installed gives the explained error; with a wrong
  `pyodideURL` Run says how to install.
* `88-python-docs`: the documents name the install command.

## Outcome

Done as planned; the decision is D14.

* `npm ci` in `libraries/python` (≈ 1 s once npm's cache is warm, plus
  the 13 wheels the first time) builds `libraries/python/vendor/`:
  Pyodide 314.0.8 (Python 3.14.2), Monaco 0.58.0, and NumPy 2.4.6,
  pandas 3.0.2, Matplotlib 3.10.8 with their ten dependencies — 47 MB.
  `npm run check` there says whether everything is in place; `npm test`
  in `tests/` runs it first.
* The page loads all of it from that folder. Measured in the test
  browser: `import numpy` in a program costs one request to the local
  folder and ≈ 0.4 s.
* `libraries/python/init.js` has no URL of a third party left; a test
  greps every file the page loads for CDN host names.
* **What the tests found on the way:** Snap<em>!</em>'s own page talks to
  two other servers — the Snap<em>!</em>Cloud (`/api/v1/init`) and the
  usage counter in `snap.html`. `python.html` is `snap.html` plus two
  script tags, so it does the same. That is Snap<em>!</em>'s, not the
  extension's, and was left alone; the tests therefore compare with what
  plain `snap.html` contacts instead of demanding silence.

### Checks

| Check | Result |
|---|---|
| `90-python-pane` "third-party components are installed locally, at pinned versions" | pass |
| `90-python-pane` "opening the pane … asks no server that Snap! itself does not ask" | pass |
| `92-python-editor` Monaco from the installed folder; fallback when it is missing | pass |
| `94-python-runtime` loading group (local install, NumPy from it, a package that is not installed, a missing install) | 4 of 4 pass |
| the manual, built with the pinned local `mystmd` (`npm run build`, strict) | exit code 0, 8 pages |

### Not done / limits

* The wheels come from jsDelivr **at install time** (the Pyodide
  project publishes them there and on GitHub, not on npm).
  `SNAP_PYTHON_WHEELS=<folder>` makes the install use a local folder of
  wheels instead. Tried by hand, not by a test: with the download address
  pointing nowhere, a deleted wheel was restored from the folder
  (checksum verified), and without the folder the install failed with
  exit code 1; `npm run check` reported the missing wheel.
* The manual's theme is still downloaded by `mystmd` when the manual is
  built (a build-time step of the documentation, not of the site).
* `vendor/monaco/vs` is Monaco's whole `min/vs` (18 MB, all languages).
  Pruning it to Python and plain text was not done.
* The GitHub Actions workflow got the install step and a cache for the
  wheels; like the rest of the workflow it has not run on GitHub.
