// Security regression tests, see docs/SECURITY-AUDIT.md (findings 1 - 3):
//
//   1. the postMessage API bridge only serves trusted origins and only
//      exposes the documented API methods
//   2. the fancy-text libraries parse their fraction notation instead of
//      evaluating it as JavaScript
//   3. projects cannot address the Snap!Cloud API through URL blocks

const { test, expect } = require('@playwright/test');
const { loadSnap, snapEval } = require('../helpers/snap');

// the test server listens on 127.0.0.1, so "localhost" is the same server
// seen as a different origin
const SNAP = 'http://127.0.0.1:8787/snap.html';
const SAME_ORIGIN_HOST = 'http://127.0.0.1:8787/tests.html';
const CROSS_ORIGIN_HOST = 'http://localhost:8787/tests.html';

// Embed Snap! in an iframe of the given host page, send it the given API
// requests and answer whatever comes back within a grace period
async function askEmbeddedSnap(page, hostURL, requests, config) {
    if (config) {
        // let the page hosting Snap! pass a configuration to the IDE
        await page.route('**/snap.html', async route => {
            const response = await route.fetch();
            const html = (await response.text()).replace(
                'new IDE_Morph()',
                `new IDE_Morph(${JSON.stringify(config)})`
            );
            await route.fulfill({ response, body: html });
        });
    }
    await page.goto(hostURL);
    await page.evaluate(src => {
        window.replies = [];
        window.addEventListener('message', event => {
            if (event.data && event.data.selector) {
                window.replies.push(event.data);
            }
        });
        const frame = document.createElement('iframe');
        frame.id = 'snap';
        frame.width = 1000;
        frame.height = 700;
        frame.src = src;
        document.body.appendChild(frame);
    }, SNAP);
    const frame = page.frames().find(each => each.url() === SNAP) ||
        await page.waitForEvent('framenavigated', each => each.url() === SNAP);
    await frame.waitForFunction(() => {
        const ide = typeof world !== 'undefined' && world !== null &&
            world.children.find(m => m instanceof IDE_Morph);
        return ide && ide.stage && ide.currentSprite;
    }, null, { timeout: 30000 });
    await page.evaluate(requests => {
        const target = document.getElementById('snap').contentWindow;
        requests.forEach(each => target.postMessage(each, '*'));
    }, requests);
    await page.waitForTimeout(750);
    return {
        replies: await page.evaluate(() => window.replies),
        marker: await frame.evaluate(() => window.__marker || null)
    };
}

const REQUESTS = [
    { selector: 'evaluateString', params: ['window.__marker = "evaluated"'] },
    { selector: 'getProjectXML', params: [] },
    { selector: 'getScenes', params: [] }
];

test.describe('security: postMessage API bridge', () => {
    test('ignores requests from a foreign origin', async ({ page }) => {
        const result = await askEmbeddedSnap(page, CROSS_ORIGIN_HOST, REQUESTS);
        expect(result.replies).toEqual([]);
        expect(result.marker).toBeNull();
    });

    test('serves only API methods to its own origin', async ({ page }) => {
        const result = await askEmbeddedSnap(page, SAME_ORIGIN_HOST, REQUESTS);
        expect(result.replies.map(each => each.selector))
            .toEqual(['getProjectXML', 'getScenes']);
        expect(result.replies[0].response).toContain('<project');
        expect(result.marker).toBeNull();
    });

    test('serves API methods to a configured embedder origin', async ({ page }) => {
        const result = await askEmbeddedSnap(
            page,
            CROSS_ORIGIN_HOST,
            REQUESTS,
            { apiOrigins: ['http://localhost:8787'] }
        );
        expect(result.replies.map(each => each.selector))
            .toEqual(['getProjectXML', 'getScenes']);
        expect(result.marker).toBeNull();
    });

    test('does not answer its own messages', async ({ page }) => {
        await loadSnap(page);
        const count = await page.evaluate(async () => {
            let seen = 0;
            window.addEventListener('message', () => seen += 1);
            window.postMessage({ selector: 'getScenes', params: [] }, '*');
            await new Promise(resolve => setTimeout(resolve, 500));
            return seen;
        });
        expect(count).toBe(1); // just the request itself, no reply loop
    });
});

test.describe('security: fancy-text fraction notation', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
        await page.addScriptTag({ url: '/libraries/microworlds/fancy-text.js' });
        await page.addScriptTag({
            url: '/libraries/microworlds/fancy-text-morphs.js'
        });
    });

    test('renders well-formed fractions', async ({ page }) => {
        const result = await page.evaluate(() => {
            const measure = SnapExtensions.primitives.get(
                    'ft_measure_text(contents, fontSize, font)'
                ),
                size = measure('half ~([1,+,(1/2)]/3) done', 12, 'serif'),
                parsed = FancyFraction.parse('([(2/3),*,4]/15)');
            return {
                width: size.at(1),
                numerator: parsed.numerator[1],
                nested: parsed.numerator[0].isFraction,
                denominator: parsed.denominator
            };
        });
        expect(result.width).toBeGreaterThan(0);
        expect(result).toMatchObject(
            { numerator: '×', nested: true, denominator: 15 }
        );
    });

    test('rejects anything that is not fraction notation', async ({ page }) => {
        const result = await page.evaluate(() => {
            const measure = SnapExtensions.primitives.get(
                    'ft_measure_text(contents, fontSize, font)'
                ),
                inputs = [
                    '(window.__marker = 1/2)',
                    '(setTimeout`window.__marker = 1`/2)',
                    '(1/2; window.__marker = 1)',
                    '(document/2)'
                ],
                outcomes = [];
            inputs.forEach(each => {
                [
                    () => measure('~' + each, 12, 'serif'),
                    () => FancyFraction.parse(each)
                ].forEach(attempt => {
                    try {
                        attempt();
                        outcomes.push('accepted');
                    } catch (err) {
                        outcomes.push(err.message.split(':')[0]);
                    }
                });
            });
            return { outcomes, marker: window.__marker || null };
        });
        expect(new Set(result.outcomes)).toEqual(new Set(['malformed fraction']));
        expect(result.marker).toBeNull();
    });
});

test.describe('security: cloud API is out of reach for URL blocks', () => {
    // pretend the editor is served from the cloud's own origin, as it is
    // in production, by pointing the cloud domain at the test server
    async function isBlocked(page, urls) {
        return page.evaluate(urls => {
            const meta = document.createElement('meta');
            meta.setAttribute('name', 'snap-cloud-domain');
            meta.setAttribute('location', window.location.origin);
            document.head.appendChild(meta);
            return urls.map(each => {
                try {
                    Process.prototype.checkURLAllowed(decodeURI(each));
                    return false;
                } catch (err) {
                    return true;
                }
            });
        }, urls);
    }

    test('blocks every spelling of a cloud API url', async ({ page }) => {
        await loadSnap(page);
        const urls = [
            'https://snap.berkeley.edu/api/v1/users/c',
            'HTTPS://SNAP.BERKELEY.EDU/api/v1/users/c',
            'https://snap.berkeley.edu./api/v1/users/c',
            'https://snap.berk\teley.edu/api/v1/users/c',
            'https://snap.berkeley.edu/api/v1/u\nsers/c',
            'https://snap.berkeley.%2565du/api/v1/users/c',
            'https://snap.berkeley.edu/api/v1/%2575sers/c',
            'https://snap.berkeley.edu/%2561pi/v1/init',
            'https://snap.berkeley.edu/snap/../api/v1/init',
            'https://user@snap.berkeley.edu/api/v1/init',
            '//snap.berkeley.edu/api/v1/init',
            'https:\\\\snap.berkeley.edu\\api\\v1\\init',
            'https://snap-cloud.cs10.org/api/v1/projects/someone',
            // relative to the editor's own (cloud) origin
            '/api/v1/users/c',
            '../api/v1/users/c',
            'api/v1/projects/someone/something',
            '/API/v1/logout'
        ];
        expect(await isBlocked(page, urls)).toEqual(urls.map(() => true));
    });

    test('leaves other requests alone', async ({ page }) => {
        await loadSnap(page);
        const urls = [
            'https://example.org/api/v1/users/c',
            'https://snap.berkeley.edu/snap/libraries/LIBRARIES.json',
            'https://snap.berkeley.edu/snap/help/SnapManual.pdf',
            'libraries/LIBRARIES.json',
            '/Examples/EXAMPLES.json',
            'https://api.example.org/data?q=projects',
            'data:text/plain,users'
        ];
        expect(await isBlocked(page, urls)).toEqual(urls.map(() => false));
    });

    test('the request primitives refuse cloud urls', async ({ page }) => {
        await loadSnap(page);
        const outcomes = await snapEval(page, ide => {
            const proc = new Process(),
                url = 'https://snap.berkeley.edu/api/v1/users/c';
            proc.context = new Context();
            return [
                'xhr_request(mth, url, dta, hdrs)',
                'xhr_binary(url, webIDL_type)',
                'cst_load(url)',
                'snd_load(url)'
            ].map(name => {
                const prim = SnapExtensions.primitives.get(name),
                    args = name.startsWith('xhr_request') ?
                        ['GET', url, '', new List()]
                        : name.startsWith('xhr_binary') ? [url, 'byte']
                            : [url];
                try {
                    prim.apply(ide.currentSprite, args.concat([proc]));
                    return 'sent';
                } catch (err) {
                    return err.message;
                }
            }).concat((() => {
                try {
                    proc.reportURL('snap.berkeley.edu/api/v1/users/c');
                    return 'sent';
                } catch (err) {
                    return err.message;
                }
            })());
        });
        expect(outcomes).toEqual(Array(5).fill('Request blocked'));
    });
});
