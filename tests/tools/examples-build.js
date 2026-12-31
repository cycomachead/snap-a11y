// Builds the example projects of the Python extension
// (libraries/python/examples/<id>.xml and index.json) from their sources
// (libraries/python/examples/src/<id>/) by driving the real page: the
// texts are put into the pane's documents, the pane makes blocks of them,
// and Snap! writes the project file. So the blocks in an example are what
// the parser makes of its text.
//
//   npm run examples:build
//
// tests/specs/87-python-examples.spec.js checks that the files that are
// checked in are what the sources build today.

const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { loadPython, loadRuntime } = require('../helpers/python');
const examples = require('../helpers/python-examples');

test.describe.configure({ mode: 'serial' });

test('the list of examples', async () => {
    const list = examples.ids().map(id => examples.indexEntry(id));
    expect(list.length).toBeGreaterThan(0);
    fs.writeFileSync(examples.indexPath(), JSON.stringify(list, null, 4) + '\n');
});

for (const id of examples.ids()) {
    test('example: ' + id, async ({ page }) => {
        await loadPython(page, { config: { editor: 'textarea', preload: false } });
        await loadRuntime(page);
        const xml = await examples.build(page, id);
        expect(xml.startsWith('<project')).toBe(true);
        fs.writeFileSync(examples.builtPath(id), xml + '\n');
    });
}
