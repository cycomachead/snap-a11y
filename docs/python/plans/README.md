# Snap! + Python — implementation plans

Plans for the side-by-side Snap! / Python prototype (`python.html`).
Each step has its own plan; a plan is committed *before* the step is
implemented and its **Status** section is updated when the step lands.

| # | Plan | What it delivers |
|---|------|------------------|
| 0 | [Overview & decisions](00-overview-and-decisions.md) | Goals, architecture, decision records |
| 1 | [Page shell & accessible editor](01-shell-and-editor.md) | `python.html`, embedded Snap!, Monaco, layout, views |
| 2 | [Python runtime](02-python-runtime.md) | Pyodide worker, run / stop, console, REPL, `input()`, files |
| 3 | [Stage bridge & turtle](03-stage-bridge-and-turtle.md) | `snap` module, `turtle` on the Snap! stage, events |
| 4 | [Blocks ⇄ Python translation](04-translation.md) | Both translators, live two-way sync |
| 5 | [Projects, cloud & extension API](05-persistence-and-extensions.md) | Saving in project XML, `.py` files, Python blocks, API gaps |
| 6 | [Tests, docs & CI](06-tests-docs-ci.md) | Playwright + axe suite, GitHub Actions, manual pages |

Rules of the road (inherited from `.agents/README.md`):

* nothing in `src/` changes unless a plan says why — the prototype is a
  second page that *embeds* stock Snap!
* contract first: plan → spec in `tests/specs/` → implementation
* notable work is logged in `DEVLOG.md`
