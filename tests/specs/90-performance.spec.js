// Memory / performance regression guards (see docs/PERFORMANCE-AUDIT.md).
//
// These assert *counts* (retained objects, damage rectangles, DOM nodes,
// DOM mutations) wherever possible rather than timings, so they don't flake
// on slow machines. The few timing checks use limits an order of magnitude
// above the fixed code and well below the old, quadratic behavior.

const { test, expect } = require('@playwright/test');
const { loadSnap, snapEval } = require('../helpers/snap');

// build `count` scripts of `length` command blocks, each with a nested
// reporter, in the current sprite's scripting area and tag them for AT
function buildScripts(page, count, length) {
    return snapEval(page, (ide, [count, length]) => {
        const sprite = ide.currentSprite,
            scripts = sprite.scripts;
        for (let k = 0; k < count; k += 1) {
            const top = sprite.blockForSelector('receiveGo');
            let cur = top;
            for (let i = 0; i < length; i += 1) {
                const b = sprite.blockForSelector(i % 2 ? 'forward' : 'turn');
                b.replaceInput(
                    b.inputs()[0],
                    sprite.blockForSelector('reportVariadicSum')
                );
                cur.nextBlock(b);
                cur = b;
            }
            top.setPosition(scripts.topLeft().add(
                new Point(20 + (k % 4) * 260, 20 + Math.floor(k / 4) * 400)
            ));
            scripts.add(top);
        }
        scripts.adjustBounds();
        ide.fixLayout();
        world.doOneCycle();
        return scripts.allChildren().filter(m => m instanceof BlockMorph).length;
    }, [count, length]);
}

test.describe('performance & memory', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('replacing a project releases the previous one', async ({ page }) => {
        const result = await snapEval(page, async ide => {
            const xml = await (await fetch(
                'tests/fixtures/CS10_SP22_Final_Main.xml'
            )).text();
            ide.rawOpenCloudDataString(xml);
            const loaded = ide.stage.globalBlocks.length;
            ide.newProject();
            const ser = ide.serializer;
            return {
                loaded,
                serializerOnCurrentScene: ser.scene === ide.scene,
                retainedGlobalBlocks: ser.scene.stage.globalBlocks.length,
                retainedMedia: Object.keys(ser.mediaDict).length,
                retainedObjects: Object.keys(ser.objects).length
            };
        });
        expect(result.loaded).toBeGreaterThan(50);
        expect(result.serializerOnCurrentScene).toBe(true);
        expect(result.retainedGlobalBlocks).toBe(0);
        expect(result.retainedMedia).toBe(0);
        expect(result.retainedObjects).toBe(0);
    });

    test('moving a script reports its damage once, not per morph', async ({ page }) => {
        await buildScripts(page, 1, 10);
        const result = await snapEval(page, ide => {
            const script = ide.currentSprite.scripts.children.find(
                m => m instanceof BlockMorph
            );
            world.doOneCycle();
            world.broken = [];
            script.moveBy(new Point(13, 7));
            return {
                morphs: script.allChildren().length,
                damages: world.broken.length
            };
        });
        expect(result.morphs).toBeGreaterThan(50);
        // before & after for the whole subtree, plus changed() for the top
        expect(result.damages).toBeLessThanOrEqual(4);
    });

    test('scrolling the scripting area leaves unchanged parallel DOM nodes alone', async ({ page }) => {
        const blocks = await buildScripts(page, 8, 10);
        const result = await snapEval(page, ide => {
            const frame = ide.currentSprite.scripts.parent,
                root = world.a11yRoot;
            let mutations = 0;
            const observer = new MutationObserver(list => {
                mutations += list.length;
            });
            observer.observe(root, {attributes: true, subtree: true});
            for (let i = 0; i < 5; i += 1) {
                frame.scrollY(-10);
                frame.adjustScrollBars();
                world.doOneCycle();
            }
            mutations += observer.takeRecords().length;
            observer.disconnect();
            return {
                tagged: root.querySelectorAll('*').length,
                mutations
            };
        });
        expect(blocks).toBeGreaterThan(100);
        expect(result.tagged).toBeGreaterThan(200);
        // nested nodes are positioned relative to the scripting area's node,
        // so scrolling should only touch that one (and aria-hidden toggles of
        // items scrolled in / out of view) - not restyle every node, twice
        expect(result.mutations).toBeLessThan(result.tagged / 2);
    });

    test('dropping a reporter into a slot leaves no stale parallel DOM nodes', async ({ page }) => {
        const orphans = await snapEval(page, ide => {
            const sprite = ide.currentSprite,
                scripts = sprite.scripts,
                blocks = [];
            for (let k = 0; k < 10; k += 1) {
                const b = sprite.blockForSelector('forward');
                b.setPosition(scripts.topLeft().add(new Point(30, 30 + k * 30)));
                scripts.add(b);
                blocks.push(b);
            }
            ide.fixLayout();
            blocks.forEach(b => {
                b.replaceInput(
                    b.inputs()[0],
                    sprite.blockForSelector('reportVariadicSum')
                );
                ide.fixLayout();
            });
            world.doOneCycle();
            // a node is stale if its morph is no longer part of the tree
            return [...world.a11yRoot.querySelectorAll('*')].filter(el => {
                let m = el.morph;
                while (m && m.parent) {
                    if (!m.parent.children.includes(m)) {return true; }
                    m = m.parent;
                }
                return false;
            }).length;
        });
        expect(orphans).toBe(0);
    });

    test('iterating over the letters of a long text is linear', async ({ page }) => {
        const result = await snapEval(page, () => {
            const proc = new Process(),
                text = 'abcdefghij'.repeat(5000), // 50k characters
                start = performance.now();
            let count = 0;
            for (let i = 1; i <= 50000; i += 1) {
                if (proc.reportBasicLetter(i, text) === 'a') {count += 1; }
            }
            return {
                ms: performance.now() - start,
                count,
                length: proc.reportStringSize(text),
                emoji: [1, 2, 3, 4].map(i => proc.reportBasicLetter(i, 'a😀b')),
                emojiLength: proc.reportStringSize('a😀b')
            };
        });
        expect(result.count).toBe(5000);
        expect(result.length).toBe(50000);
        expect(result.emoji).toEqual(['a', '😀', 'b', '']);
        expect(result.emojiLength).toBe(3);
        expect(result.ms).toBeLessThan(2000); // was ~14 s (quadratic)
    });

    test('exporting a big dictionary as JSON is linear', async ({ page }) => {
        const ms = await snapEval(page, () => {
            const dict = new List(Array.from(
                {length: 30000},
                (_, i) => new List(['key' + i, i])
            ));
            const start = performance.now();
            const json = dict.asJSON();
            if (JSON.parse(json).key29999 !== 29999) {return -1; }
            return performance.now() - start;
        });
        expect(ms).toBeGreaterThanOrEqual(0);
        expect(ms).toBeLessThan(1000); // was ~3 s (quadratic)
    });
});
