// Manual Chromium probes. See docs/performance-audit.md for setup and scope.
const { chromium } = require('playwright');

async function audit(browser) {
    const origin = 'http://127.0.0.1:8113';
    const page = await browser.newPage({serviceWorkers: 'block'});
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ?
        route.continue() : route.abort());
    await page.goto(origin + '/snap.html');
    await page.waitForFunction(() => window.world?.children.some(m => m instanceof IDE_Morph));
    const cdp = await page.context().newCDPSession(page);
    console.log(browser.version(), await page.evaluate(() => [
        innerWidth, innerHeight, devicePixelRatio
    ]));
    console.table(await page.evaluate(() => {
        const results = [];
        function time(label, run, batch = 1) {
            run();
            const samples = Array.from({length: 11}, () => {
                const start = performance.now();
                for (let i = 0; i < batch; i++) run();
                return (performance.now() - start) / batch;
            }).sort((a, b) => a - b);
            results.push({label, medianMs: +samples[5].toFixed(3),
                maxMs: +samples[10].toFixed(3)});
        }

        function rank(list) {
            let depth = 1;
            list.itemsArray().forEach(item => {
                if (item instanceof List) depth = Math.max(depth, 1 + rank(item));
            });
            return depth;
        }
        for (const n of [5000, 10000, 20000]) {
            const array = new List(Array.from({length: n}, (_, i) => i));
            const linked = array.cons(0, array.cdr());
            time('array rank ' + n, () => array.rank(), 50);
            time('linked rank ' + n, () => linked.rank());
            if (rank(linked) !== 1) throw Error('rank mismatch');
            time('linked scan ' + n, () => rank(linked), 20);
            for (const row of [1, n - 30]) {
                time('linked version ' + n + ' row ' + row,
                    () => linked.version(row, 25, 1, 8), 10);
            }
        }
        const matrix = new List(Array.from({length: 1000},
            () => new List(new Array(1000).fill(2))));
        function visit(list, fn) {
            list.itemsArray().forEach(x => x instanceof List ? visit(x, fn) : fn(x));
        }
        function count() {
            let n = 0;
            visit(matrix, () => n++);
            return n;
        }
        if (count() !== matrix.size()) throw Error('count mismatch');
        time('size', () => matrix.size());
        time('visitor count', count);
        time('ssum', () => matrix.ssum());
        time('ravel', () => matrix.ravel());
        const serializer = new SnapSerializer();
        time('CSV', () => matrix.asCSV());
        time('list XML', () => serializer.serialize(matrix));
        for (const n of [1, 100, 1000, 1001]) {
            const rects = Array.from({length: n}, (_, i) =>
                new Rectangle(i % 40 * 30, Math.floor(i / 40) * 28,
                    i % 40 * 30 + 4, Math.floor(i / 40) * 28 + 4));
            time('condense ' + n, () =>
                world.condenseDamages.call({broken: rects}), 5);
            const target = Object.create(world);
            time('repaint ' + n, () => {
                target.broken = rects;
                target.updateBroken();
            });
        }
        world.fullChanged();
        for (const w of [480, 960]) {
            const canvas = newCanvas(new Point(w, w * 0.75), true);
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = 'orange';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            const sprite = Object.create(SpriteMorph.prototype);
            sprite.bounds = new Rectangle(0, 0, canvas.width, canvas.height);
            for (const effect of ['none', 'negative', 'fisheye']) {
                sprite.graphicsValues = {[effect]: effect === 'none' ? 0 : 50};
                time(effect + ' ' + w, () => sprite.applyGraphicsEffects(canvas), 2);
            }
        }
        const frame = new Uint8ClampedArray(960 * 720 * 4);
        for (let i = 0; i < frame.length; i++) frame[i] = i % 251;
        const motion = new VideoMotion(960, 720);
        time('video addFrame', () => motion.addFrame(frame), 10);
        function direct() {
            motion.frameNumber++;
            const temp = motion.prev;
            motion.prev = motion.curr;
            motion.curr = temp;
            for (let i = 0; i < motion.curr.length; i++) {
                motion.curr[i] = frame[i * 4];
            }
        }
        time('video direct', direct, 10);
        motion.addFrame(frame);
        direct();
        if (motion.curr.some((v, i) => v !== motion.prev[i])) {
            throw Error('video mismatch');
        }
        return results;
    }));

    console.log('alpha after subpixel draw', await page.evaluate(() => {
        const m = new Morph();
        m.isCachingImage = true;
        m.alpha = 0.5;
        const ctx = newCanvas(new Point(10, 10), true).getContext('2d');
        m.drawOn(ctx, new Rectangle(0, 0, 0.5, 1));
        return ctx.globalAlpha;
    }));

    async function heap(label) {
        await cdp.send('HeapProfiler.collectGarbage');
        const {usedSize, backingStorageSize} = await cdp.send('Runtime.getHeapUsage');
        console.log(label, {usedSize, backingStorageSize});
    }
    await heap('baseline');
    await page.evaluate(() => {
        window.auditList = new List(Array.from({length: 1000000}, (_, i) => i));
    });
    await heap('array');
    await page.evaluate(() => { window.auditTail = auditList.cdr(); });
    await heap('array + linked tail');
    await page.evaluate(() => { delete window.auditList; delete window.auditTail; });
    await heap('released');
    for (const n of [0, 100, 500, 500, 500]) {
        console.log(await page.evaluate(async count => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            const clones = Array.from({length: count}, (_, i) => {
                const clone = ide.currentSprite.newClone();
                clone.gotoXY(i * 71 % 420 - 210, i * 43 % 300 - 150);
                return clone;
            });
            const gaps = [];
            let last;
            for (let i = 0; i < 65; i++) {
                const now = await new Promise(requestAnimationFrame);
                if (i >= 5) gaps.push(now - last);
                last = now;
                clones.forEach(c => c.moveBy(new Point(i % 2 ? 2 : -2, 0)));
            }
            gaps.sort((a, b) => a - b);
            return {count, median: gaps[29], p95: gaps[56], over25: gaps.filter(t => t > 25).length};
        }, n));
        await heap('live');
        await page.evaluate(async () => {
            world.children.find(m => m instanceof IDE_Morph).stage.removeAllClones();
            for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        });
        await heap('removed');
    }
}

chromium.launch().then(async browser => {
    try {
        await audit(browser);
    } finally {
        await browser.close();
    }
}).catch(err => {
    console.error(err);
    process.exitCode = 1;
});
