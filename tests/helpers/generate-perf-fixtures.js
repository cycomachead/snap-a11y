#!/usr/bin/env node
// Generates the synthetic performance projects in tests/fixtures/perf_*.xml.
//
// These are deliberately large, regular projects for measuring how the IDE
// scales (see docs/PERFORMANCE-AUDIT.md): one very long script, many short
// scripts, a lot of data, and many sprites with costumes. They are built
// inside a real Snap! and saved with its own serializer, so they stay valid
// project files.
//
// Usage, from tests/ with the dev server running (npx playwright test starts
// one, or: python3 -m http.server 8787 --directory ..):
//
//     node helpers/generate-perf-fixtures.js [baseURL] [--no-verify | --verify-only]
//                                             [--only=long_script,big_data]
//
// After writing each file, the script opens it again and reports how long
// that took. Opening the long-script projects is itself slow (minutes) until
// the layout fixes described in the audit are applied; --no-verify skips it,
// and --verify-only times opening the existing files without rewriting them.
//
// Set CHROME_PATH to use a specific Chrome / Chromium binary.

const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const ARGS = process.argv.slice(2);
const BASE = ARGS.find(arg => !arg.startsWith('--')) || 'http://127.0.0.1:8787';
const VERIFY = !ARGS.includes('--no-verify');
const WRITE = !ARGS.includes('--verify-only');
const ONLY = (ARGS.find(arg => arg.startsWith('--only=')) || '').slice(7);
const OUT = path.join(__dirname, '..', 'fixtures');

// ---- everything below "build" runs inside the page -----------------------

function build(kind) {
    const ide = world.children.find(m => m instanceof IDE_Morph);
    const stage = ide.stage;

    const script = (xml, sprite) => {
        const top = ide.serializer.loadScript(
            ide.serializer.parse('<script>' + xml + '</script>'),
            sprite
        );
        sprite.scripts.add(top);
        return top;
    };
    const place = (top, sprite, x, y) =>
        top.setPosition(sprite.scripts.topLeft().add(new Point(x, y)));

    // five blocks: an "if" with a nested predicate around two commands
    const group = i =>
        '<block s="doIf"><block s="reportVariadicEquals"><list>' +
        '<block s="reportVariadicSum"><list><l>' + i + '</l><l>1</l></list>' +
        '</block><l>3</l></list></block><script>' +
        '<block s="forward"><l>10</l></block>' +
        '<block s="doSayFor"><l>Hello!</l><l>2</l></block>' +
        '</script></block>';
    const groups = (n, from = 0) => {
        let xml = '';
        for (let i = 0; i < n; i += 1) {xml += group(from + i); }
        return xml;
    };
    // a hat that never fires on its own, so opening the project runs nothing
    const hat = name =>
        '<block s="receiveMessage"><l>' + name + '</l><list></list></block>';
    const say = text =>
        '<block s="bubble"><l>' + text + '</l></block>';
    const setVar = (name, valueXML) =>
        '<block s="doSetVar"><l>' + name + '</l>' + valueXML + '</block>';
    const getVar = name => '<block var="' + name + '"/>';

    const addSprite = name => {
        const sprite = new SpriteMorph(ide.globalVariables);
        sprite.setName(name);
        sprite.setCenter(stage.center());
        stage.add(sprite);
        ide.sprites.add(sprite);
        ide.corral.addSprite(sprite);
        return sprite;
    };

    const first = ide.currentSprite;
    let blocks = 0;

    if (kind === 'long_script' || kind === 'very_long_script') {
        // one stack of 1000 (or 2500) blocks: the worst case for layout,
        // dragging, highlighting and script pictures
        const n = kind === 'long_script' ? 200 : 500;
        place(script(hat('run') + groups(n), first), first, 20, 20);
        blocks = n * 5 + 1;
    }

    if (kind === 'many_scripts') {
        // 8 sprites x 40 scripts x 16 blocks = 5120 blocks in short stacks:
        // typical of a big student project, no deep nesting
        for (let s = 0; s < 8; s += 1) {
            const sprite = s === 0 ? first : addSprite('Sprite ' + (s + 1));
            for (let i = 0; i < 40; i += 1) {
                place(
                    script(hat('s' + s + ' script ' + i) + groups(3, i), sprite),
                    sprite,
                    20 + (i % 4) * 330,
                    20 + Math.floor(i / 4) * 300
                );
                blocks += 16;
            }
        }
    }

    if (kind === 'big_data') {
        // large values in global variables, plus scripts that exercise the
        // data paths measured in the audit
        const vars = stage.globalVariables();
        const numbers = [];
        const rows = [];
        for (let i = 1; i <= 100000; i += 1) {numbers.push(i); }
        for (let i = 1; i <= 20000; i += 1) {
            rows.push(new List(['key ' + i, i * 2]));
        }
        vars.addVar('numbers', new List(numbers));
        vars.addVar('table', new List(rows));
        vars.addVar('text', 'The quick brown fox jumps. '.repeat(770)); // ~20k
        vars.addVar('emoji text', 'snap 😀 ¡olé! 👍🏽 '.repeat(1250));
        vars.addVar('result', 0);
        vars.addVar('count', 0);

        const letterLoop = name =>
            hat('letters of ' + name) +
            setVar('count', '<l>0</l>') +
            '<block s="doWarp"><script><block s="doFor"><l>i</l><l>1</l>' +
            '<block s="reportStringSize">' + getVar(name) + '</block><script>' +
            '<block s="doIf"><block s="reportVariadicEquals"><list>' +
            '<block s="reportLetter"><block var="i"/>' + getVar(name) +
            '</block><l>o</l></list></block><script>' +
            '<block s="doChangeVar"><l>count</l><l>1</l></block>' +
            '</script></block></script></block></script></block>' +
            '<block s="bubble">' + getVar('count') + '</block>';
        const scripts = [
            letterLoop('text'),
            letterLoop('emoji text'),
            hat('sum') + setVar('result',
                '<block s="reportCombine">' + getVar('numbers') +
                '<block s="reifyReporter"><autolambda>' +
                '<block s="reportVariadicSum"><list><l></l><l></l></list>' +
                '</block></autolambda><list></list></block></block>') +
                '<block s="bubble">' + getVar('result') + '</block>',
            hat('map') + setVar('result',
                '<block s="reportMap"><block s="reifyReporter"><autolambda>' +
                '<block s="reportVariadicProduct"><list><l></l><l>2</l></list>' +
                '</block></autolambda><list></list></block>' +
                getVar('numbers') + '</block>') + say('mapped'),
            hat('keep') + setVar('result',
                '<block s="reportKeep"><block s="reifyPredicate"><autolambda>' +
                '<block s="reportVariadicGreaterThan"><list><l></l>' +
                '<l>50000</l></list></block></autolambda><list></list></block>' +
                getVar('numbers') + '</block>') + say('kept'),
            hat('json') + setVar('result',
                '<block s="reportListAttribute"><l><option>json</option></l>' +
                getVar('table') + '</block>') + say('exported'),
            hat('all but first x 20000') +
                setVar('result', getVar('numbers')) +
                '<block s="doWarp"><script><block s="doRepeat"><l>20000</l>' +
                '<script>' + setVar('result',
                    '<block s="reportCDR">' + getVar('result') + '</block>') +
                '</script></block></script></block>' + say('done'),
            hat('build 100000') +
                setVar('result', '<block s="reportNewList"><list></list></block>') +
                '<block s="doWarp"><script><block s="doFor"><l>i</l><l>1</l>' +
                '<l>100000</l><script><block s="doAddToList"><block var="i"/>' +
                getVar('result') + '</block></script></block></script></block>' +
                say('built')
        ];
        scripts.forEach((xml, i) => {
            const top = script(xml, first);
            place(top, first, 20 + (i % 2) * 520, 20 + Math.floor(i / 2) * 260);
            blocks += top.allChildren().filter(m => m instanceof BlockMorph).length;
        });
    }

    if (kind === 'many_sprites') {
        // 60 sprites, two drawn costumes each, each making clones that move:
        // exercises the corral, wardrobe, clones and stage redraw
        const costume = (hue, shape, name) => {
            const canvas = newCanvas(new Point(80, 80), true),
                ctx = canvas.getContext('2d');
            ctx.fillStyle = 'hsl(' + hue + ', 80%, 50%)';
            ctx.strokeStyle = 'hsl(' + hue + ', 80%, 25%)';
            ctx.lineWidth = 4;
            ctx.beginPath();
            if (shape) {
                ctx.arc(40, 40, 34, 0, 2 * Math.PI);
            } else {
                ctx.rect(8, 8, 64, 64);
            }
            ctx.fill();
            ctx.stroke();
            return new Costume(canvas, name);
        };
        for (let s = 0; s < 60; s += 1) {
            const sprite = s === 0 ? first : addSprite('Sprite ' + (s + 1));
            const hue = s * 6;
            sprite.addCostume(costume(hue, true, 'circle'));
            sprite.addCostume(costume(hue, false, 'square'));
            sprite.wearCostume(sprite.costumes.at(1));
            sprite.setScale(0.4);
            sprite.gotoXY((s % 10) * 44 - 200, Math.floor(s / 10) * 56 - 140);
            place(script(
                '<block s="receiveGo"></block>' +
                '<block s="doRepeat"><l>5</l><script>' +
                '<block s="createClone"><l><option>myself</option></l></block>' +
                '</script></block>', sprite), sprite, 20, 20);
            place(script(
                '<block s="receiveOnClone"></block>' +
                '<block s="setHeading"><block s="reportRandom"><l>1</l>' +
                '<l>360</l></block></block>' +
                '<block s="doForever"><script>' +
                '<block s="forward"><l>3</l></block>' +
                '<block s="bounceOffEdge"></block>' +
                '<block s="doWearNextCostume"></block>' +
                '</script></block>', sprite), sprite, 20, 160);
            blocks += 9;
        }
        ide.corral.refresh();
    }

    ide.selectSprite(first);
    ide.setProjectName('perf ' + kind.replace(/_/g, ' '));
    const xml = ide.serializer.serialize(new Project(ide.scenes, ide.scene));
    return { xml, blocks, sprites: ide.sprites.length() };
}

// ---- driver ---------------------------------------------------------------

async function loadSnap(page, hash = '') {
    await page.goto(BASE + '/snap.html' + hash);
    await page.waitForFunction(() => {
        const ide = typeof world !== 'undefined' && world &&
            world.children.find(m => m instanceof IDE_Morph);
        return ide && ide.currentSprite && ide.palette &&
            ide.palette.contents.children.length > 0;
    }, null, { timeout: 900000 });
}

(async () => {
    const browser = await chromium.launch(
        process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}
    );
    const context = await browser.newContext({ serviceWorkers: 'block' });
    for (const kind of [
        'long_script', 'very_long_script', 'many_scripts', 'big_data',
        'many_sprites'
    ]) {
        const file = 'perf_' + kind + '.xml';
        if (ONLY && !ONLY.split(',').includes(kind)) {continue; }
        if (WRITE) {
            const page = await context.newPage();
            await loadSnap(page);
            const result = await page.evaluate(build, kind);
            fs.writeFileSync(path.join(OUT, file), result.xml);
            await page.close();
        }
        const size = (fs.statSync(path.join(OUT, file)).size / 1024)
            .toFixed(0).padStart(6) + ' KB';
        if (!VERIFY) {
            console.log(file.padEnd(30), size);
            continue;
        }

        // make sure Snap! can open what was just written
        const check = await context.newPage();
        const errors = [];
        check.on('pageerror', err => errors.push(err.message));
        const started = Date.now();
        await loadSnap(check, '#open:tests/fixtures/' + file);
        await check.waitForFunction(
            name => world.children.find(m => m instanceof IDE_Morph)
                .getProjectName() === name,
            'perf ' + kind.replace(/_/g, ' '),
            { timeout: 900000 }
        );
        const reopened = await check.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            let blocks = 0;
            ide.sprites.asArray().forEach(sprite =>
                sprite.scripts.forAllChildren(m => {
                    if (m instanceof BlockMorph) {blocks += 1; }
                })
            );
            return { blocks, sprites: ide.sprites.length() };
        });
        await check.close();
        console.log(
            file.padEnd(30),
            size,
            String(reopened.blocks).padStart(6) + ' blocks',
            String(reopened.sprites).padStart(4) + ' sprites',
            ('opens in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s')
                .padStart(18),
            errors.length ? 'ERRORS: ' + errors.join('; ') : ''
        );
    }
    await browser.close();
})();
