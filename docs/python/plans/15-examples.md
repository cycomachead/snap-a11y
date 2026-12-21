# Step 15 — examples: the URL block, and data projects

*Status: planned.*

The review: "Also show some examples of the URL block and data scienc-y
projects."

## Goal

Example projects that open in the pane with blocks and Python side by
side, that are shown in the manual with generated pictures, and that the
test suite runs.

## The examples

| Project | Shows |
|---|---|
| **Weather** | the *url* block ⇄ `url(...)`: an hourly forecast (JSON) fetched from the web, read with `json`, drawn as a line chart with the pen |
| **Penguins** | a CSV fetched with `url(...)`, the standard library only (`csv`, `statistics`, `collections`): a table of means per species on the console, a scatter plot on the stage |
| **Tables** | pandas and Matplotlib from the local install: a `DataFrame`, `groupby`, and `plt.show()` — the figure appears on the Snap<em>!</em> stage |

* Each example is a standard project file under
  `libraries/python/examples/`, built by a script from readable sources
  (one `.py` per sprite, data files) — the script drives the pane itself,
  so the blocks in the files are what the parser makes of the text.
* **Examples menu.** The File menu of the pane gets *Examples…*; the
  manual links `python.html#open:…` for each.
* **Matplotlib on the stage.** A small Matplotlib backend
  (`py/snap_backend.py`, selected through `MPLBACKEND`) renders with Agg
  and shows the picture on the stage, so `plt.show()` does what people
  expect, without any DOM of its own.
* **The web in tests.** The examples name real, public URLs. The specs
  and the screenshot script answer those requests from fixtures
  (`tests/fixtures/web/`), so they are hermetic and the pictures do not
  change with the weather.

## Tests

the new spec 87 (python examples): every example opens, its text is what its blocks
generate, it runs to the end without an error and draws on the stage;
the URL requests it made are the ones the fixtures cover; axe on the
pane with an example open.

## Outcome

*(filled in when the step lands)*
