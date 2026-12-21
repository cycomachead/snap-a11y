# Step 11 — everything installed locally

*Status: planned.*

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
  runtime asks Pyodide which of the installed packages the code imports
  (`loadPackagesFromImports`) and loads them from `vendor/pyodide/`. A
  package that is known to Pyodide but was not installed gives an error
  that names the package and the line of `package.json` to add it to.
* **Not committed.** `vendor/` and `node_modules/` are ignored by git
  (≈ 75 MB with the data packages). CI and a deployment run the install
  step; the service worker does not precache the folder (too large) but
  serves it cache-first once fetched.
* **The test suite uses the real thing.** The specs no longer override
  the two URLs; `tests/package.json` drops its own copies of the two
  packages and gets a `pretest` hint if `vendor/` is missing. The manual's
  builder (`mystmd`) becomes a pinned dev dependency of `tests/` instead
  of `npx --yes`.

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

*(filled in when the step lands)*
