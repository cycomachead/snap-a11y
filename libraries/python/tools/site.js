#!/usr/bin/env node
// Puts together what a web server has to serve for Snap! with the Python
// pane - and nothing else - in a folder of its own:
//
//     node tools/site.js <folder> [--start python.html] [--keep-analytics]
//
// (or "npm run site -- <folder>" in libraries/python). The folder can be
// copied to any static host as it is, under any path: every address in
// it is relative.
//
// What goes in: the two pages, Snap!'s sources, translations, media and
// help, the libraries - with the extension and what "npm ci" installed
// for it in vendor/ (run that first). What stays out: the tests, the
// documentation sources, node_modules, the tools.
//
//   --start <page>      index.html of the folder leads to that page
//                       (python.html) instead of to snap.html. The
//                       folder gets an index of its own either way: the
//                       repository's leads to tests.html, the launcher
//                       of the fork's tests, which is not in the copy
//   --keep-analytics    leave Snap!'s usage counter in the pages. It
//                       reports to the Snap! team's server; a copy on
//                       another site should not be counted there, so by
//                       default it is taken out.

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

const FILES = ['snap.html', 'python.html', 'sw.js', 'manifest.json',
    'LICENSE'];
const FOLDERS = ['src', 'locale', 'libraries', 'Costumes', 'Backgrounds',
    'Sounds', 'Examples', 'help', 'img'];
// (relative to the repository, with forward slashes)
const LEFT_OUT = [
    /^libraries\/python\/node_modules(\/|$)/,
    /^libraries\/python\/tools(\/|$)/,
    /^libraries\/python\/examples\/src(\/|$)/,
    /^libraries\/python\/package(-lock)?\.json$/,
    /^help\/SnapManual\.docx$/,     // 50 MB that no page links to
    /(^|\/)\.DS_Store$/
];

const ANALYTICS = /\n[ \t]*\/\/ This is a locally managed Matomo instance\.[\s\S]*?\}\)\(\);\n/;

function fail(message) {
    console.error('site: ' + message);
    process.exit(1);
}

function copy(relative, out, counts) {
    const from = path.join(ROOT, relative),
        to = path.join(out, relative),
        stat = fs.statSync(from);
    if (LEFT_OUT.some(pattern => pattern.test(relative))) { return; }
    if (stat.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        fs.readdirSync(from).sort().forEach(name =>
            copy(relative + '/' + name, out, counts));
    } else if (stat.isFile()) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        counts.files += 1;
        counts.bytes += stat.size;
    }
}

function precached(out) {
    // what the service worker wants to cache has to be there, all of it
    const source = fs.readFileSync(path.join(out, 'sw.js'), 'utf8'),
        list = /filesToCache = \[([\s\S]*?)\n\s*\];/.exec(source);
    if (!list) { fail('cannot find the list of files in sw.js'); }
    return Array.from(list[1].matchAll(/'([^']+)'/g), found => found[1]);
}

function main() {
    const args = process.argv.slice(2),
        keepAnalytics = args.includes('--keep-analytics'),
        startAt = args.indexOf('--start'),
        start = startAt > -1 ? args[startAt + 1] : 'snap.html',
        target = args.find((arg, index) =>
            !arg.startsWith('--') && (startAt < 0 || index !== startAt + 1)),
        counts = { files: 0, bytes: 0 };
    let out, missing;

    if (!target) {
        fail('usage: node tools/site.js <folder> [--start python.html] ' +
            '[--keep-analytics]');
    }
    if (!start || !/^[A-Za-z0-9._-]+\.html$/.test(start) ||
            start === 'index.html') {
        fail('--start takes the name of a page, like python.html');
    }
    out = path.resolve(target);
    if (out === ROOT || ROOT.startsWith(out + path.sep) ||
            out.startsWith(ROOT + path.sep)) {
        fail('the folder must be outside the repository: ' + out);
    }
    if (!fs.existsSync(path.join(ROOT, 'libraries', 'python', 'vendor',
        'manifest.json'))) {
        fail('libraries/python/vendor is not there - run "npm ci" in ' +
            'libraries/python first');
    }
    if (fs.existsSync(out) && fs.readdirSync(out).length &&
            !fs.existsSync(path.join(out, 'snap.html'))) {
        fail('the folder has other things in it: ' + out);
    }
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });

    FILES.concat(FOLDERS).forEach(name => copy(name, out, counts));

    if (!keepAnalytics) {
        ['snap.html', 'python.html'].forEach(name => {
            const file = path.join(out, name),
                text = fs.readFileSync(file, 'utf8');
            if (!ANALYTICS.test(text)) {
                fail('cannot find the usage counter in ' + name);
            }
            fs.writeFileSync(file, text.replace(ANALYTICS, '\n'));
        });
    }
    // the folder's own index: to the start page, with what the address
    // carries (a view, an example, #open:... of a link to a project)
    if (!fs.existsSync(path.join(out, start))) {
        fail('there is no page ' + start);
    }
    fs.writeFileSync(path.join(out, 'index.html'), [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '  <head>',
        '    <meta charset="utf-8">',
        '    <title>' + (start === 'snap.html' ? 'Snap!' :
            'Snap! and Python') + '</title>',
        '    <script>',
        '      window.location.replace(' + JSON.stringify(start) +
            ' + window.location.search + window.location.hash);',
        '    </script>',
        '    <meta http-equiv="refresh" content="1; url=' + start + '">',
        '  </head>',
        '  <body>',
        '    <p><a href="' + start + '">' + (start === 'snap.html' ?
                'Snap<i>!</i>' : 'Snap<i>!</i> and Python, side by side') +
            '</a></p>',
        '  </body>',
        '</html>',
        ''
    ].join('\n'));

    missing = precached(out).filter(file =>
        !fs.existsSync(path.join(out, file)));
    if (missing.length) {
        fail('sw.js lists files that are not in the copy: ' +
            missing.slice(0, 5).join(', ') +
            (missing.length > 5 ? ' …' : ''));
    }
    console.log('site: ' + counts.files + ' files, ' +
        Math.round(counts.bytes / 1048576) + ' MB in ' + out +
        (keepAnalytics ? '' : ' (without Snap!\'s usage counter)'));
}

main();
