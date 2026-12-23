// Text indexing: "letter (i) of (text)" and "length of text" count Unicode
// characters (code points), not JavaScript's UTF-16 code units, and looping
// over the letters of a long text must not copy the text on every step.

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
                emoji: time('😀x'.repeat(10000))
            };
        });
        expect(timings.plain[1]).toBe(20000 + 20000 * 20000);
        expect(timings.emoji[1]).toBe(30000 + 20000 * 20000);
        expect(timings.plain[0]).toBeLessThan(500);
        expect(timings.emoji[0]).toBeLessThan(500);
    });
});
