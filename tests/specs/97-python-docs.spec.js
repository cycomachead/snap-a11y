// Snap! + Python: the documentation matches the code.
//
// docs/python/snap-functions.md is generated from the translator's table;
// this fails when the table changed and the page was not regenerated
// (node tests/scripts/python-reference.js).

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');

const root = path.join(__dirname, '..', '..');

test.describe('python docs', () => {
    test('the function reference is up to date', () => {
        const output = execFileSync('node', [
            path.join(root, 'tests/scripts/python-reference.js'), '--check'
        ], { encoding: 'utf8' });
        expect(output).toContain('up to date');
    });

    test('every page and image the docs refer to exists', () => {
        const dir = path.join(root, 'docs/python');
        const pages = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
        expect(pages.length).toBeGreaterThan(8);
        for (const page of pages) {
            const text = fs.readFileSync(path.join(dir, page), 'utf8');
            const links = [...text.matchAll(/\]\(([^)#\s]+\.md)\)/g)]
                .map(m => m[1]);
            const images = [...text.matchAll(/\{figure\}\s+(\S+)/g)]
                .map(m => m[1]);
            for (const target of links.concat(images)) {
                if (/^https?:/.test(target)) {continue; }
                expect(fs.existsSync(path.join(dir, target)),
                    `${page} -> ${target}`).toBe(true);
            }
        }
        const toc = fs.readFileSync(path.join(dir, 'myst.yml'), 'utf8');
        for (const m of toc.matchAll(/file: (\S+)/g)) {
            expect(fs.existsSync(path.join(dir, m[1])), m[1]).toBe(true);
        }
    });
});
