#!/usr/bin/env node
/*
    docs-to-pdf.js

    Compile this fork's Markdown documents to PDF, one PDF per document,
    with the date of each document on it.

        cd tests && npm install && npx playwright install chromium
        npm run docs:pdf                    (writes to docs/pdf/)
        node ../utilities/docs-to-pdf.js <other directory>

    It needs the packages of the test harness (tests/node_modules):
    markdown-it turns Markdown into HTML, Playwright's Chromium prints
    the HTML.

    Which documents: this fork's own - the accessibility notes, proposals
    and logs. That is every Markdown file git knows about (tracked, or new
    and not ignored) that is not in the LEFT_OUT list below. Left out are

      * the documents that come with Snap! itself: README.md, HISTORY.md,
        the developer guides in docs/ and everything in help/
      * the notes for coding agents in .agents/
      * the vendored packages under libraries/

    A new document of the fork is picked up by itself; a new document that
    arrives from upstream Snap! has to be added to LEFT_OUT.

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
    words; links inside a document work inside the PDF.

    Running it again replaces the whole set: the dated PDFs already in
    the output directory are deleted first, so that old dates do not pile
    up. Nothing else in that directory is touched.
*/

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRequire } = require('module');

const REPO = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(REPO, 'docs', 'pdf'));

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
        fs.existsSync(path.join(REPO, file))
).sort();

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

const CSS = `
@page { size: Letter; margin: 20mm 17mm 20mm 17mm; }
html { font-size: 10.5pt; }
body { font-family: "Liberation Sans", "DejaVu Sans", Arial, sans-serif;
    line-height: 1.42; color: #111; margin: 0; }
.docmeta { border: 1px solid #999; border-left: 5px solid #1d4ed8;
    padding: 6pt 9pt; margin: 0 0 14pt; font-size: 9pt; color: #222; }
.docmeta table { border-collapse: collapse; width: auto; margin: 0;
    font-size: 9pt; }
.docmeta th { text-align: left; font-weight: bold; padding: 1pt 10pt 1pt 0;
    border: 0; background: none; white-space: nowrap; vertical-align: top; }
.docmeta td { padding: 1pt 0; border: 0; }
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

function documentPage(file, rendered, changed) {
    const note = changed.note ? ' (' + changed.note + ')' : '';
    return html(rendered.title, `
<div class="docmeta" role="note" aria-label="About this document"><table>
<tr><th>File</th><td><code>${escapeHtml(file)}</code></td></tr>
<tr><th>Last changed</th><td>${changed.date}${escapeHtml(note)}</td></tr>
<tr><th>PDF made</th><td>${madeFrom}</td></tr>
</table></div>
${rendered.body}`);
}

function indexPage(index) {
    const rows = index.map(doc => `<tr>
<td><a href="${PLACEHOLDER + encodeURI(doc.pdf)}">${escapeHtml(doc.title)}</a></td>
<td><code>${escapeHtml(doc.file)}</code></td>
<td>${doc.date}${doc.note ? '<br>(' + escapeHtml(doc.note) + ')' : ''}</td>
</tr>`).join('\n');
    return html('snap-a11y documents, PDF set of ' + TODAY, `
<h1>snap-a11y documents</h1>
<p>PDF set made ${madeFrom}. ${index.length} documents: this fork's own
notes, proposals and logs. The documents that come with Snap! itself, the
notes for coding agents in <code>.agents/</code> and the vendored packages
under <code>libraries/</code> are left out.</p>
<p>"Last changed" is the day (UTC) of the last commit that touched the
file, or the day the PDF was made if the file has changes that are not
committed yet. The same date is in each file name, at the top of each
document and at the foot of each page.</p>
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

async function print(browser, page, name, date, pdfPath, outline) {
    const tab = await browser.newPage();
    // as wide as the text on a Letter page (8.5in less two 17mm margins),
    // to find what will not fit
    await tab.setViewportSize({
        width: Math.round(8.5 * 96 - 34 * 96 / 25.4),
        height: 900
    });
    await tab.emulateMedia({ media: 'print' });
    await tab.setContent(page, { waitUntil: 'load' });
    const tooWide = await tab.evaluate(() => {
        const limit = document.documentElement.clientWidth + 1;
        return Array.from(document.querySelectorAll('table, pre, img'))
            .filter(el => el.getBoundingClientRect().right > limit)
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
    const index = [];
    let links = 0;
    removeOldSet(OUT);
    const browser = await chromium.launch();
    for (const file of files) {
        const changed = lastChanged(file);
        const rendered = render(file);
        const pdf = pdfPathFor(file);
        links += await print(browser,
            documentPage(file, rendered, changed), file, changed.date, pdf,
            true);
        index.push({ file, pdf, title: rendered.title, date: changed.date,
            note: changed.note });
        console.log(changed.date, (changed.note || '').padEnd(17), pdf);
    }
    const indexName = 'INDEX-' + TODAY + '.pdf';
    links += await print(browser, indexPage(index), 'snap-a11y documents',
        TODAY, indexName, false);
    console.log(TODAY, ''.padEnd(17), indexName);
    await browser.close();
    console.log(index.length + ' documents and the index in ' +
        (path.relative(process.cwd(), OUT) || '.') + ', ' + links +
        ' links between them');
})().catch(err => {
    console.error(err);
    process.exit(1);
});
