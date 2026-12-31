#!/usr/bin/env node
/*
    docs-to-pdf.js

    Compile this fork's Markdown documents to PDF, one PDF per document,
    with the date of each document on it.

        cd tests && npm install && npx playwright install chromium
        npm run docs:pdf                    (writes to docs/pdf/)
        node ../utilities/docs-to-pdf.js <other directory>
        node ../utilities/docs-to-pdf.js <other directory> <path> ...

    It needs the packages of the test harness (tests/node_modules):
    markdown-it turns Markdown into HTML, Playwright's Chromium prints
    the HTML.

    With paths after the directory (paths in the repository, like
    docs/python/manual or DEVLOG.md) only the documents under them are
    compiled - a part of the set, for trying something out. It is never
    written into docs/pdf/, which always holds the whole set.

    Which documents: this fork's own - the accessibility notes, proposals
    and logs. That is every Markdown file git knows about (tracked, or new
    and not ignored) that is not in the LEFT_OUT list below. Left out are

      * the documents that come with Snap! itself: README.md, HISTORY.md,
        the developer guides in docs/ and everything in help/
      * the notes for coding agents in .agents/
      * the vendored packages under libraries/

    A new document of the fork is picked up by itself; a new document that
    arrives from upstream Snap! has to be added to LEFT_OUT.

    Documents that MyST compiles: a folder with a myst.yml is a MyST
    project - the manual of the Python pane, docs/python/manual, is one.
    Its pages are written in MyST Markdown (figures, notes and references
    have a syntax of their own), which markdown-it would print as it
    stands, without the pictures. Such pages are not compiled a second
    time here. Their PDFs are printed from the project's own, default
    compilation: the pages that `myst build --html` puts into
    <project>/_build/html, as they are, less the bar of the web site at
    the top, plus the box with the date. (And a line of code that is
    longer than the page is folded, as in the other documents; on the
    site it is scrolled to, on paper it would be cut off.)

      * a compilation that is there and is the one of the pages as they
        are now (MyST records a checksum of each page) is used as it is
      * one that is missing or out of date is made first, with the
        project's own builder: `npm run build` in the project, which needs
        its packages (once: cd docs/python/manual && npm ci)
      * a Markdown file of the project that is not one of its pages is
        compiled like any other document
      * nothing is fetched from elsewhere while a page is printed. MyST's
        default theme takes three style sheets from a CDN (icons,
        formulas, one kind of figure); they are left out, which the
        manual's pages do not show - a page with formulas would, and this
        says so when it meets one

    Where the date goes:

      * in the file name:   docs/ACCESSIBILITY.md
                            -> docs/pdf/docs/ACCESSIBILITY-2026-12-31.pdf
      * in a box at the top of the first page (file, last changed, when
        and from which commit the PDF was made)
      * in the footer of every page

    "Last changed" is the day (UTC) of the last commit that touched the
    file. A file with changes that are not committed yet gets today's
    date and says so; to get clean dates commit the documents first, then
    run this, then commit the PDFs.

    Links: a link to another document of the set points to that
    document's PDF (as a relative path, so the folder can be moved or
    zipped as a whole); a link to any other file of the repository, the
    left-out documents among them, points to the file on the web; a link
    to a file that is not in the repository loses its link and keeps its
    words; links inside a document work inside the PDF. The same holds for
    the pages MyST compiles: a link to another page of the manual points
    to that page's PDF.

    Running it again replaces the whole set: the dated PDFs already in
    the output directory are deleted first, so that old dates do not pile
    up. Nothing else in that directory is touched.
*/

'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { createRequire } = require('module');

const REPO = path.resolve(__dirname, '..');
const SET = path.join(REPO, 'docs', 'pdf');
const OUT = path.resolve(process.argv[2] || SET);
// (a part of the set only: the documents under these paths, which are
// paths in the repository - docs/python/manual, DEVLOG.md)
const ONLY = process.argv.slice(3).map(only => only.split(path.sep).join('/')
    .replace(/^\.\//, '').replace(/\/+$/, ''));

if (ONLY.length && OUT === SET) {
    console.error('A part of the set is not written into docs/pdf/, ' +
        'which holds the whole set.\nGive another directory:  ' +
        'node utilities/docs-to-pdf.js <directory> ' + ONLY.join(' '));
    process.exit(1);
}

// the harness's packages, wherever this is run from
const fromTests = createRequire(path.join(REPO, 'tests', 'package.json'));
let MarkdownIt, chromium;
try {
    MarkdownIt = fromTests('markdown-it');
    chromium = fromTests('@playwright/test').chromium;
} catch (err) {
    console.error('Cannot load markdown-it and Playwright from tests/.\n' +
        'Run this first:  cd tests && npm install && ' +
        'npx playwright install chromium');
    process.exit(1);
}

function git(...args) {
    return execFileSync('git', ['-C', REPO, ...args], {
        encoding: 'utf8',
        env: Object.assign({}, process.env, { TZ: 'UTC' })
    }).trim();
}

const TODAY = new Date().toISOString().slice(0, 10); // UTC
const HEAD = git('rev-parse', '--short', 'HEAD');
const BRANCH = git('rev-parse', '--abbrev-ref', 'HEAD');
const DATED_PDF = /-\d{4}-\d{2}-\d{2}\.pdf$/;

// Chromium leaves a relative link out of the PDF, so a link to another
// document is first written with this prefix and made relative afterwards
// (see relativeLinks)
const PLACEHOLDER = 'https://pdfset.invalid/';

// the repository on the web, for links to files that are not documents;
// never keep a user name or token that is part of the remote's address
let REMOTE = '';
try {
    REMOTE = git('remote', 'get-url', 'origin')
        .replace(/^git@([^:]+):/, 'https://$1/')
        .replace(/^ssh:\/\/git@/, 'https://')
        .replace(/\/\/[^@/]*@/, '//')
        .replace(/\.git$/, '');
    if (!/^https?:\/\//.test(REMOTE)) { REMOTE = ''; }
} catch (err) { /* no remote: such links stay as they are */ }

// the documents ///////////////////////////////////////////////////////////

const LEFT_OUT = [
    // what comes with Snap! itself
    /^README\.md$/,
    /^HISTORY\.md$/,
    /^docs\/(README|API|CONTRIBUTING|Extensions|Migrating|Offline|Syntax)\.md$/,
    /^help\//,
    // notes for coding agents
    /^\.agents\//,
    // vendored packages
    /^libraries\//,
    /(^|\/)node_modules\//
];

const outInRepo = path.relative(REPO, OUT).split(path.sep).join('/');
const files = git(
    'ls-files', '--cached', '--others', '--exclude-standard', '--', '*.md'
).split('\n').filter(file =>
    file &&
        !LEFT_OUT.some(pattern => pattern.test(file)) &&
        !(outInRepo && !outInRepo.startsWith('..') &&
            file.startsWith(outInRepo + '/')) &&
        (!ONLY.length || ONLY.some(only =>
            file === only || file.startsWith(only + '/'))) &&
        fs.existsSync(path.join(REPO, file))
).sort();

if (!files.length) {
    console.error('No documents' +
        (ONLY.length ? ' under ' + ONLY.join(', ') : '') + '.');
    process.exit(1);
}

const changes = {};
function lastChanged(file) {
    if (!changes[file]) {
        const dirty = git('status', '--porcelain', '--', file) !== '';
        const committed = git('log', '-1', '--format=%cd',
            '--date=format-local:%Y-%m-%d', '--', file);
        changes[file] = dirty || !committed ?
                { date: TODAY, note: committed ? 'not yet committed' : 'new file' }
                    : { date: committed, note: '' };
    }
    return changes[file];
}

function pdfPathFor(file) {
    // docs/A.md -> docs/A-<last changed>.pdf
    return file.split('/').map(part => part.replace(/^\./, '')).join('/')
        .replace(/\.md$/i, '-' + lastChanged(file).date + '.pdf');
}

// Markdown -> HTML ////////////////////////////////////////////////////////

function escapeHtml(string) {
    return string.replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function slugify(text) {
    // the anchors GitHub gives to headings
    return text.trim().toLowerCase().replace(/[^\w\- ]/g, '')
        .replace(/ /g, '-');
}

const IMAGE_TYPES = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp'
};

function isRelative(href) {
    return href && !/^[a-z][a-z0-9+.-]*:/i.test(href) &&
        !href.startsWith('#') && !href.startsWith('//');
}

function inRepo(file, href) {
    // the repository path a relative link in a document points to
    return path.posix.normalize(path.posix.join(
        path.posix.dirname(file), decodeURI(href)));
}

function render(file) {
    const md = new MarkdownIt({ html: true });
    const source = fs.readFileSync(path.join(REPO, file), 'utf8');
    const seen = {};
    let title = null;

    const plain = (tokens, idx, options, env, self) =>
        self.renderToken(tokens, idx, options);

    // headings get ids, so that links inside the document work
    md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
        const text = tokens[idx + 1].children
            .filter(t => t.type === 'text' || t.type === 'code_inline')
            .map(t => t.content).join('');
        let slug = slugify(text);
        if (seen[slug] === undefined) {
            seen[slug] = 0;
        } else {
            seen[slug] += 1;
            slug += '-' + seen[slug];
        }
        tokens[idx].attrSet('id', slug);
        if (!title && tokens[idx].tag === 'h1') { title = text; }
        return plain(tokens, idx, options, env, self);
    };

    // links: to another document -> its PDF; to another file of the
    // repository -> the file on the web; to nothing that is there (a
    // path quoted in a chat log, say) -> the words stay, the link goes;
    // all others stay as they are
    const linkOpen = md.renderer.rules.link_open || plain;
    md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
        const href = tokens[idx].attrGet('href') || '';
        if (isRelative(href)) {
            const [target, fragment] = href.split('#');
            const resolved = inRepo(file, target);
            const onDisk = path.join(REPO, resolved);
            if (files.includes(resolved)) {
                tokens[idx].attrSet('href',
                    PLACEHOLDER + encodeURI(pdfPathFor(resolved)));
            } else if (resolved.startsWith('..') || !fs.existsSync(onDisk)) {
                tokens[idx].attrs = tokens[idx].attrs.filter(
                    attr => attr[0] !== 'href');
            } else if (REMOTE) {
                tokens[idx].attrSet('href',
                    REMOTE +
                        (fs.statSync(onDisk).isDirectory() ?
                                '/tree/' : '/blob/') +
                        'main/' + encodeURI(resolved) +
                        (fragment ? '#' + fragment : ''));
            }
        }
        return linkOpen(tokens, idx, options, env, self);
    };

    // pictures from the repository go into the PDF itself
    const image = md.renderer.rules.image;
    md.renderer.rules.image = (tokens, idx, options, env, self) => {
        const src = tokens[idx].attrGet('src') || '';
        let type, picture;
        if (isRelative(src)) {
            picture = path.join(REPO, inRepo(file, src.split('#')[0]));
            type = IMAGE_TYPES[path.extname(picture).toLowerCase()];
            if (type && fs.existsSync(picture)) {
                tokens[idx].attrSet('src', 'data:' + type + ';base64,' +
                    fs.readFileSync(picture).toString('base64'));
            }
        }
        return image(tokens, idx, options, env, self);
    };

    return {
        body: md.render(source),
        title: title || path.basename(file)
    };
}

// the page ////////////////////////////////////////////////////////////////

const MARGIN = { top: '20mm', bottom: '20mm', left: '17mm', right: '17mm' };

// (the box at the top of a document; a page that MyST has compiled gets
// the same one, see adapt)
const BOX_CSS = `
.docmeta { border: 1px solid #999; border-left: 5px solid #1d4ed8;
    padding: 6pt 9pt; margin: 0 0 14pt; font-size: 9pt; color: #222; }
.docmeta table { border-collapse: collapse; width: auto; margin: 0;
    font-size: 9pt; }
.docmeta th { text-align: left; font-weight: bold; padding: 1pt 10pt 1pt 0;
    border: 0; background: none; white-space: nowrap; vertical-align: top; }
.docmeta td { padding: 1pt 0; border: 0; }
`;

const CSS = `
@page { size: Letter; margin: 20mm 17mm 20mm 17mm; }
html { font-size: 10.5pt; }
body { font-family: "Liberation Sans", "DejaVu Sans", Arial, sans-serif;
    line-height: 1.42; color: #111; margin: 0; }
${BOX_CSS}
h1 { font-size: 19pt; margin: 0 0 8pt; line-height: 1.2; }
h2 { font-size: 14.5pt; margin: 18pt 0 6pt; border-bottom: 1px solid #bbb;
    padding-bottom: 2pt; }
h3 { font-size: 12pt; margin: 14pt 0 4pt; }
h4, h5, h6 { font-size: 10.5pt; margin: 11pt 0 3pt; }
h1, h2, h3, h4, h5, h6 { break-after: avoid; page-break-after: avoid; }
p, ul, ol, table, pre, blockquote { margin: 0 0 7pt; }
ul, ol { padding-left: 17pt; }
li { margin: 1.5pt 0; }
li > p { margin: 0 0 3pt; }
a { overflow-wrap: anywhere; }
a[href] { color: #1d4ed8; text-decoration: underline; }
code { font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
    font-size: 0.88em; background: #f0f0f0; padding: 0 2pt;
    border-radius: 2pt; overflow-wrap: anywhere; }
pre { background: #f4f4f4; border: 1px solid #ccc; padding: 6pt 8pt;
    font-size: 8.3pt; line-height: 1.3; white-space: pre-wrap;
    overflow-wrap: anywhere; break-inside: auto; }
pre code { background: none; padding: 0; font-size: inherit; }
table { border-collapse: collapse; width: 100%; font-size: 8.6pt;
    line-height: 1.32; }
th, td { border: 1px solid #999; padding: 3pt 5pt; vertical-align: top;
    text-align: left; overflow-wrap: break-word; }
th { background: #e8e8e8; }
tr { break-inside: avoid; page-break-inside: avoid; }
thead { display: table-header-group; }
blockquote { border-left: 3px solid #999; margin-left: 0; padding-left: 9pt;
    color: #333; }
hr { border: 0; border-top: 1px solid #bbb; margin: 12pt 0; }
img { max-width: 100%; }
.index td:nth-child(3) { white-space: nowrap; }
`;

function html(title, body) {
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style></head><body>
${body}
</body></html>`;
}

const madeFrom = `${TODAY}, from branch <code>${escapeHtml(BRANCH)}</code>
at commit <code>${HEAD}</code>`;

function box(file, changed, more) {
    const note = changed.note ? ' (' + changed.note + ')' : '';
    return `
<div class="docmeta" role="note" aria-label="About this document"><table>
<tr><th>File</th><td><code>${escapeHtml(file)}</code></td></tr>
<tr><th>Last changed</th><td>${changed.date}${escapeHtml(note)}</td></tr>
<tr><th>PDF made</th><td>${madeFrom}</td></tr>${more || ''}
</table></div>`;
}

function documentPage(file, rendered, changed) {
    return html(rendered.title, `${box(file, changed)}
${rendered.body}`);
}

function indexPage(index) {
    const rows = index.map(doc => `<tr>
<td><a href="${PLACEHOLDER + encodeURI(doc.pdf)}">${escapeHtml(doc.title)}</a></td>
<td><code>${escapeHtml(doc.file)}</code>${doc.myst ?
        '<br>(as MyST compiles it)' : ''}</td>
<td>${doc.date}${doc.note ? '<br>(' + escapeHtml(doc.note) + ')' : ''}</td>
</tr>`).join('\n');
    const projects = Array.from(new Set(index.filter(doc => doc.myst)
        .map(doc => doc.myst)));
    const compiled = projects.length ? `
<p>The pages of ${projects.map(project =>
        '<code>' + escapeHtml(project) + '/</code>').join(', ')} are written
for MyST. They are not compiled a second time for this set: their PDFs are
printed from MyST's own compilation of them.</p>` : '';
    return html('snap-a11y documents, PDF set of ' + TODAY, `
<h1>snap-a11y documents</h1>
<p>PDF set made ${madeFrom}. ${index.length} documents: this fork's own
notes, proposals and logs. The documents that come with Snap! itself, the
notes for coding agents in <code>.agents/</code> and the vendored packages
under <code>libraries/</code> are left out.</p>
<p>"Last changed" is the day (UTC) of the last commit that touched the
file, or the day the PDF was made if the file has changes that are not
committed yet. The same date is in each file name, at the top of each
document and at the foot of each page.</p>${compiled}
<table class="index"><thead><tr><th>Document</th><th>Source file</th>
<th>Last changed</th></tr></thead>
<tbody>
${rows}
</tbody></table>`);
}

function footer(name, date) {
    const style = 'font-family: Liberation Sans, DejaVu Sans, Arial,' +
        ' sans-serif; font-size: 7.5pt; color: #444; width: 100%;' +
        ' padding: 0 17mm; display: flex; justify-content: space-between;';
    return `<div style="${style}">
<span>${escapeHtml(name)} · last changed ${date}</span>
<span>page <span class="pageNumber"></span> of
<span class="totalPages"></span></span>
</div>`;
}

// HTML -> PDF /////////////////////////////////////////////////////////////

function relativeLinks(pdf, pdfPath) {
    // Replace each placeholder address by the path from this PDF to the
    // other one. The addresses are plain text in what Chromium writes; the
    // new one is shorter and is padded with blanks (which mean nothing
    // there), so that nothing else in the file moves.
    const from = path.posix.dirname(pdfPath);
    const escaped = PLACEHOLDER.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    let count = 0;
    const text = pdf.toString('latin1').replace(
        new RegExp('\\(' + escaped + '([^()\\\\]*)\\)', 'g'),
        (whole, target) => {
            const link = '(' + encodeURI(path.posix.relative(
                from, decodeURI(target))) + ')';
            if (link.length > whole.length) {
                throw new Error('cannot shorten the link to ' + target);
            }
            count += 1;
            return link.padEnd(whole.length, ' ');
        }
    );
    if (text.includes(PLACEHOLDER)) {
        throw new Error('a link between documents was not rewritten in ' +
            pdfPath);
    }
    return { pdf: Buffer.from(text, 'latin1'), count };
}

// as wide as the text on a Letter page (8.5in less two 17mm margins), to
// find what will not fit
const TEXT_WIDTH = {
    width: Math.round(8.5 * 96 - 34 * 96 / 25.4),
    height: 900
};

async function print(browser, page, name, date, pdfPath, outline) {
    const tab = await browser.newPage();
    await tab.setViewportSize(TEXT_WIDTH);
    await tab.emulateMedia({ media: 'print' });
    await tab.setContent(page, { waitUntil: 'load' });
    return finish(tab, name, date, pdfPath, outline);
}

async function finish(tab, name, date, pdfPath, outline) {
    // the page in the tab, as a PDF of the set
    const tooWide = await tab.evaluate(() => {
        const limit = document.documentElement.clientWidth + 1;
        return Array.from(document.querySelectorAll('table, pre, img'))
            .filter(el => el.getBoundingClientRect().right > limit ||
                // (or its own box cuts it off: it would be scrolled to)
                (el.tagName === 'PRE' && el.scrollWidth > el.clientWidth + 1))
            .map(el => el.tagName.toLowerCase() + ' "' +
                el.textContent.trim().slice(0, 40).replace(/\s+/g, ' ') +
                '"');
    });
    tooWide.forEach(what =>
        console.warn('  wider than the page in ' + name + ': ' + what));
    const made = relativeLinks(await tab.pdf({
        format: 'Letter',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: footer(name, date),
        margin: MARGIN,
        tagged: true,
        outline: outline
    }), pdfPath);
    await tab.close();
    const target = path.join(OUT, pdfPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, made.pdf);
    return made.count;
}

// the pages MyST compiles /////////////////////////////////////////////////

// A folder with a myst.yml is a MyST project. Its pages are not compiled
// a second time here: their PDFs are printed from what the project's own
// build has made of them (<project>/_build/html), see the top of this
// file.

function mystProjectOf(file) {
    // the folder of the MyST project a document is in, or null
    let dir = path.posix.dirname(file);
    for (;;) {
        if (fs.existsSync(path.join(REPO, dir, 'myst.yml'))) { return dir; }
        if (dir === '.') { return null; }
        dir = path.posix.dirname(dir);
    }
}

function inPage(node, type, found) {
    // what a page refers to: [as written in the page, as MyST serves it]
    if (node && node.type === type && typeof node.url === 'string' &&
            node.url.startsWith('/') && isRelative(node.urlSource)) {
        found.push([node.urlSource, node.url]);
    }
    ((node && node.children) || []).forEach(child =>
        inPage(child, type, found));
    return found;
}

function compilation(project) {
    // what MyST has made of the project: its pages, by source file. Null
    // if there is none (or none that is laid out the way this knows)
    const dir = path.join(REPO, project, '_build', 'html');
    const made = { project, dir, pages: {}, myst: '' };
    let xref;
    try {
        xref = JSON.parse(fs.readFileSync(
            path.join(dir, 'myst.xref.json'), 'utf8'));
    } catch (err) {
        return null;
    }
    made.myst = xref.myst || '';
    (xref.references || []).filter(ref =>
        ref.kind === 'page' && typeof ref.data === 'string' &&
            typeof ref.url === 'string'
    ).forEach(ref => {
        let data;
        try {
            data = JSON.parse(fs.readFileSync(
                path.join(dir, ref.data), 'utf8'));
        } catch (err) {
            return;
        }
        if (typeof data.location !== 'string') { return; }
        made.pages[path.posix.join(project, data.location)] = {
            url: ref.url,
            title: (data.frontmatter && data.frontmatter.title) ||
                path.posix.basename(data.location),
            sha256: data.sha256,
            pictures: inPage(data.mdast, 'image', []),
            links: inPage(data.mdast, 'link', [])
        };
    });
    return Object.keys(made.pages).length ? made : null;
}

function isCurrent(made, documents) {
    // Is this the compilation of the pages as they are now? MyST keeps
    // the checksum of each page it has compiled; a picture is compared
    // with the copy MyST has made of it; and a myst.yml that is newer
    // than the compilation may have changed anything.
    const index = path.join(made.dir, 'index.html');
    if (!fs.existsSync(index) ||
            fs.statSync(path.join(REPO, made.project, 'myst.yml')).mtimeMs >
                fs.statSync(index).mtimeMs) {
        return false;
    }
    // And is it one that can be shown from the root of a web server? One
    // that was made for its place in a site (BASE_URL) names its style
    // sheets and scripts from there.
    const named = Array.from(fs.readFileSync(index, 'utf8').matchAll(
        /<link[^>]+href="(\/(?!\/)[^"#?]+)"/g)).map(match => match[1]);
    if (!named.length || !named.every(name =>
            fs.existsSync(path.join(made.dir, decodeURIComponent(name))))) {
        return false;
    }
    return documents.every(file => {
        const page = made.pages[file];
        return !!page &&
            page.sha256 === crypto.createHash('sha256').update(
                fs.readFileSync(path.join(REPO, file))).digest('hex') &&
            page.pictures.every(([source, copy]) => {
                const original = path.join(REPO,
                        inRepo(file, source.split('#')[0])),
                    copied = path.join(made.dir, copy);
                return fs.existsSync(original) && fs.existsSync(copied) &&
                    fs.readFileSync(original).equals(
                        fs.readFileSync(copied));
            });
    });
}

function compile(project, why) {
    // with the project's own builder, the way the project is built
    const dir = path.join(REPO, project);
    const local = path.join(dir, 'node_modules', '.bin', 'myst');
    const env = Object.assign({}, process.env);
    let scripts = {}, command, args;
    try {
        scripts = JSON.parse(fs.readFileSync(
            path.join(dir, 'package.json'), 'utf8')).scripts || {};
    } catch (err) { /* a project without a package.json */ }
    if (scripts.build) {
        command = 'npm';
        args = ['run', 'build'];
    } else {
        command = fs.existsSync(local) ? local : 'myst';
        args = ['build', '--html'];
    }
    // (the pages are printed from a web server that has the compilation
    // at its root, not from where a site would be put)
    delete env.BASE_URL;
    console.log('MyST\'s compilation of ' + project + ' is ' + why +
        ': making it (' + [path.basename(command), ...args].join(' ') +
        ') ...');
    try {
        if (scripts.build && !fs.existsSync(local)) {
            throw new Error('the builder is not installed');
        }
        execFileSync(command, args, {
            cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
        });
    } catch (err) {
        [err.stdout, err.stderr].filter(Boolean).forEach(said =>
            console.error(said));
        console.error('The pages of ' + project + ' are compiled by MyST, ' +
            'and that did not work (' + err.message.split('\n')[0] + ').\n' +
            'Make the compilation there, then run this again:\n\n    cd ' +
            project + (scripts.build ? ' && npm ci && npm run build' :
                    ' && myst build --html   (https://mystmd.org)') + '\n');
        process.exit(1);
    }
}

function compiledPages() {
    // document -> what MyST has made of it, for the documents that are
    // pages of a MyST project. Makes a compilation that is not there, or
    // is not the one of the pages as they are.
    const byProject = {}, compiled = {};
    files.forEach(file => {
        const project = mystProjectOf(file);
        if (project) {
            (byProject[project] = byProject[project] || []).push(file);
        }
    });
    Object.keys(byProject).forEach(project => {
        let made = compilation(project);
        if (!made || !isCurrent(made, byProject[project])) {
            compile(project, made ? 'not one to use as it is' : 'not there');
            made = compilation(project);
            if (!made) {
                console.error('MyST has left nothing in ' + project +
                    '/_build/html that this can read.');
                process.exit(1);
            }
        }
        byProject[project].forEach(file => {
            if (made.pages[file]) {
                compiled[file] = { made, page: made.pages[file] };
            }
        });
    });
    return compiled;
}

const TYPES = Object.assign({
    '.html': 'text/html; charset=utf-8', '.css': 'text/css',
    '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.json': 'application/json', '.xml': 'application/xml',
    '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf'
}, IMAGE_TYPES);

function serve(dir) {
    // a web server for one compilation, with the compilation at its root:
    // the pages of a MyST site name their files from the root
    const server = http.createServer((request, response) => {
        let file;
        try {
            file = path.join(dir, decodeURIComponent(
                new URL(request.url, 'http://localhost').pathname));
        } catch (err) {
            file = '';
        }
        if (file !== dir && !file.startsWith(dir + path.sep)) {
            response.writeHead(404).end();
            return;
        }
        if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
            file = path.join(file, 'index.html');
        }
        if (!fs.existsSync(file)) {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, { 'Content-Type':
            TYPES[path.extname(file).toLowerCase()] ||
                'application/octet-stream' });
        fs.createReadStream(file).pipe(response);
    });
    return new Promise(resolve =>
        server.listen(0, '127.0.0.1', () => resolve(server)));
}

function elsewhere(file, href) {
    // where a link of a page leads in the set: like a link of any other
    // document (see render) - to another document's PDF, to the file on
    // the web, or nowhere
    const [target, fragment] = href.split('#');
    const resolved = inRepo(file, target);
    const onDisk = path.join(REPO, resolved);
    if (files.includes(resolved)) {
        return PLACEHOLDER + encodeURI(pdfPathFor(resolved));
    }
    if (resolved.startsWith('..') || !fs.existsSync(onDisk) || !REMOTE) {
        return null;
    }
    return REMOTE + (fs.statSync(onDisk).isDirectory() ? '/tree/' : '/blob/') +
        'main/' + encodeURI(resolved) + (fragment ? '#' + fragment : '');
}

// (the box's own look, whatever the site's style sheet says about tables
// and code; the site's bar at the top - its menu, its search field - is
// of no use on paper; and a line of code that is longer than the page is
// folded, as in the other documents: on the site it can be scrolled to,
// on paper it would be cut off)
const COMPILED_CSS = BOX_CSS + `
.docmeta, .docmeta th, .docmeta td { font-family: "Liberation Sans",
    "DejaVu Sans", Arial, sans-serif; line-height: 1.42; }
.docmeta { grid-column: 1 / -1; }
.docmeta table, .docmeta tbody, .docmeta tr { border: 0 !important;
    background: none !important; }
.docmeta code { font-family: "Liberation Mono", "DejaVu Sans Mono",
    monospace; font-size: 0.88em; color: inherit; background: #f0f0f0;
    padding: 0 2pt; border-radius: 2pt; overflow-wrap: anywhere; }
.myst-top-nav, .myst-primary-sidebar, .myst-skip-to-article {
    display: none !important; }
pre, pre code { white-space: pre-wrap !important;
    overflow-wrap: anywhere !important; }
`;

async function adapt(given) {
    // (runs in the page) the page as it is, but for: the site's bar, the
    // box at the top, and where its links lead
    const style = document.createElement('style');
    const place = address => decodeURIComponent(address.pathname)
        .replace(/\/+$/, '') || '/';
    style.textContent = given.css;
    document.head.appendChild(style);
    (document.querySelector('article') || document.querySelector('main') ||
        document.body).insertAdjacentHTML('afterbegin', given.box);
    document.querySelectorAll('a[href]').forEach(link => {
        let address, target;
        try {
            address = new URL(link.href);
        } catch (err) {
            return;
        }
        if (address.origin !== window.location.origin) { return; }
        target = place(address);
        if (target === place(window.location)) {
            // a place on this page
            if (address.hash.length > 1) {
                link.setAttribute('href', address.hash);
            } else {
                link.removeAttribute('href');
            }
        } else if (given.links[target]) {
            link.setAttribute('href', given.links[target]);
        } else {
            link.removeAttribute('href');
        }
    });
    await Promise.all(Array.from(document.images).map(image => {
        image.loading = 'eager';
        return image.decode().catch(() => null);
    }));
    await document.fonts.ready;
}

async function printCompiled(browser, base, file, compiled, changed, pdfPath) {
    const { made, page } = compiled[file];
    const tab = await browser.newPage({ colorScheme: 'light' });
    const missing = [], links = {};
    // the other pages of the project that are documents of the set, and
    // what else this page links to
    Object.keys(made.pages).forEach(other => {
        if (files.includes(other)) {
            links[made.pages[other].url.replace(/\/+$/, '') || '/'] =
                PLACEHOLDER + encodeURI(pdfPathFor(other));
        }
    });
    page.links.forEach(([source, url]) => {
        const target = url.split('#')[0].replace(/\/+$/, '') || '/';
        if (!links[target]) {
            links[target] = elsewhere(file, source);
        }
    });
    tab.on('response', response => {
        if (response.status() >= 400) {
            missing.push(response.url().slice(base.length));
        }
    });
    // Nothing is fetched from elsewhere: the page is what is in the
    // compilation, and its PDF does not depend on what another server
    // hands out that day. (MyST's theme takes three style sheets from a
    // CDN - for icons, for formulas, for a kind of figure; see below.)
    await tab.route('**/*', route =>
        route.request().url().startsWith(base + '/') ? route.continue() :
                route.abort());
    await tab.setViewportSize(TEXT_WIDTH);
    await tab.emulateMedia({ media: 'print' });
    await tab.goto(base + page.url, { waitUntil: 'networkidle' });
    if (missing.length) {
        throw new Error('MyST\'s compilation of ' + made.project +
            ' cannot be shown, ' + missing.length + ' of its files did not ' +
            'load (' + missing.slice(0, 3).join(', ') + '). Was it made ' +
            'for another address (BASE_URL)? Make it again:  cd ' +
            made.project + ' && npm run build');
    }
    await tab.evaluate(adapt, {
        css: COMPILED_CSS,
        box: box(file, changed, `
<tr><th>Compiled by</th><td>MyST ${escapeHtml(made.myst)}, in the build of
<code>${escapeHtml(made.project)}/</code>; this is its page, printed as it
is</td></tr>`),
        links
    });
    if (await tab.evaluate(() => !!document.querySelector('.katex'))) {
        console.warn('  formulas in ' + file + ' may not look right: the ' +
            'style sheet for them is one the site takes from a CDN');
    }
    return finish(tab, file, changed.date, pdfPath, true);
}

function removeOldSet(dir) {
    // only the dated PDFs, and the directories this leaves empty
    if (!fs.existsSync(dir)) { return; }
    fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            removeOldSet(full);
            if (fs.readdirSync(full).length === 0) { fs.rmdirSync(full); }
        } else if (DATED_PDF.test(entry.name)) {
            fs.unlinkSync(full);
        }
    });
}

(async () => {
    const index = [], servers = {};
    let links = 0;
    // (first, because it may have to make a compilation - and if that
    // does not work, the set that is there stays)
    const compiled = compiledPages();
    removeOldSet(OUT);
    const browser = await chromium.launch();
    for (const file of files) {
        const changed = lastChanged(file);
        const pdf = pdfPathFor(file);
        let title, project = '';
        if (compiled[file]) {
            // a page of a MyST project: as MyST has compiled it
            project = compiled[file].made.project;
            if (!servers[project]) {
                servers[project] = await serve(compiled[file].made.dir);
            }
            title = compiled[file].page.title;
            links += await printCompiled(browser, 'http://127.0.0.1:' +
                servers[project].address().port, file, compiled, changed,
                pdf);
        } else {
            const rendered = render(file);
            title = rendered.title;
            links += await print(browser,
                documentPage(file, rendered, changed), file, changed.date,
                pdf, true);
        }
        index.push({ file, pdf, title, date: changed.date,
            note: changed.note, myst: project });
        console.log(changed.date, (changed.note || '').padEnd(17), pdf +
            (project ? '   (as MyST compiles it)' : ''));
    }
    const indexName = 'INDEX-' + TODAY + '.pdf';
    links += await print(browser, indexPage(index), 'snap-a11y documents',
        TODAY, indexName, false);
    console.log(TODAY, ''.padEnd(17), indexName);
    await browser.close();
    Object.keys(servers).forEach(project => servers[project].close());
    console.log(index.length + ' documents and the index in ' +
        (path.relative(process.cwd(), OUT) || '.') + ', ' + links +
        ' links between them');
})().catch(err => {
    console.error(err);
    process.exit(1);
});
