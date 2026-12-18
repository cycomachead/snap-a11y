# Plan 6 — Tests, documentation and CI

## Tests (`tests/specs/9x-python-*.spec.js`, Playwright)

* `90-python-shell` — page loads, landmarks, views, keyboard model.
* `91-python-axe` — axe (WCAG 2.1 A/AA + best-practice) in each view,
  with the console populated and with an error shown.
* `92-python-runtime` — run, output, real tracebacks, stdlib sample,
  `input()`, REPL, stop, multi-file import.
* `93-python-turtle` — turtle and `snap` calls change the Snap! stage.
* `94-python-translate` — table-driven: blocks → Python, Python →
  blocks, and round trips, including lambdas and comprehensions.
* `95-python-sync` — editing either side updates the other.
* `96-python-project` — files survive project save / load.

Pyodide and Monaco are served from `tests/node_modules` through
`window.SnapPythonConfig`, so the suite does not depend on a CDN.

## CI

`.github/workflows/tests.yml`: on push and pull request — Node LTS,
`npm ci`, `npx playwright install --with-deps chromium`, `npm test`,
upload the HTML report on failure.

## Documentation (`docs/python/`, MyST Markdown for Jupyter Book 2)

`myst.yml` table of contents; pages: introduction, getting started,
the Python ⇄ blocks reference, turtle graphics, the console, files and
projects, accessibility & keyboard reference, architecture, extension
API proposals, limitations. Screenshots are produced by
`tests/scripts/python-screenshots.js` so they can be regenerated.

## Status

Implemented: `tests/specs/90`-`97`, `tests/helpers/python.js`,
`tests/scripts/python-reference.js`, `tests/scripts/python-screenshots.js`,
`.github/workflows/tests.yml`, `docs/python/*.md`, `docs/python/myst.yml`.

* The axe spec has no allowlist.
* `97-python-docs` fails when the generated function reference is stale
  or a page links to something that does not exist.
