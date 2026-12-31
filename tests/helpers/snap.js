// Shared helpers for driving Snap! from Playwright tests.
//
// Snap! renders everything onto a single canvas, so most assertions about
// application *state* go through page.evaluate() into the Morphic world
// (the global `window.world`), while assertions about *semantics* (roles,
// labels, focus) go through the DOM / accessibility tree.

/**
 * Load snap.html and wait until the IDE is fully constructed:
 * the world exists, the IDE morph is installed, and the palette has
 * been populated for the current sprite.
 *
 * Development builds of Snap! greet the user with a "CAUTION! Development
 * Version" nag dialog; it is dismissed by default (it's an accessible
 * dialog like any other and would otherwise hold the initial focus). Pass
 * { keepNag: true } to leave it open.
 */
async function loadSnap(page, options = {}) {
    await page.goto('/snap.html');
    // note: the IDE is not necessarily world.children[0] - the accessibility
    // layer adds its focus-ring morph to the world before the IDE opens
    await page.waitForFunction(() => {
        const ide = typeof world !== 'undefined' && world !== null &&
            world.children.find(m => m instanceof IDE_Morph);
        return ide &&
            ide.currentSprite &&
            ide.palette &&
            ide.palette.contents.children.length > 0;
    }, null, { timeout: 30000 });
    if (!options.keepNag) {
        await dismissNagDialogs(page);
    }
    return page;
}

/**
 * Open one of the fixture projects in tests/fixtures/ (or any project file
 * the test server can reach) via the #open: deep link and wait until the
 * IDE shows it. `projectName` is what ide.getProjectName() answers once the
 * project is loaded.
 */
async function openProject(page, path, projectName, options = {}) {
    await page.goto(`/snap.html#open:${path}`);
    await page.waitForFunction(expected => {
        const ide = typeof world !== 'undefined' && world !== null &&
            world.children.find(m => m instanceof IDE_Morph);
        return ide && ide.getProjectName() === expected;
    }, projectName, { timeout: options.timeout || 30000 });
    if (!options.keepNag) {
        await dismissNagDialogs(page);
    }
    return page;
}

/**
 * Close any "nag" dialogs (e.g. the development-version warning) that
 * Snap! opens on its own at startup.
 */
async function dismissNagDialogs(page) {
    await page.evaluate(() => {
        world.children
            .filter(m => m instanceof DialogBoxMorph && m.nag)
            .forEach(dialog => dialog.destroy());
    });
}

/**
 * Open the "Open Project" browser on the bundled example projects, and
 * wait until its list is populated. Answers nothing; query the dialog
 * via getByRole('dialog', { name: 'Open Project' }).
 *
 * Both dialog openers act as a keyboard user would have arrived there
 * (world.lastInputWasKeyboard), so focus-visible behavior - the focus ring,
 * a focused input field starting to edit - is what the tests exercise.
 */
async function openExamplesDialog(page) {
    await page.evaluate(() => {
        const ide = world.children.find(m => m instanceof IDE_Morph);
        world.lastInputWasKeyboard = true;
        ide.openProjectsBrowser();
        world.children
            .find(m => m instanceof ProjectDialogMorph)
            .setSource('examples');
    });
    await page.waitForFunction(() => {
        const dlg = world.children.find(m => m instanceof ProjectDialogMorph);
        return dlg && dlg.listField && dlg.listField.elements.length > 1;
    });
}

/**
 * Open the "Import library" dialog and wait until its list is populated.
 */
async function openLibrariesDialog(page) {
    await page.evaluate(() => {
        const ide = world.children.find(m => m instanceof IDE_Morph);
        world.lastInputWasKeyboard = true;
        ide.getURL(
            ide.resourceURL('libraries', 'LIBRARIES.json'),
            txt => new LibraryImportDialogMorph(
                ide, ide.parseResourceFile(txt)).popUp()
        );
    });
    await page.waitForFunction(() => {
        const dlg = world.children.find(
            m => m instanceof LibraryImportDialogMorph);
        return dlg && dlg.listField && dlg.listField.elements.length > 1;
    });
}

/**
 * Evaluate a function in the page with `ide` (the IDE_Morph) as its
 * argument. Usage: snapEval(page, ide => ide.currentSprite.name)
 */
function snapEval(page, fn, arg) {
    return page.evaluate(
        ([src, a]) => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            // eslint-disable-next-line no-eval
            return eval(`(${src})`)(ide, a);
        },
        [fn.toString(), arg]
    );
}

/**
 * Dump the full Chromium accessibility tree (CDP) as a flat list of
 * { role, name, ignored } nodes. Lets tests inspect what assistive
 * technology actually receives, beyond what DOM queries show.
 */
async function getAXTree(page) {
    const client = await page.context().newCDPSession(page);
    try {
        await client.send('Accessibility.enable');
        const { nodes } = await client.send('Accessibility.getFullAXTree');
        return nodes.map(n => ({
            role: n.role ? n.role.value : undefined,
            name: n.name ? n.name.value : undefined,
            ignored: n.ignored
        }));
    } finally {
        await client.detach().catch(() => {});
    }
}

/**
 * Convenience: the AX nodes that are exposed (not ignored) and carry a
 * role other than generic/none.
 */
async function getExposedAXNodes(page) {
    const nodes = await getAXTree(page);
    return nodes.filter(n =>
        !n.ignored &&
        n.role &&
        !['none', 'generic', 'InlineTextBox', 'StaticText'].includes(n.role)
    );
}

/**
 * Focus Snap!'s hidden keyboard handler (the way keystrokes reach the
 * Morphic world today) so subsequent page.keyboard input is routed to
 * world.keyboardFocus.
 */
async function focusMorphicKeyboard(page) {
    await page.evaluate(() => {
        document.getElementById('morphic_keyboard').focus();
    });
}

module.exports = {
    loadSnap,
    openProject,
    dismissNagDialogs,
    openExamplesDialog,
    openLibrariesDialog,
    snapEval,
    getAXTree,
    getExposedAXNodes,
    focusMorphicKeyboard
};
