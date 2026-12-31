// The documentation of the Python pane (docs/python) is checked like
// code: what it refers to exists, its pictures are the ones the
// screenshot script makes, and the table of blocks is what the block map
// says today.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { loadPython } = require('../helpers/python');
const { buildReference } = require('../helpers/python-reference');

const ROOT = path.join(__dirname, '..', '..');
const DOCS = path.join(ROOT, 'docs', 'python');
const MANUAL = path.join(DOCS, 'manual');
const read = file => fs.readFileSync(file, 'utf8');

const chapters = () => read(path.join(MANUAL, 'myst.yml'))
    .split('\n')
    .map(line => /^\s*- file:\s*(\S+)/.exec(line))
    .filter(match => match)
    .map(match => match[1]);

test.describe('python docs: the manual', () => {
    test('is a MyST project whose chapters exist and are all listed', () => {
        const listed = chapters();
        expect(listed.length).toBeGreaterThanOrEqual(8);
        listed.forEach(file =>
            expect(fs.existsSync(path.join(MANUAL, file)), file).toBe(true));
        const present = fs.readdirSync(MANUAL).filter(name => name.endsWith('.md'));
        expect(present.sort()).toEqual(listed.slice().sort());
        // every chapter has a title in its front matter
        listed.forEach(file =>
            expect(read(path.join(MANUAL, file)), file).toMatch(/^---\ntitle: .+\n/));
    });

    test('refers only to chapters and pictures that exist; every picture has a description', () => {
        const used = new Set();
        chapters().forEach(file => {
            const text = read(path.join(MANUAL, file));
            // links to other chapters: [](other.md), [text](other.md)
            for (const match of text.matchAll(/\]\(([^)#\s]+\.md)(#[^)]*)?\)/g)) {
                expect(fs.existsSync(path.join(MANUAL, match[1])),
                    `${file} links to ${match[1]}`).toBe(true);
            }
            // figures
            for (const match of text.matchAll(/:::\{figure\} (\S+)\n([\s\S]*?):::/g)) {
                expect(fs.existsSync(path.join(MANUAL, match[1])),
                    `${file} shows ${match[1]}`).toBe(true);
                expect(match[2], `${match[1]} in ${file}`).toMatch(/^:alt: .{40,}$/m);
                used.add(path.basename(match[1]));
            }
            expect(text, file).not.toMatch(/!\[[^\]]*\]\(/); // figures, with alt text
        });
        // no picture lies around unused
        expect(fs.readdirSync(path.join(MANUAL, 'images')).sort())
            .toEqual(Array.from(used).sort());
    });

    test('its pictures are the ones the screenshot script makes', () => {
        const script = read(path.join(ROOT, 'tests', 'tools', 'docs-screenshots.js'));
        const made = Array.from(script.matchAll(/shot\(page, '([\w-]+)'\)/g))
            .map(match => match[1] + '.png');
        expect(made.sort()).toEqual(
            fs.readdirSync(path.join(MANUAL, 'images')).sort());
    });

    test('the table of blocks is what the block map says today', async ({ page }) => {
        await loadPython(page, { config: { view: 'none' }, closed: true });
        // (if this fails: npm run docs:reference)
        expect(read(path.join(MANUAL, 'reference.md')))
            .toBe(await buildReference(page));
    });

    test('its PDF copies are the pages as MyST compiles them', () => {
        // The fork keeps PDF copies of its documents (docs/pdf, made by
        // utilities/docs-to-pdf.js from Markdown). The chapters are MyST
        // Markdown, which that tool does not compile a second time: it
        // prints the pages of MyST's own compilation - with the figures,
        // which plain Markdown does not have. Tried here on the chapters
        // alone, into a folder that is thrown away.
        test.skip(!fs.existsSync(path.join(MANUAL, 'node_modules', '.bin', 'myst')),
            'the builder of the manual is not installed (cd docs/python/manual && npm ci)');
        test.setTimeout(300000);
        const out = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-pdf-'));
        try {
            const run = spawnSync(process.execPath, [
                path.join(ROOT, 'utilities', 'docs-to-pdf.js'), out, 'docs/python/manual'
            ], { cwd: ROOT, encoding: 'utf8', timeout: 280000 });
            expect(run.status, run.stdout + run.stderr).toBe(0);
            const folder = path.join(out, 'docs', 'python', 'manual');
            const made = fs.readdirSync(folder).sort();
            const copy = chapter => made.find(name => new RegExp(
                '^' + chapter.replace(/\.md$/, '') + '-\\d{4}-\\d\\d-\\d\\d\\.pdf$').test(name));
            const pdf = chapter => fs.readFileSync(path.join(folder, copy(chapter)), 'latin1');
            // one PDF for each chapter - named after it and the day it
            // last changed -, each of them MyST's page, and an index
            chapters().forEach(file => expect(copy(file), file).toBeTruthy());
            expect(made).toHaveLength(chapters().length);
            expect(run.stdout.match(/\(as MyST compiles it\)/g)).toHaveLength(chapters().length);
            expect(fs.readdirSync(out).filter(name => /^INDEX-.*\.pdf$/.test(name))).toHaveLength(1);
            chapters().forEach(file => {
                const text = read(path.join(MANUAL, file)),
                    printed = pdf(file);
                // every figure is in it: a picture of the size of the file
                for (const match of text.matchAll(/:::\{figure\} (\S+)\n/g)) {
                    const png = fs.readFileSync(path.join(MANUAL, match[1]));
                    expect(printed, `${match[1]} in ${copy(file)}`).toMatch(new RegExp(
                        '/Width ' + png.readUInt32BE(16) + '\\s*/Height ' + png.readUInt32BE(20) + '\\b'));
                }
                // a link to another chapter leads to that chapter's PDF
                for (const match of text.matchAll(/\]\(([^)#\s]+\.md)(#[^)]*)?\)/g)) {
                    if (match[1] === file) { continue; } // (a place on this page)
                    expect(printed, `${file} links to ${match[1]}`)
                        .toContain('(' + copy(match[1]) + ')');
                }
                // ... and nothing points at the server the pages were
                // printed from, or was left to be filled in
                expect(printed, copy(file)).not.toMatch(/127\.0\.0\.1|localhost|pdfset\.invalid/);
            });
        } finally {
            fs.rmSync(out, { recursive: true, force: true });
        }
    });
});

test.describe('python docs: plans, decisions, the extension API', () => {
    test('every step of the roadmap has its plan, with an outcome', () => {
        const roadmap = read(path.join(DOCS, 'plans', '00-roadmap.md'));
        const rows = Array.from(roadmap.matchAll(
            /^\| (\d+) \| `(\d\d-[\w-]+\.md)` \| .* \| (\w+) \|$/gm));
        expect(rows.length).toBe(16);
        rows.forEach(([, step, file, status]) => {
            const plan = read(path.join(DOCS, 'plans', file));
            // a step is planned (its plan is committed first) or done
            expect(['planned', 'done'], `step ${step}`).toContain(status);
            expect(plan, file).toContain(`*Status: ${status}.*`);
            expect(plan, file).toMatch(/^## Outcome$/m);
            if (status === 'done') {
                expect(plan, file).not.toContain('(filled in when the step lands)');
            }
        });
    });

    test('the files and specs the documents name exist', () => {
        const missing = [];
        const documents = ['README.md', 'DECISIONS.md', 'EXTENSION-API.md']
            .map(name => path.join(DOCS, name))
            .concat(fs.readdirSync(path.join(DOCS, 'plans'))
                .map(name => path.join(DOCS, 'plans', name)))
            .concat(chapters().map(name => path.join(MANUAL, name)));
        documents.forEach(file => {
            const text = read(file);
            for (const match of text.matchAll(
                /`((?:libraries|tests|docs|src)\/[\w./-]+\.(?:js|py|xml|css|md|yml|html))`/g
            )) {
                if (!fs.existsSync(path.join(ROOT, match[1]))) {
                    missing.push(`${path.relative(ROOT, file)}: ${match[1]}`);
                }
            }
            for (const match of text.matchAll(/`(\d\d-[\w-]+)(?:\.spec\.js)?`/g)) {
                const spec = path.join(ROOT, 'tests', 'specs', match[1] + '.spec.js'),
                    plan = path.join(DOCS, 'plans', match[1] + '.md');
                if (!fs.existsSync(spec) && !fs.existsSync(plan)) {
                    missing.push(`${path.relative(ROOT, file)}: ${match[1]}`);
                }
            }
        });
        expect(missing).toEqual([]);
    });

    test('the documents say how everything is installed locally', () => {
        // one command, named where people look for it
        ['docs/python/README.md', 'tests/README.md', '.agents/python.md',
            'docs/python/manual/index.md'].forEach(file =>
            expect(read(path.join(ROOT, file)), file).toMatch(/npm ci/));
        expect(read(path.join(DOCS, 'DECISIONS.md'))).toMatch(/^## D14 /m);
        // the manual is built with a pinned builder, not with whatever is
        // current
        const manual = JSON.parse(read(path.join(MANUAL, 'package.json')));
        expect(manual.devDependencies.mystmd).toMatch(/^\d+\.\d+\.\d+$/);
        expect(read(path.join(ROOT, '.github', 'workflows', 'tests.yml')))
            .not.toMatch(/npx --yes/);
    });

    test('the precache list of the service worker knows every file of the plug-in', () => {
        const sw = read(path.join(ROOT, 'sw.js'));
        ['libraries/python', 'libraries/python/py', 'libraries/codepane'].forEach(dir => {
            fs.readdirSync(path.join(ROOT, dir)).forEach(name => {
                if (/\.(js|py|css)$/.test(name)) {
                    expect(sw, `${dir}/${name}`).toContain(`'${dir}/${name}'`);
                }
            });
        });
    });
});
