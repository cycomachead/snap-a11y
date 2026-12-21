// The code pane is drawn by Morphic (libraries/codepane/morphs.js, dock.js).
//
// Everything around the texts - the toolbar, the tabs, the handles, the
// status line, the console's frame, the menus, the help and the questions
// the pane asks - is morphs in Snap!'s world: drawn on its canvas, in its
// colours, moved by its mouse and magnified with it. Only the texts
// themselves (the editor, the console's log and its input line) are HTML,
// showing through "holes" in the pane. These tests are about the seams of
// that: what is in front of what, who gets the mouse, and that the pane
// stays where it is while Snap! rebuilds itself. (What the pane says to
// assistive technology is spec 91; its layout next to the IDE spec 90.)

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, ideEval, layout, focused, setBrightTheme, setScripts,
    axeViolations
} = require('../helpers/python');

const TEXTAREA = { config: { editor: 'textarea', preload: false } };

const toolbar = page => page.getByRole('toolbar', { name: 'Code pane' });
const button = (page, name) =>
    toolbar(page).getByRole('button', { name, exact: true });
const editor = page => page.locator('#cp-textarea');
const frame = page => page.evaluate(() =>
    new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve()))));

// where something of the pane is drawn, in CSS pixels: a path from the
// pane's morph ('editorHole', 'toolbar', ...) or a button's id ('#run')
function boxOf(page, what) {
    return page.evaluate(what => {
        const pane = window.CodePane.pane,
            morph = what[0] === '#' ?
                pane.buttons[what.slice(1)] :
                what.split('.').reduce((each, key) => each[key], pane.morph),
            box = morph.bounds;
        return {
            x: box.left() * ZOOM,
            y: box.top() * ZOOM,
            width: box.width() * ZOOM,
            height: box.height() * ZOOM,
            cx: box.center().x * ZOOM,
            cy: box.center().y * ZOOM
        };
    }, what);
}

// what the mouse would meet at a point of the page
function under(page, x, y) {
    return page.evaluate(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        if (!el) { return null; }
        if (el === world.worldCanvas) { return 'canvas'; }
        if (el.closest('#cp-panel')) { return 'editor'; }
        if (el.closest('#cp-console-text')) { return 'console'; }
        return el.id || el.tagName.toLowerCase();
    }, [x, y]);
}

// the state of the two texts: do they take the mouse, are they cut out
function texts(page) {
    return page.evaluate(() => {
        const read = id => {
            const el = document.getElementById(id);
            return {
                mouse: getComputedStyle(el).pointerEvents,
                clip: el.style.clipPath || 'none'
            };
        };
        return { editor: read('cp-panel'), console: read('cp-console-text') };
    });
}

test.describe('code pane in Morphic: what is drawn and what is HTML', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    test('the pane is a morph next to the IDE; only the texts take the mouse', async ({ page }) => {
        const found = await page.evaluate(() => {
            const pane = window.CodePane.pane,
                morphs = window.CodePane.morphs,
                morph = pane.morph,
                root = document.getElementById('codepane'),
                at = each => {
                    const point = each.center(),
                        el = document.elementFromPoint(point.x * ZOOM, point.y * ZOOM);
                    return el === world.worldCanvas ? 'canvas' :
                        el.closest('#cp-panel') ? 'editor' :
                            el.closest('#cp-console-text') ? 'console' :
                                el.id || el.tagName;
                };
            return {
                isMorph: morph instanceof morphs.CodePaneMorph && morph instanceof Morph,
                inWorld: morph.parent === world,
                afterIDE: world.children[world.children.indexOf(morph) - 1] instanceof IDE_Morph,
                buttons: Object.keys(pane.buttons).map(id =>
                    pane.buttons[id] instanceof ToggleButtonMorph),
                tabs: morph.tabs.tabs.map(tab => tab instanceof TabMorph),
                // elements of the pane that would take a click, the texts
                // (and what is in them) apart
                takingTheMouse: Array.from(root.querySelectorAll('*'))
                    .filter(el => getComputedStyle(el).pointerEvents !== 'none' &&
                        !el.closest('#cp-panel, #cp-console-text'))
                    .map(el => el.id || el.tagName),
                // no page element is styled to look like a control
                painted: Array.from(root.querySelectorAll('button, [role="tab"], [role="separator"], [role="toolbar"], [role="status"]'))
                    .filter(el => getComputedStyle(el).opacity !== '0')
                    .map(el => el.id || el.tagName),
                under: {
                    run: at(pane.buttons.run),
                    file: at(pane.buttons.file),
                    tab: at(morph.tabs.tabs[0]),
                    handle: at(morph.handle),
                    status: at(morph.status),
                    consoleHandle: at(morph.consoleHandle),
                    clear: at(morph.clear),
                    editor: at(morph.editorHole),
                    console: at(morph.consoleHole)
                }
            };
        });
        expect(found.isMorph).toBe(true);
        expect(found.inWorld).toBe(true);
        expect(found.afterIDE).toBe(true);
        expect(found.buttons.length).toBeGreaterThanOrEqual(8);
        expect(found.buttons.every(Boolean)).toBe(true);
        expect(found.tabs).toEqual([true, true, true]);
        expect(found.takingTheMouse).toEqual([]);
        expect(found.painted).toEqual([]);
        expect(await texts(page)).toEqual({
            editor: { mouse: 'auto', clip: 'none' },
            console: { mouse: 'auto', clip: 'none' }
        });
        expect(found.under).toEqual({
            run: 'canvas',
            file: 'canvas',
            tab: 'canvas',
            handle: 'canvas',
            status: 'canvas',
            consoleHandle: 'canvas',
            clear: 'canvas',
            editor: 'editor',
            console: 'console'
        });
    });

    test('it is painted on Snap!\'s canvas, in the colours of Snap!\'s theme', async ({ page }) => {
        // a point of the pane with nothing of its parts on it: what the
        // canvas shows there is the colour of the pane, which is the
        // colour of the IDE's frame
        const sample = () => page.evaluate(() => {
            const pane = window.CodePane.pane.morph,
                ide = window.CodePane.dock.ide,
                box = pane.bounds,
                ratio = world.worldCanvas.width / world.width() / ZOOM,
                context = world.worldCanvas.getContext('2d');
            let x, y, data;
            for (y = box.top() + 1; y < box.bottom(); y += 2) {
                for (x = box.left() + 1; x < box.right(); x += 2) {
                    if (world.topMorphAt(new Point(x, y)) === pane) {
                        data = context.getImageData(
                            Math.round(x * ZOOM * ratio),
                            Math.round(y * ZOOM * ratio),
                            1,
                            1
                        ).data;
                        return {
                            pixel: [data[0], data[1], data[2]],
                            pane: [pane.color.r, pane.color.g, pane.color.b],
                            frame: [ide.frameColor.r, ide.frameColor.g, ide.frameColor.b],
                            dark: document.getElementById('codepane')
                                .classList.contains('codepane-dark')
                        };
                    }
                }
            }
            return null;
        });
        await frame(page);
        const dark = await sample();
        expect(dark).not.toBeNull();
        expect(dark.pane).toEqual(dark.frame);
        expect(dark.pixel).toEqual(dark.frame);
        expect(dark.dark).toBe(true);
        // the other theme: Snap! rebuilds its IDE - the pane stays where
        // it is, and is repainted
        await setBrightTheme(page);
        await frame(page);
        const bright = await sample();
        expect(bright).not.toBeNull();
        expect(bright.frame).not.toEqual(dark.frame);
        expect(bright.pane).toEqual(bright.frame);
        expect(bright.pixel).toEqual(bright.frame);
        expect(bright.dark).toBe(false);
        const box = await layout(page);
        expect(box.order).toContain('CodePaneMorph');
        expect(box.ide.width + box.pane.width).toBe(box.window.width);
        await setBrightTheme(page, false);
    });

    test('a hint is one of Snap!\'s help bubbles, and goes away with a press', async ({ page }) => {
        const bubbles = () => page.evaluate(() => world.children
            .filter(morph => morph instanceof SpeechBubbleMorph)
            .map(morph => String(morph.contents)));
        const run = await boxOf(page, '#run');
        expect(await bubbles()).toEqual([]);
        await page.mouse.move(run.cx, run.cy);
        await expect.poll(bubbles).toEqual(['Run the program (Ctrl+Enter)']);
        await page.mouse.down();
        expect(await bubbles()).toEqual([]);
        await page.mouse.up();
        // (nor does one turn up after the press)
        await page.waitForTimeout(700);
        expect(await bubbles()).toEqual([]);
    });

    test('a narrow pane shows its buttons as icons; their names stay', async ({ page }) => {
        const names = () => toolbar(page).getByRole('button')
            .evaluateAll(list => list.map(el => el.getAttribute('aria-label')));
        const shape = () => page.evaluate(() => {
            const bar = window.CodePane.pane.morph.toolbar;
            return {
                // (the one that starts the program keeps its word)
                compact: bar.visibleButtons().filter(each => !each.spec.primary)
                    .map(each => !!each.iconOnly),
                rows: new Set(bar.visibleButtons().map(each => each.center().y)).size,
                inside: bar.visibleButtons().every(each =>
                    bar.bounds.containsRectangle(each.bounds))
            };
        });
        const wide = await names();
        expect(wide).toEqual(['Run', 'Stop', 'File', 'Blocks and code', 'Code only',
            'Dock below', 'Keys', 'Close']);
        let now = await shape();
        expect(now.compact.some(Boolean)).toBe(false);
        expect(now.rows).toBeLessThanOrEqual(2);
        expect(now.inside).toBe(true);
        await page.evaluate(() => window.CodePane.dock.resize(240, true));
        await frame(page);
        now = await shape();
        expect(now.compact.every(Boolean)).toBe(true);
        expect(now.inside).toBe(true);
        expect(await names()).toEqual(wide);
        expect(await axeViolations(page)).toEqual([]);
        // an icon alone says what it is in its help bubble
        const file = await boxOf(page, '#file');
        await page.mouse.move(file.cx, file.cy);
        await expect.poll(() => page.evaluate(() => world.children
            .filter(morph => morph instanceof SpeechBubbleMorph).length)).toBe(1);
        await page.mouse.move(10, 10);
        await page.evaluate(() => window.CodePane.dock.resize(600, true));
        await frame(page);
        expect((await shape()).compact.some(Boolean)).toBe(false);
    });

    test('more documents than fit: the tabs scroll to the one that is showing, and a menu lists all', async ({ page }) => {
        await page.evaluate(() => {
            ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'].forEach(name =>
                window.CodePane.project.addFile(
                    'a_long_name_' + name + '.py', '# ' + name + '\n'));
        });
        const more = page.locator('#cp-tabs-more');
        await expect(more).toHaveRole('button');
        await expect(more).toHaveAccessibleName('All documents');
        await expect(more).toHaveAttribute('aria-haspopup', 'menu');
        const shown = () => page.evaluate(() => {
            const tabs = window.CodePane.pane.morph.tabs,
                active = tabs.tabs.find(tab => tab.state);
            return {
                overflows: tabs.overflows(),
                more: window.CodePane.pane.morph.more.isVisible,
                activeInside: active.left() >= tabs.left() && active.right() <= tabs.right(),
                title: active.doc.title
            };
        });
        let now = await shown();
        expect(now.overflows).toBe(true);
        expect(now.more).toBe(true);
        expect(now.activeInside).toBe(true);
        await press(more);
        const menu = page.getByRole('menu', { name: 'All documents' });
        await expect(menu.getByRole('menuitemradio')).toHaveCount(9);
        await expect(menu.getByRole('menuitemradio', { checked: true }))
            .toHaveAccessibleName(now.title);
        expect(await axeViolations(page, '[role="menu"]')).toEqual([]);
        await press(menu.getByRole('menuitemradio', { name: 'Global' }));
        await expect(page.getByRole('tab', { name: 'Global' }))
            .toHaveAttribute('aria-selected', 'true');
        now = await shown();
        expect(now.title).toBe('Global');
        expect(now.activeInside).toBe(true);
        // the keyboard: End selects the last tab, which scrolls into view
        await page.getByRole('tab', { name: 'Global' }).focus();
        await page.keyboard.press('End');
        now = await shown();
        expect(now.title).toBe('a_long_name_zeta.py');
        expect(now.activeInside).toBe(true);
        expect(await axeViolations(page)).toEqual([]);
    });
});

test.describe('code pane in Morphic: in front of the texts', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    test('a menu opens over the editor, and the text gives way to it', async ({ page }) => {
        expect((await texts(page)).editor.clip).toBe('none');
        await press(button(page, 'File'));
        await frame(page);
        const menu = await page.evaluate(() => {
            const menu = world.activeMenu,
                pane = window.CodePane.pane.morph,
                hole = pane.editorHole.bounds,
                item = menu.children.find(each =>
                    each instanceof MenuItemMorph && each.labelString === 'New file…'),
                shared = menu.bounds.intersect(hole),
                css = point => ({ x: point.x * ZOOM, y: point.y * ZOOM });
            return {
                isMenu: menu instanceof MenuMorph,
                inFront: world.children.indexOf(menu) > world.children.indexOf(pane),
                overEditor: shared.width() > 0 && shared.height() > 0,
                shared: css(shared.center()),
                item: css(item.center()),
                away: css(hole.bottomRight().subtract(20))
            };
        });
        expect(menu.isMenu).toBe(true);
        expect(menu.inFront).toBe(true);
        expect(menu.overEditor).toBe(true);
        // where the menu is, the editor is cut out and the canvas shows;
        // the rest of the editor is still there
        expect((await texts(page)).editor.clip).toMatch(/^path\(/);
        expect(await under(page, menu.shared.x, menu.shared.y)).toBe('canvas');
        expect(await under(page, menu.away.x, menu.away.y)).toBe('editor');
        // so that a click on an item is a click on the item
        await page.mouse.click(menu.item.x, menu.item.y);
        const asking = page.getByRole('dialog', { name: 'Name of the new file' });
        await expect(asking).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(asking).toHaveCount(0);
        await frame(page);
        expect((await texts(page)).editor.clip).toBe('none');
    });

    test('a dialog of Snap!\'s can be dragged over the texts', async ({ page }) => {
        await editor(page).fill('print("under the dialog")\n');
        await press(button(page, 'Keys'));
        const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
        await expect(dialog).toBeVisible();
        const title = await page.evaluate(() => {
            const dialog = world.children.find(each =>
                    each instanceof DialogBoxMorph && each.key === 'codepane-help');
            return {
                x: dialog.center().x * ZOOM,
                y: (dialog.top() + 10) * ZOOM,
                front: world.children.indexOf(dialog) >
                    world.children.indexOf(window.CodePane.pane.morph)
            };
        });
        expect(title.front).toBe(true);
        const hole = await boxOf(page, 'editorHole');
        // take it by its title and carry it onto the editor
        await page.mouse.move(title.x, title.y);
        await page.mouse.down();
        await page.mouse.move(title.x + 20, title.y + 10, { steps: 3 });
        await page.mouse.move(hole.cx, hole.cy, { steps: 8 });
        await frame(page);
        // on the way the texts do not take the mouse: Snap! goes on
        // getting it
        let now = await texts(page);
        expect(now.editor.mouse).toBe('none');
        expect(now.console.mouse).toBe('none');
        await page.mouse.up();
        await frame(page);
        now = await texts(page);
        expect(now.editor.mouse).toBe('auto');
        expect(now.editor.clip).toMatch(/^path\(/);
        const where = await page.evaluate(() => {
            const dialog = world.children.find(each =>
                    each instanceof DialogBoxMorph && each.key === 'codepane-help'),
                pane = window.CodePane.pane.morph,
                shared = dialog.bounds.intersect(pane.editorHole.bounds);
            return {
                isChildOfWorld: dialog.parent === world,
                x: shared.center().x * ZOOM,
                y: shared.center().y * ZOOM,
                area: shared.width() * shared.height()
            };
        });
        expect(where.isChildOfWorld).toBe(true);
        expect(where.area).toBeGreaterThan(10000);
        expect(await under(page, where.x, where.y)).toBe('canvas');
        // nothing of the text was changed or lost by it
        await expect(editor(page)).toHaveValue('print("under the dialog")\n');
        await press(dialog.getByRole('button', { name: 'Close' }));
        await expect(dialog).toHaveCount(0);
        await frame(page);
        expect((await texts(page)).editor.clip).toBe('none');
        expect(await under(page, where.x, where.y)).toBe('editor');
    });

    test('dragging the pane\'s edge across the editor goes on being a drag', async ({ page }) => {
        const size = () => page.evaluate(() => window.CodePane.dock.effectiveSize());
        const before = await size();
        const handle = await boxOf(page, 'handle');
        await page.mouse.move(handle.cx, handle.cy);
        await page.mouse.down();
        await page.mouse.move(handle.cx + 60, handle.cy, { steps: 4 });
        await frame(page);
        expect((await texts(page)).editor.mouse).toBe('none');
        // (the mouse is now where the editor was a moment ago)
        await page.mouse.move(handle.cx + 150, handle.cy, { steps: 6 });
        await page.mouse.up();
        await frame(page);
        expect(Math.abs(before - 150 - await size())).toBeLessThanOrEqual(2);
        const now = await texts(page);
        expect(now.editor.mouse).toBe('auto');
        expect(now.console.mouse).toBe('auto');
        // the text is where its hole is
        const [hole, panel] = [await boxOf(page, 'editorHole'),
            await page.locator('#cp-panel').boundingBox()];
        expect(Math.round(panel.x)).toBe(Math.round(hole.x));
        expect(Math.round(panel.width)).toBe(Math.round(hole.width));
        // a double click on the edge puts it back
        const moved = await boxOf(page, 'handle');
        await page.mouse.dblclick(moved.cx, moved.cy);
        await frame(page);
        expect(await size()).toBe(await page.evaluate(() => {
            const dock = window.CodePane.dock;
            return Math.round(dock.axisLength() * dock.share);
        }));
    });

    test('a block dragged over the pane is not dropped into it', async ({ page }) => {
        await setScripts(page, ['<block s="forward"><l>10</l></block>']);
        await expect(editor(page)).toHaveValue(/move\(10\)/);
        await editor(page).click();
        const text = await editor(page).inputValue();
        const start = await ideEval(page, ide => {
            const block = ide.palette.contents.children
                .find(each => each instanceof BlockMorph);
            return {
                x: (block.left() + 12) * ZOOM,
                y: block.center().y * ZOOM,
                scripts: ide.currentSprite.scripts.children.length,
                parts: window.CodePane.pane.morph.allChildren().length
            };
        });
        const hole = await boxOf(page, 'editorHole');
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x + 200, start.y + 60, { steps: 6 });
        await page.mouse.move(hole.cx, hole.cy, { steps: 10 });
        await frame(page);
        const carrying = await page.evaluate(() => ({
            hand: world.hand.children.map(each => each instanceof BlockMorph),
            passive: window.CodePane.pane.morph.editorHole.isPassive
        }));
        expect(carrying.hand).toEqual([true]);
        expect(carrying.passive).toBe(true);
        // the block is in front of the text while it is over it
        expect((await texts(page)).editor.clip).toMatch(/^path\(/);
        expect(await under(page, hole.cx, hole.cy)).toBe('canvas');
        await page.mouse.up();
        // let go there, it goes back where it came from
        await expect.poll(() => ideEval(page, ide => ({
            hand: world.hand.children.length,
            loose: world.children.filter(each => each instanceof BlockMorph).length,
            scripts: ide.currentSprite.scripts.children.length,
            parts: window.CodePane.pane.morph.allChildren().length
        }))).toEqual({ hand: 0, loose: 0, scripts: start.scripts, parts: start.parts });
        await frame(page);
        const now = await texts(page);
        expect(now.editor).toEqual({ mouse: 'auto', clip: 'none' });
        await expect(editor(page)).toHaveValue(text);
    });

    test('files can be dropped anywhere on the pane, and only there are they the pane\'s', async ({ page }) => {
        await editor(page).fill('print("not empty")\n');
        const drop = (name, place) => page.evaluate(async ([name, place]) => {
            const pane = window.CodePane.pane,
                data = new DataTransfer(),
                counted = [],
                listener = () => counted.push(1);
            let target = world.worldCanvas,
                point,
                event;
            data.items.add(new File(['# ' + name + '\n'], name, { type: 'text/plain' }));
            if (place === 'toolbar') {
                point = pane.morph.toolbar.bounds.bottomRight().subtract(3);
            } else if (place === 'status') {
                point = pane.morph.status.center();
            } else if (place === 'console') {
                target = document.getElementById('cp-output');
                point = pane.morph.consoleHole.center();
            } else {
                point = world.children.find(m => m instanceof IDE_Morph).stage.center();
            }
            pane.on('drop', listener);
            event = new DragEvent('drop', {
                bubbles: true,
                cancelable: true,
                dataTransfer: data,
                clientX: point.x * ZOOM,
                clientY: point.y * ZOOM
            });
            target.dispatchEvent(event);
            await new Promise(resolve => setTimeout(resolve, 300));
            pane.listeners.drop = pane.listeners.drop.filter(each => each !== listener);
            return { pane: counted.length, prevented: event.defaultPrevented };
        }, [name, place]);
        const titles = () => page.getByRole('tab').allTextContents();
        expect(await drop('on_toolbar.py', 'toolbar')).toEqual({ pane: 1, prevented: true });
        await expect(page.getByRole('tab', { name: 'on_toolbar.py' })).toBeVisible();
        expect(await drop('on_status.py', 'status')).toEqual({ pane: 1, prevented: true });
        expect(await drop('on_console.py', 'console')).toEqual({ pane: 1, prevented: true });
        await expect.poll(titles).toEqual(['Global', 'Stage', 'Sprite',
            'on_toolbar.py', 'on_status.py', 'on_console.py']);
        // what is dropped on Snap! is Snap!'s, as it always was
        expect((await drop('on_stage.txt', 'stage')).pane).toBe(0);
        expect(await titles()).not.toContain('on_stage.txt');
    });
});

test.describe('code pane in Morphic: the keyboard and the mouse together', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    test('a button pressed with the mouse is where Tab goes on from', async ({ page }) => {
        const current = () => page.evaluate(() => {
            const morph = world.focusedMorph;
            return morph ? morph.a11yId || morph.constructor.name : null;
        });
        await editor(page).click();
        await expect(editor(page)).toBeFocused();
        expect(await current()).toBe('CodePaneHoleMorph');
        // a press on the canvas gives the keyboard to Snap!, as every
        // press on it does - and to the button, of Snap!'s controls
        const side = await boxOf(page, '#side');
        await page.mouse.click(side.cx, side.cy);
        await expect(button(page, 'Dock below')).toHaveAttribute('aria-pressed', 'true');
        expect(await page.evaluate(() => window.CodePane.dock.side)).toBe('bottom');
        await expect(editor(page)).not.toBeFocused();
        expect(await current()).toBe('cp-side');
        expect((await focused(page)).inPane).toBe(false);
        await page.keyboard.press('Tab');
        await expect(page.getByRole('tab', { name: 'Sprite' })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(button(page, 'Dock below')).toBeFocused();
        // a tab, too: from it Tab goes into the text it shows
        const tab = await page.evaluate(() => {
            const tab = window.CodePane.pane.morph.tabs.tabs[1].center();
            return { x: tab.x * ZOOM, y: tab.y * ZOOM };
        });
        await page.mouse.click(tab.x, tab.y);
        await expect(page.getByRole('tab', { name: 'Stage' }))
            .toHaveAttribute('aria-selected', 'true');
        expect(await current()).toBe('cp-tab-stage');
        await page.keyboard.press('Tab');
        await expect(editor(page)).toBeFocused();
        await page.keyboard.type('x');
        await expect(editor(page)).toHaveValue('x');
        // and a click into the text is the text's
        await page.locator('#cp-input').click();
        await expect(page.locator('#cp-input')).toBeFocused();
        expect(await page.evaluate(() =>
            world.focusedMorph === window.CodePane.pane.morph.consoleHole)).toBe(true);
    });

    test('the Enter that closes a dialog does not press the button it came from', async ({ page }) => {
        const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
        await button(page, 'Keys').focus();
        await page.keyboard.press('Enter');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(dialog).toHaveCount(0);
        await expect(button(page, 'Keys')).toBeFocused();
        await page.waitForTimeout(400);
        await expect(dialog).toHaveCount(0);
        // Space, which presses with its keyup, neither
        await page.keyboard.press('Space');
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Space');
        await expect(dialog).toHaveCount(0);
        await page.waitForTimeout(400);
        await expect(dialog).toHaveCount(0);
        await expect(button(page, 'Keys')).toBeFocused();
    });

    test('closing the pane with its own button leaves Snap!\'s mouse as it was', async ({ page }) => {
        // (the mouse is over the button when it leaves the world - and
        // over a hint that is about to show: what the hand tells a morph
        // it leaves must not need the world the morph no longer has)
        const errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        const close = await boxOf(page, '#close');
        await page.mouse.move(close.cx, close.cy);
        await frame(page);
        expect(await page.evaluate(() =>
            world.hand.mouseOverList.some(each => each.a11yId === 'cp-close'))).toBe(true);
        await page.mouse.down();
        await page.mouse.up();
        await expect(page.locator('#codepane')).toHaveCount(0);
        expect(await page.evaluate(() => ({
            open: window.CodePane.dock.isOpen,
            over: world.hand.mouseOverList.filter(each =>
                !each.world()).length
        }))).toEqual({ open: false, over: 0 });
        // on to one of Snap!'s buttons: it lights up, nothing breaks
        const target = await page.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph),
                at = ide.controlBar.projectButton.center();
            return { x: at.x * ZOOM, y: at.y * ZOOM };
        });
        await page.mouse.move(target.x - 40, target.y + 60, { steps: 4 });
        await page.mouse.move(target.x, target.y, { steps: 4 });
        await frame(page);
        expect(await page.evaluate(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            return ide.controlBar.projectButton.userState;
        })).toBe('highlight');
        await page.waitForTimeout(700); // (the hint of the closed button was due)
        expect(errors).toEqual([]);
        // the same with the mouse on the pane's edge: the arrow is back
        await page.evaluate(() => window.CodePane.pane.open());
        await expect(page.locator('#codepane')).toHaveCount(1);
        const edge = await boxOf(page, 'handle');
        await page.mouse.move(edge.cx, edge.cy, { steps: 3 });
        await expect.poll(() => page.evaluate(() =>
            world.worldCanvas.style.cursor)).toBe('col-resize');
        await page.evaluate(() => window.CodePane.pane.close());
        expect(await page.evaluate(() => world.worldCanvas.style.cursor)).toBe('');
        await page.mouse.move(target.x, target.y, { steps: 4 });
        expect(errors).toEqual([]);
    });

    test('Tab walks on from the list of problems below the text', async ({ page }) => {
        // (Tab indents in the text, until Escape - but not when it is
        // pressed on a problem of the list: there it is the Tab ring's)
        await editor(page).fill('x = (\ny = )\n');
        await page.evaluate(() => {
            const pane = window.CodePane.pane;
            pane.setMarkers(pane.activeId, [
                { line: 1, message: 'first problem', severity: 'error' },
                { line: 2, message: 'second problem', severity: 'error' }
            ]);
        });
        const problems = page.locator('#cp-panel .cp-problem');
        await expect(problems).toHaveCount(2);
        await editor(page).focus();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Tab');
        await expect(problems.nth(0)).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(problems.nth(1)).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('#cp-console-splitter')).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(problems.nth(1)).toBeFocused();
    });

    test('F6 out of an open menu closes the menu', async ({ page }) => {
        await button(page, 'File').focus();
        await page.keyboard.press('ArrowDown');
        await expect(page.getByRole('menu')).toHaveCount(1);
        await page.keyboard.press('F6');
        await expect(editor(page)).toBeFocused();
        await expect(page.getByRole('menu')).toHaveCount(0);
        expect(await page.evaluate(() => !!world.activeMenu)).toBe(false);
        await page.keyboard.type('zz');
        await expect(editor(page)).toHaveValue('zz');
    });
});

test.describe('code pane in Morphic: staying docked', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
    });

    const docked = page => page.evaluate(() => {
        const dock = window.CodePane.dock,
            ide = world.children.find(m => m instanceof IDE_Morph),
            pane = dock.morph,
            bar = ide.zoomBar;
        return {
            open: dock.isOpen,
            sameIDE: dock.ide === ide,
            order: pane ? world.children.indexOf(pane) - world.children.indexOf(ide) : null,
            inPage: !!document.getElementById('codepane') &&
                !!document.getElementById('cp-panel') &&
                !!document.getElementById('cp-console-text'),
            panes: world.children.filter(each => each.isCodePane).length,
            apart: pane ? ide.right() <= pane.left() || ide.bottom() <= pane.top() : null,
            zoomBarClear: !bar || !pane || bar.parent !== world ||
                !bar.bounds.intersects(pane.bounds)
        };
    });
    const DOCKED = {
        open: true,
        sameIDE: true,
        order: 1,
        inPage: true,
        panes: 1,
        apart: true,
        zoomBarClear: true
    };

    test('Snap! replaces its project, its scene and its own panes; the pane stays', async ({ page }) => {
        expect(await docked(page)).toEqual(DOCKED);
        // a new project
        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => docked(page)).toEqual(DOCKED);
        // a project that is opened
        await ideEval(page, ide => {
            ide.currentSprite.setName('Opened');
            const xml = ide.serializer.serialize(new Project(ide.scenes, ide.scene));
            ide.newProject();
            ide.openProjectString(xml);
        });
        await expect(page.getByRole('tab', { name: 'Opened' })).toBeVisible();
        expect(await docked(page)).toEqual(DOCKED);
        // the IDE rebuilt from scratch (as for a new language or theme)
        await ideEval(page, ide => ide.refreshIDE());
        await expect.poll(() => docked(page)).toEqual(DOCKED);
        // presentation mode and back
        await ideEval(page, ide => ide.toggleAppMode(true));
        await frame(page);
        expect((await docked(page)).open).toBe(true);
        await ideEval(page, ide => ide.toggleAppMode(false));
        await expect.poll(() => docked(page)).toEqual(DOCKED);
        // and it still works
        await editor(page).fill('say("still here")\n');
        await expect.poll(() => ideEval(page, ide =>
            ide.currentSprite.scripts.children.length)).toBe(1);
        const box = await layout(page);
        expect(box.ide.width + box.pane.width).toBe(box.window.width);
        expect(box.pane).toEqual(box.paneMorph);
    });

    test('in a narrow window the pane gives way, as far as it can', async ({ page }) => {
        const sizes = () => page.evaluate(() => {
            const dock = window.CodePane.dock,
                ide = dock.ide;
            return {
                window: world.width(),
                ide: ide.width(),
                least: ide.minWidth(),
                pane: dock.morph.width(),
                paneRight: dock.morph.right(),
                squeeze: dock.squeeze,
                // (the pane's morph is its size and the handle on its edge)
                smallest: dock.minSize + dock.splitterSize
            };
        });
        let now = await sizes();
        expect(now.squeeze).toBe(0);
        expect(now.ide + now.pane).toBe(now.window);
        // narrower than both would like: the IDE keeps what it needs, the
        // pane takes the rest
        await page.setViewportSize({ width: 880, height: 700 });
        await expect.poll(async () => (await sizes()).window).toBe(880);
        now = await sizes();
        expect(now.squeeze).toBeGreaterThan(0);
        expect(now.ide).toBe(now.least);
        // (the IDE's smallest width is not a whole number of pixels)
        expect(Math.ceil(now.ide) + now.pane).toBe(880);
        expect(now.pane).toBeGreaterThanOrEqual(now.smallest);
        expect((await docked(page))).toEqual(DOCKED);
        // narrower than both need: the pane keeps its smallest width in
        // front of the IDE, all of it in the window
        await page.setViewportSize({ width: 720, height: 700 });
        await expect.poll(async () => (await sizes()).window).toBe(720);
        now = await sizes();
        expect(now.pane).toBe(now.smallest);
        expect(now.paneRight).toBe(720);
        expect(now.ide).toBe(now.least);
        const state = await docked(page);
        expect(state.order).toBe(1);
        expect(state.apart).toBe(false);
        expect(state.zoomBarClear).toBe(true);
        const box = await layout(page);
        expect(box.pane).toEqual(box.paneMorph);
        // and wide again
        await page.setViewportSize({ width: 1280, height: 720 });
        await expect.poll(async () => (await sizes()).window).toBe(1280);
        now = await sizes();
        expect(now.squeeze).toBe(0);
        expect(now.ide + now.pane).toBe(1280);
    });

    test('the pane gives way anew when Snap! changes between editing and presenting', async ({ page }) => {
        // (what the IDE needs at least is much less while it presents)
        const widths = () => page.evaluate(() => {
            const dock = window.CodePane.dock,
                ide = dock.ide,
                bar = ide.zoomBar;
            return {
                pane: dock.morph.width(),
                overlap: Math.max(0, Math.round(ide.right() - dock.morph.left())),
                squeeze: dock.squeeze,
                // where the IDE puts its zoom buttons: at its corner
                barOff: bar && bar.parent === world ? Math.round(
                    bar.right() + MorphicPreferences.scrollBarSize -
                        Math.min(ide.right(), dock.morph.left())
                ) : 0
            };
        });
        const settledAs = async () => {
            const before = await widths();
            await page.evaluate(() => window.CodePane.dock.layout());
            expect(await widths()).toEqual(before); // nothing was stale
            return before;
        };
        await page.setViewportSize({ width: 1000, height: 700 });
        await expect.poll(() => page.evaluate(() => world.width())).toBe(1000);
        const split = await settledAs();
        expect(split.overlap).toBe(0);
        await press(button(page, 'Code only'));
        const code = await settledAs();
        expect(code.overlap).toBe(0);
        expect(code.pane).toBeGreaterThan(split.pane + 150);
        await press(button(page, 'Blocks and code'));
        expect(await settledAs()).toEqual(split);
        // a pane that was made wider than the IDE can leave it: it gives
        // way - and no longer, once the IDE presents
        await page.evaluate(() => {
            window.CodePane.dock.resize(600, true);
            window.CodePane.dock.layout();
        });
        const wide = await settledAs();
        expect(wide.squeeze).toBeGreaterThan(0);
        expect(wide.overlap).toBe(0);
        expect(wide.barOff).toBe(0);
        await ideEval(page, ide => ide.toggleAppMode(true));
        const presenting = await settledAs();
        expect(presenting.squeeze).toBe(0);
        expect(presenting.overlap).toBe(0);
        await ideEval(page, ide => ide.toggleAppMode(false));
        expect(await settledAs()).toEqual(wide);
        // Snap!'s magnification leaves less to share: the zoom buttons
        // stay at the IDE's corner
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect.poll(() => page.evaluate(() => world.width())).toBe(1280);
        await ideEval(page, ide => ide.setZoom(120, true));
        const magnified = await settledAs();
        expect(magnified.overlap).toBe(0);
        expect(magnified.barOff).toBe(0);
        await ideEval(page, ide => ide.setZoom(100, true));
    });

    test('a pane that is lower than it can be does without its console, and stays where it is', async ({ page }) => {
        const state = () => page.evaluate(() => {
            const dock = window.CodePane.dock,
                pane = dock.morph,
                want = dock.rects().pane,
                round = box => [box.left(), box.top(), box.right(), box.bottom()]
                    .map(Math.round);
            return {
                docked: round(pane.bounds).join() === round(want).join(),
                // no part of it reaches out of it
                whole: round(pane.fullBounds()).join() === round(pane.bounds).join(),
                console: pane.clear.isVisible && pane.consoleHole.isVisible,
                editor: Math.round(pane.editorHole.height())
            };
        });
        await page.setViewportSize({ width: 1366, height: 650 });
        await expect.poll(() => page.evaluate(() => world.height())).toBe(650);
        await press(button(page, 'Dock below'));
        expect(await state()).toMatchObject({ docked: true, whole: true, console: true });
        await ideEval(page, ide => ide.setZoom(150, true));
        await frame(page);
        expect(await state()).toMatchObject({ docked: true, whole: true, console: true });
        // twice the size: 325 pixels for the IDE and the pane
        await ideEval(page, ide => ide.setZoom(200, true));
        await frame(page);
        const low = await state();
        expect(low).toMatchObject({ docked: true, whole: true, console: false });
        expect(low.editor).toBeGreaterThanOrEqual(60);
        // its button is no part of what is read, its texts are not there
        await expect(page.locator('#cp-clear')).toHaveAttribute('aria-hidden', 'true');
        await expect(page.locator('#cp-input')).toBeHidden();
        await expect(page.locator('#cp-output')).toBeHidden();
        await expect(editor(page)).toBeVisible();
        // F6 goes from the editor to Snap! and back: there is no console
        await editor(page).focus();
        await page.keyboard.press('F6');
        expect((await focused(page)).inPane).toBe(false);
        await page.keyboard.press('F6');
        await expect(editor(page)).toBeFocused();
        expect(await axeViolations(page)).toEqual([]);
        await ideEval(page, ide => ide.setZoom(100, true));
        await frame(page);
        expect(await state()).toMatchObject({ docked: true, whole: true, console: true });
        await expect(page.locator('#cp-input')).toBeVisible();
    });

    test('opened again, the tabs are in the page in the order they are read in', async ({ page }) => {
        // (the selected tab is drawn last, in front of its neighbours -
        // its place among the elements is another matter)
        const names = () => page.getByRole('tab').evaluateAll(tabs =>
            tabs.map(tab => tab.textContent +
                (tab.getAttribute('aria-selected') === 'true' ? '*' : '')));
        expect(await names()).toEqual(['Global', 'Stage', 'Sprite*']);
        await press(page.getByRole('tab', { name: 'Stage' }));
        await press(page.getByRole('tab', { name: 'Global' }));
        expect(await names()).toEqual(['Global*', 'Stage', 'Sprite']);
        await page.evaluate(() => {
            window.CodePane.pane.close();
            window.CodePane.pane.open();
        });
        await expect(page.getByRole('tab')).toHaveCount(3);
        expect(await names()).toEqual(['Global*', 'Stage', 'Sprite']);
        await page.getByRole('tab', { name: 'Global' }).focus();
        await page.keyboard.press('ArrowRight');
        expect(await names()).toEqual(['Global', 'Stage*', 'Sprite']);
    });

    test('Snap!\'s magnification magnifies the pane, text and all', async ({ page }) => {
        const measure = () => page.evaluate(() => {
            const pane = window.CodePane.pane,
                rect = id => {
                    const box = document.getElementById(id).getBoundingClientRect();
                    return [box.left, box.top, box.width, box.height].map(Math.round);
                },
                morph = each => [each.left(), each.top(), each.width(), each.height()]
                    .map(value => Math.round(value * ZOOM));
            return {
                zoom: ZOOM,
                variable: document.getElementById('codepane').style
                    .getPropertyValue('--cp-zoom'),
                font: getComputedStyle(document.getElementById('cp-textarea')).fontSize,
                log: getComputedStyle(document.getElementById('cp-output')).fontSize,
                panel: rect('cp-panel'),
                hole: morph(pane.morph.editorHole),
                consoleText: rect('cp-console-text'),
                consoleHole: morph(pane.morph.consoleHole),
                run: rect('cp-run'),
                runMorph: morph(pane.buttons.run),
                label: pane.buttons.run.height()
            };
        });
        const plain = await measure();
        expect(plain.zoom).toBe(1);
        expect(plain.panel).toEqual(plain.hole);
        await ideEval(page, ide => ide.setZoom(150, true));
        await frame(page);
        const big = await measure();
        expect(big.zoom).toBe(1.5);
        expect(big.variable).toBe('1.5');
        expect(parseFloat(big.font)).toBeCloseTo(parseFloat(plain.font) * 1.5, 1);
        expect(parseFloat(big.log)).toBeCloseTo(parseFloat(plain.log) * 1.5, 1);
        // the texts are where their holes are, the names where the buttons are
        expect(big.panel).toEqual(big.hole);
        expect(big.consoleText).toEqual(big.consoleHole);
        expect(big.run).toEqual(big.runMorph);
        // a button is as many of Snap!'s pixels high as before - that is,
        // half as high again on the screen
        expect(big.label).toBe(plain.label);
        expect(big.run[3]).toBe(Math.round(plain.run[3] * 1.5));
        // IDE and pane still share the window (to the pixel that rounding
        // two magnified widths can cost)
        const box = await layout(page);
        expect(Math.abs(box.ide.width + box.pane.width - box.window.width))
            .toBeLessThanOrEqual(1);
        expect(box.pane.left + box.pane.width).toBe(box.window.width);
        expect((await docked(page))).toEqual(DOCKED);
        expect(await axeViolations(page)).toEqual([]);
        await ideEval(page, ide => ide.setZoom(100, true));
        await frame(page);
        expect((await measure()).font).toBe(plain.font);
    });
});

test.describe('code pane in Morphic: without Snap!\'s accessibility layer', () => {
    test('the pane places its texts itself, and mouse and keyboard work', async ({ page }) => {
        // (the layer can be switched off; Snap! without it has no
        // parallel tree for the pane to put its texts into)
        await page.addInitScript(() => {
            document.addEventListener('DOMContentLoaded', () => {
                WorldMorph.prototype.accessibilityEnabled = false;
            });
        });
        await loadPython(page, TEXTAREA);
        const state = () => page.evaluate(() => {
            const pane = window.CodePane.pane,
                root = document.getElementById('codepane'),
                rect = id => {
                    const el = document.getElementById(id),
                        box = el && el.getBoundingClientRect();
                    return box && [box.left, box.top, box.width, box.height].map(Math.round);
                },
                morph = each => [each.left(), each.top(), each.width(), each.height()]
                    .map(value => Math.round(value * ZOOM));
            return {
                layer: !!world.a11yRoot,
                root: root && root.className,
                panel: rect('cp-panel'),
                hole: pane.morph && morph(pane.morph.editorHole),
                consoleText: rect('cp-console-text'),
                consoleHole: pane.morph && morph(pane.morph.consoleHole),
                side: window.CodePane.dock.side
            };
        });
        let now = await state();
        expect(now.layer).toBe(false);
        expect(now.root).toContain('codepane');
        expect(now.panel).toEqual(now.hole);
        expect(now.consoleText).toEqual(now.consoleHole);
        // typing is the editor's
        await editor(page).click();
        await editor(page).fill('say("no layer")\n');
        await expect.poll(() => ideEval(page, ide =>
            ide.currentSprite.scripts.children.length)).toBe(1);
        // the buttons are Snap!'s: the mouse presses them
        const side = await boxOf(page, '#side');
        await page.mouse.click(side.cx, side.cy);
        await frame(page);
        now = await state();
        expect(now.side).toBe('bottom');
        expect(now.panel).toEqual(now.hole);
        expect(now.consoleText).toEqual(now.consoleHole);
        // Tab indents; Escape and Tab leave the text for Snap!
        await editor(page).click();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Tab');
        expect((await focused(page)).inPane).toBe(false);
        // F6 comes back
        await page.keyboard.press('F6');
        await expect(editor(page)).toBeFocused();
        await page.keyboard.press('F6');
        await expect(page.locator('#cp-input')).toBeFocused();
        // closing takes everything out of the page again
        const close = await boxOf(page, '#close');
        await page.mouse.click(close.cx, close.cy);
        await expect(page.locator('#codepane')).toHaveCount(0);
        await expect(page.locator('#cp-panel')).toHaveCount(0);
        expect(await page.evaluate(() => window.CodePane.pane.isOpen())).toBe(false);
    });
});
