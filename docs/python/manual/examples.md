---
title: Examples
---

Three projects come with the pane. They are in its **File** menu —
*Example: Weather*, *Example: Penguins*, *Example: Planets* — and each can
be opened with the page: `python.html?example=weather`. An example opens
in place of the project you have; Snap<em>!</em> asks first if that one
has changes you did not save.

They are ordinary Snap<em>!</em> projects. Change them, run them, save
them as your own.

## Weather: the *url* block

:::{figure} images/example-weather.png
:alt: The Weather example. The scripting area shows a script under a when flag clicked hat with a set reply to url block, a python value block holding json.loads, minimum and maximum blocks, a say block and pen blocks. The stage shows a blue line going up and down and the sprite saying 72 hours in Berkeley, 4.1 to 12.2 degrees. The code pane shows the same script as a Python function.
:label: fig-example-weather

The forecast for the next three days, hour by hour. Nearly all of it is
blocks.
:::

```python
reply = url("https://api.open-meteo.com/v1/forecast?latitude=37.87&longitude=-122.27&hourly=temperature_2m&forecast_days=3")
temperatures = json.loads(reply)["hourly"]["temperature_2m"]
coldest = min(temperatures)
warmest = max(temperatures)
say(f"{len(temperatures)} hours in Berkeley: {coldest} to {warmest} °C")
```

`url(...)` is Snap<em>!</em>'s **url** block: it fetches what is at an
address and reports it as text. The service answers in JSON, and reading
JSON is what Python's `json` module is for — that one expression stays
Python, in a *python value* block that is handed `reply`. Its result is a
list, and from there on everything is blocks again: *minimum*, *maximum*,
*join*, a *for each* loop that draws the line with the pen.

The numbers in the address are a place — latitude and longitude. Change
them to yours.

## Penguins: a table, and a module of your own

:::{figure} images/example-penguins.png
:alt: The Penguins example in the Code only view. The stage shows a scatter plot of about 340 dots in three colours with a legend naming Adelie, Chinstrap and Gentoo, flipper length from 170 to 230 millimetres across and body mass from 3 to 6 kilograms upwards; the Gentoo dots are to the upper right of the others. The pane shows the sprite's code and a tab for the file penguins.py. The console shows a table with the number of birds, the mean flipper length and the mean body mass of each species.
:label: fig-example-penguins

Flipper length and body mass of 342 penguins. The table is on the
console, the picture on the stage.
:::

The data is a table in a file on the web, one line per bird. The sprite
fetches it with `url(...)`; a **file of the project**, `penguins.py`,
knows how to read it:

```python
import penguins

reply = url("https://raw.githubusercontent.com/allisonhorst/palmerpenguins/main/inst/extdata/penguins.csv")
penguins.report(reply)
with warp():
    for bird in penguins.measured(reply):
        dot((bird[1] - 200) * 7, (bird[2] - 4500) / 15, bird[0])
```

`penguins.py` is plain Python — `csv` to take the lines apart,
`statistics` for the means — and it is not turned into blocks
([](files.md)). What it returns is a list of lists, which the sprite's
script walks through with a *for each* block, inside a *warp* so that the
dots appear at once. `dot` and `label` are the sprite's own blocks; in the
text they are functions.

The picture has a legend, and the console has the numbers: what the
colours show is also said in words.

## Planets: pandas, NumPy, Matplotlib

:::{figure} images/example-planets.png
:alt: The Planets example in the Code only view. The stage shows a Matplotlib figure titled The further out, the slower: eight labelled points from Mercury to Neptune on a straight dashed line, distance from the sun on a logarithmic x axis and years for one orbit on a logarithmic y axis, with the text years equals distance to the power of 1.50. The pane shows a Python program that imports matplotlib, numpy and pandas. The console shows the table of planets and a line that describes the figure.
:label: fig-example-planets

Kepler's third law, found in a table of eight planets.
:::

A Python program as you would write it anywhere. The heart of it:

```python
planets = pd.read_csv("planets.csv")
slope, start = np.polyfit(np.log(planets["distance"]),
                          np.log(planets["period"]), 1)
plt.loglog(planets["distance"], planets["period"], "o")
plt.show()
```

`planets.csv` is a file of the project. The three libraries are installed
with the pane and are loaded when a program first imports them, which
takes a few seconds once.

**`plt.show()` draws the figure on the stage** — in the stage's size, like
a stamp: *clear* wipes it, a sprite can stand in front of it, and it is in
the picture of the stage. A figure that was not given a size has the
shape of the stage.

A figure is a picture, so `show()` also *says* what it shows, on the
console: `Figure on the stage: "The further out, the slower" (distance
from the sun (Earth = 1) / years for one orbit): 1 line, 1 set of points`.
Print the numbers themselves, as this program does with
`print(planets.to_string(index=False))`, and whoever cannot see the
picture has the data.

The project opens in the *Code only* view. *Blocks and code* shows what
became of it as blocks: the lines that call a library are *python* blocks
— there is no block for `pd.read_csv` — and `hide()` is *hide*.

## Where the data comes from

* *Weather*: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). The
  example asks for the forecast of one place, the one in its address,
  each time it runs.
* *Penguins*: the [palmerpenguins](https://allisonhorst.github.io/palmerpenguins/)
  data — Gorman, Williams and Fraser (2014), collected at Palmer Station,
  Antarctica; public domain (CC0).
* *Planets*: mean distances and orbital periods as in any astronomy
  table, in the project itself.

*Weather* and *Penguins* need the internet when they run. A page of
Snap<em>!</em> can fetch from another site only if that site allows it;
these two do.
