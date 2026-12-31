import json


def label(x, y, text):
    pen_up()
    go_to(x, y)
    set_pen_color(rgb(102, 102, 102))
    write(text, 12)


@when_flag_clicked
def forecast():
    clear()
    point_in_direction(90)
    reply = url("https://api.open-meteo.com/v1/forecast?latitude=37.87&longitude=-122.27&hourly=temperature_2m&forecast_days=3")
    temperatures = json.loads(reply)["hourly"]["temperature_2m"]
    coldest = min(temperatures)
    warmest = max(temperatures)
    say(f"{len(temperatures)} hours in Berkeley: {coldest} to {warmest} °C")
    label(-230, 85, f"{warmest} °C")
    label(-230, -115, f"{coldest} °C")
    step = 380 / len(temperatures)
    scale = 200 / max(warmest - coldest, 1)
    x = -170
    set_pen_size(2)
    set_pen_color(rgb(37, 125, 224))
    pen_up()
    for temperature in temperatures:
        go_to(x, (temperature - coldest) * scale - 110)
        pen_down()
        x += step
    pen_up()
