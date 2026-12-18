# a plain Python file used by the tests (tests/specs/96-python-project)
import math


def area(radius):
    return math.pi * radius ** 2


print("area", round(area(2), 2))
