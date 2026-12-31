// Playing a project with the keyboard and a screen reader
// (src/stage-accessibility.js; contract in docs/ACCESSIBILITY.md §2.1,
// design notes in docs/A11Y-PLAYING-PROJECTS.md §5 and §6).
//
// The fixture, tests/fixtures/Stage_Play_Demo.xml, is a small project made
// for these tests:
//   - left / right arrow move Alonzo and count "steps"
//   - the green flag script polls "key h pressed?" into "holding h"
//   - Alonzo has a "when I am clicked" script (score + 1),
//     Bell a "when I am pressed" script (score + 10),
//     Rock has no scripts, Ghost is hidden (G shows it, X hides it)
//   - C clones Bell, K deletes the clones
//   - A asks "What is your name?"

const { test, expect } = require('@playwright/test');
const { openProject, snapEval } = require('../helpers/snap');

const QUESTION = 'What is your name?';

/** What the project itself would report: variables, position, held keys. */
function playState(page) {
    return snapEval(page, ide => {
        const stage = ide.stage,
            value = name => stage.globalVariables().getVar(name),
            alonzo = ide.sprites.asArray().find(s => s.name === 'Alonzo');
        return {
            score: +value('score'),
            steps: +value('steps'),
            holding: value('holding h'),
            x: alonzo.xPosition(),
            keysPressed: Object.keys(stage.keysPressed),
            answer: stage.lastAnswer
        };
    });
}

/** Names of the parallel buttons inside the Stage region, in DOM order. */
function stageButtons(page) {
    return page.getByRole('region', { name: 'Stage' })
        .getByRole('button')
        .evaluateAll(els => els.map(el => el.getAttribute('aria-label')));
}

/** The world's Tab ring, as accessible names. */
function tabRing(page) {
    return snapEval(page, () => world.focusableMorphs().map(m =>
        (m.ariaLabel && m.ariaLabel()) || m.constructor.name));
}

test.describe('playing a project: the Stage', () => {
    let stage;

    test.beforeEach(async ({ page }) => {
        await openProject(
            page, 'tests/fixtures/Stage_Play_Demo.xml', 'Stage Play Demo');
        stage = page.getByRole('region', { name: 'Stage' });
        // the stage looks for click targets a few times per second
        await expect(stage.getByRole('button')).toHaveCount(2);
    });

    test('the Stage is one Tab stop, followed by its click targets', async ({ page }) => {
        const ring = await tabRing(page);
        const at = ring.indexOf('Stage');
        expect(at).toBeGreaterThan(-1);
        // reading order inside the stage: Bell is above Alonzo
        expect(ring.slice(at, at + 3)).toEqual(['Stage', 'Bell', 'Alonzo']);
        // after the scripting area, before the sprite corral's toolbar -
        // where the Stage sits in the landmark order
        expect(at).toBeGreaterThan(
            ring.findIndex(name => /^Scripting area/.test(name)));
        expect(at).toBeLessThan(ring.indexOf('add a new Turtle sprite'));
        // and Tab really gets there
        await stage.focus();
        await expect(stage).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(stage.getByRole('button', { name: 'Bell' })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(stage).toBeFocused();
        // arriving by keyboard draws the focus ring around the stage
        const focusRing = await snapEval(page, ide => ({
            visible: world.focusRing.isVisible,
            hugsStage: world.focusRing.bounds.containsRectangle(ide.stage.bounds) &&
                ide.stage.bounds.expandBy(4)
                    .containsRectangle(world.focusRing.bounds)
        }));
        expect(focusRing).toEqual({ visible: true, hugsStage: true });
    });

    test('the Stage says what the project responds to', async () => {
        await expect(stage).toHaveAccessibleDescription(
            /Keys you press here go to the project\./);
        await expect(stage).toHaveAccessibleDescription(
            /Scripts start on these keys: right arrow, left arrow, space/);
        await expect(stage).toHaveAccessibleDescription(
            /Sprites you can click: Alonzo, Bell\./);
        await expect(stage).toHaveAccessibleDescription(/Press Tab to move on\./);
    });

    test('keys reach the project while the Stage has the focus', async ({ page }) => {
        // (one press at a time: Snap! does not restart a key script that
        // is still running, so two fast presses can count as one)
        await stage.focus();
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await playState(page)).steps).toBe(1);
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await playState(page)).steps).toBe(2);
        await page.keyboard.press('ArrowLeft');
        await expect.poll(async () => (await playState(page)).steps).toBe(3);
        expect((await playState(page)).x).toBe(10);
    });

    test('"key pressed?" follows key down and key up', async ({ page }) => {
        await snapEval(page, ide => ide.runScripts()); // green flag
        await stage.focus();
        await page.keyboard.down('h');
        await expect.poll(async () => (await playState(page)).holding).toBe(true);
        await page.keyboard.up('h');
        await expect.poll(async () => (await playState(page)).holding).toBe(false);
    });

    test('a key that is still down when the focus leaves is released', async ({ page }) => {
        await snapEval(page, ide => ide.runScripts());
        await stage.focus();
        await page.keyboard.down('h');
        await expect.poll(async () => (await playState(page)).holding).toBe(true);
        // leave the stage altogether, with the key still held
        await page.getByRole('button', { name: 'Green flag' }).focus();
        await expect.poll(async () => (await playState(page)).holding).toBe(false);
        await page.keyboard.up('h');
        expect((await playState(page)).keysPressed).toEqual([]);
    });

    test('Ctrl+Enter is the green flag and Escape stops, as from the textarea', async ({ page }) => {
        await stage.focus();
        await page.keyboard.press('Control+Enter');
        // the green flag script runs forever (it polls "key h pressed?")
        await expect.poll(() =>
            snapEval(page, ide => ide.stage.threads.processes.length)
        ).toBeGreaterThan(0);
        await expect(stage).toBeFocused();
        await page.keyboard.press('Escape');
        await expect.poll(() =>
            snapEval(page, ide => ide.stage.threads.processes.length)
        ).toBe(0);
        await expect(stage).toBeFocused();
    });

    test('Tab is never sent to the project, so the stage is no keyboard trap', async ({ page }) => {
        await stage.focus();
        await page.keyboard.press('Tab');
        await expect(stage).not.toBeFocused();
        expect((await playState(page)).keysPressed).toEqual([]);
    });

    test('the browser keeps its own shortcuts', async ({ page }) => {
        // plain keys are swallowed (Space and the arrows would scroll the
        // page); browser commands are passed through untouched
        await stage.focus();
        const prevented = await stage.evaluate(el => {
            function press(init) {
                const down = new KeyboardEvent('keydown', {
                    bubbles: true, cancelable: true, ...init
                });
                el.dispatchEvent(down);
                el.dispatchEvent(new KeyboardEvent('keyup', {
                    bubbles: true, cancelable: true, ...init
                }));
                return down.defaultPrevented;
            }
            return {
                arrow: press({ key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }),
                reload: press({ key: 'r', code: 'KeyR', keyCode: 82, ctrlKey: true }),
                back: press({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, altKey: true }),
                f5: press({ key: 'F5', code: 'F5', keyCode: 116 })
            };
        });
        expect(prevented).toEqual({
            arrow: true, reload: false, back: false, f5: false
        });
    });

    test('mouse users are unaffected: keys arrive exactly once', async ({ page }) => {
        // a mouse click on the stage leaves the native focus on Morphic's
        // hidden textarea, whose own handlers deliver the keys - the new
        // path must stay out of the way
        const spot = await snapEval(page, ide => {
            const p = ide.stage.bottomRight().subtract(15);
            return { x: p.x, y: p.y };
        });
        await page.mouse.click(spot.x, spot.y);
        await expect.poll(() =>
            page.evaluate(() => document.activeElement.id)
        ).toBe('morphic_keyboard');
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(300);
        expect((await playState(page)).steps).toBe(1);
        // no focus ring pops up around the stage in the middle of a game,
        // even when the stage redraws
        expect(await snapEval(page, ide => {
            ide.stage.changed();
            return world.focusRing.isVisible;
        })).toBe(false);
        // ... and Enter / Space do not "click" the stage or a sprite
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        await page.waitForTimeout(300);
        expect((await playState(page)).score).toBe(0);
    });
});

test.describe('playing a project: sprites as click targets', () => {
    let stage;

    test.beforeEach(async ({ page }) => {
        await openProject(
            page, 'tests/fixtures/Stage_Play_Demo.xml', 'Stage Play Demo');
        stage = page.getByRole('region', { name: 'Stage' });
        await expect(stage.getByRole('button')).toHaveCount(2);
    });

    test('only visible sprites with a clicked / pressed script are buttons', async ({ page }) => {
        // Alonzo (clicked) and Bell (pressed) are; Rock (no scripts) and
        // Ghost (hidden) are not
        expect((await stageButtons(page)).sort()).toEqual(['Alonzo', 'Bell']);
    });

    test('each button sits over its sprite', async ({ page }) => {
        const bounds = await snapEval(page, ide => {
            const b = ide.sprites.asArray().find(s => s.name === 'Bell').bounds;
            return { x: b.origin.x, y: b.origin.y, w: b.width(), h: b.height() };
        });
        const box = await stage.getByRole('button', { name: 'Bell' }).boundingBox();
        expect(Math.abs(box.x - bounds.x)).toBeLessThan(2);
        expect(Math.abs(box.y - bounds.y)).toBeLessThan(2);
        expect(Math.abs(box.width - bounds.w)).toBeLessThan(2);
        expect(Math.abs(box.height - bounds.h)).toBeLessThan(2);
    });

    test('Enter and Space click the focused sprite', async ({ page }) => {
        await stage.getByRole('button', { name: 'Alonzo' }).focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await playState(page)).score).toBe(1);
        await page.keyboard.press('Space');
        await expect.poll(async () => (await playState(page)).score).toBe(2);
        // neither was also sent to the project as a key
        expect((await playState(page)).keysPressed).toEqual([]);
        // "when I am pressed" counts as well
        await stage.getByRole('button', { name: 'Bell' }).focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await playState(page)).score).toBe(12);
    });

    test('a screen reader "click" runs the sprite\'s script', async ({ page }) => {
        // parallel elements are pointer-events:none; assistive technology
        // activates them with a DOM click
        await stage.getByRole('button', { name: 'Alonzo' }).dispatchEvent('click');
        await expect.poll(async () => (await playState(page)).score).toBe(1);
    });

    test('other keys still go to the project while a sprite has the focus', async ({ page }) => {
        await stage.getByRole('button', { name: 'Alonzo' }).focus();
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await playState(page)).steps).toBe(1);
        expect((await playState(page)).score).toBe(0);
    });

    test('a real mouse click on a sprite still clicks it exactly once', async ({ page }) => {
        const spot = await snapEval(page, ide => {
            const c = ide.sprites.asArray()
                .find(s => s.name === 'Alonzo').center();
            return { x: c.x, y: c.y };
        });
        await page.mouse.click(spot.x, spot.y);
        await expect.poll(async () => (await playState(page)).score).toBe(1);
        await page.waitForTimeout(400);
        expect((await playState(page)).score).toBe(1);
    });

    test('buttons come and go as sprites show and hide', async ({ page }) => {
        await stage.focus();
        await page.keyboard.press('g'); // Ghost shows itself
        const ghost = stage.getByRole('button', { name: 'Ghost' });
        await expect(ghost).toHaveCount(1);
        await expect(stage).toHaveAccessibleDescription(
            /Sprites you can click: Alonzo, Bell, Ghost\./);
        // when the focused sprite hides, the focus goes back to the Stage
        await ghost.focus();
        await page.keyboard.press('x'); // Ghost hides itself
        await expect(ghost).toHaveCount(0);
        await expect(stage).toBeFocused();
        // and the project still hears the keyboard
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await playState(page)).steps).toBe(1);
    });

    test('clones are click targets too', async ({ page }) => {
        await stage.focus();
        await page.keyboard.press('c'); // Bell clones itself
        const clone = stage.getByRole('button', { name: 'Bell clone' });
        await expect(clone).toHaveCount(1);
        await expect(stage).toHaveAccessibleDescription(
            /Sprites you can click: Alonzo, Bell, Bell clone\./);
        await clone.focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await playState(page)).score).toBe(10);
        await page.keyboard.press('k'); // the clone deletes itself
        await expect(clone).toHaveCount(0);
        await expect(stage).toBeFocused();
    });
});

test.describe('playing a project: ask', () => {
    test('the answer field is named by the question, and focus returns', async ({ page }) => {
        await openProject(
            page, 'tests/fixtures/Stage_Play_Demo.xml', 'Stage Play Demo');
        const stage = page.getByRole('region', { name: 'Stage' });
        await expect(stage.getByRole('button')).toHaveCount(2);
        await stage.focus();
        await page.keyboard.press('a');
        // the hidden textarea is what really holds the focus while typing
        const keyboard = page.locator('#morphic_keyboard');
        await expect(keyboard).toBeFocused();
        await expect(keyboard).toHaveAttribute('aria-label', QUESTION);
        // the field is in the Stage region, and the question is announced
        await expect(stage.getByRole('textbox', { name: QUESTION })).toHaveCount(1);
        await expect.poll(() =>
            page.evaluate(() => world.a11yLiveRegion.textContent)
        ).toBe(QUESTION);
        await page.keyboard.type('Ada', { delay: 50 });
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await playState(page)).answer).toBe('Ada');
        // back where the player was, with the keys going to the project
        await expect(stage).toBeFocused();
        await expect(keyboard).toHaveAttribute('aria-label', 'Snap! keyboard input');
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await playState(page)).steps).toBe(1);
    });
});

test.describe('playing a project: presentation mode', () => {
    test('the Tab ring is the control buttons, the Stage and its sprites', async ({ page }) => {
        await openProject(
            page, 'tests/fixtures/Stage_Play_Demo.xml', 'Stage Play Demo');
        await snapEval(page, ide => ide.toggleAppMode(true));
        const stage = page.getByRole('region', { name: 'Stage' });
        await expect(stage.getByRole('button')).toHaveCount(2);
        expect(await tabRing(page)).toEqual([
            'Presentation mode', 'Green flag', 'Pause', 'Stop',
            'Stage', 'Bell', 'Alonzo'
        ]);
        await page.getByRole('button', { name: 'Stop' }).focus();
        await page.keyboard.press('Tab');
        await expect(stage).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await playState(page)).steps).toBe(1);
    });
});
