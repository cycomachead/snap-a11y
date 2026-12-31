# Snap<em>!</em> Development Documentation
> last updated August 9, 2026.

This guide is intended for _developers_ who want to integrate Snap! into existing projects. Each of these guides is a brief introduction to maintaining an extension. The goal is to _minimize_ the amount of customizations you need to make to the Snap! source code, located in `src/`.

**Before contributing source code modifications, please review [the contributations guide](./CONTRIBUTING.md) and get in touch!

_Note:_ This document applies only to the Snap! IDE. The Snap!Cloud backend lives at [@snap-cloud/snapCloud](https://github.com/snap-cloud/snapCloud) on GitHub.

## Guides

There are many ways to build your own customized Snap! environments. Start in this order, with the least customizations.

### Microworlds

Microworlds are restricted Snap! environments, which hide blocks, and may change some settings that are saved with the project.

Things you can save with the project:

* Hiding Blocks
* Single Palette Settings
* Disable Click-to-Run
* Disable Dragging Data

_More coming soon!_

### [Extensions.md](./Extensions.md)

You can write JavaScript files which provide additional blocks, add interface elements, etc. These extensions are often packaged as a Snap! library.

### [API.md](./API.md)

The Snap! API can be used to embed or customize Snap! to be used in unique environments. You can check out the (work in progress) [Pyret example](../pyret/inline.html).

### [Offline.md](./Offline.md)

This describes how you can distribute Snap! to work offline.

### [ACCESSIBILITY.md](./ACCESSIBILITY.md) and [A11Y-API-PROPOSAL.md](./A11Y-API-PROPOSAL.md)

The screen-reader / keyboard accessibility roadmap for this fork, and the
proposal for the hooks Snap! and Morphic should expose so that work can be
an extension rather than a set of source patches.

### [A11Y-PLAYING-PROJECTS.md](./A11Y-PLAYING-PROJECTS.md)

Design notes on making it possible to *play* any project with a screen
reader, a keyboard, or a switch: what the stage exposes, what the engine
can work out from a project's scripts, and proposals for a list of a
project's controls, a keyboard-driven pointer, and stage text. The first
slice is built (the Stage takes keys, sprites with click scripts are
buttons, `ask` is named by its question); the notes say which parts are
built and which are proposals. Also covers which controls to give authors
and students, how the Bootstrap curriculum makes program output speak, and
sources on accessible game design.

### PDF copies: [pdf/](./pdf/)

This fork's own documents (the accessibility notes, proposals and logs,
not the guides above that come with Snap!) as PDFs, for reading offline,
printing or handing on. Each one carries the date its document last
changed: in the file name, at the top of the first page and at the foot of
every page. Start with the `INDEX-….pdf` in that folder, which lists them
all. The PDFs are a snapshot made by
[`utilities/docs-to-pdf.js`](../utilities/docs-to-pdf.js); after changing
a document, commit it, run `cd tests && npm run docs:pdf`, and commit the
new PDFs.

The manual of the Python pane ([python/manual/](./python/manual/)) is a
MyST project, and it is not compiled a second time for the set: the PDFs
of its pages are printed from MyST's own, default compilation of them,
figures and all. The script uses the compilation that is there, and makes
it when it is missing or older than the pages — for which the manual's
builder has to be installed once (`cd docs/python/manual && npm ci`).

---

### [Migrating.md](./Migrating.md)

This describes the internal changes to the Morphic library. It is probably not useful unless you have made a fork of Snap!.
