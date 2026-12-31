# Step 15 — examples: the URL block, and data projects

*Status: done.*

(The plan was refined on 2026-12-21, after the examples had been tried
by hand — see "What trying them turned up".)

The review: "Also show some examples of the URL block and data scienc-y
projects."

## Goal

Example projects that open in the pane with blocks and Python side by
side, that are shown in the manual with generated pictures, and that the
test suite runs — by Python and by Snap<em>!</em>.

## The examples

| Project | Shows |
|---|---|
| **Weather** | the *url* block ⇄ `url(...)`: an hourly forecast (JSON) fetched from the web, read with `json`, drawn as a line with the pen. Nearly all of it is ordinary blocks; one *python value* block holds `json.loads(...)` |
| **Penguins** | a table (CSV) fetched with `url(...)` and read by a module of the project (`penguins.py`: `csv`, `statistics`) — the means per species on the console, a scatter plot drawn by the sprite, with a legend. `def` ⇄ custom blocks, `with warp():` ⇄ *warp* |
| **Planets** | pandas, NumPy and Matplotlib from the local install, a data file in the project: a `DataFrame`, a fit, and `plt.show()` — the figure appears on the Snap<em>!</em> stage. Opens in the *Code only* view |

* **Sources and built files.** The sources are readable files, one folder
  per example: `libraries/python/examples/src/<id>/` with `Sprite.py`
  (`Stage.py`, `Global.py`), the project's other files, and
  `example.json` (name, hint, view). The project files that are opened,
  `libraries/python/examples/<id>.xml`, and `index.json` are **built**
  from them by `npm run examples:build` (`tests/tools/examples-build.js`):
  the script drives the real pane, so the blocks in a file are what the
  parser makes of the text. A spec checks that the checked-in files are
  what the sources build.
* **Opening one.** The pane's *File* menu lists the examples (*Example:
  Weather* …) below its other items; Snap<em>!</em>'s own question about
  unsaved changes comes first. `python.html?example=<id>` opens one
  directly — the manual's links. The id is looked up in the index; it is
  never part of a URL that is fetched unless the index has it (the page
  still only reads enumerated values from its address).
* **Matplotlib on the stage.** `py/snap_backend.py`, a Matplotlib
  backend that the runtime selects (`MPLBACKEND`): Agg draws, `show()`
  paints the picture onto the stage's pen trails — *clear* wipes it,
  sprites are in front of it, *pen trails* has it as a costume — and
  prints a line that says what the figure shows. The default figure has
  the stage's shape and size. No DOM of its own, nothing interactive.
* **The web in tests.** The examples name real, public URLs
  (api.open-meteo.com, raw.githubusercontent.com). The specs, the build
  and the screenshot script answer those requests from fixtures
  (`tests/fixtures/web/`), so they are hermetic and the pictures do not
  change with the weather.
* **The charts.** Colours, mark sizes and labels follow one small set of
  rules (a validated three-colour palette for the species, 2 px lines,
  dots of 8 px with a ring, labels in text colour, a legend where there
  is more than one series).

## What trying them turned up

Each of these was found by running the drafts under both engines, is
older than this step, and got its own commit, tests and decision entry:

| Found | Fix |
|---|---|
| two scripts importing the same module at once; Stop during `import pandas` broke pandas for the session; imports at the top of a sprite's document raced with its scripts under Snap<em>!</em>'s engine; the Global document's Python ran once per script; a block did not get the packages of the project's modules | `fix(python): imports are not interrupted, and come first` (D5, D9 amended) |
| Python in a block ran about 25 times slower than in a program (`plt.show()`: 15 s) | `fix(python): a Python block gets its share of the frame` (D5 amended) |
| `for … in zip(…)` as a *for each* block: "expecting a list" | `feat(python): iterators and dictionary views cross into Snap! as lists` (D15 amended) |
| the Matplotlib that comes with Pyodide warns about its own calls ("the width parameter as float was deprecated") | filtered in `_snaprt.install`, with the reason (this step) |
| *pen down* draws nothing until the sprite moves | the examples draw a dot the way Snap<em>!</em> projects do: *move 0 steps* with the pen down |

## Tests

New spec 87 (python examples):

* the index lists the examples; every built file is what its sources
  build today (texts, files, view; the blocks equal what the parser
  makes of the text now);
* each example opens from the *File* menu and by `?example=`, shows its
  text and blocks, and has no errors; an unknown id opens nothing;
* each runs to the end under **both** engines without an error, prints
  what is expected and draws on the stage; the only web requests are the
  ones the fixtures cover;
* Matplotlib: `plt.show()` paints the stage and says what it shows;
  *clear* wipes it; the figure fits the stage, also on a dense screen;
  a plot after `show()` starts a new figure;
* axe on the pane with an example open and the menu showing them.

## Outcome

Done as planned, in four commits: `feat(python): Matplotlib draws on the
stage`, `feat(python): three example projects, opened by id`, and — found
on the way, see below — `feat(python): Python that comes with a project
asks before it runs` (step 16) and `feat(python): a tool that puts a
servable copy of the site together`. Decision D18.

* **The three examples** are in `libraries/python/examples/`: sources in
  `src/<id>/`, built project files next to `index.json`. *File ▸
  Example: …* and `python.html?example=<id>` open them.
* **What each is, as blocks.** *Weather*: 72 blocks, one of them a
  *python value* block (`json.loads(...)`), the *url* block among the
  rest. *Penguins*: the loop over the birds is a *for each* block inside
  *warp*, `dot` and `label` are custom blocks, the module stays Python.
  *Planets*: 26 blocks, most of them *python* blocks — it is a Python
  program, and opens in the *Code only* view.
* **Both engines.** Each example runs to its end under the Python engine
  and under Snap<em>!</em>'s, with the same console text; *Penguins*
  paints the same number of pixels under both. On this machine: Weather
  about 1.4 s, Penguins 0.4 s (Python) and 0.7 s (blocks), Planets about
  7 s the first time (loading pandas and Matplotlib), under 1 s after.
* **Matplotlib** (`libraries/python/py/snap_backend.py`): `plt.show()`
  paints the stage, at the screen's pixel density, and prints a
  description of the figure.
* **The manual** has a page *Examples* with three generated pictures.

Checks: spec 87 (20 tests) — the index, each built file against what its
sources build today, opening from the menu and by link, an unknown id, a
non-id, each example under both engines with only the two fixture
addresses fetched, four Matplotlib tests (one on a dense screen), axe on
the menu and the pane.

### What was found on the way

* **Python in a project ran without anybody's consent** — a project
  opened from a file, the cloud or a link. Older than this step; found
  because this step added a link that opens a project. Step 16.
* The first version of the test that waits for a run to end ("nothing is
  running") returned too early on a page where Python was still loading:
  between pressing *Run* and the program there are moments in which
  nothing runs. The spec waits for the program's own end now
  (`runToTheEnd`).

### Known limits

* A figure is a bitmap of the stage's size, not sharper on an enlarged
  stage, and not interactive. Its description is made from titles,
  labels and counts.
* *Weather* and *Penguins* need the network and the two services when
  they run; the tests answer for them from fixtures, so a change on the
  services' side is not noticed by the suite.
* *Weather* asks Open-Meteo for the forecast of one place (Berkeley)
  each time it runs. The place is in the address, to be changed.
* A `for` over a name that holds a Python-only value stays one *python*
  block (step 5's rule); the examples iterate over the call itself
  (`for bird in penguins.measured(reply):`) to get a *for each* block.
* `set_pen_color` needs a literal `rgb(...)` to become the colour block;
  the species' colours are therefore an `if` / `elif` in `dot`.
