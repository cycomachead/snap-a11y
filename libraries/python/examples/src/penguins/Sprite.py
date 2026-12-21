import penguins


def dot(x, y, species):
    pen_up()
    go_to(x, y)
    pen_down()
    set_pen_size(12)
    set_pen_color(rgb(255, 255, 255))
    move(0)
    set_pen_size(8)
    if species == "Adelie":
        set_pen_color(rgb(37, 125, 224))
    elif species == "Chinstrap":
        set_pen_color(rgb(244, 114, 48))
    else:
        set_pen_color(rgb(0, 184, 148))
    move(0)
    pen_up()


def label(x, y, text):
    pen_up()
    go_to(x, y)
    set_pen_color(rgb(25, 25, 25))
    write(text, 12)


@when_flag_clicked
def plot():
    clear()
    hide()
    point_in_direction(90)
    reply = url("https://raw.githubusercontent.com/allisonhorst/palmerpenguins/main/inst/extdata/penguins.csv")
    penguins.report(reply)
    with warp():
        for bird in penguins.measured(reply):
            dot((bird[1] - 200) * 7, (bird[2] - 4500) / 15, bird[0])
        y = 160
        for species in ["Adelie", "Chinstrap", "Gentoo"]:
            dot(-220, y, species)
            label(-208, y - 5, species)
            y -= 18
        label(-212, -170, "170 mm")
        label(-50, -170, "flipper length")
        label(188, -170, "230 mm")
        label(-236, -105, "3 kg")
        label(-236, -5, "body mass")
        label(-236, 95, "6 kg")
