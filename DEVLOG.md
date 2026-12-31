# Snap! (BYOB) Dev History

## in development:

### 2026-12-31 — the PDF set has the manual as MyST compiles it
* utilities/docs-to-pdf.js: a folder with a myst.yml is a MyST project -
  docs/python/manual, the manual of the Python pane, is one. Its pages
  are MyST Markdown, which markdown-it printed as it stood: no figures,
  the directives as text. They are not compiled a second time any more.
  Their PDFs are printed from MyST's own, default compilation
  (`myst build --html`, in the project's _build/html): the page as it
  is, less the bar of the web site at the top, plus the box with the
  date, and with the lines of code folded that are longer than the page.
  A link to another page of the manual points to that page's PDF
* the compilation that is there is used as it is when it is the one of
  the pages as they are now (MyST records a checksum of each page; a
  picture is compared with MyST's copy of it). One that is missing or out
  of date is made first, with the project's own builder - once:
  `cd docs/python/manual && npm ci`. Where that cannot be done the script
  says how, and leaves the set that is there alone
* nothing is fetched from elsewhere while a page is printed: the three
  style sheets MyST's theme takes from a CDN are left out (the manual's
  pages are the same without them, pixel for pixel on the page compared)
* new: paths after the output directory compile a part of the set, for
  trying something out
  (`node utilities/docs-to-pdf.js <directory> docs/python/manual`); a
  part is never written into docs/pdf/
* docs/pdf/: the set made anew. 41 documents and an index (11 before):
  the documents of the Python work are in it, the nine pages of the
  manual among them as MyST compiles them
* tests: 88-python-docs has a test that prints the manual's pages into a
  folder it throws away, and looks for the figures, for the links from
  PDF to PDF, and for anything that still points at the server the
  pages were printed from. It is skipped where the manual's builder is
  not installed; the workflow installs it

### 2026-12-31 — Snap! + Python: sync with main (playing with the keyboard)
* merged main, 29 commits: playing a project with the keyboard
  (src/stage-accessibility.js - the Stage is a Tab stop that passes keys
  on to the project, sprites are buttons), the performance work in
  morphic.js and accessibility.js, tests.html as the landing page, the
  PDF copies of the documents. Conflicts in DEVLOG.md, sw.js,
  tests/README.md and tests/package.json; both sides are kept in each
* and merged it once more the same day: three commits that arrived in
  the meantime (the PDF set cut down to the fork's own documents). No
  conflicts, nothing the pane or the tests use
* python.html follows snap.html: the script tag of
  stage-accessibility.js and the new version stamps (spec 90-python-pane
  keeps the two lists of scripts identical)
* `ask` / `input()`: main names the stage's answer field itself by now,
  and the extension did too, in other words. The extension gives main's
  names - the question on one line; the button is "OK" (was "Accept the
  answer") - and says the question in the same words. A question without
  words (`input()` with nothing in it), which doAsk does not put up, is
  handed to StageMorph.prototype.a11yAskOpened, so that it gets its
  place among the things on the stage, its name ("Answer") and the
  keyboard's way back like any other. D16 is amended
* fixed, found on the way: after an answer the keyboard went to the code
  pane although the question had been asked with the keyboard on the
  Stage - when an earlier question, asked from the pane, had been
  withdrawn by Stop. Whom the keyboard is owed to is kept per question
  now (bridge.returnFor)
* a Python program is played from the Stage region like scripts are, and
  nothing had to change for it: key presses reach `@when_key_pressed`
  and `key_pressed()`, a sprite with `@when_i_am("clicked")` is a button.
  Three new tests (keys, the button, a question asked from the Stage)
  and a section in the manual's accessibility page. The sentence that
  describes the Stage is made from the blocks, so it knows a program
  once "Blocks are up to date"
* tests: main writes the place of the parallel elements once per display
  cycle. The helpers let one pass before a forced click or a measurement
  (`frame()` in tests/helpers/python.js): three of the four tests that
  failed on the merged tree; the fourth was the name of the answer field
* libraries/python/tools/site.js: the repository's index.html leads to
  tests.html now, which a copy does not carry. The copy gets an index of
  its own, leading to snap.html (or to python.html with `--start`)
* extension version 0.4.1; sw.js cache version 12.3.6-a11y.10
* the suite: 418 tests - 396 passed, 22 skipped (the same `fixme` specs
  as before), none failed. 95 of them are the fork's own (61 before
  main's 34 new ones), 323 belong to this work
* left as they are: docs/pdf/ is main's set of 2026-12-31 (11
  documents), made on main - the documents of this work are not in it.
  utilities/docs-to-pdf.js picks them up by itself at its next run
  (`cd tests && npm run docs:pdf`): tried into another folder, it makes
  41 documents, 9.4 MB. The nine pages of the manual among them are
  MyST, which that tool reads as plain Markdown - their figures do not
  come out; they have a build of their own (docs/python/manual). The
  demo in cycomachead/snap-demos is the copy of 2026-12-21

### 2026-12-31 — PDF copies of the documents
* new utilities/docs-to-pdf.js: compiles this fork's own Markdown
  documents (the accessibility notes, proposals and logs) to PDFs, each
  with its date on it: in the file name, in a box at the top (file, last
  changed, when and from which commit the PDF was made) and in the footer
  of every page. The date is the day (UTC) of the last commit that touched
  the file. Links between documents point to the other PDF, links to
  other repository files point to GitHub, headings become the PDF's
  outline, the PDFs are tagged
* left out: the documents that come with Snap! itself (README, HISTORY,
  the developer guides in docs/, help/), the agent notes in .agents/ and
  the vendored packages under libraries/. The first set had all of them
  (26 documents); it was cut down to the fork's own the same day
* docs/pdf/: the set (11 documents and an index). It mirrors the
  repository's folders; a new run replaces the whole set
* tests/: `npm run docs:pdf` runs it. It uses the harness's Chromium, plus
  markdown-it as a new dev dependency; package-lock.json now also carries
  the name and version that package.json has

### 2026-12-31 — playing a project: the Stage takes keys, sprites are buttons
* new src/stage-accessibility.js (additive, loaded after gui.js; leaving
  it out of snap.html restores the old behaviour). First slice of
  docs/A11Y-PLAYING-PROJECTS.md:
  * the Stage region is a Tab stop (after the scripting area, before the
    sprite corral). While it has focus every key press and release goes to
    the project, so `when _ key pressed` and `key _ pressed?` work for a
    keyboard / screen reader user who has tabbed anywhere. Tab is never
    passed on; keys still down when focus leaves are released; browser
    shortcuts keep working; after a mouse click Morphic's own path
    delivers the keys as before
  * every visible sprite with a `when I am clicked` / `pressed` script is
    a button inside the Stage region, named after the sprite and placed
    over it. Enter, Space or a screen reader click run its scripts. The
    set follows the running project (show, hide, clones, delete); focus
    returns to the Stage when the focused sprite goes away; at most 100
  * the Stage is described by one sentence: which keys start scripts,
    which sprites can be clicked
  * `ask`: the answer field is named by the question, the question is
    announced, and focus returns to the stage afterwards
* accessibility.js: keyup twin of the per-morph key hook
  (`handleA11yKeyup` / `a11yHandleKeyUp`); gui.js: one guarded call in
  `setAccessibleRegions`
* also fixes: a key that went down in the hidden textarea just before
  focus moved to a parallel element (Tab, typically) stayed "pressed"
  forever, leaving `key (any key) pressed?` true
* not covered yet: `say` / `think`, `write`, watchers, `ask` with a list,
  the keyboard pointer, the controls dialog
* docs/ACCESSIBILITY.md §2.1: contract rows for Stage, Sprites on the
  stage, `ask`
* tests: new specs/90-stage-play.spec.js (19 tests) and fixture
  tests/fixtures/Stage_Play_Demo.xml; tests.html gained a "Projects for
  playing" section (the fixture, the bundled examples that take input,
  BJC starter projects by URL), covered by 05-fixtures.spec.js
* notes: docs/A11Y-PLAYING-PROJECTS.md now marks what is built, and adds
  §14 (how the Bootstrap curriculum makes program output accessible, with
  sources) and §15 (controls for authors and for students)
* sw.js cache version is now 12.3.6-a11y.3

### 2026-12-31 — draft notes: playing projects accessibly
* added docs/A11Y-PLAYING-PROJECTS.md: draft design notes on making it
  possible to *play* any project (not edit it) with a screen reader,
  keyboard or switch. Documentation only, no source changes
* records the measured baseline: the Stage is an empty landmark with no
  Tab stop; keys stop reaching the project once focus is on a parallel
  element; `ask` takes focus but never speaks its question; `ask` with a
  list cannot be operated from the keyboard; `say`, `write` and watchers
  expose nothing
* proposals: the Stage as a Tab stop that forwards keys; sprites with
  click scripts as buttons; a "Project controls" dialog (Control-Shift-?)
  built from the project's hat blocks; one virtual pointer (Morphic's hand)
  moved by object, by keyboard or by touch, with the BJC Kaleidoscope
  project as the case study; announcing and logging `say` / `think`,
  recording `write` text, naming the `ask` field; position and touching
  on demand
* annotated sources on accessible game design, canvas accessibility and
  how assistive technology handles pointing
* docs/ACCESSIBILITY.md §3.8 and docs/README.md link to it

### 2026-12-23 — demo landing page
* index.html now redirects to the tests.html launcher (URLs with a hash,
  e.g. index.html#open:..., still go straight to snap.html)
* tests.html: a large "For demo purposes only" banner, a large link to
  /snap-demos/ (Python and Snap! prototypes side by side), and a new
  "Execution Log demo" project
* new tests/fixtures/Execution_Log_Demo.xml: opens with "Blocks only" and
  the Execution Log switched on (executionlog="true"), with a few
  reporter and command scripts to click
* tests: 05-fixtures.spec.js covers the redirect, banner, demos link and
  the new fixture

### 2026-12-18 — Snap! + Python side by side, step 1: the code pane
* plans and decisions for the whole prototype are in docs/python/
  (plans/00-roadmap.md, DECISIONS.md); each step has its own plan file with
  an "Outcome" section
* new libraries/codepane/: a language-neutral code pane docked next to the
  canvas as ordinary DOM - dock.js (wraps WorldMorph.prototype.fillPage so
  the world fills what the dock leaves free; a keyboard-operable splitter),
  pane.js / pane.css (landmark region with toolbar, document tabs, editor
  host, status line, console; light and dark; F6 cycles between Snap!, the
  editor and the console), editor.js (editor interface + a plain textarea
  implementation), languages.js (registry for text languages), project.js
  (keeps documents and Snap! project in step)
* new libraries/python/: init.js is a standard Snap! extension entry point
  (autoloaded through a hidden "__module__python__" variable), python.js
  registers the language and adds "Python code pane" to the project
  settings menu once the extension is loaded
* new library "Python (side by side)" (libraries/python.xml) and launcher
  page python.html (= snap.html + the extension; ?view=code for the
  Python-only view). snap.html is unchanged and loads none of this
* the dock keeps Snap!'s accessibility layer and the pane apart: keys
  typed in the pane are no longer claimed by the morph holding the a11y
  focus, and the aria-hidden canvas is not a Tab stop while docked
* tests: tests/specs/90-python-pane.spec.js and 91-python-a11y.spec.js
  (axe in both themes, roles, keyboard); Pyodide and Monaco are pinned
  devDependencies served from tests/node_modules
* CI: .github/workflows/tests.yml runs the whole suite
* sw.js: precache list extended, cache version 12.3.6-a11y.3

### 2026-12-18 — Snap! + Python side by side, step 2: Monaco
* new libraries/codepane/monaco.js: the Monaco editor behind the pane's
  editor interface, loaded lazily from a pinned URL (AMD build, no build
  step), falling back to the plain text area when it cannot be loaded
* same keyboard contract in both editors: Tab indents, Escape then
  Tab / Shift+Tab leaves, F6 cycles the areas; Monaco's own Ctrl+M, F8 and
  Alt+F1 are listed in the keyboard help
* LF line endings are enforced (Monaco defaults to CRLF on Windows), the
  AMD "define.amd" flag is removed after loading
* tests: tests/specs/92-python-editor.spec.js

### 2026-12-18 — Snap! + Python side by side, step 3: blocks → Python
* new libraries/python/blockmap.js: the one table - a Python name for
  every primitive (overloads by number of inputs, derived names for
  anything unlisted), slot kinds taken from Snap!'s labelParts, identifier
  mangling in both directions
* new libraries/python/generate.js: walks the block morphs and writes
  Python - scripts as decorated functions, custom blocks as def (with type
  hints from the slot types), control flow, operators with correct
  precedence, list idioms with 1-based -> 0-based index shifting, rings as
  lambda / nested def, map & keep as list comprehensions, join as
  f-strings, comments as # lines; plus a source map from blocks to text
* new libraries/python/highlight.js: the editor's cursor outlines the block
  it is on; pointing at a block or moving the keyboard / accessibility
  focus onto it highlights its text
* the pane now shows a live, read-only Python view of every sprite, the
  stage and the global scope
* tests: tests/specs/93-python-generate.spec.js with the shared case table
  tests/helpers/python-cases.js; generated code is compiled with CPython

### 2026-12-19 — Snap! + Python side by side, step 4: running Python
* new libraries/python/runtime.js: loads CPython (Pyodide, pinned, lazily)
  and runs the project's Python - every document is compiled first, then
  Global, Stage and the sprites run in one namespace, then the green flag
  handlers start. Run / Stop buttons, Ctrl+Enter / Ctrl+. in the pane
* new libraries/python/scheduler.js: every script is a green thread on a
  JSPI stack; time slices through Pyodide's interrupt buffer, one loop
  iteration per frame for loops that touch the stage, wait(), stop;
  blocking fallback for browsers without JSPI
* new libraries/python/bridge.js: values, primitives (sprite method /
  synchronous Process primitive / a real Snap! process for everything
  else) and events between Python and Snap!; Snap!'s hat blocks are muted
  while a Python program is live; the stop sign stops Python too; global
  variables are mirrored
* new libraries/python/py/_snaprt.py and snap.py: the Python side - thread
  entry, signal handler, back-edge hook, stdout / stderr, traceback
  clean-up, and the snap API (decorators, my, warp, Sprite, helpers) with
  one generated function per primitive block
* real CPython tracebacks in the console, the line marked in the editor,
  the message announced
* tests: tests/specs/94-python-runtime.spec.js

### 2026-12-19 — Snap! + Python side by side, step 5: Python to blocks
* the Python text is editable: a moment after typing stops - if it is
  valid Python - the blocks are what the text says
* new libraries/python/py/_snapparse.py: CPython's own parser (ast,
  tokenize) hands the syntax tree and the comments over as JSON, syntax
  errors with CPython's message and place
* new libraries/python/parse.js: the tree -> a plan in Snap!'s script XML
  (decorated functions are scripts, top-level statements the "main" green
  flag script, def a custom block, Python scoping -> script / global /
  sprite variables, lambda and comprehensions -> rings, map and keep)
* new libraries/python/apply.js: carries a plan out. A function whose text
  is what its blocks generate is left alone, so only what was typed is
  rebuilt; custom blocks are updated in place and their instances
  refreshed; new scripts go where their place in the text is.
  SnapPython.chunks keeps the typed text of unchanged functions, its order
  and empty lines ("text that stays yours"); SnapPython.store keeps what
  has no block in the hidden variable "__python__"
* new libraries/python/library.js and the blocks of libraries/python.xml:
  "python <code>", "python value <code>", "print", "input" (palette
  category Python) keep Python that has no block, word for word; Snap!
  runs them with CPython (py_exec, py_eval, py_print), the code seeing the
  variables of its script
* generate.js: the main script is written as top-level statements, local
  custom blocks are found by their spec, comments of nested reporters are
  written, reporter rings that hold scripts are functions; nicer forms
  (while c, x -= 1, not in, range(n), def for a ring in a variable)
* bridge.js: a Python object kept by Snap! is handed back as a copy of its
  proxy (Pyodide destroys proxies returned to Python)
* tests: tests/specs/95-python-parse.spec.js; the case tables of
  helpers/python-cases.js now run in both directions
* sw.js: precache list extended, cache version 12.3.6-a11y.4

### 2026-12-19 — Snap! + Python side by side, step 6: the console
* the line at the bottom of the pane is a Python prompt: Enter runs what
  was typed with CPython, in the namespace of the program and on the
  sprite whose document is showing; the value of an expression is shown,
  an unfinished statement is continued (codeop decides, as in Python's
  REPL), errors are tracebacks
* input() asks in the console (the browser's own dialog where Python
  cannot be suspended); Stop withdraws the question
* codepane: pane.ask / answer / cancelQuestions / echo / setPrompt, the
  language interface's evaluate(source, ide, echo)
* a stopped script gets a moment for its "finally" before it is parked;
  a stopped program's event handlers are forgotten
* tests: tests/specs/96-python-console.spec.js

### 2026-12-19 — Snap! + Python side by side, step 7: turtle graphics
* new libraries/python/py/turtle.py: Python's turtle module written for
  the Snap! stage - Turtle, Screen, the module-level functions, colours,
  fill, circle, dot, write, stamp, speed / tracer, onkey / onclick /
  ontimer, textinput / numinput. A turtle is a sprite: the first one the
  sprite the code belongs to, every further one a temporary "Turtle
  sprite"
* new libraries/python/turtle.js: what the pen cannot do (filled
  polygons, dots, upright text) is drawn onto the stage's pen trails
* the pane's Stop removes clones, as Snap!'s stop sign does
* tests: tests/specs/97-python-turtle.spec.js
* sw.js: precache list extended, cache version 12.3.6-a11y.5

### 2026-12-19 — Snap! + Python side by side, step 8: files
* a File menu in the pane's toolbar: open a file into the document that is
  showing (a sprite's code becomes blocks), add files to the project, new
  file, save as, remove. Files can be dropped onto the pane; a .py file
  dropped onto Snap! goes there, too
* a project can have files next to its documents (modules, data): tabs of
  the pane, kept in the project's hidden variable, written to the folder
  the Python program runs in - import them, open() them; what the program
  writes comes back as a file
* codepane: pane.addMenu (an accessible menu button), chooseFiles,
  download; project.store (was SnapPython.store), addFile / removeFile /
  openInto / receive; another project is recognized by its variables
* tests: tests/specs/98-python-files.spec.js

### 2026-12-19 — Snap! + Python side by side, step 9: the project
* what was typed is saved with the project: per document the text and a
  fingerprint of the blocks it belongs to, in the hidden "__python__"
  variable next to the files and the view. On opening, text whose blocks
  are unchanged is the document again and its functions are tied to their
  scripts without rebuilding anything; text whose blocks were edited
  elsewhere gives way to the blocks
* generate.js: canonical mode (what the blocks say with no memory of what
  was typed); apply.js: adopt mode
* the Python-only view is saved with the project
* the green flag runs the Python program in the Python-only view and the
  blocks otherwise (SnapPythonConfig.flag overrides); starting one engine
  ends the other
* the blocks of the Python library are recognized by their definitions,
  not only by their palette category
* tests: tests/specs/99-python-project.spec.js

### 2026-12-19 — Snap! + Python side by side, step 10: manual, API, a second language
* docs/python/manual: the chapter "Python in Snap!" as a MyST project
  (the format of the Snap! Manual) - eight pages; its pictures are made
  by tests/tools/docs-screenshots.js, its table of all blocks as Python
  by tests/tools/docs-reference.js (npm run docs:screenshots /
  docs:reference in tests/)
* docs/python/EXTENSION-API.md: what the plug-in uses of Snap!'s
  extension interface, where it wraps methods instead and which API would
  replace each wrapper, the CodePane API, bringing another language
* new libraries/codepane/lisp.js: Snap!'s own Lisp notation as a second
  language of the pane (an example, not loaded by default); with more
  than one language the toolbar has a Language menu
* tests: tests/specs/88-python-docs.spec.js (the documentation is checked
  like code) and 89-codepane-languages.spec.js
* CI: a job that builds the manual with mystmd
* sw.js: cache version 12.3.6-a11y.6

### 2026-12-21 — Snap! + Python, step 11: everything installed locally
* second round, after the review of the prototype (plans 11-15 in
  docs/python/plans/, decisions D14 ff. in docs/python/DECISIONS.md)
* new libraries/python/package.json (+ lock) and tools/vendor.js: `npm ci`
  in libraries/python builds libraries/python/vendor/ - Pyodide's
  runtime, Monaco's min/vs, and the wheels of NumPy, pandas, Matplotlib
  and their dependencies, fetched once from the pinned Pyodide release
  and checked against the SHA-256 sums of Pyodide's lock file
* the defaults of pyodideURL / monacoURL are that folder; no CDN, no
  fallback to one. A missing install is reported with the command that
  installs it
* runtime.js: packages a program (or the console, or a python block)
  imports are loaded from the same folder before the code runs; a
  package that was not installed is named with the way to add it
* the tests run on the installed folder (tests/ no longer has its own
  copies); two tests fail on any request to a host that plain snap.html
  does not contact; the manual is built with a pinned mystmd
  (docs/python/manual/package.json)
* sw.js: files fetched from libraries/python/vendor/ are kept for offline
  use (not precached); cache version 12.3.6-a11y.7

### 2026-12-21 — Snap! + Python, step 12: separate environments
* Python's variables and Snap!'s are two sets now (D15); nothing is
  mirrored between a Python run and the project's variables, `my.x` is
  kept by Python per sprite (a clone starts with a copy)
* snap.py: `snap_variables[...]` is the explicit way from Python to
  Snap!'s variables; `show_variable` puts a watcher of the *Python*
  variable on the stage (bridge.js: a private variable frame, refreshed
  per frame, not saved); `python(code, **names)` / `python_value(...)`
* libraries/python.xml: the python blocks have explicit inputs -
  `python <code> with <name> = <value> ...` (primitives
  `py_exec(code, with)`, `py_eval(code, with)`); the code of a block no
  longer sees the variables of the script around it
* _snapparse.py: CPython's symtable says what a kept piece of code reads
  and assigns; parse.js adds the `with` pairs and the read-back blocks
  (`set n to (python value <n>)`), generate.js / library.js leave them
  out of the text again, so the text is unchanged and the blocks show
  every crossing
* run time (library.js, _snaprt.py, bridge.js): handed names shadow or
  seed Python's namespace, lists changed in place are written back into
  the Snap! list, text that reads as a number is handed over as a
  number, the Global document's kept Python runs first as a prelude, a
  NameError for a name that Snap! has as a variable says so
* projects saved by the first version: their python blocks (no inputs)
  are updated in place when the project is opened (library.modernize /
  upgrade), the old primitive names py_exec(code) / py_eval(code) stay
* tests: 94 (no mirroring, snap_variables, my per sprite/clone,
  watchers, python() / python_value()), 95 (pairs, read-backs, call
  forms, numbers, lists, prelude), 96 (console), 99 (first-version
  projects)

### 2026-12-21 — Snap! + Python, step 13: ask is input(), the console is interactive mode
* Python's input() and the "ask" block are one thing (D16): the question
  is asked on the stage by Snap!'s own Process.prototype.doAsk, whoever
  runs the program. New primitive py_input(prompt) (library.js) - the
  library's "input" block calls it, and so does Python's input()
  (bridge.js, host.ask: in a Snap! process of the current sprite)
* in the text the ask block is input(q); "ask, then set v to (answer)"
  is v = input(q) (generate.js: askAndSet; parse.js: askFor); ask(q) is
  still read, answer() is the answer block
* the console's input line is Python's >>> prompt and nothing else
  (pane.ask / answer / cancelQuestions are gone); its name is "Python
  prompt (interactive mode)", the console's title says "interactive
  Python"; the status line says where a program is waiting
* bridge.js wraps doAsk and StagePrompterMorph.init: the answer field is
  a text box named by the question in the parallel DOM, the question is
  announced, question and answer are written to the console's log, and
  whoever was typing in the pane gets the keyboard back
* input() without a prompt asks (a bare answer field); a list offers
  choices, as the block does
* tests: 96 (rewritten input group), 93 / 95 (the mapping), 97 (turtle's
  textinput / numinput)

### 2026-12-21 — Snap! + Python: imports are not interrupted, and come first
* found while trying the examples of step 15, older than this round:
  (1) a green thread could be suspended, or stopped, in the middle of an
  import. Two scripts that imported the same module at the same time
  failed with "partially initialized module" every other run; Stop or a
  second Run during "import pandas" broke pandas until the page was
  reloaded. py/_snaprt.py: no time slice, frame sync or stop while a
  library is imported (_interruptible) - the project's own files stay
  interruptible. (2) under Snap!'s engine the imports at the top of a
  sprite's document raced with the scripts that use them (NameError):
  library.js collects the Python blocks that green flag scripts begin
  with, and the ones that only import run before any block's code.
  (3) the Global document's Python ran once per script that started in
  the same frame; one thread prepares the namespace now. (4) a Python
  block, and the prompt, only loaded the packages their own code named:
  one that called a module of the project which imports numpy failed
  with ModuleNotFoundError. runtime.moduleSources(): the project's .py
  files are read for imports wherever code is about to run (and what
  Python says about a text is kept: runtime.importsOf)
* D5 and D9 amended; manual: limits; tests in 94 (a stop waits for an
  import; a loop at the top of a project file can be stopped), 95
  (imports first; the Global document runs once) and 98 (a block, and
  the prompt, get the packages of the project's modules) - each fails
  without its fix

### 2026-12-21 — Snap! + Python, step 14: the pane is drawn by Morphic
* the code pane is a morph in Snap!'s world, docked beside (or below) the
  IDE (D17, supersedes D2): new libraries/codepane/morphs.js -
  CodePaneMorph, its toolbar (ToggleButtonMorphs), tabs (TabMorphs),
  handles, status line - and dock.js rewritten: the world fills the page
  again, IDE_Morph.prototype.setExtent is wrapped so that the IDE takes
  what the pane leaves (and fixLayout, to keep the zoom buttons clear of
  it); nothing in src/ changed
* only the texts are HTML: the editor, the console's log and its prompt
  sit on CodePaneHoleMorphs, whose element in the parallel tree is the
  visible element. Each frame they are cut out (clip-path) where a menu,
  a dialog, a help bubble or a dragged block is in front, and take no
  mouse events while Morphic is dragging
* menus are MenuMorphs, the keyboard help and the name of a new file are
  DialogBoxMorphs, hints are help bubbles; colours come from the IDE's
  theme; the pane is magnified with the world (ZOOM); in a narrow pane
  the buttons show icons only
* accessibility: the pane's morphs opt into src/accessibility.js like
  Snap!'s own - same roles, names and ids as the HTML pane had; one Tab
  ring with Snap!'s controls, the world's focus ring and live region.
  Without the layer the pane places its texts itself
* pane.css shrinks to the two native surfaces; pane.js keeps its
  interface (new: pane.built, pane.askText, pane.statusText)
* fixed on the way (project.js): the pane noticed a replaced project only
  at its next poll - text typed in between was lost and could have been
  applied to the new project; it now follows IDE_Morph.switchToScene
* tests: new 86-codepane-morphic; 89-99 click what Morphic draws with
  press() (helpers/python.js); 91 computes the contrast of what is drawn;
  98 / 99 extended; sw.js precaches morphs.js (12.3.6-a11y.8)
* after a review of the new code (seven findings, each reproduced, fixed
  and tested in spec 86): closing the pane with its own button no longer
  breaks Snap!'s mouse-over handling (dock.release); the dock lays out
  again after toggleAppMode and setZoom; the tabs' elements stay in
  reading order when the pane is opened again; the zoom buttons follow
  the IDE's corner; a pane that is too low does without its console
  instead of reaching out of its bounds; Tab from the list of problems;
  F6 closes an open menu
* press() waits for Morphic's next step: after a press on the canvas
  Morphic takes the keyboard back one frame later, and a test that typed
  at once lost its text now and then (2 failures in a full run)

### 2026-12-21 — Snap! + Python: Python blocks get their share of the frame
* found while trying the examples of step 15 (plt.show() in a block took
  15 s), older than this round: Python in a block ran about 25 times
  slower than the same Python in a program. (1) Snap!'s "quicksteps"
  (10.4) step a script that does not animate again and again until the
  frame is used up; the script that waits for a Python block polled -
  4 600 steps a frame, all of its 17 ms. library.wait(): such a script
  counts as animated, one step per frame. (2) the browser continues a
  suspended Python stack in a task of its own, after the callbacks of
  the frame; the time slice was counted from the pump and was over
  before the thread ran. scheduler.running(): Python says when a thread
  really runs, the slice starts there
* measured: 300 000 additions in a block 0.81 s -> 0.03 s; plt.show()
  15 s -> 0.4 s; with a script of Snap!'s computing at the same time
  0.06 - 0.1 s
* the status line no longer stays at "Loading numpy, …" when a block
  needed a package (runtime.ensurePackages puts back what it said)
* D5 amended; tests in 94 (a slice starts when the thread runs) and 95
  (a waiting script is stepped once a frame) - each fails without its fix

### 2026-12-21 — Snap! + Python: iterators cross into Snap! as lists
* what zip(), enumerate(), map() or a generator answer, and the keys,
  values and items of a dictionary, cross into Snap! as the list of what
  they yield - they were opaque Python objects, and "for pair in
  zip(a, b):", a "for each" block, stopped with "expecting a list".
  Made in Python, in the block's thread (_snaprt._crossing), so a
  generator can wait and be stopped; bridge.toSnap for inputs of blocks
* D15 amended; manual: blocks and code (the table of what comes back);
  tests in 94 and 95

### 2026-12-21 — Snap! + Python, step 15: examples; Matplotlib on the stage
* three example projects (D18): Weather (the url block, json, the pen),
  Penguins (a table from the web, a module of the project, a scatter
  plot by the sprite), Planets (pandas, NumPy, Matplotlib). Sources are
  text in libraries/python/examples/src/<id>/; "npm run examples:build"
  (tests/tools/examples-build.js) types them into the real pane and
  saves <id>.xml and index.json - the blocks are what the parser makes
  of the text
* opened by id: the pane's File menu ("Example: Weather" ...; the
  language tells the pane what it has - project.exampleItems) and
  python.html?example=<id>. An id is looked up in the index; nothing
  typed or linked decides where a project is fetched from
* new libraries/python/py/snap_backend.py: a Matplotlib backend -
  plt.show() renders the figure for the stage's pixels and pastes it
  into the pen trails (bridge.js: stageExtent, pasteImage), and prints
  what the figure shows (titles, axes, counts) for whoever cannot see it
* tests: new 87-python-examples (each example under both engines, the
  built files against their sources, Matplotlib; the web is answered
  from tests/fixtures/web/); manual: a page "Examples" with pictures
* extension version 0.4.0; sw.js precaches the new files
  (12.3.6-a11y.9)

### 2026-12-21 — Snap! + Python, step 16: Python that comes with a project asks first
* found while step 15 added a link that opens a project, and as old as
  the extension: Python is not confined ("import js" is the page), and
  the extension's blocks ran it for any project - opened from a file,
  the cloud or by a link (#run: starts it), in plain snap.html as well
  (autoload). Snap! itself only runs a project's JavaScript with
  "JavaScript extensions" switched on
* now (D19): a project's Python runs if the project was made in this
  page (the start project of python.html, a new project, a new scene)
  or is one of the shipped examples. Any other project asks once, in a
  Snap! dialog ("Run Python?"), before a block, Run, the green flag of
  the Python view or the prompt runs any of it; "No" runs nothing.
  Imported blocks, sprites and scripts make a project ask again; with
  "JavaScript extensions" on there is no question
* init.js keeps the set of own scenes from the moment it loads, by
  wrapping IDE_Morph's init / newProject / openProject /
  openProjectString / rawOpenProjectString and the four rawOpen...String
  imports, and SnapSerializer.serialize (the project Snap! writes out
  and reads back in for a new language or block size stays what it
  was). By provenance, never by content. New libraries/python/trust.js
  asks; a "Yes" counts only after 0.7 s
* the first version let Python run exactly where it matters: a #run:
  link starts the scripts before the extension has found the IDE, and
  "no project known" was answered with yes. Found by the spec; now
  nothing runs where the project cannot be told
* a script that was stopped while it waited for Python to load (or for
  the answer) no longer runs afterwards
* tests: new 85-python-trust; 98 / 99 allow their own projects

### 2026-12-21 — Snap! + Python: a servable copy, and the demo
* new libraries/python/tools/site.js ("npm run site -- <folder>" in
  libraries/python): copies what a web server needs - pages, sources,
  media, help, libraries with the extension and its vendor folder - and
  nothing else; every address relative; checks sw.js's precache list
  against the copy; takes Snap!'s usage counter out of the pages unless
  --keep-analytics; --start python.html for the folder's index
* the prototype is at github.com/cycomachead/snap-demos (snap-python/),
  with an index page that says how to try it

### 2026-10-26 — sync with main (accessible dialogs)
* merged main (PR #5: accessible DialogBoxMorph / ListMorph /
  InputFieldMorph, Open / Save Project and Libraries dialogs, focus rings
  kept off scrollbars) into the Execution Log branch; conflicts were
  limited to the DEVLOG, the snap.html cache-busters, the module date
  markers in gui.js / widgets.js and the sw.js cache version (now
  12.3.6-a11y.2)

### 2026-10-24 — sync with upstream & Execution Log extension
* merged jmoenig/Snap master (v12.3.6, 226 commits) into the a11y fork;
  conflicts were limited to the snap.html script cache-busters and the
  sw.js cache version
* new src/execution-log.js, an extension that is loaded by default from
  snap.html: a notebook-style "Execution Log" pane for the "Blocks only"
  (functions-first) mode that records - top to bottom, oldest to newest -
  every script the user runs (clicked or activated via the keyboard)
  together with who ran it, when, how it ended (done / stopped / error)
  and what it reported, rendered the way a result bubble would (text,
  booleans, colors, lists & tables, costumes, sounds, rings, sprites,
  pictures, errors)
* command scripts have no result, so each run compares a tiny thumbnail
  of the (hidden) stage before and after; if it differs (sprites moved or
  drawn, pen trails, speech bubbles, watchers) a picture of the stage
  after the run becomes part of the entry, exportable as a PNG
* "Execution Log" is a project setting right below "Blocks only" in the
  project settings menu and is saved with the project (scene attribute
  executionlog="true"); turning it on also turns "Blocks only" on because
  the pane takes the place of the stage & sprite panes, turning "Blocks
  only" off hides the log. The pane has a resize handle like the stage.
  ExecutionLog.enabledByDefault (false) decides whether new projects
  start with both switched on
* each entry's script picture can be dragged back into the scripting
  area (a fresh copy, like dragging a block out of a result bubble) or
  added there via the entry's context menu / Enter key; results can be
  exported (text, CSV / JSON, PNG, SVG, WAV, XML), copied, or opened in a
  table dialog; the whole log exports as a <scriptsonly> XML file that
  Snap! imports again, optionally with each result attached as a comment
* accessibility: the pane is an "Execution Log" landmark, each entry a
  Tab stop (role group) whose label reads the script, its state and its
  result; Enter / Space adds the script to the scripting area and
  announces it
* extension primitives for scripts: log_clear(), log_count(),
  log_result(n), log_script(n) (the script as a ring)
* everything is additive: the extension wraps IDE_Morph (buildPanes,
  fixLayout, hideSpritePanes, openProject, refreshIDE, newProject,
  projectSettingsMenu, accessibleRegions), ThreadManager (startProcess,
  removeTerminatedProcesses, toggleProcess, stopProcess, stopAll),
  Process.throwError, SnapSerializer.loadScene and Scene.toXML
* tests: new tests/specs/80-execution-log.spec.js
* added src/execution-log.js to snap.html (after api.js) and to the sw.js
  precache list; bumped the PWA cache version to 12.3.6-a11y

### 2026-10-08 — proposal: an accessibility API for Snap!/Morphic
* added docs/A11Y-API-PROPOSAL.md: an audit of every place the parallel-DOM
  layer has to patch core files (tree hooks in morphic.js, widget refresh
  hooks, pane re-tagging on fixLayout, constructor.name slot checks, the
  showBubble / searchBlocks / ScriptFocusMorph wrappers, the load-order
  constraint) and the interface Snap! and Morphic should expose instead:
  Tier 0 core fixes (menu `world` property, copy hook, keyboard-focus
  setter, key dispatcher, tree/geometry notifications, module init hooks),
  Tier 1 semantic protocol (accessibleRole/Name/State on widgets,
  speakableText() and slot predicates on blocks, symbol alt text, per-
  primitive names, pane list), Tier 2 world/IDE observers, Tier 3 keyboard
  interaction model (programmatic grab/drop, context menus, splitters,
  dialog traps); plus a suggested upstream PR sequence
* docs/ACCESSIBILITY.md §3.11 and docs/README.md link to it

### 2026-08-15 — accessible dialogs: Open / Save Project, Libraries
* DialogBoxMorph is now an ARIA dialog (role=dialog, aria-modal, named by
  its title, static body text as its description) that traps focus: while
  AT focus is inside, Tab / Shift+Tab cycle through the dialog's own stops
  (wrapping), Escape cancels, and closing the dialog returns focus to the
  morph that had it before it opened; the dialog itself is one stop in the
  world's Tab ring so a keyboard user can always get back into it. On
  popUp the dialog exposes its contents (tagAccessibleContents: push /
  toggle buttons, checkbox / radio toggles, input fields, editable and
  read-only text) and moves focus onto its first stop - or into the text
  field popUp already started editing (widgets.js)
* ListMorph is an ARIA listbox (accessibility.js): ONE tab stop with the
  items as options in aria-activedescendant; Up / Down / Home / End move the
  selection exactly like a click (so a dialog's "show details" action
  runs), Enter fires the list's double-click action (the dialog's default
  button); a ListMorph's inner MenuMorph no longer appears as a menu
* InputFieldMorph is a textbox (when tagged): keyboard-focusing it starts
  editing, Enter / Space activate it, its value is exposed; the hidden
  morphic_keyboard textarea takes the edited field's name while editing so
  the screen reader announces "Search projects" rather than "keyboard
  input"; Tab out of a text field inside a dialog moves to the dialog's
  next stop instead of hopping to the next editable text anywhere in the
  world (a11yFocusScope / a11yTabWithin in accessibility.js)
* Open / Save Project (ProjectDialogMorph): named fields (Project name,
  Search projects, Projects list, Project notes), the Cloud / Examples /
  Computer source buttons are named pressed-state buttons, deliberate Tab
  order (sources, field, list, notes, buttons); Import library
  (LibraryImportDialogMorph): Search libraries, Libraries list, Library
  description (read-only textbox), buttons
* Morph.hide / show / toggleVisibility now sync aria-hidden across the
  hidden subtree (a hidden parent doesn't flip its children's isVisible), so
  e.g. a dialog's hidden Share / Publish buttons stay out of the AT tree
* fixed two parallel-DOM bubbling bugs: focusin / focusout and click
  listeners on nested elements reacted to their descendants' events too
  (focusing a toolbar button made its region the focused morph; Enter on a
  dialog button re-activated the already-closed dialog)
* the focus ring stays clear of scroll bars: when the ring hugs an item
  inside a ScrollFrameMorph (a project / library in a dialog's list spans
  the frame's full width), the ring box is clipped to leave a 2px gap
  before any visible vertical or horizontal scroll bar
  (WorldMorph.a11yAvoidScrollBars)
* focus no longer falls off to <body>: destroying a morph whose element (or
  a child's) holds native focus hands focus back to the hidden textarea,
  and orderAccessibleRegions re-focuses the element it moved (re-appending
  a region's node - e.g. after opening a project - blurred the focused
  button inside it, so Enter on a project in the Open dialog left the
  keyboard user with no focus at all)
* tests: new tests/specs/45-dialogs.spec.js (Open / Save Project, Import
  library, generic prompt), the two dialog specs in 40-focus are live;
  loadSnap dismisses the dev-version nag dialog (it takes focus like any
  other dialog now); helpers openExamplesDialog / openLibrariesDialog
* bumped morphic.js, accessibility.js, widgets.js, gui.js ?version= in
  snap.html, morphicVersion / module dates, and the sw.js cache version

### 2026-08-13 — merge the parallel-DOM screen-reader prototype
* merged the morphic-a11y-prototype branch: src/accessibility.js now
  mirrors opted-in morphs into a parallel, invisible DOM tree (roving
  tabindex, aria-activedescendant, live-region announcements, two-way
  focus sync), with IDE landmark/toolbar/palette wiring in gui.js
* the prototype supersedes the earlier canvas focus-ring experiment in
  morphic.js — in the merge the canvas system (acceptsFocus, isFocused,
  setFocusedMorph, drawFocusRing, world-level tab handling) was removed
  in favor of the parallel DOM's focus manager; focus-visible semantics
  are preserved: the FocusIndicatorMorph ring only shows when the last
  input was the keyboard, and native browser Tab now drives navigation
  through real DOM elements
* restored the aria-label on the hidden morphic_keyboard textarea (the
  prototype was replayed onto vanilla sources and dropped it); it still
  receives real focus during text editing and axe flags it otherwise
* added src/accessibility.js to snap.html (after morphic.js) and to the
  sw.js precache list; bumped the PWA cache version
* tests: helpers and specs no longer assume the IDE is
  world.children[0] (the focus ring is added to the world first);
  replaced the "AX tree exposes almost nothing" baseline with positive
  assertions on the landmarks, category radios, and toolbar buttons the
  parallel DOM now exposes

### 2026-08-13 — sync with upstream & focus-visible ring semantics
* merged jmoenig/Snap master (12.1.0-dev-260808, 83 commits) into the a11y
  fork; conflicts were limited to snap.html script cache-busters and the
  sw.js cache version
* focus rings now mirror CSS :focus-visible semantics: the world tracks
  the user's input modality (pointer vs. keyboard), and a focused morph
  only draws its ring when focus was acquired via the keyboard or when
  the morph itself takes keyboard input (editable text), never when a
  block, button, or pane is clicked or dragged with the mouse
* Morph.copy() no longer transfers isFocused to copies, which used to
  leave a permanently stuck ring on blocks dragged out of the palette
  (template blocks are copied on grab) after the template had been
  clicked
* focused morphs are only scrolled into view on keyboard focus; clicking
  a palette block no longer makes the palette jump sideways mid-grab
* Enter (13) now activates the focused morph alongside space; the
  previous keyCode 35 was the End key
* fixed the "this.world is not a function" TypeError in the focus
  cleanup added to Morph.destroy: MenuMorph shadows the world() method
  with a property, so destroying any menu (e.g. the "loading..."
  message during snap.html#open:) threw and aborted project loading;
  destroy now uses root() and also clears focus when a destroyed
  morph contains the focused morph
* tab now navigates the IDE: the stage holds the world's keyboardFocus
  but never consumed tab (its processKeyPress is a nop), so tab did
  nothing; morphs that really use tab themselves declare handlesTabKey
  (CursorMorph, ScriptFocusMorph) and everything else lets tab move
  the world focus with a visible ring; space/enter activate the
  keyboard-focused morph; dialogs declare trapsFocus so tab cycles
  inside them while they hold the keyboard focus
* bumped morphic.js, blocks.js, and widgets.js ?version= in snap.html
  and morphicVersion
* audited the v12.0.6 baseline for screen reader / keyboard accessibility;
  findings, remaining tasks, phased plan, and the parallel DOM contract are
  in docs/ACCESSIBILITY.md
* added a Playwright + axe-core test harness under tests/ covering roles,
  labels, focus, keyboard behavior, and accessibility-tree inspection;
  future-facing tests are checked in as fixme-marked executable specs
  (see tests/README.md)
* seed fixes: lang attribute on snap.html and index.html, aria-label on
  the hidden morphic_keyboard textarea (morphic.js), world canvas
  tabindex 1 -> 0 (positive tabindex is a WCAG anti-pattern)
* bumped morphic.js ?version= in snap.html and the sw.js cache version so
  browsers and the PWA service worker pick up the modified sources
* added tests.html, a dev launcher page to open one of three fixture
  projects (tests/fixtures/) or a new project; fixtures are also loaded
  by tests/specs/05-fixtures.spec.js
* added .agents/ notes (architecture, caching, testing) for future
  contributors and coding agents
