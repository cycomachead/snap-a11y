# Snap<em>!</em> + Python side by side

A prototype that shows a Snap<em>!</em> project and a Python program as two
editable views of the same thing, and runs the Python in the browser.

| If you want to… | Read |
|---|---|
| use it | the manual pages in `manual/` (MyST / Jupyter Book 2; written in step 10) |
| know what is planned and what is done | [`plans/00-roadmap.md`](plans/00-roadmap.md) and the per-step plans next to it |
| know why it is built this way | [`DECISIONS.md`](DECISIONS.md) |
| build on it (another language, another pane) | `EXTENSION-API.md` (written in step 10) |
| run the tests | [`../../tests/README.md`](../../tests/README.md) |

Source layout:

```
libraries/python.xml        the library: Python blocks + the autoload variable
libraries/python/           the Python plug-in (generator, parser, runtime, py/)
libraries/codepane/         the language-neutral pane, dock and registry
python.html                 launcher page (Snap! with the pane open)
tests/specs/9x-python-*     the test suite for all of the above
```
