# Limitations of the prototype

This is a prototype. It is complete enough to be used and judged, and
these are the places where it is knowingly incomplete.

## Two engines, one program

The blocks run in Snap<em>!</em>'s interpreter (green flag), the text
runs in CPython (**Run**). The translation makes the two say the same
thing, but the languages differ where they always have:

* **Values.** Snap<em>!</em> treats the text `"3"` as the number 3 and
  an empty slot as 0 or nothing; Python does not. `+` on two lists or two
  strings means something in Python and nothing useful in
  Snap<em>!</em>. `/` by zero is `Infinity` in Snap<em>!</em> and an
  exception in Python.
* **Variables live in each engine.** A Python run does not change
  Snap<em>!</em>'s variables (watchers on the stage do not move), and the
  blocks do not see Python's — except inside *Python* blocks, which share
  the variables visible where they stand.
* **`for i = a to b`** counts down in Snap<em>!</em> when `a > b`;
  `range(a, b + 1)` is empty.
* **Loose scripts.** Scripts without a hat block are top-level statements
  in Python, so **Run** executes them; the green flag does not.
* **Clones** made by Snap<em>!</em> blocks do not exist for Python:
  `@when_i_start_as_a_clone` translates, but Python never fires it.
  `create_clone()` from Python creates a Snap<em>!</em> clone that no
  Python function controls.
* **Broadcasts** made in Python reach Python functions only, and those
  made by blocks reach blocks only.
* While a Python program that handles keys or clicks is running, those
  events go to Python and *not* to the equivalent hat blocks — otherwise
  everything would happen twice.

## Translation

* **Classes are not translated.** A `class` stays Python inside a block.
  Mapping classes to sprites and instances to clones is the obvious next
  step and is not attempted here.
* **Decorators** other than the event decorators are kept as Python,
  together with the function they decorate.
* **Types are guessed from literals.** `a + b` becomes the *sum* block
  unless one side is visibly text (then *join*) or a list literal (then
  *append*). `len(x)` is *length of list* unless `x` is visibly text.
  Write `str(x)` to say "text".
* **Editing blocks reformats the file.** Text you typed is kept only as
  long as the blocks are not edited. Comments survive if they could be
  attached to a block; a comment at the end of a line moves above the
  line.
* **Objects cannot be stored in Snap<em>!</em> variables.** A *Python*
  block can create a dictionary or an object and later *Python* blocks
  can use it, but ordinary blocks cannot.
* **Command rings** written inline in blocks come back as a nested
  function plus its name, which re-translates to "set a variable to the
  ring" — equivalent, but not the blocks you started with.
* **All global custom blocks appear in every sprite's file.** Projects
  that load big libraries get long files.
* **Rings passed to Snap<em>!</em>.** `block("…")` cannot pass a Python
  function to a Snap<em>!</em> block that expects a ring.
* Costume, sound and video values, first-class sprites and continuations
  have no Python representation; reporters that return them give their
  name or printed form.

## Running Python

* **Stopping a busy program restarts Python**, which takes a few seconds
  and forgets the console's variables. (The code is prepared to use
  Pyodide's interrupt buffer when the page is cross-origin isolated, which
  a plain static host is not; that path is untested.)
* **Blocking calls need WebAssembly stack switching (JSPI).** `input()`,
  reporters that ask the stage, timed blocks and frame-by-frame animation
  rely on it. Chrome and Edge have it. The code is written to degrade in
  a browser without it — commands and output are plain messages, the
  blocking features raise an error that says why — but this has not been
  tested in such a browser.
* **Tested in Chromium only.**
* No debugger: no breakpoints or stepping.
* `await` at the console prompt is not supported.
* Pyodide and Monaco are loaded from a CDN by default, and are not part
  of Snap<em>!</em>'s offline (service worker) cache. They can be
  self-hosted ([](extension-api.md)).

## The page

* The Snap<em>!</em> half is the stock editor on a canvas; its
  accessibility is that of this fork's accessibility layer, which is
  still growing. The **Python half is the fully accessible path** today.
* The automated accessibility checks pass, but the page has **not yet
  been tested with real screen-reader users** or across NVDA, JAWS and
  VoiceOver.
* New, rename and delete for files use the browser's own prompts.
* No layout for phones.
* English only (Snap<em>!</em>'s own translations still apply to the
  blocks side).

## Other languages

The shell talks to "a language" through a small interface
([](extension-api.md)) and Python is the only implementation. JavaScript,
Lua or Ruby would each need a runtime and — for two-way editing — a pair
of translators.
