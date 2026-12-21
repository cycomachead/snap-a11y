// The example projects of the Python extension (libraries/python/examples):
// their sources, how a project is built from them, and what the web
// answers when they are run in a test.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', 'libraries', 'python', 'examples');
const SOURCES = path.join(ROOT, 'src');
const WEB = path.join(__dirname, '..', 'fixtures', 'web');

// the documents of a project, by the name of their source file
const DOCUMENTS = { 'Global.py': 'global', 'Stage.py': 'stage', 'Sprite.py': 'sprite' };

/** The examples there are sources for, in the order of the menu. */
function ids() {
    return fs.readdirSync(SOURCES)
        .filter(name => fs.existsSync(path.join(SOURCES, name, 'example.json')))
        .map(id => ({ id, order: source(id).meta.order || 0 }))
        .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
        .map(each => each.id);
}

/** What an example is made of: {id, meta, documents, files}. */
function source(id) {
    const dir = path.join(SOURCES, id),
        meta = JSON.parse(fs.readFileSync(path.join(dir, 'example.json'), 'utf8')),
        documents = {},
        files = [];
    fs.readdirSync(dir).sort().forEach(name => {
        const text = fs.readFileSync(path.join(dir, name), 'utf8');
        if (name === 'example.json') { return; }
        if (DOCUMENTS[name]) {
            documents[DOCUMENTS[name]] = text;
        } else {
            files.push({ name, text });
        }
    });
    return { id, meta, documents, files };
}

/** One line of index.json. */
function indexEntry(id) {
    const { meta } = source(id);
    return { id, name: meta.name, hint: meta.hint, file: id + '.xml' };
}

const builtPath = id => path.join(ROOT, id + '.xml');
const indexPath = () => path.join(ROOT, 'index.json');

/**
 * Make the project of an example in the page - a new project, the files
 * added, the texts typed into the documents and turned into blocks by
 * the pane - and answer it as Snap! saves it. (The page has the pane
 * open and Python loaded: the parser is Python's own.)
 */
async function build(page, id) {
    const example = source(id);
    await page.evaluate(() => {
        const ide = window.SnapPython.ide;
        ide.newProject();
    });
    await page.waitForFunction(() => {
        const pane = window.CodePane.pane;
        return pane.documents.length === 3 &&
            pane.documents.every(doc => (doc.text || '') === '');
    }, null, { timeout: 15000 });
    await page.evaluate(([made]) => {
        const ide = window.SnapPython.ide,
            project = window.CodePane.project,
            ids = {
                global: 'global',
                stage: 'stage',
                sprite: 'sprite:' + ide.currentSprite.name
            };
        ide.setProjectName(made.meta.name);
        ide.setProjectNotes(made.meta.notes || '');
        made.files.forEach(file =>
            project.addFile(file.name, file.text, { activate: false }));
        return Object.keys(made.documents).reduce(
            (before, key) => before.then(() =>
                project.openInto(ids[key], made.documents[key])),
            Promise.resolve()
        );
    }, [example]);
    await page.waitForFunction(() =>
        window.CodePane.pane.statusText === 'Blocks are up to date',
    null, { timeout: 60000 });
    return page.evaluate(view => {
        const ide = window.SnapPython.ide,
            pane = window.CodePane.pane;
        // the sprite's document is the one to see first
        pane.activate('sprite:' + ide.currentSprite.name);
        if (view && view !== pane.view) { pane.setView(view); }
        return ide.getProjectXML();
    }, example.meta.view || 'split');
}

/**
 * Answer the requests the examples make from the fixtures, and note them:
 * resolves to the list of addresses that were asked for.
 */
async function routeWeb(page) {
    const asked = [];
    await page.route('https://api.open-meteo.com/**', route => {
        asked.push(route.request().url());
        return route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            headers: { 'access-control-allow-origin': '*' },
            body: fs.readFileSync(path.join(WEB, 'weather.json'))
        });
    });
    await page.route('https://raw.githubusercontent.com/**', route => {
        asked.push(route.request().url());
        return route.fulfill({
            status: 200,
            contentType: 'text/plain; charset=utf-8',
            headers: { 'access-control-allow-origin': '*' },
            body: fs.readFileSync(path.join(WEB, 'penguins.csv'))
        });
    });
    return asked;
}

module.exports = {
    ROOT, SOURCES, ids, source, indexEntry, builtPath, indexPath, build, routeWeb
};
