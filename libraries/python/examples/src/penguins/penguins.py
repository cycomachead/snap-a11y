"""The penguins of the Palmer Archipelago: what the rows of the table say.

The table is text, one line for every bird that was measured. The sprite's
script fetches it; here it is read with Python's csv module."""

import csv
import statistics


def measured(text):
    """A list of [species, flipper length in mm, body mass in g], one for
    every bird that both were measured of (where they were not, the table
    says NA)."""
    birds = []
    for row in csv.DictReader(text.splitlines()):
        flipper, mass = row["flipper_length_mm"], row["body_mass_g"]
        if "NA" not in (flipper, mass):
            birds.append([row["species"], int(flipper), int(mass)])
    return birds


def report(text):
    """Print how many birds there are of every species, and what they
    measure on average."""
    birds = measured(text)
    print(f"{'species':<10}{'birds':>6}{'flipper':>9}{'mass':>7}")
    for species in sorted({bird[0] for bird in birds}):
        group = [bird for bird in birds if bird[0] == species]
        flipper = statistics.mean(bird[1] for bird in group)
        mass = statistics.mean(bird[2] for bird in group)
        print(f"{species:<10}{len(group):>6}{flipper:>7.1f} mm{mass:>5.0f} g")
