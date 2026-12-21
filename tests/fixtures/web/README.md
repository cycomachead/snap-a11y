# What the web answers in the tests

The example projects of the Python extension
(`libraries/python/examples/`) fetch data from two public addresses. The
specs, the build of the examples and the screenshots of the manual answer
those requests from the files in this folder (`helpers/python-examples.js`,
`routeWeb`), so that they do not depend on the network - or on the weather.

| File | Stands in for | From |
| --- | --- | --- |
| `weather.json` | `https://api.open-meteo.com/v1/forecast?…` (hourly temperature, three days) | Weather data by [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0; one answer, saved on 2026-12-21 |
| `penguins.csv` | `https://raw.githubusercontent.com/allisonhorst/palmerpenguins/main/inst/extdata/penguins.csv` | the [palmerpenguins](https://allisonhorst.github.io/palmerpenguins/) data (Gorman, Williams and Fraser, 2014; collected by Dr. Kristen Gorman and the Palmer Station LTER), CC0 |
