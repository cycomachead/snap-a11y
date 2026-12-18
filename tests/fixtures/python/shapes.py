# helper module imported by other test programs
SIDES = {"triangle": 3, "square": 4, "hexagon": 6}


def corner(shape):
    return 360 / SIDES[shape]
