#!/usr/bin/env node
/*

    vendor.js

    install what the Python pane needs from third parties into
    libraries/python/vendor/, so that the site serves everything itself

    written by the snap-a11y contributors

    Copyright (C) 2026 by the snap-a11y contributors

    This file is part of Snap!.

    Snap! is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as
    published by the Free Software Foundation, either version 3 of
    the License, or (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <http://www.gnu.org/licenses/>.


    what this does
    --------------
    It runs after `npm ci` in libraries/python (the "postinstall" script of
    package.json) and builds

        vendor/pyodide/     CPython for the browser: the runtime from the
                            npm package "pyodide", and the Python packages
                            named under "snapPython.packages" in
                            package.json with everything they depend on
        vendor/monaco/vs/   the editor: the "min/vs" folder of the npm
                            package "monaco-editor"
        vendor/manifest.json  what is there

    The Python packages (wheels) are not on npm. Their file names and
    SHA-256 sums are in Pyodide's own lock file, which the npm package
    brings along: each wheel is fetched once from the Pyodide release of
    exactly that version, checked against its sum and refused if it does
    not match. A wheel that is already there with the right sum is not
    fetched again. Nothing is fetched at run time, ever.

        node tools/vendor.js            install / update
        node tools/vendor.js --check    only say whether all is in place

    Without a network: put the wheels (from a Pyodide release archive)
    into a folder and name it in SNAP_PYTHON_WHEELS.

*/

/*jshint esversion: 11, node: true*/

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor');
const settings = require(path.join(ROOT, 'package.json'));
const checkOnly = process.argv.includes('--check');

// the files of the npm package that a page needs to start Python
const RUNTIME_FILES = [
    'pyodide.mjs',
    'pyodide.asm.mjs',
    'pyodide.asm.wasm',
    'python_stdlib.zip',
    'pyodide-lock.json'
];

function say(text) {
    process.stdout.write('[snap-python] ' + text + '\n');
}

function packageDir(name) {
    // (a package is found the way node finds it: here or further up)
    var dir = ROOT,
        found;
    for (;;) {
        found = path.join(dir, 'node_modules', name);
        if (fs.existsSync(path.join(found, 'package.json'))) {
            return found;
        }
        if (path.dirname(dir) === dir) {
            throw new Error('the npm package "' + name +
                '" is not installed: run "npm ci" in libraries/python');
        }
        dir = path.dirname(dir);
    }
}

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file))
        .digest('hex');
}

function sameFile(from, to) {
    var a, b;
    if (!fs.existsSync(to)) {return false; }
    a = fs.statSync(from);
    b = fs.statSync(to);
    return a.size === b.size && (a.size > 4e6 || sha256(from) === sha256(to));
}

function copyFile(from, to) {
    if (sameFile(from, to)) {return false; }
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.copyFileSync(from, to);
    return true;
}

function closure(lock, names) {
    // the packages and everything they depend on, by name
    var found = new Map();
    function add(name) {
        var key = name.toLowerCase(),
            entry = lock.packages[key];
        if (found.has(key)) {return; }
        if (!entry) {
            throw new Error('Pyodide ' + lock.info.version +
                ' has no package named "' + name + '"');
        }
        found.set(key, entry);
        (entry.depends || []).forEach(add);
    }
    names.forEach(add);
    return found;
}

async function fetchWheel(entry, version, to) {
    var local = process.env.SNAP_PYTHON_WHEELS,
        base = String(settings.snapPython.packagesURL || '')
            .replace('{version}', version),
        url = base + entry.file_name,
        response,
        data;
    if (local && fs.existsSync(path.join(local, entry.file_name))) {
        data = fs.readFileSync(path.join(local, entry.file_name));
    } else {
        response = await fetch(url);
        if (!response.ok) {
            throw new Error(url + ': ' + response.status + ' ' +
                response.statusText);
        }
        data = Buffer.from(await response.arrayBuffer());
    }
    if (crypto.createHash('sha256').update(data).digest('hex') !==
            entry.sha256) {
        throw new Error(entry.file_name +
            ' does not have the checksum that Pyodide\'s lock file names: ' +
            'refused');
    }
    fs.writeFileSync(to, data);
    return data.length;
}

async function main() {
    var pyodideDir = packageDir('pyodide'),
        monacoDir = packageDir('monaco-editor'),
        pyodideVersion = require(path.join(pyodideDir, 'package.json')).version,
        monacoVersion = require(path.join(monacoDir, 'package.json')).version,
        lock = JSON.parse(fs.readFileSync(
            path.join(pyodideDir, 'pyodide-lock.json'), 'utf8')),
        wanted = closure(lock, settings.snapPython.packages || []),
        target = path.join(VENDOR, 'pyodide'),
        missing = [],
        manifest = {
            pyodide: pyodideVersion,
            python: lock.info.python,
            monaco: monacoVersion,
            packages: []
        },
        copied = 0,
        fetched = 0,
        file,
        entry,
        name;

    // 1. the runtime
    for (name of RUNTIME_FILES) {
        file = path.join(target, name);
        if (checkOnly) {
            if (!sameFile(path.join(pyodideDir, name), file)) {
                missing.push('pyodide/' + name);
            }
        } else if (copyFile(path.join(pyodideDir, name), file)) {
            copied += 1;
        }
    }

    // 2. the Python packages
    for ([name, entry] of wanted) {
        file = path.join(target, entry.file_name);
        if (!fs.existsSync(file) || sha256(file) !== entry.sha256) {
            if (checkOnly) {
                missing.push('pyodide/' + entry.file_name);
                continue;
            }
            say('fetching ' + entry.file_name);
            await fetchWheel(entry, pyodideVersion, file);
            fetched += 1;
        }
        manifest.packages.push({
            name: name,
            version: entry.version,
            file: entry.file_name,
            imports: entry.imports || [],
            bytes: fs.statSync(file).size
        });
    }
    manifest.packages.sort((a, b) => (a.name < b.name ? -1 : 1));

    // 3. the editor
    file = path.join(VENDOR, 'monaco', 'vs');
    if (checkOnly) {
        if (!fs.existsSync(path.join(file, 'loader.js')) ||
                !fs.existsSync(path.join(VENDOR, 'manifest.json')) ||
                JSON.parse(fs.readFileSync(
                    path.join(VENDOR, 'manifest.json'), 'utf8'
                )).monaco !== monacoVersion) {
            missing.push('monaco/vs');
        }
    } else if (!fs.existsSync(path.join(VENDOR, 'manifest.json')) ||
            !fs.existsSync(path.join(file, 'loader.js')) ||
            JSON.parse(fs.readFileSync(
                path.join(VENDOR, 'manifest.json'), 'utf8'
            )).monaco !== monacoVersion) {
        fs.rmSync(path.join(VENDOR, 'monaco'), {recursive: true, force: true});
        fs.mkdirSync(path.dirname(file), {recursive: true});
        fs.cpSync(path.join(monacoDir, 'min', 'vs'), file, {recursive: true});
        copied += 1;
    }

    if (checkOnly) {
        if (missing.length) {
            say('not installed: ' + missing.join(', '));
            say('run "npm ci" in libraries/python');
            process.exitCode = 1;
        } else {
            say('everything is in place (Pyodide ' + pyodideVersion +
                ', Monaco ' + monacoVersion + ', ' + wanted.size +
                ' Python packages)');
        }
        return;
    }

    // 4. what is there
    fs.writeFileSync(
        path.join(VENDOR, 'manifest.json'),
        JSON.stringify(manifest, null, 2) + '\n'
    );
    say('Pyodide ' + pyodideVersion + ' (Python ' + lock.info.python +
        '), Monaco ' + monacoVersion + ', ' + wanted.size +
        ' Python packages in ' + path.relative(process.cwd(), VENDOR) +
        (copied || fetched ? ' - ' + fetched + ' fetched' : ' - up to date'));
}

main().catch(err => {
    say('failed: ' + (err && err.message || err));
    process.exitCode = 1;
});
