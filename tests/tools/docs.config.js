// Playwright configuration for the tools that make parts of the manual
// (docs/python/manual) - the table of blocks and the screenshots - and
// the example projects (libraries/python/examples).
//
//   npm run docs:reference
//   npm run docs:screenshots
//   npm run examples:build
//
// They drive the real page, like the tests do.

const base = require('../playwright.config');

module.exports = {
    ...base,
    testDir: '.',
    testMatch: /(docs-.*|examples-build)\.js$/,
    fullyParallel: false,
    workers: 1,
    retries: 0,
    reporter: 'list',
    use: {
        ...base.use,
        viewport: { width: 1280, height: 760 },
        deviceScaleFactor: 1,
        colorScheme: 'light'
    },
    projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
    webServer: {
        ...base.webServer,
        command: base.webServer.command.replace('--directory ..', '--directory ../..')
    }
};
