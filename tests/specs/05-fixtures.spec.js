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
