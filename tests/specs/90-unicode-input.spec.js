// Unicode in text input fields: every text field (StringMorph / TextMorph
// edited through the CursorMorph and the hidden textarea) has to treat a
// user-perceived character ("grapheme cluster") as ONE character, no matter
// how many UTF-16 code units it is made of - surrogate pairs (most emoji),
// letters with combining marks, flags, skin tone modifiers and emoji joined
// by a zero width joiner (ZWJ).
//
// Contract: cursor slots stay UTF-16 indices (they mirror the textarea's
// selection), but a cursor / selection mark / line break is never placed
// *inside* a grapheme, and counting (e.g. password masking) is per grapheme.

const { test, expect } = require('@playwright/test');
const { loadSnap } = require('../helpers/snap');

const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'; // ZWJ sequence, 8 units
const THUMB = '\u{1F44D}\u{1F3FD}'; // emoji + skin tone, 4 units
const FLAG = '\u{1F1E9}\u{1F1EA}'; // regional indicator pair, 4 units
const E_ACUTE = 'e\u0301'; // letter + combining mark, 2 units
const SMILE = '\u{1F600}'; // surrogate pair, 2 units
const SAMPLE = 'a' + FAMILY + E_ACUTE + FLAG + THUMB + SMILE + 'z';
const SAMPLE_CHARS = ['a', FAMILY, E_ACUTE, FLAG, THUMB, SMILE, 'z'];
const SAMPLE_SLOTS = [0, 1, 9, 11, 15, 19, 21, 22];

// open a prompt dialog whose input field is being edited
async function openPrompt(page, text = '') {
    await page.evaluate(txt => {
        window.__answer = null;
        world.lastInputWasKeyboard = true;
        new DialogBoxMorph(null, v => { window.__answer = v; })
            .prompt('Unicode', txt, world);
    }, text);
    await expect(page.getByRole('dialog', { name: 'Unicode' })).toBeVisible();
    await page.waitForFunction(() => world.cursor);
}

// the state of the text currently being edited
function editState(page) {
    return page.evaluate(() => ({
        text: world.cursor.target.text,
        slot: world.cursor.slot,
        selection: world.cursor.target.selection(),
        value: world.keyboardHandler.value
    }));
}

test.describe('unicode: grapheme helpers', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('graphemes() splits text into user-perceived characters', async ({ page }) => {
        const result = await page.evaluate(txt => ({
            chars: graphemes(txt),
            slots: graphemeInfo(txt).slots,
            count: graphemeCount(txt),
            fallback: fallbackGraphemes(txt),
            ascii: graphemes('abc'),
            empty: graphemes('')
        }), SAMPLE);
        expect(result.chars).toEqual(SAMPLE_CHARS);
        expect(result.slots).toEqual(SAMPLE_SLOTS);
        expect(result.count).toBe(7);
        // browsers without Intl.Segmenter get the same answer
        expect(result.fallback).toEqual(SAMPLE_CHARS);
        expect(result.ascii).toEqual(['a', 'b', 'c']);
        expect(result.empty).toEqual([]);
    });

    test('graphemeSlot() snaps an index to the start of its character', async ({ page }) => {
        const snapped = await page.evaluate(txt => {
            const result = [];
            for (let i = -1; i <= txt.length + 1; i += 1) {
                result.push(graphemeSlot(txt, i));
            }
            return result;
        }, SAMPLE);
        expect(snapped).toEqual([
            0, // -1
            0, // a
            1, 1, 1, 1, 1, 1, 1, 1, // family
            9, 9, // e + acute
            11, 11, 11, 11, // flag
            15, 15, 15, 15, // thumb + skin tone
            19, 19, // smile
            21, // z
            22, 22 // end, beyond
        ]);
    });
});

test.describe('unicode: StringMorph (single line fields)', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('mouse positions only map to slots between characters', async ({ page }) => {
        const result = await page.evaluate(txt => {
            const str = new StringMorph(txt, 24);
            const slots = new Set();
            for (let x = str.left() - 5; x < str.right() + 5; x += 0.5) {
                slots.add(str.slotAt(new Point(x, str.center().y)));
            }
            return {
                slots: Array.from(slots),
                xs: graphemeInfo(txt).slots.map(s => str.slotPosition(s).x),
                // a slot inside a character is drawn in front of it
                inside: str.slotPosition(5).x === str.slotPosition(1).x,
                right: str.right(),
                left: str.left()
            };
        }, SAMPLE);
        expect(result.slots).toEqual(SAMPLE_SLOTS);
        expect(result.inside).toBe(true);
        expect(result.xs[0]).toBe(result.left);
        for (let i = 1; i < result.xs.length; i += 1) {
            expect(result.xs[i]).toBeGreaterThan(result.xs[i - 1]);
        }
        expect(result.xs[result.xs.length - 1]).toBeCloseTo(result.right, 0);
    });

    test('passwords are masked with one letter per character', async ({ page }) => {
        const result = await page.evaluate(txt => {
            const pw = new StringMorph(txt, 24),
                plain = new StringMorph('*******', 24),
                slots = new Set();
            pw.isPassword = true;
            pw.fixLayout();
            for (let x = pw.left() - 5; x < pw.right() + 5; x += 0.5) {
                slots.add(pw.slotAt(new Point(x, pw.center().y)));
            }
            return {
                display: pw.displayText(),
                width: pw.width(),
                plainWidth: plain.width(),
                slots: Array.from(slots),
                end: pw.slotPosition(txt.length).x - pw.left()
            };
        }, SAMPLE);
        expect(result.display).toBe('*******');
        expect(result.width).toBe(result.plainWidth);
        expect(result.slots).toEqual(SAMPLE_SLOTS);
        expect(result.end).toBeCloseTo(result.plainWidth, 0);
    });

    test('word navigation steps over whole characters', async ({ page }) => {
        const text = 'caf' + E_ACUTE + ' ' + FAMILY + THUMB + ' bar';
        const result = await page.evaluate(txt => {
            const str = new StringMorph(txt, 24);
            return {
                next: str.nextWordFrom(0),
                nextFromEmoji: str.nextWordFrom(6),
                prev: str.previousWordFrom(txt.length),
                prevFromEmoji: str.previousWordFrom(18),
                prevSlot: str.previousSlot(18),
                prevSlotInside: str.previousSlot(10),
                nextSlot: str.nextSlot(6),
                nextSlotInside: str.nextSlot(8),
                char: str.characterAt(6),
                charInside: str.characterAt(16)
            };
        }, text);
        // "café" is 5 units, the space is slot 5, family 6-14, thumb 14-18
        expect(result.next).toBe(5); // behind the combining accent
        expect(result.nextFromEmoji).toBe(text.length);
        expect(result.prev).toBe(19);
        expect(result.prevFromEmoji).toBe(0);
        expect(result.prevSlot).toBe(14);
        expect(result.prevSlotInside).toBe(6);
        expect(result.nextSlot).toBe(14);
        expect(result.nextSlotInside).toBe(14);
        expect(result.char).toBe(FAMILY);
        expect(result.charInside).toBe(THUMB);
    });
});

test.describe('unicode: TextMorph (multi line fields)', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('long words wrap between characters, never inside of one', async ({ page }) => {
        const word = (FAMILY + THUMB + FLAG + E_ACUTE).repeat(6);
        const result = await page.evaluate(txt => {
            const morph = new TextMorph(txt, 24);
            morph.maxWidth = 100;
            morph.fixLayout();
            const valid = new Set(graphemeInfo(txt).slots),
                slots = new Set(),
                vertical = [];
            for (let y = morph.top() + 2; y < morph.bottom(); y += 6) {
                for (let x = morph.left() - 5; x < morph.right() + 5; x += 1) {
                    slots.add(morph.slotAt(new Point(x, y)));
                }
            }
            graphemeInfo(txt).slots.forEach(slot => {
                vertical.push(morph.upFrom(slot), morph.downFrom(slot));
            });
            return {
                lines: morph.lines,
                lineSlots: morph.lineSlots,
                badLineSlots: morph.lineSlots.filter(s =>
                    s <= txt.length && !valid.has(s)),
                badSlots: Array.from(slots).filter(s => !valid.has(s)),
                badVertical: vertical.filter(s => !valid.has(s)),
                slotCount: slots.size
            };
        }, word);
        expect(result.lines.length).toBeGreaterThan(2);
        expect(result.lines.join('').trim()).toBe(word);
        result.lines.forEach(line => {
            // no line starts or ends with half of a surrogate pair,
            // a lone joiner, modifier or combining mark
            expect(line).not.toMatch(/^[\uDC00-\uDFFF\u200D\u0301]/);
            expect(line).not.toMatch(/[\uD800-\uDBFF\u200D]\s?$/);
            expect(line).not.toMatch(/^\uD83C[\uDFFB-\uDFFF]/);
        });
        expect(result.badLineSlots).toEqual([]);
        expect(result.badSlots).toEqual([]);
        expect(result.badVertical).toEqual([]);
        expect(result.slotCount).toBeGreaterThan(10);
    });
});

test.describe('unicode: editing an input field', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('typed emoji are inserted whole and accepted unchanged', async ({ page }) => {
        await openPrompt(page);
        await page.keyboard.insertText('a');
        await page.keyboard.insertText(FAMILY);
        await page.keyboard.insertText(THUMB);
        await page.keyboard.insertText(E_ACUTE);
        const text = 'a' + FAMILY + THUMB + E_ACUTE;
        expect(await editState(page)).toEqual({
            text, slot: text.length, selection: '', value: text
        });
        await page.keyboard.press('Enter');
        expect(await page.evaluate(() => window.__answer)).toBe(text);
    });

    test('arrow keys move the cursor over whole characters', async ({ page }) => {
        await openPrompt(page, SAMPLE);
        await page.keyboard.press('End');
        const slots = [(await editState(page)).slot];
        for (let i = 0; i < SAMPLE_CHARS.length; i += 1) {
            await page.keyboard.press('ArrowLeft');
            slots.push((await editState(page)).slot);
        }
        expect(slots).toEqual(SAMPLE_SLOTS.slice().reverse());
        for (let i = 0; i < 2; i += 1) {
            await page.keyboard.press('ArrowRight');
        }
        expect((await editState(page)).slot).toBe(9); // behind the family
    });

    test('Backspace and Delete remove whole emoji', async ({ page }) => {
        const text = 'a' + FAMILY + FLAG + THUMB + SMILE + 'z';
        await openPrompt(page, text);
        await page.keyboard.press('End');
        await page.keyboard.press('ArrowLeft'); // in front of z
        await page.keyboard.press('Backspace'); // smile
        let state = await editState(page);
        expect(state.text).toBe('a' + FAMILY + FLAG + THUMB + 'z');
        expect(state.slot).toBe(17);
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowRight'); // behind a
        await page.keyboard.press('Delete'); // family
        state = await editState(page);
        expect(state.text).toBe('a' + FLAG + THUMB + 'z');
        expect(state.slot).toBe(1);
        await page.keyboard.press('Delete'); // flag
        state = await editState(page);
        expect(state.text).toBe('a' + THUMB + 'z');
        expect(state.value).toBe(state.text);
    });

    test('shift + arrow selects whole characters and typing replaces them', async ({ page }) => {
        await openPrompt(page, 'a' + FAMILY + THUMB + 'z');
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Shift+ArrowRight');
        let state = await editState(page);
        expect(state.selection).toBe(FAMILY);
        await page.keyboard.press('Shift+ArrowRight');
        state = await editState(page);
        expect(state.selection).toBe(FAMILY + THUMB);
        expect(state.slot).toBe(13);
        await page.keyboard.insertText(FLAG);
        state = await editState(page);
        expect(state.text).toBe('a' + FLAG + 'z');
        expect(state.slot).toBe(5);
        expect(state.selection).toBe('');
    });

    test('clicking places the cursor between characters', async ({ page }) => {
        await openPrompt(page, SAMPLE);
        const points = await page.evaluate(() => {
            const target = world.cursor.target,
                slots = graphemeInfo(target.text).slots,
                result = [];
            // a little to the left of where each character ends, then a
            // little to the right of where each one starts (in this order
            // so no click hits the cursor morph left by the previous one)
            [0.7, 0.3].forEach(fraction => {
                for (let i = 0; i < slots.length - 1; i += 1) {
                    const from = target.slotPosition(slots[i]).x,
                        to = target.slotPosition(slots[i + 1]).x;
                    result.push({
                        x: from + (to - from) * fraction,
                        y: target.center().y,
                        slot: slots[fraction > 0.5 ? i + 1 : i]
                    });
                }
            });
            return result;
        });
        for (const point of points) {
            await page.mouse.click(point.x, point.y);
            const state = await page.evaluate(() => ({
                slot: world.cursor.slot,
                caret: world.keyboardHandler.selectionStart
            }));
            expect(state.slot).toBe(point.slot);
            expect(state.caret).toBe(point.slot); // textarea in sync
        }
    });

    test('double-clicking an emoji never selects half of it', async ({ page }) => {
        const text = 'hi ' + FAMILY + THUMB + ' you';
        await openPrompt(page, text);
        const point = await page.evaluate(() => {
            const target = world.cursor.target;
            return {
                x: (target.slotPosition(3).x + target.slotPosition(11).x) / 2,
                y: target.center().y
            };
        });
        await page.mouse.dblclick(point.x, point.y);
        const state = await page.evaluate(() => {
            const target = world.cursor.target,
                kbd = world.keyboardHandler;
            return {
                selection: target.selection(),
                native: kbd.value.slice(kbd.selectionStart, kbd.selectionEnd)
            };
        });
        expect(state.selection).toBe(' ' + FAMILY + THUMB + ' ');
        expect(state.native).toBe(state.selection);
        // typing replaces exactly the selection
        await page.keyboard.insertText('-');
        expect((await editState(page)).text).toBe('hi-you');
    });

    test('a selection is rendered without errors', async ({ page }) => {
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        await openPrompt(page, SAMPLE);
        await page.keyboard.press('ControlOrMeta+a');
        expect((await editState(page)).selection).toBe(SAMPLE);
        await page.evaluate(() => {
            world.cursor.target.rerender();
            world.updateBroken();
        });
        expect(errors).toEqual([]);
    });
});
