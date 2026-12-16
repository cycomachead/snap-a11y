# Snap! security audit

Audited: this repository at `9c30fe76` (Snap! 12.3.6 + the a11y fork additions),
December 2026. Scope: everything served to the browser — `snap.html`, `src/`,
`sw.js`, and the optional libraries under `libraries/`. The Snap!Cloud server is
out of scope; only its client (`src/cloud.js`) was reviewed. No code was changed
by this audit.

## Summary

Snap! is client-side only, so the asset to protect is **the origin the editor is
served from**. On `snap.berkeley.edu` that origin also holds the user's
Snap!Cloud session cookie, so JavaScript running in the page, or a request sent
from it, acts as the logged-in user.

Snap!'s intended security model is: *a project cannot run JavaScript unless the
user turns on "JavaScript extensions"*, and *a project cannot reach the cloud
API*. The audit found three ways around that model. All three were reproduced in
headless Chrome against a local copy, with JavaScript extensions **off**.

| # | Severity | Finding | Status |
|---|----------|---------|--------|
| 1 | Critical | Any web page can run JavaScript in the Snap! origin via the `postMessage` API bridge | Reproduced |
| 2 | Critical | A project can reach `eval` through the bundled fancy-text libraries | Reproduced |
| 3 | High | A project can call the cloud API as the logged-in user; the URL blocklist is bypassable | Reproduced (client side) |
| 4 | Medium | The extension allow-list trusts whole third-party origins | Code reading |
| 5 | Medium | Bundled libraries run remote third-party code without integrity checks | Code reading |
| 6 | Medium | Third-party analytics script runs in the origin; no CSP | Code reading |
| 7 | Medium | "JavaScript extensions" stays on for later projects; always on under `file:` | Code reading |
| 8 | Low | `localStorage` is shared between all projects | Code reading |
| 9 | Low | Password hashes are sent in URL query strings | Code reading |
| 10 | Low | Projects can open arbitrary network channels and rewrite the UI text | Code reading |
| 11 | Low | Robustness: unbounded parsers, prototype-inheriting lookup tables | Code reading |

Findings 1 and 2 need only that the victim opens a link. Project links
(`snap.html#run:<url>`, `#present:Username=…&ProjectName=…`) load and auto-start
a project with no further interaction (`src/gui.js:656-760`, `autoRun` at
`:521`), so "the victim opens a malicious project" is a one-click condition.

Findings 1, 3, 4, 6, 7, 9 are in upstream Snap! code, not in the fork's
additions. They should be reported to the Snap! team privately before this
document is published.

## Fix status

Findings 1 - 3 are fixed on this branch, with regression tests in
`tests/specs/90-security.spec.js`:

- **1:** the `postMessage` handler only honors trusted origins (same origin, plus
  the new `apiOrigins` configuration setting), only dispatches to the methods in
  `IDE_Morph.prototype.apiSelectors` (`src/api.js`), and replies to the sender
  only. Cross-origin embedders now have to be listed by the page hosting Snap!.
- **2:** both fancy-text files parse the fraction notation with a small
  hand-written parser. Archived releases that share the production origin still
  carry the old files and need the same patch.
- **3:** `checkURLAllowed` resolves the URL the way the browser does before
  inspecting it, and is also applied to `cst_load` and `snd_load`. The
  server-side control recommended below is still needed; the client check is a
  second line of defence only.

The sections below describe the code as audited, before these fixes.

## Threat model

- **Attacker:** author of a shared project, library, sprite or costume; or any
  web page that links to, opens, or frames Snap!.
- **Victim:** a user on the production origin, possibly logged in to the cloud.
- **Worst case:** script execution in the origin, or authenticated cloud
  requests — read, overwrite, delete or publish the victim's projects, and
  anything else a cloud session is allowed to do.

---

## 1. Critical — `postMessage` bridge executes arbitrary methods for any origin

`src/gui.js:399-413` (`IDE_Morph.prototype.openIn`)

The `window.onmessage` handler reads `event.data.selector`, calls
`ide[selector].apply(ide, event.data.params)`, and posts the return value to
`window.top` with target `'*'`. There is **no** check of `event.origin` or
`event.source`, and **no** allow-list of selectors. `IDE_Morph` inherits from
`Morph`, and `Morph.prototype.evaluateString` (`src/morphic.js:4886`) is a plain
`eval`, so that selector turns the bridge into arbitrary code execution.

**How it is reached.** Any page may open Snap! in a popup or iframe and send it a
single message naming the `evaluateString` selector; the posted code then runs
in the Snap! origin. The victim only has to visit the attacker's page.

**Reproduced.** A page on one local origin framing Snap! on another received
back the Snap! origin's `location.origin` and `document.cookie`, with
`enableJS === false`. The popup (`window.open`) variant also worked, so
`X-Frame-Options` / `frame-ancestors` does not mitigate it.

**Other consequences of the same handler**

- Replies go to `window.top` with target `'*'`, so an embedding page can read
  `getProjectXML()`, `getVar()` and any other return value.
- When Snap! is the top window the reply is delivered to itself and re-triggers
  the handler in a tight loop (~30k messages/sec after one inbound message).

**Fix**

1. Ignore messages unless `event.origin` is in an embedder-supplied allow-list
   (default: same origin only).
2. Dispatch only to an explicit list of `src/api.js` methods, checked with
   `Object.prototype.hasOwnProperty`.
3. Reply with `event.source.postMessage(reply, event.origin)`, and ignore
   messages where `event.source === window`.
4. Remove `Morph.prototype.evaluateString`, or keep it behind the dev-only menu
   that already uses it.

## 2. Critical — `eval` reachable through the fancy-text libraries

`libraries/microworlds/fancy-text.js:338`,
`libraries/microworlds/fancy-text-morphs.js:760`

Both files parse the `~( … )` fraction notation by lightly rewriting a few
characters and passing the result to `eval`. The input is a block argument
(`ft_render`, `ft_measure_text`, `ft_write_on_stage`, and the `ftx_say` /
`ftx_think` / `ftx_costume` primitives). The rewrite only touches `(`, `/` and
`+ - * ·`, so other JavaScript syntax passes through untouched.

A project can load these files by itself: `src_load` accepts any URL beginning
with `libraries/` without asking (`src/extensions.js:51`, `:2406`).

**Reproduced.** A project consisting of a `src_load` of `fancy-text.js` followed
by one fancy-text block whose text argument contained a crafted `~(…)` sequence
ran attacker JavaScript in the page (it read `document.cookie`) with
`enableJS === false`.

**Fix.** Replace both `eval` calls with a small recursive-descent parser for the
fraction grammar. Until then, remove the two libraries from
`libraries/LIBRARIES.json` **and** from the deployed `libraries/` directory —
delisting alone is insufficient, because `src_load` reaches the file by path.

**Wider lesson.** Every `.js` file under `libraries/` is reachable by every
project and is therefore part of the trusted computing base, needing the same
review as `src/`. `src/extensions.js:230` asks extension authors not to expose
`eval`; nothing enforces it.

## 3. High — projects can call the cloud API as the logged-in user

`src/threads.js:4872-4888` (`checkURLAllowed`), `src/extensions.js:1055-1083`
(`xhr_request`)

The `url` reporter and the `xhr_*` primitives are meant to be kept away from the
cloud API by `checkURLAllowed`, a **blocklist** that rejects a URL matching
`<cloud host>.*(users|logout|projects|collections)`. The check runs on the raw
string, but the browser resolves and normalises the URL afterwards, so many
inputs that the check passes still resolve to the cloud API:

| Input to the block | Check verdict | Browser requests |
|---|---|---|
| `https://snap.berkeley.edu/api/v1/users/c` | blocked | — |
| `/api/v1/users/c` (root-relative) | allowed | `https://snap.berkeley.edu/api/v1/users/c` |
| `../api/v1/users/c` (relative) | allowed | same |
| host with embedded tab / newline | allowed | same (whitespace stripped) |
| path with `%25`-escaped letters | allowed | same or server-dependent |

The request is same-origin, so the session cookie is attached; `xhr_request`
also lets the project pick the method, body and headers.

**Reproduced end to end.** A project with one `xhr_request` block (method
`DELETE`, root-relative cloud path) caused the local test server to receive that
`DELETE` with the session cookie attached, and the project received the response
body — `enableJS` off.

Not tested: whether the production cloud server applies a further check (e.g. a
CSRF token). `src/cloud.js` sends none, so I expect it does not. Related gaps:
only four path words are blocked (any other route on the host is open), and
`cst_load` / `snd_load` (`src/extensions.js:1331`, `:1516`) never call the check
(GET only, response must decode as media).

**Fix**

- Client: resolve first (`new URL(url, location.href)`), then refuse when the
  result's origin equals the cloud origin or the page origin unless the path is
  under a known static prefix. Apply the same function in `reportURL`,
  `xhr_request`, `xhr_binary`, `cst_load`, `snd_load`.
- Server (the real fix): require a token/header on every state-changing API
  call that a project cannot know, and set the session cookie `SameSite=Lax` or
  stricter. Serving the editor from a different origin than the cloud API would
  remove this class of bug entirely.

## 4. Medium — the extension allow-list trusts whole origins

`src/extensions.js:50-59`, used at `:2406` and `src/gui.js:8441`

`src_load`, and the `__module__…` global variables auto-loaded when a project
opens, inject a `<script>` for any URL that *starts with* one of: `libraries/`,
`https://snap.berkeley.edu/`, `https://bjc.berkeley.edu/`, `https://cs10.org/`,
`https://ecraft2learn.github.io/ai/`, `https://microworld.edc.org/`,
`https://birdbraintechnologies.com/` (and `www.`).

- Any file anywhere on those sites is accepted, not a specific script. A
  takeover, an upload feature, or an endpoint that echoes user-controlled text
  on any of them yields JavaScript execution for every project.
- `https://snap.berkeley.edu/` includes the cloud API, which serves
  user-supplied content (project XML, notes, thumbnails). I did not test whether
  such a response could parse as JavaScript; if one can, it is a direct bypass.
- No Subresource Integrity is applied.

**Fix.** List exact script URLs, each with an SRI hash for remote entries;
exclude `/api/` explicitly; prefer vendoring extensions into `libraries/`.

## 5. Medium — bundled libraries run remote code without integrity checks

- `libraries/edge/edge.js:14-19` imports
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3` at load time,
  then fetches the WASM runtime and three models from `storage.googleapis.com`.
  Version pinned; no SRI.
- `libraries/TuneScope/TS_init.js:113-252` lists 35 instrument files on
  `https://surikov.github.io/webaudiofontdata/…`;
  `libraries/TuneScope/WebAudioFontPlayer.js:189-192` loads them as `<script>`.
  Unpinned; no SRI.
- `libraries/leap-library.xml` loads `https://js.leapmotion.com/leap-0.6.4.min.js`
  from a JS-function block, so it only runs with JavaScript extensions on.
- Vendored copies are old and should be checked against advisories: Babylon.js
  6.20.1 (`libraries/beetle/`), MQTT.js 4.2.x (`libraries/mqtt.js`), WEBMIDI.js
  3.0.19 and @tonejs/midi 2.0.28 (`libraries/TuneScope/`). No specific CVE
  claimed.

**Fix.** Vendor the remote files or add SRI; update the vendored copies.

## 6. Medium — third-party analytics script, and no CSP

`snap.html:66-76` (also `pyret/inline.html`)

`//eop8xl.stackhero-network.com/matomo.js` is loaded protocol-relative with no
SRI; whoever controls that host controls every Snap! session. Matomo's default
page-view tracking also reports the page URL; whether the `#…` fragment (which
can carry a project URL or an inline project) is included was not verified.

There is no CSP. A policy would have reduced findings 1, 2 and 4 from script
execution to something smaller, though `'unsafe-eval'` is currently required by
the JS-function block and `JSCompiler` (`src/threads.js:11082`).

**Fix.** Self-host the tracker or add SRI. Add a CSP with tight `script-src` and
`connect-src`; consider delivering the JS-function feature from a sandboxed
iframe so the main page can drop `'unsafe-eval'`.

## 7. Medium — the JavaScript switch outlives the project it was enabled for

- `Process.prototype.enableJS` is set by the settings menu (`src/gui.js:5857`)
  and is never reset when another project opens. A user who enables it for a
  trusted project and then opens an untrusted one in the same tab runs that
  project's JavaScript, including on auto-run.
- Under `file:` it is forced on (`src/gui.js:852-853`), so every project in the
  offline copy runs JavaScript unprompted.

**Fix.** Turn the setting off on each project load and ask again, naming the
project. Under `file:` ask once per project rather than enabling silently.

## 8. Low — `localStorage` is one namespace for every project

`src/extensions.js:1252-1297` (`db_store`/`db_getall`/`db_remove`/`db_get`)

All projects share the same `-snap-project-<key>` entries, which is also where
older versions saved browser-local projects (`src/gui.js:8377`, `:11829`). Any
project can list, exfiltrate (via the `url` block), overwrite or delete another
project's stored data and those legacy saved projects. The auto-backup
(`-snap-backup-`, `src/gui.js:5048`) uses a different prefix and is not reachable
through these primitives.

**Fix.** Use a separate, ideally per-project, prefix for `db_*` data.

## 9. Low — password hashes in URLs

`src/cloud.js:364-368` (sign-up) and `:383-387` (change password) place
`hex_sha512(password)` in the query string, which is written to server and proxy
logs. The hash is unsalted and is what the server accepts at login (`:350`), so a
logged value is as good as the password and can be attacked offline for reuse.

**Fix.** Send these values in the request body, as `login` already does.

## 10. Low — by-design capabilities worth surfacing to users

These work as intended, but a project auto-running from a link can use them with
no user action:

- **Outbound channels.** The `url` block, `xhr_request`, the WebSockets library
  (`libraries/websockets/websockets.js:15`) and the MQTT library
  (`libraries/mqttExtension.js`, including public brokers) can send any data the
  project can read to any host.
- **Granted permissions.** Camera, microphone, geolocation and speech
  recognition (`mda_*`, `geo_location`, `tts_recognize`, video blocks) are
  granted per origin; once allowed for one project, every project has them.
- **UI text.** `ide_set_translation_dict` (`src/extensions.js:1825`) lets a
  project replace every string in the IDE, including dialog text.
- **`libraries/bbtSnapExtension.js:46-49`** posts robot commands and a
  `MessageChannel` port to `window.parent` with target `'*'`.

Serial, Bluetooth and USB access go through browser choosers that require a user
gesture and cannot be triggered silently.

**Fix.** Consider a one-time "this project wants to use the network" prompt for
link-opened projects, and a specific target origin in the BirdBrain extension.

## 11. Low — robustness

- **`.ypr` import** (`src/ypr.js:513-518`, `:639-690`): 32-bit counts from the
  file drive allocation loops with no check against the remaining bytes; a tiny
  crafted file can hang the tab. Not run.
- **XML parser** (`src/xml.js:332-391`): recursive; deeply nested input throws
  `RangeError` and the load fails. No entity expansion, so no XXE or
  billion-laughs. Not run.
- **Prototype-inheriting tables.** `XML_Element.attributes` (`src/xml.js:171`),
  `SpriteMorph.prototype.blocks` and `VariableFrame.vars` are plain objects keyed
  by project-supplied names. I tested block selectors `constructor`, `valueOf`,
  `__lookupGetter__`, `toString` and `evaluateString` in a project file; none
  executed anything. `Object.create(null)` / `Map` would make that a guarantee.
- **`src/objects.js:14611`**: `window[child.attributes.prototype].fromSVG(child)`
  looks up a global by a name from the costume file. Only the four vector shape
  classes have `fromSVG`, so today it can only throw. Allow-list the four names.
- **Watchers** (`src/store.js:792-797`, `src/objects.js:15906`): the getter name
  comes from the project file and is called every frame on the sprite/stage,
  allowing nuisance calls (e.g. `destroy`). Allow-list `watcherLabels` names.
- **`src/api.js:269-275`**: `loadSpriteScriptsXML(scriptsXML)` references an
  undeclared `name`, which resolves to `window.name` (opener-controlled). Add the
  missing parameter.

---

## Reviewed and found sound

- **JS-function gate.** `reportJSFunction` (`src/threads.js:1623`),
  function-valued dropdown menus (`src/blocks.js:11968`) and the palette all
  check `enableJS`. Custom-block `primitive=` attributes are validated against
  the known block table (`src/byob.js:691`). Extension primitives are looked up
  in a `Map`, so names like `constructor` resolve to nothing.
- **Fork additions.** `src/accessibility.js` writes project strings only through
  `textContent` and `setAttribute('aria-label', …)`; element tags and attribute
  names are literals; there is no `innerHTML` in `src/`. `src/execution-log.js`
  renders to canvas, stores nothing in `localStorage`, sends nothing over the
  network, caps at 500 entries and clears on project open.
- **Costumes.** SVG costumes are shown only through `<img>` or drawn to canvas,
  where scripts do not run. `src/sketch.js` builds SVG through the escaping
  serializer.
- **Links in text.** Clickable URLs must match `^https?://`
  (`src/morphic.js:1541`), so `javascript:` URLs are not opened.
- **Serializer.** `XML_Element.escape` covers quotes, angle brackets and
  ampersands for attributes and content (spot-checked in `src/store.js`).
- **Service worker.** `sw.js` is network-first with a fixed precache list and no
  runtime `cache.put`; nothing cross-origin or credentialed is cached.
- **Maps.** Tile hosts are a fixed table, HTTPS only (`src/maps.js`).
- **Libraries.** Apart from finding 2, no library passes block or network data to
  `eval`, `Function` or HTML sinks; MQTT/WebSocket/serial payloads are returned
  as data. No hard-coded credentials found.

## Limits of this audit

- Static review of ~110,000 lines plus targeted browser tests; not every
  primitive was traced. The paths where `Process.evaluate` accepts a native
  `Function` value (`src/threads.js:1645`) deserve a dedicated pass — any
  primitive that can hand a block a native function is a gate bypass.
- The cloud server, its CSRF/cookie settings, and production HTTP headers were
  not examined.
- Third-party library versions were read from file headers, not matched against
  vulnerability databases.

## Suggested order of work

1. Lock down the `postMessage` handler (1).
2. Remove `eval` from the fancy-text libraries and pull them from deployment (2).
3. Make the URL guard resolve-then-check, and add a server-side anti-CSRF
   control (3).
4. Replace prefix trust with exact URLs + SRI, and self-host/pin remote library
   code (4, 5, 6).
5. Reset the JS setting per project, move password hashes into request bodies,
   and namespace `db_*` storage (7, 8, 9).
