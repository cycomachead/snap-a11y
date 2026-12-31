// tests.html launcher page and the fixture projects it opens.
//
// The fixtures in tests/fixtures/ are real projects of increasing size,
// used to exercise the IDE with non-empty content (and, later, to check
// parallel-DOM sync and performance on large projects). tests.html is a
// small hand-written page for opening them quickly during development —
// and it must itself be accessible.

const { test, expect } = require('@playwright/test');

const FIXTURES = [
    {
        file: 'Execution_Log_Demo.xml',
        projectName: 'Execution Log demo',
        sceneName: 'Execution Log Demo',
        sprites: ['Sprite']
    },
    {
        file: 'Snap_v11_Map_Colors.xml',
        projectName: 'Snap! v11 Map Colors',
        sprites: ['Map Colors', 'Report Scripts']
    },
    {
        file: 'manual_cover_scripts.xml',
        projectName: 'manual cover scripts',
        sprites: []
    },
    {
        file: 'CS10_SP22_Final_Main.xml',
        projectName: 'CS10 SP22 Final Main',
        sprites: [],
        timeout: 90000 // 4.2 MB project with media
    },
    {
        // made for 90-stage-play.spec.js (playing with keyboard / AT)
        file: 'Stage_Play_Demo.xml',
        projectName: 'Stage Play Demo',
        sprites: ['Alonzo', 'Bell', 'Ghost', 'Rock']
    }
];

// "Projects for playing" on tests.html: the bundled example projects that
// take input while they run. `link` is the link's visible name on the
// page, `projectName` what the IDE shows once the file is open.
const PLAY_EXAMPLES = [
    { file: 'animal-game.xml', link: 'Animal Game', projectName: 'animal game' },
    { file: 'count-change.xml', link: 'Count Change', projectName: 'count change' },
    { file: 'copter.xml', link: 'Copter', projectName: 'copter' },
    { file: 'swimmer.xml', link: 'Swimmer', projectName: 'swimmer' },
    { file: 'vee.xml', link: 'Vee', projectName: 'vee' },
    { file: 'live-tree.xml', link: 'Live Tree', projectName: 'fractal tree 4' },
    { file: 'icecream-visual.xml', link: 'Icecream Visual', projectName: 'icecream-visual' },
    { file: 'tree.xml', link: 'Tree', projectName: 'Tree' }
];

// ... and the curriculum projects that open from their own servers (not
// loaded by the tests - only the links are checked)
const PLAY_REMOTE = [
    {
        link: 'Kaleidoscope (starter)',
        url: 'https://cs10.org/bjc-r/prog/drawing/kaleidoscope_framework.xml'
    },
    {
        link: 'Pong (student starter)',
        url: 'https://bjc.edc.org/bjc-r/prog/1-introduction/U1L5-pong-student.xml'
    },
    {
        link: 'Gossip (starter)',
        url: 'https://bjc.edc.org/bjc-r/prog/1-introduction/U1L2-Gossip.xml'
    }
];

test.describe('tests.html launcher page', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/tests.html');
    });

    test('is itself accessible: lang, title, named links', async ({ page }) => {
        await expect(page.locator('html')).toHaveAttribute('lang', /.+/);
        await expect(page).toHaveTitle(/Snap!/);
        await expect(
            page.getByRole('heading', { level: 1 })
        ).toBeVisible();
    });

    test('offers a new-project link and one link per fixture', async ({ page }) => {
        await expect(
            page.getByRole('link', { name: /New project/ })
        ).toHaveAttribute('href', 'snap.html');
        for (const fixture of FIXTURES) {
            await expect(
                page.getByRole('link', { name: new RegExp(fixture.projectName.replace(/[.*+?^${}()|[\]\\!]/g, '\\$&')) })
            ).toHaveAttribute(
                'href',
                `snap.html#open:tests/fixtures/${fixture.file}`
            );
        }
    });

    test('lists the projects for trying out play', async ({ page }) => {
        await expect(
            page.getByRole('heading', { name: 'Projects for playing' })
        ).toBeVisible();
        for (const example of PLAY_EXAMPLES) {
            await expect(
                page.getByRole('list', { name: /example projects/ })
                    .getByRole('link', { name: new RegExp('^' + example.link) })
            ).toHaveAttribute('href', `snap.html#open:Examples/${example.file}`);
        }
        for (const remote of PLAY_REMOTE) {
            await expect(
                page.getByRole('link', { name: new RegExp('^' + remote.link.replace(/[()]/g, '\\$&')) })
            ).toHaveAttribute('href', `snap.html#open:${remote.url}`);
        }
        // every project link says what the project listens for
        const links = page.locator('#play-projects ~ ul.projects a');
        await expect(links).toHaveCount(
            1 + PLAY_EXAMPLES.length + PLAY_REMOTE.length);
        for (const link of await links.all()) {
            await expect(link).toContainText(/Try:|Listens for:/);
        }
    });

    test('shows a "demo purposes only" banner', async ({ page }) => {
        const banner = page.getByRole('complementary', {
            name: /demo purposes only/i
        });
        await expect(banner).toBeVisible();
    });

    test('links to the side-by-side Python and Snap! demos', async ({ page }) => {
        await expect(
            page.getByRole('link', { name: /Python prototypes side by side/ })
        ).toHaveAttribute('href', '/snap-demos/');
    });
});

test.describe('index.html', () => {
    test('redirects to tests.html', async ({ page }) => {
        await page.goto('/index.html');
        await page.waitForURL(/\/tests\.html$/);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });

    test('still forwards #open: deep links to the editor', async ({ page }) => {
        await page.goto('/index.html#open:tests/fixtures/Execution_Log_Demo.xml');
        await page.waitForURL(/\/snap\.html#open:/);
    });
});

test.describe('fixture projects open in the IDE', () => {
    for (const fixture of FIXTURES) {
        test(`${fixture.projectName} loads via #open:`, async ({ page }) => {
            if (fixture.timeout) {
                test.setTimeout(fixture.timeout);
            }
            await page.goto(`/snap.html#open:tests/fixtures/${fixture.file}`);
            await page.waitForFunction(
                expected => {
                    const ide = typeof world !== 'undefined' && world &&
                        world.children.find(m => m instanceof IDE_Morph);
                    return ide && ide.getProjectName() === expected;
                },
                fixture.sceneName || fixture.projectName,
                { timeout: fixture.timeout || 30000 }
            );
            const state = await page.evaluate(() => {
                const ide = world.children.find(m => m instanceof IDE_Morph);
                return {
                    executionLog: ide.scene.executionLog === true &&
                        ide.executionLog.isVisible,
                    sprites: ide.sprites.asArray().map(s => s.name),
                    scripts: ide.sprites.asArray().reduce(
                        (sum, s) => sum + s.scripts.children.length,
                        0
                    )
                };
            });
            expect(state.sprites.length).toBeGreaterThan(0);
            expect(state.executionLog).toBe(fixture.file === 'Execution_Log_Demo.xml');
            for (const name of fixture.sprites) {
                expect(state.sprites).toContain(name);
            }
        });
    }
});

test.describe('example projects for playing open in the IDE', () => {
    for (const example of PLAY_EXAMPLES) {
        test(`${example.link} loads via #open: and has a focusable Stage`, async ({ page }) => {
            await page.goto(`/snap.html#open:Examples/${example.file}`);
            await page.waitForFunction(
                expected => {
                    const ide = typeof world !== 'undefined' && world &&
                        world.children.find(m => m instanceof IDE_Morph);
                    return ide && ide.getProjectName() === expected;
                },
                example.projectName,
                { timeout: 30000 }
            );
            const stage = page.getByRole('region', { name: 'Stage' });
            await expect(stage).toHaveAccessibleDescription(
                /Keys you press here go to the project\./);
            expect(await page.evaluate(() => {
                const ide = world.children.find(m => m instanceof IDE_Morph);
                return world.focusableMorphs().includes(ide.stage);
            })).toBe(true);
        });
    }
});
