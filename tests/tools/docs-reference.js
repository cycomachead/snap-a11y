// Writes docs/python/manual/reference.md from the live block map.

const fs = require('fs');
const path = require('path');
const { test } = require('@playwright/test');
const { loadPython } = require('../helpers/python');
const { buildReference } = require('../helpers/python-reference');

test('write the reference of blocks', async ({ page }) => {
    await loadPython(page, { config: { view: 'none' }, closed: true });
    const file = path.join(__dirname, '..', '..', 'docs', 'python',
        'manual', 'reference.md');
    fs.writeFileSync(file, await buildReference(page));
});
