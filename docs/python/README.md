# Snap<em>!</em> + Python side by side

A prototype that shows a Snap<em>!</em> project and a Python program as two
editable views of the same thing, and runs the Python in the browser.

| If you want to… | Read |
|---|---|
| install it | `cd libraries/python && npm ci` — puts CPython (Pyodide), the editor (Monaco) and the Python packages into `libraries/python/vendor/`; the site then serves everything itself (D14 in [`DECISIONS.md`](DECISIONS.md)) |
| use it | the manual: [`manual/index.md`](manual/index.md) and the chapters next to it — a MyST project (the format of the Snap<em>!</em> Manual, Jupyter Book 2); `npm ci && npm run build` in `manual/` builds it, and the fork's PDF copies of its documents ([`../pdf/`](../pdf/)) have the chapters as that build makes them |
| know what is planned and what is done | [`plans/00-roadmap.md`](plans/00-roadmap.md) and the per-step plans next to it |
| know why it is built this way | [`DECISIONS.md`](DECISIONS.md) |
| build on it (another language, another pane) | [`EXTENSION-API.md`](EXTENSION-API.md), and the example `libraries/codepane/lisp.js` |
| run the tests | [`../../tests/README.md`](../../tests/README.md) |

Source layout:

```
libraries/python.xml        the library: Python blocks + the autoload variable
libraries/python/           the Python plug-in (generator, parser, runtime, py/)
libraries/python/vendor/    Pyodide, Monaco, Python packages - installed, not committed
libraries/codepane/         the language-neutral pane, dock and registry
python.html                 launcher page (Snap! with the pane open)
tests/specs/88 … 99         the test suite for all of the above
tests/tools/                what makes the manual's pictures and its table of blocks
```

The pictures of the manual are made by a script, and so is its table of
blocks; `tests/specs/88-python-docs.spec.js` fails when either is out of
date:

```
cd tests
npm run docs:screenshots    # docs/python/manual/images/*.png
npm run docs:reference      # docs/python/manual/reference.md
```
