"""Matplotlib draws on the Snap! stage.

    import matplotlib.pyplot as plt

    plt.plot([1, 4, 9])
    plt.show()

show() paints the figures onto the stage - on its pen trails, where the
pens of the sprites draw as well: clear() wipes them off, the sprites are
in front of them, and Snap!'s "pen trails" block has them as a costume. A
figure is drawn as large as fits the stage, for exactly the stage's
pixels; unless the program asks for another size it has the shape of the
stage. A line in the console says what was shown: a figure is a picture,
and not everyone sees it.

This is a Matplotlib backend. The runtime selects it (MPLBACKEND is
module://snap_backend, see _snaprt.install). The drawing is done by Agg,
Matplotlib's own renderer; nothing is interactive - no zooming, no
events.
"""

import matplotlib
from matplotlib._pylab_helpers import Gcf
from matplotlib.backend_bases import FigureManagerBase
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.patches import Rectangle, Wedge

import _snaprt


def _stage():
    """The stage: its width and height in Snap!'s steps, and how many
    pixels of the screen one step is across (2 on a dense screen)."""
    width, height, ratio = _snaprt.host.stageExtent()
    return float(width), float(height), float(ratio) or 1.0


def _fit_default_size():
    # A figure of Matplotlib's default size (6.4 x 4.8 in) would be drawn
    # at 75 dots per inch to fit a stage of 480 x 360: small print. The
    # default here is the stage itself at 100 dots per inch - unless the
    # program has already said what it wants.
    params, default = matplotlib.rcParams, matplotlib.rcParamsDefault
    if list(params["figure.figsize"]) == list(default["figure.figsize"]):
        width, height, _ = _stage()
        params["figure.figsize"] = (width / 100, height / 100)


def _counted(count, one, many=None):
    return f"{count} {one if count == 1 else many or one + 's'}"


def describe(figure):
    """A line of text about a figure - its titles, what the axes measure
    and what is drawn - for whoever does not see it."""
    parts = []
    above = figure.get_suptitle()
    for axes in figure.axes:
        lines = points = 0
        for line in axes.lines:
            if line.get_linestyle() in ("None", "none", " ", ""):
                points += 1
            else:
                lines += 1
        points += len(axes.collections)
        bars = sum(isinstance(patch, Rectangle) for patch in axes.patches)
        wedges = sum(isinstance(patch, Wedge) for patch in axes.patches)
        marks = [_counted(count, *words) for count, words in (
            (lines, ("line",)),
            (points, ("set of points", "sets of points")),
            (bars, ("bar",)),
            (wedges, ("wedge",)),
            (len(axes.images), ("image",)),
        ) if count]
        title = axes.get_title() or (above if len(figure.axes) == 1 else "")
        part = f'"{title}"' if title else "no title"
        labels = [label for label in (axes.get_xlabel(), axes.get_ylabel())
                  if label]
        if labels:
            part += " (" + " / ".join(labels) + ")"
        if marks:
            part += ": " + ", ".join(marks)
        parts.append(part)
    if not parts:
        return f'"{above}"' if above else "nothing in it"
    if above and len(parts) > 1:
        parts.insert(0, f'"{above}"')
    return "; ".join(parts)


class FigureManagerSnap(FigureManagerBase):
    def show(self):
        figure = self.canvas.figure
        width, height, ratio = _stage()
        across, down = figure.get_size_inches()
        dpi = figure.dpi
        try:
            # as large as fits, drawn for exactly the pixels there are
            figure.set_dpi(min(width / across, height / down) * ratio)
            self.canvas.draw()
            pixels = self.canvas.buffer_rgba()
            rows, columns = pixels.shape[:2]
            _snaprt.host.pasteImage(
                _snaprt.to_js(bytes(pixels)), columns, rows, ratio)
        finally:
            figure.set_dpi(dpi)
        _snaprt.touch()           # the stage has changed: a frame is due
        print("Figure on the stage:", describe(figure))

    @classmethod
    def pyplot_show(cls, *, block=None):
        # plt.show(): every figure there is - on a stage the last one
        # stays - and, as with a window that has been closed, they are
        # gone afterwards: what is plotted next starts a new figure
        for manager in Gcf.get_all_fig_managers():
            manager.show()
        Gcf.destroy_all()


class FigureCanvasSnap(FigureCanvasAgg):
    manager_class = FigureManagerSnap


FigureCanvas = FigureCanvasSnap
FigureManager = FigureManagerSnap

_fit_default_size()
