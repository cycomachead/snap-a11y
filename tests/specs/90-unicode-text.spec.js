// Unicode text editing.
//
// Text fields must treat a user-perceived character ("grapheme cluster")
// as one unit: astral characters (surrogate pairs), emoji with skin tone
// modifiers, flags, keycaps, tag sequences and emoji joined with a zero
// width joiner (ZWJ) must never be split by the cursor, a selection, a
// Backspace / Delete, a password mask or a line wrap.

const { test, expect } = require('@playwright/test');
const { loadSnap } = require('../helpers/snap');

const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
const THUMB = '\u{1F44D}\u{1F3FD}'; // thumbs up, medium skin tone
const FLAG = '\u{1F1E9}\u{1F1EA}'; // regional indicators D E
const KEYCAP = '1\uFE0F\u20E3';
const CODER = '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}'; // woman technologist

// start editing a fresh, editable StringMorph / TextMorph in the world
async function editMorph(page, kind, text, extra = {}) {
    await page.evaluate(({ kind, text, extra }) => {
        const morph = kind === 'text'
            ? new TextMorph(text, 16, null, null, null, null, extra.width)
            : new StringMorph(text, 16);
        morph.isEditable = true;
        morph.isPassword = !!extra.isPassword;
        morph.enableSelecting();
        morph.setPosition(new Point(100, 100));
        morph.fixLayout();
        world.add(morph);
        window.unicodeTestMorph = morph;
        morph.edit();
    }, { kind, text, extra });
}

function state(page) {
    return page.evaluate(() => {
        const morph = window.unicodeTestMorph,
            ta = world.keyboardHandler;
        return {
            text: morph.text,
            slot: world.cursor ? world.cursor.slot : null,
            value: ta.value,
            selectionStart: ta.selectionStart,
            selectionEnd: ta.selectionEnd
        };
    });
}

test.describe('unicode: grapheme helpers', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    for (const mode of ['Intl.Segmenter', 'fallback']) {
        test(`segments emoji sequences as single characters (${mode})`, async ({ page }) => {
            const result = await page.evaluate(({ text, mode }) => {
                const saved = graphemeSegmenter;
                if (mode === 'fallback') {
                    graphemeSegmenter = null;
                    graphemeCache.clear();
                }
                try {
                    return {
                        letters: graphemesOf(text),
                        count: graphemeCount(text),
                        boundaries: graphemeBoundaries(text).slice()
                    };
                } finally {
                    graphemeSegmenter = saved;
                    graphemeCache.clear();
                }
            }, { text: 'a' + FAMILY + THUMB + FLAG + KEYCAP + CODER + 'e\u0301z', mode });
            expect(result.letters).toEqual(
                ['a', FAMILY, THUMB, FLAG, KEYCAP, CODER, 'e\u0301', 'z']
            );
            expect(result.count).toBe(8);
            expect(result.boundaries[0]).toBe(0);
        });
    }

    test('slot helpers never answer an index inside a cluster', async ({ page }) => {
        const r = await page.evaluate(text => ({
            snapped: [2, 5, 11].map(i => graphemeSlotAt(text, i)),
            prev: previousGraphemeSlot(text, text.length - 1),
            next: nextGraphemeSlot(text, 1),
            at: graphemeAt(text, 4),
            end: graphemeAt(text, text.length)
        }), 'a' + FAMILY + 'b');
        expect(r.snapped).toEqual([1, 1, 1]);
        expect(r.prev).toBe(1);
        expect(r.next).toBe(1 + FAMILY.length);
        expect(r.at).toBe(FAMILY);
        expect(r.end).toBe('');
    });
});

test.describe('unicode: editing text fields', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('typing emoji inserts them intact', async ({ page }) => {
        await editMorph(page, 'string', '');
        await page.keyboard.insertText('hi ' + FAMILY + THUMB);
        const s = await state(page);
        expect(s.text).toBe('hi ' + FAMILY + THUMB);
        expect(s.slot).toBe(s.text.length);
    });

    for (const emoji of [FAMILY, THUMB, FLAG, KEYCAP, CODER]) {
        test(`Backspace and Delete remove ${emoji} as a whole`, async ({ page }) => {
            await editMorph(page, 'string', 'a' + emoji + 'b' + emoji);
            await page.keyboard.press('Backspace');
            let s = await state(page);
            expect(s.text).toBe('a' + emoji + 'b');
            expect(s.slot).toBe(s.text.length);

            await page.keyboard.press('Home');
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('Delete');
            s = await state(page);
            expect(s.text).toBe('ab');
            expect(s.slot).toBe(1);
        });
    }

    test('Backspace / Delete select the whole cluster before the browser deletes', async ({ page }) => {
        // some browsers delete emoji sequences one code point at a time;
        // the cursor extends the selection over the cluster on keydown so
        // the browser's default action removes all of it. A synthetic
        // event has no default action, so we can observe the selection
        await editMorph(page, 'string', 'a' + CODER + 'e\u0301');
        const r = await page.evaluate(() => {
            const ta = world.keyboardHandler,
                key = name => ta.dispatchEvent(new KeyboardEvent(
                    'keydown',
                    { key: name, bubbles: true, cancelable: true }
                )),
                result = {};
            ta.setSelectionRange(1, 1);
            key('Delete');
            result.del = [ta.selectionStart, ta.selectionEnd];
            ta.setSelectionRange(ta.selectionEnd, ta.selectionEnd);
            key('Backspace');
            result.back = [ta.selectionStart, ta.selectionEnd];
            // a letter with a combining accent is left to the browser
            ta.setSelectionRange(ta.value.length, ta.value.length);
            key('Backspace');
            result.accent = [ta.selectionStart, ta.selectionEnd];
            return result;
        });
        expect(r.del).toEqual([1, 1 + CODER.length]);
        expect(r.back).toEqual([1, 1 + CODER.length]);
        const len = 1 + CODER.length + 2;
        expect(r.accent).toEqual([len, len]);
    });

    test('arrow keys step over a whole emoji', async ({ page }) => {
        await editMorph(page, 'string', 'a' + FAMILY + 'b');
        await page.keyboard.press('ArrowLeft'); // before b
        await page.keyboard.press('ArrowLeft'); // before the family
        let s = await state(page);
        expect(s.slot).toBe(1);
        expect(s.selectionStart).toBe(1);
        await page.keyboard.press('ArrowRight');
        s = await state(page);
        expect(s.slot).toBe(1 + FAMILY.length);
        await page.keyboard.insertText('x');
        s = await state(page);
        expect(s.text).toBe('a' + FAMILY + 'xb');
    });

    test('the cursor is never placed inside a cluster', async ({ page }) => {
        await editMorph(page, 'string', 'a' + FAMILY + 'b');
        const slots = await page.evaluate(() => {
            const morph = window.unicodeTestMorph,
                result = [];
            for (let i = 0; i <= morph.text.length; i += 1) {
                world.cursor.gotoSlot(i);
                result.push(world.cursor.slot);
            }
            for (let x = morph.left() - 5; x < morph.right() + 5; x += 1) {
                result.push(morph.slotAt(new Point(x, morph.center().y)));
            }
            return result;
        });
        const valid = [0, 1, 1 + FAMILY.length, 2 + FAMILY.length];
        slots.forEach(slot => expect(valid).toContain(slot));
        // clicking right of the emoji's middle lands after it
        expect(slots).toContain(1 + FAMILY.length);
    });

    test('selecting with the keyboard covers whole emoji', async ({ page }) => {
        await editMorph(page, 'string', FAMILY + THUMB + 'z');
        await page.keyboard.press('Home');
        await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('Shift+ArrowRight');
        const selection = await page.evaluate(
            () => window.unicodeTestMorph.selection()
        );
        expect(selection).toBe(FAMILY + THUMB);
        await page.keyboard.insertText('ok');
        expect((await state(page)).text).toBe('okz');
    });

    test('double-click selects a word next to an emoji', async ({ page }) => {
        await editMorph(page, 'string', THUMB + 'hello' + FAMILY);
        const selection = await page.evaluate(slot => {
            const morph = window.unicodeTestMorph,
                pos = morph.slotPosition(slot)
                    .add(new Point(1, morph.height() / 2));
            morph.mouseDoubleClick(pos);
            return morph.selection();
        }, THUMB.length + 2); // somewhere inside "hello"
        expect(selection).toBe('hello');
    });

    test('password fields mask one character per emoji', async ({ page }) => {
        await editMorph(page, 'string', 'a' + FAMILY + FLAG, { isPassword: true });
        const r = await page.evaluate(() => {
            const morph = window.unicodeTestMorph;
            return {
                shown: morph.displayText(),
                end: morph.slotAt(new Point(morph.right() + 10, morph.top())),
                widthPerStar: morph.slotPosition(morph.text.length).x -
                    morph.slotPosition(0).x
            };
        });
        expect(r.shown).toBe('***');
        expect(r.end).toBe(1 + FAMILY.length + FLAG.length);
        await page.keyboard.press('Backspace');
        expect((await state(page)).text).toBe('a' + FAMILY);
    });

    test('numeric fields drop emoji without leaving fragments', async ({ page }) => {
        await page.evaluate(() => {
            const morph = new StringMorph('', 16, null, null, null, true);
            morph.isEditable = true;
            morph.enableSelecting();
            morph.setPosition(new Point(100, 100));
            world.add(morph);
            window.unicodeTestMorph = morph;
            morph.edit();
        });
        await page.keyboard.insertText('4' + THUMB + '2');
        const s = await state(page);
        expect(s.text).toBe('42');
    });
});

test.describe('unicode: multi-line text', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('word wrapping never splits an emoji and keeps slots aligned', async ({ page }) => {
        const text = FAMILY.repeat(12) + ' tail ' + THUMB.repeat(3);
        await editMorph(page, 'text', text, { width: 60 });
        const r = await page.evaluate(() => {
            const morph = window.unicodeTestMorph;
            return {
                lines: morph.lines,
                lineSlots: morph.lineSlots,
                text: morph.text,
                boundaries: graphemeBoundaries(morph.text).slice()
            };
        });
        expect(r.lines.length).toBeGreaterThan(2);
        r.lines.forEach((line, i) => {
            // every line starts on a grapheme boundary ...
            expect(r.boundaries).toContain(r.lineSlots[i]);
            // ... and matches the text at its slot (separators aside)
            const trimmed = line.replace(/ $/, '');
            expect(r.text.slice(r.lineSlots[i], r.lineSlots[i] + trimmed.length))
                .toBe(trimmed);
        });
    });

    test('up / down keep the cursor on cluster boundaries', async ({ page }) => {
        const text = 'ab' + FAMILY + 'cd\n' + THUMB + THUMB + 'x\nzz';
        await editMorph(page, 'text', text);
        const r = await page.evaluate(() => {
            const morph = window.unicodeTestMorph;
            return {
                upFromSecondThumb: morph.upFrom(morph.text.indexOf('x') - 4),
                downFromFamilyEnd: morph.downFrom(morph.text.indexOf('c')),
                downFromLast: morph.downFrom(morph.text.indexOf('x')),
                boundaries: graphemeBoundaries(morph.text).slice(),
                text: morph.text
            };
        });
        // column 1 of line 2 (after the first thumb) -> column 1 of line 1
        expect(r.upFromSecondThumb).toBe(1);
        // column 3 of line 1 -> column 3 of line 2 (after "x")
        expect(r.downFromFamilyEnd).toBe(r.text.indexOf('x') + 1);
        // column 2 of line 2 -> clamped to the end of "zz"
        expect(r.downFromLast).toBe(r.text.length);
        [r.upFromSecondThumb, r.downFromFamilyEnd, r.downFromLast]
            .forEach(slot => expect(r.boundaries).toContain(slot));
    });

    test('Backspace removes a ZWJ emoji in a multi-line field', async ({ page }) => {
        await editMorph(page, 'text', 'line one\n' + CODER + FAMILY);
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Backspace');
        expect((await state(page)).text).toBe('line one\n');
    });
});

test.describe('unicode: block input slots', () => {
    test.beforeEach(async ({ page }) => {
        await loadSnap(page);
    });

    test('emoji can be typed into and deleted from an input slot', async ({ page }) => {
        await page.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph),
                block = SpriteMorph.prototype.blockForSelector('bubble'),
                slot = block.inputs()[0];
            ide.currentSprite.scripts.add(block);
            block.setPosition(ide.currentSprite.scripts.topLeft().add(20));
            window.unicodeTestSlot = slot;
            slot.contents().edit();
        });
        // editing an input slot selects its contents on the next step
        await page.waitForFunction(() => !window.unicodeTestSlot.onNextStep);
        await page.keyboard.insertText('Hi ' + FAMILY + THUMB);
        await page.keyboard.press('Backspace');
        const value = await page.evaluate(() => {
            world.stopEditing();
            return window.unicodeTestSlot.evaluate();
        });
        expect(value).toBe('Hi ' + FAMILY);
    });
});
