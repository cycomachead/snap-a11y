// Text indexing: "letter (i) of (text)", "length of text" and "split (text)
// by letter" count characters the way a reader does (Unicode extended
// grapheme clusters), not JavaScript's UTF-16 code units or code points, and
// looping over the letters of a long text must not re-scan it on every step.

const { test, expect } = require('@playwright/test');
const { loadSnap } = require('../helpers/snap');

// evaluate "letter (idx) of (text)" / "length of text" the way the blocks do
const letter = (page, idx, text) => page.evaluate(
    ([idx, text]) => new Process().reportBasicLetter(idx, text),
    [idx, text]
);
const letters = (page, text, indices) => page.evaluate(
    ([text, indices]) => {
        const proc = new Process();
        return indices.map(i => proc.reportBasicLetter(i, text));
    },
    [text, indices]
);
const size = (page, text) => page.evaluate(
    text => new Process().reportStringSize(text),
    text
);

test.describe('text indexing', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('plain text is indexed from 1', async ({ page }) => {
        expect(await letters(page, 'hello', [1, 2, 5])).toEqual(['h', 'e', 'o']);
        expect(await size(page, 'hello')).toBe(5);
        expect(await size(page, '')).toBe(0);
    });

    test('out-of-range indices answer the empty text', async ({ page }) => {
        expect(await letters(page, 'abc', [0, 4, -1, 99])).toEqual(['', '', '', '']);
        expect(await letter(page, 1, '')).toBe('');
    });

    test('accented and non-Latin text', async ({ page }) => {
        expect(await letters(page, 'héllo wörld', [2, 8])).toEqual(['é', 'ö']);
        expect(await size(page, 'héllo wörld')).toBe(11);
        expect(await letters(page, '日本語', [1, 3])).toEqual(['日', '語']);
        expect(await size(page, '日本語')).toBe(3);
    });

    test('characters outside the BMP count as one letter each', async ({ page }) => {
        // "😀" and "𝒳" each take two UTF-16 code units
        expect(await letters(page, 'a😀b𝒳c', [1, 2, 3, 4, 5, 6]))
            .toEqual(['a', '😀', 'b', '𝒳', 'c', '']);
        expect(await size(page, 'a😀b𝒳c')).toBe(5);
        expect('a😀b𝒳c'.length).toBe(7); // what JavaScript itself says
    });

    test('"last", "random" and "all" agree with the letter count', async ({ page }) => {
        expect(await letter(page, ['last'], 'ab😀')).toBe('😀');
        expect(await letter(page, ['last'], 'abc')).toBe('c');
        expect(['a', 'b', '😀']).toContain(await letter(page, ['random'], 'ab😀'));
        const all = await page.evaluate(() =>
            new Process().reportBasicLetter(['all'], 'ab😀').itemsArray()
        );
        expect(all).toEqual(['a', 'b', '😀']);
    });

    test('an unpaired surrogate is one letter', async ({ page }) => {
        const result = await page.evaluate(() => {
            const proc = new Process(),
                text = 'x\uD83Dy';
            return [
                proc.reportStringSize(text),
                proc.reportBasicLetter(2, text) === '\uD83D',
                proc.reportBasicLetter(3, text)
            ];
        });
        expect(result).toEqual([3, true, 'y']);
    });

    test('"length of text" is hyperized and handles numbers', async ({ page }) => {
        const result = await page.evaluate(() => {
            const proc = new Process();
            return [
                proc.reportStringSize(12345),
                proc.reportStringSize(new List(['ab', '😀', ''])).itemsArray()
            ];
        });
        expect(result).toEqual([5, [2, 1, 0]]);
    });

    test('alternating between texts answers for the right one', async ({ page }) => {
        const result = await page.evaluate(() => {
            const proc = new Process(),
                a = 'a😀c',
                b = 'x𝒳z!',
                out = [];
            for (let i = 1; i <= 4; i += 1) {
                out.push(proc.reportBasicLetter(i, a));
                out.push(proc.reportBasicLetter(i, b));
            }
            out.push(proc.reportStringSize(a), proc.reportStringSize(b));
            return out;
        });
        expect(result).toEqual(
            ['a', 'x', '😀', '𝒳', 'c', 'z', '', '!', 3, 4]
        );
    });

    test('looping over the letters of a long text is fast', async ({ page }) => {
        // 20,000 letters took over 2 seconds when every step copied the text
        const timings = await page.evaluate(() => {
            const proc = new Process(),
                time = text => {
                    const start = performance.now();
                    let count = 0;
                    for (let i = 1; i <= 20000; i += 1) {
                        count += proc.reportBasicLetter(i, text).length;
                    }
                    for (let i = 1; i <= 20000; i += 1) {
                        count += proc.reportStringSize(text);
                    }
                    return [performance.now() - start, count];
                };
            return {
                plain: time('x'.repeat(20000)),
                emoji: time('😀x'.repeat(10000)),
                joined: time('👨‍👩‍👧‍👦e\u0301'.repeat(10000))
            };
        });
        expect(timings.plain[1]).toBe(20000 + 20000 * 20000);
        expect(timings.emoji[1]).toBe(30000 + 20000 * 20000);
        expect(timings.plain[0]).toBeLessThan(500);
        expect(timings.joined[1]).toBe(130000 + 20000 * 20000);
        expect(timings.emoji[0]).toBeLessThan(500);
        expect(timings.joined[0]).toBeLessThan(500);
    });

    // one row per example: [description, text, expected letters]
    const examples = [
        ['accent typed as a combining mark', 'cafe\u0301', ['c', 'a', 'f', 'e\u0301']],
        ['precomposed accent', 'caf\u00E9', ['c', 'a', 'f', '\u00E9']],
        ['family emoji (4 emoji joined by ZWJ)', 'a👨‍👩‍👧‍👦b', ['a', '👨‍👩‍👧‍👦', 'b']],
        ['skin-tone modifier', '👍🏽!', ['👍🏽', '!']],
        ['flags (pairs of regional indicators)', '🇨🇦🇩🇪', ['🇨🇦', '🇩🇪']],
        ['keycap sequence', '1️⃣2', ['1️⃣', '2']],
        ['emoji with variation selector', '❤️x', ['❤️', 'x']],
        ['Hangul syllable written as three jamo', '\u1112\u1161\u11AB!', ['\u1112\u1161\u11AB', '!']],
        ['several combining marks on one base', 'o\u0302\u0323k', ['o\u0302\u0323', 'k']],
        ['Windows line break (CR + LF)', 'a\r\nb', ['a', '\r\n', 'b']],
        ['lone LF and lone CR stay separate', 'a\n\rb', ['a', '\n', '\r', 'b']],
        ['plain emoji next to each other', '😀😀', ['😀', '😀']]
    ];

    for (const [description, text, expected] of examples) {
        test(`one letter per perceived character: ${description}`, async ({ page }) => {
            const result = await page.evaluate(([text, n]) => {
                const proc = new Process(),
                    byIndex = [];
                for (let i = 1; i <= n; i += 1) {
                    byIndex.push(proc.reportBasicLetter(i, text));
                }
                return {
                    size: proc.reportStringSize(text),
                    byIndex,
                    last: proc.reportBasicLetter(['last'], text),
                    all: proc.reportBasicLetter(['all'], text).itemsArray(),
                    split: proc.reportTextSplit(text, ['letter']).itemsArray(),
                    beyond: proc.reportBasicLetter(n + 1, text)
                };
            }, [text, expected.length]);
            expect(result.size).toBe(expected.length);
            expect(result.byIndex).toEqual(expected);
            expect(result.last).toBe(expected[expected.length - 1]);
            expect(result.all).toEqual(expected);
            expect(result.split).toEqual(expected);
            expect(result.beyond).toBe('');
        });
    }

    test('"unicode of" still answers every code point', async ({ page }) => {
        // the family emoji is one letter, but seven code points
        const result = await page.evaluate(() => {
            const proc = new Process();
            return proc.reportUnicode('👨‍👩‍👧‍👦').itemsArray();
        });
        expect(result).toEqual(
            [0x1F468, 0x200D, 0x1F469, 0x200D, 0x1F467, 0x200D, 0x1F466]
        );
    });

    test('joining the letters gives back the text', async ({ page }) => {
        const text = 'cafe\u0301 👨‍👩‍👧‍👦 🇨🇦\r\n1️⃣ \u1112\u1161\u11AB';
        const joined = await page.evaluate(text =>
            new Process().reportTextSplit(text, ['letter']).itemsArray().join(''),
        text);
        expect(joined).toBe(text);
    });

    test('without Intl.Segmenter, letters fall back to code points', async ({ page }) => {
        const result = await page.evaluate(() => {
            const proc = new Process(),
                saved = Process.prototype.graphemeSegmenter;
            Process.prototype.graphemeSegmenter = null;
            try {
                return [
                    proc.reportStringSize('e\u0301😀'),
                    proc.reportBasicLetter(3, 'e\u0301😀')
                ];
            } finally {
                Process.prototype.graphemeSegmenter = saved;
            }
        });
        expect(result).toEqual([3, '😀']);
    });
});
