import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

# how far the planets are from the sun (the Earth is 1), and how many
# years one orbit takes them
planets = pd.read_csv("planets.csv")
planets["speed"] = (planets["distance"] / planets["period"]).round(2)
print(planets.to_string(index=False))

# Kepler's third law: a straight line, once both axes are logarithmic
slope, start = np.polyfit(np.log(planets["distance"]),
                          np.log(planets["period"]), 1)
law = f"years = distance ** {slope:.2f}"
print(law)

hide()
plt.loglog(planets["distance"], np.exp(start) * planets["distance"] ** slope,
           "--", color="#666666", linewidth=1.1)
plt.loglog(planets["distance"], planets["period"], "o", color="#257de0",
           markersize=7.5, markeredgecolor="white", markeredgewidth=1.4)
for row in planets.itertuples():
    plt.annotate(row.planet, (row.distance, row.period),
                 textcoords="offset points", xytext=(8, -9))
plt.annotate(law, (3, 0.4), color="#666666")
plt.xlim(0.25, 110)
plt.grid(True, color="#e5e5e5", linewidth=0.8)
plt.xlabel("distance from the sun (Earth = 1)")
plt.ylabel("years for one orbit")
plt.title("The further out, the slower")
plt.tight_layout()
plt.show()
