// The project: what is saved with it and comes back, the views, and what
// Snap!'s green flag and stop sign do (libraries/codepane/project.js,
// libraries/python/python.js, apply.js, generate.js).

const { test, expect } = require('@playwright/test');
const {
    press,
    loadPython, configurePython, waitForPane, loadRuntime, ideEval,
    runState, consoleText, scriptsXML, applyPython, generated, setScripts,
    allowPython
} = require('../helpers/python');
const { loadSnap } = require('../helpers/snap');

const TEXTAREA = { config: { editor: 'textarea', preload: false } };

const editor = page => page.locator('#cp-textarea');
const tabs = page => page.getByRole('tab').allTextContents();

// the program a learner might have typed: top-level code around a
// function, names and spacing of their own, a comment
const PROGRAM = [
    '# My first program',
    'import random',
    '',
    'steps = 10',
    '',
    'def hop( height ):',
    '    change_y( height )',
    '    change_y( -height )',
    '',
    '@when_key_pressed("space")',
    'def jump_up():',
    '    hop(steps * 2)   # twice as high',
    '',
    'move(steps)',
    'print("ready", random.randint(1, 1))',
    ''
].join('\n');

// the two python blocks as the first version of libraries/python.xml
// defined them (and as projects saved with it have them): no inputs
const FIRST_VERSION_BLOCKS = '<blocks app="Snap! 12.3.6, https://snap.berkeley.edu" version="2">' +
    '<palette><category name="Python" color="55,118,171,1"/></palette>' +
    '<block-definition s="python %&apos;code&apos;" type="command" category="Python">' +
    '<header></header><code></code><translations></translations>' +
    '<inputs><input type="%code"></input></inputs>' +
    '<script><block s="doApplyExtension"><l>py_exec(code)</l>' +
    '<list><block var="code"/></list></block></script></block-definition>' +
    '<block-definition s="python value %&apos;code&apos;" type="reporter" category="Python">' +
    '<header></header><code></code><translations></translations>' +
    '<inputs><input type="%code"></input></inputs>' +
    '<script><block s="doReport"><block s="reportApplyExtension"><l>py_eval(code)</l>' +
    '<list><block var="code"/></list></block></block></script></block-definition>' +
    '</blocks>';

function settled(page) {
    return page.waitForFunction(() => {
        const status = window.CodePane.pane.statusText;
        return status !== '' && !/Editing/.test(status);
    }, null, { timeout: 20000 });
}

// the project as Snap! writes it to a file or sends it to the cloud
// (IDE_Morph.prototype.exportProject / buildProjectRequest)
function projectXML(page) {
    return ideEval(page, ide => {
        ide.scene.captureGlobalSettings();
        const xml = ide.serializer.serialize(
            new Project(ide.scenes, ide.scene));
        ide.scene.applyGlobalSettings();
        return xml;
    });
}

async function openProject(page, xml) {
    await ideEval(page, (ide, source) => ide.openProjectString(source), xml);
    await page.waitForFunction(() => {
        const ide = world.children.find(m => m instanceof IDE_Morph);
        return ide.globalVariables === window.CodePane.project.variablesSeen;
    }, null, { timeout: 20000 });
}

// what was typed is tied to its blocks again (needs Python)
function adopted(page) {
    return page.waitForFunction(() =>
        !Array.from(window.CodePane.project.states.values())
            .some(state => state.toAdopt), null, { timeout: 30000 });
}

test.describe('python project: saved with the project', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
    });

    test('a typed program comes back byte for byte, and its blocks are untouched', async ({ page }) => {
        await editor(page).fill(PROGRAM);
        await settled(page);
        await page.evaluate(() => window.CodePane.project.addFile(
            'notes.txt', 'a file of the project\n', { activate: false }));
        const blocks = await scriptsXML(page);
        const xml = await projectXML(page);
        // a standard project; what is not blocks is in one hidden variable
        expect(xml.startsWith('<project')).toBe(true);
        expect(xml).toContain('<variable name="__module__python__" hidden="true">');
        expect(xml).toContain('<variable name="__python__" hidden="true">');
        const stored = await ideEval(page, ide =>
            window.CodePane.project.store.read(ide));
        expect(Object.keys(stored).sort()).toEqual(['docs', 'files']);
        expect(stored.docs['sprite:Sprite'].text).toBe(PROGRAM);
        expect(stored.docs['sprite:Sprite'].blocks).toMatch(/^[0-9a-f]+:\d+$/);
        // (the Global document is simply what its blocks generate: not kept)
        expect(Object.keys(stored.docs)).toEqual(['sprite:Sprite']);

        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => editor(page).inputValue()).toBe('');
        expect(await scriptsXML(page)).toEqual([]);

        await openProject(page, xml);
        // the text is there at once, as it was typed ...
        await expect(editor(page)).toHaveValue(PROGRAM);
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite', 'notes.txt']);
        // ... the blocks are the saved blocks ...
        expect(await scriptsXML(page)).toEqual(blocks);
        await adopted(page);
        // ... and each function knows its script again: the generator
        // writes the document as it was typed
        expect(await generated(page)).toBe(PROGRAM);
        const marks = await ideEval(page, ide => ide.currentSprite.scripts
            .sortedElements().map(morph => [morph.selector, !!morph.pyMain,
                morph.pyName || null]));
        expect(marks).toEqual([['receiveGo', true, null],
            ['receiveKey', false, 'jump_up']]);
        // nothing was rebuilt for that
        expect(await scriptsXML(page)).toEqual(blocks);
        // so a block edit rewrites one function, and the rest stays typed
        await ideEval(page, ide => {
            const hop = ide.currentSprite.scripts.sortedElements()[1].nextBlock();
            hop.inputs()[0].inputs()[0].inputs()[1].setContents(3);
            ide.recordUnsavedChanges();
        });
        await expect(editor(page)).toHaveValue(PROGRAM.replace(
            '    hop(steps * 2)   # twice as high',
            '    # twice as high\n    hop(steps * 3)'));
        // the program still runs, with its file (a project that was
        // opened asks first - spec 85; this one is the test's own)
        await allowPython(page);
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
        await expect.poll(() => consoleText(page)).toBe('ready 1\n');
    });

    test('text whose blocks were changed elsewhere gives way to the blocks', async ({ page }) => {
        await editor(page).fill(PROGRAM);
        await settled(page);
        const xml = await projectXML(page);
        // somebody edits the saved project without the pane: move 10 is
        // now "say"
        const edited = xml.replace('<block s="forward"><block var="steps"/></block>',
            '<block s="bubble"><block var="steps"/></block>');
        expect(edited).not.toBe(xml);
        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => editor(page).inputValue()).toBe('');
        await openProject(page, edited);
        // the document says what the blocks say - in the generator's
        // words, since the typed text is about other blocks
        await expect(editor(page)).toHaveValue(/say\(steps\)/);
        const text = await editor(page).inputValue();
        expect(text).not.toContain('move(steps)');
        expect(text).not.toContain('hop( height )');
        expect(text).toContain('def hop(height):');
        // and the stale text is not kept any longer
        expect(await ideEval(page, ide =>
            window.CodePane.project.store.get(ide, 'docs', {}))).toEqual({});
    });

    test('text that was not valid code yet is kept as it was left', async ({ page }) => {
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(10)\n');
        await settled(page);
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(10\n    say("unfinished")\n');
        await settled(page);
        await expect(page.locator('#cp-status')).toHaveText(/SyntaxError/);
        const xml = await projectXML(page);
        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => editor(page).inputValue()).toBe('');
        await openProject(page, xml);
        await expect(editor(page)).toHaveValue(
            '@when_flag_clicked\ndef on_flag():\n    move(10\n    say("unfinished")\n');
        // the blocks are still the last valid state
        expect((await scriptsXML(page))[0]).toContain('<block s="forward"><l>10</l></block>');
        // finishing the line makes it blocks
        await editor(page).fill('@when_flag_clicked\ndef on_flag():\n    move(10)\n    say("finished")\n');
        await settled(page);
        expect((await scriptsXML(page))[0]).toContain('<block s="bubble"><l>finished</l></block>');
    });

    test('a save to the cloud and a load from it lose nothing', async ({ page }) => {
        await editor(page).fill(PROGRAM);
        await settled(page);
        await page.evaluate(() => window.CodePane.project.addFile(
            'helpers.py', 'ANSWER = 42\n', { activate: false }));
        // a cloud that keeps what it is sent, the way Snap!Cloud does
        const saved = await ideEval(page, ide => new Promise(resolve => {
            window.pyTestCloud = {};
            ide.cloud.saveProject = (name, body, onSuccess) => {
                window.pyTestCloud[name] = '<snapdata remixID="' +
                    (body.remixID || '') + '">' + body.xml + body.media +
                    '</snapdata>';
                onSuccess('saved to the cloud');
                resolve({ name, keys: Object.keys(body).sort() });
            };
            ide.saveProjectToCloud('python in the cloud');
        }));
        expect(saved).toEqual({
            name: 'python in the cloud',
            keys: ['media', 'notes', 'remixID', 'thumbnail', 'xml']
        });
        expect(await ideEval(page, ide => ide.scene.hasUnsavedEdits)).toBe(false);
        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => editor(page).inputValue()).toBe('');
        // what "Open… > Cloud" does with the project it is sent
        await ideEval(page, ide => ide.rawOpenCloudDataString(
            window.pyTestCloud['python in the cloud']));
        await expect(editor(page)).toHaveValue(PROGRAM, { timeout: 20000 });
        expect(await tabs(page)).toEqual(['Global', 'Stage', 'Sprite', 'helpers.py']);
        expect(await ideEval(page, ide => ide.getProjectName())).toBe('python in the cloud');
        await adopted(page);
        expect(await generated(page)).toBe(PROGRAM);
    });
});

test.describe('python project: one project after another', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
    });

    const upToDate = page => page.evaluate(() => {
        const ide = world.children.find(m => m instanceof IDE_Morph);
        return ide.globalVariables === window.CodePane.project.variablesSeen;
    });

    test('the pane shows a project as soon as Snap! has it: what is typed then is its code', async ({ page }) => {
        await editor(page).fill('move(10)\n');
        await settled(page);
        expect((await scriptsXML(page)).length).toBe(1);
        // a new project - and no waiting for the pane to notice
        await ideEval(page, ide => ide.newProject());
        expect(await upToDate(page)).toBe(true);
        expect(await editor(page).inputValue()).toBe('');
        await editor(page).fill('say("the new one")\n');
        await settled(page);
        await expect(editor(page)).toHaveValue('say("the new one")\n');
        expect(await scriptsXML(page)).toEqual([
            expect.stringContaining('<block s="bubble"><l>the new one</l></block>')]);
        // one that is opened, and Snap! rebuilding itself around it
        const xml = await projectXML(page);
        await ideEval(page, ide => ide.newProject());
        await ideEval(page, (ide, source) => ide.openProjectString(source), xml);
        expect(await upToDate(page)).toBe(true);
        expect(await editor(page).inputValue()).toBe('say("the new one")\n');
        await ideEval(page, ide => ide.refreshIDE());
        expect(await upToDate(page)).toBe(true);
        await editor(page).fill('say("and after")\n');
        await settled(page);
        expect(await scriptsXML(page)).toEqual([
            expect.stringContaining('<block s="bubble"><l>and after</l></block>')]);
    });

    test('what was typed for one project never becomes blocks of the next', async ({ page }) => {
        await editor(page).fill('move(10)\n');
        await settled(page);
        // typed - and before the blocks have followed, another project is
        // there, with a sprite of the same name
        await editor(page).fill('move(10)\nsay("for the last one")\n');
        await ideEval(page, ide => ide.newProject());
        expect(await editor(page).inputValue()).toBe('');
        // (longer than the blocks take to follow the text)
        await page.waitForTimeout(await page.evaluate(() =>
            window.CodePane.project.pushDelay + window.CodePane.project.pollInterval + 300));
        expect(await scriptsXML(page)).toEqual([]);
        await expect(editor(page)).toHaveValue('');
        expect(await ideEval(page, ide => ide.scene.hasUnsavedEdits)).toBe(false);
    });
});

test.describe('python project: saved by the first version', () => {
    test('its python blocks get their inputs when the project is opened, and run as before', async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
        const result = () => ideEval(page, ide =>
            String(ide.globalVariables.getVar('result')));
        const pythonBlocks = () => ideEval(page, ide =>
            ide.stage.globalBlocks.map(each => each.blockSpec())
                .filter(spec => /^python/.test(spec)).sort());
        // such a project: the old definitions, a script that uses them
        const xml = await ideEval(page, (ide, arg) => {
            ide.rawOpenBlocksString(arg.blocks, '', true);
            ide.globalVariables.addVar('result', 0);
            ide.serializer.scene = new Scene(ide.stage);
            try {
                ide.currentSprite.synchScriptsFrom(arg.scripts);
            } finally {
                ide.serializer.scene = new Scene();
            }
            return ide.getProjectXML();
        }, {
            blocks: FIRST_VERSION_BLOCKS,
            scripts: '<scriptsonly app="Snap! tests" version="2"><script x="20" y="20">' +
                '<block s="receiveGo"></block>' +
                '<custom-block s="python %code"><l>import math&#xD;whole = math.floor(2.5)</l></custom-block>' +
                '<block s="doSetVar"><l>result</l>' +
                '<custom-block s="python value %code"><l>whole + 1</l></custom-block></block>' +
                '</script></scriptsonly>'
        });
        expect(xml).toContain('<block-definition s="python %&apos;code&apos;" type="command"');
        expect(xml).toContain('<custom-block s="python %code"><l>import math');

        await ideEval(page, (ide, project) => ide.rawOpenProjectString(project), xml);
        await expect.poll(pythonBlocks)
            .toEqual(['python %code %group%s%s', 'python value %code %group%s%s']);
        // the blocks in the scripts followed, their code is what it was
        expect((await scriptsXML(page)).join('')).toBe('<script><block s="receiveGo"></block>' +
            '<custom-block s="python %code %group%s%s"><l>import math&#xD;whole = math.floor(2.5)</l><list></list></custom-block>' +
            '<block s="doSetVar"><l>result</l>' +
            '<custom-block s="python value %code %group%s%s"><l>whole + 1</l><list></list></custom-block></block></script>');
        // the text shows their code, not a call of a block named python
        await expect(editor(page)).toHaveValue([
            '@when_flag_clicked',
            'def on_flag():',
            '    global result',
            '    import math',
            '    whole = math.floor(2.5)',
            '    result = whole + 1',
            ''
        ].join('\n'));
        // and they run (once the project may run Python: spec 85)
        await allowPython(page);
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(result).toBe('3');
    });

    test('a script that calls the old primitives by name still works', async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
        await ideEval(page, ide => ide.globalVariables.addVar('result', 0));
        await setScripts(page, '<block s="receiveGo"></block>' +
            '<block s="doApplyExtension"><l>py_exec(code)</l><list><l>marker = 41 + 1</l></list></block>' +
            '<block s="doSetVar"><l>result</l>' +
            '<block s="reportApplyExtension"><l>py_eval(code)</l><list><l>marker * 2</l></list></block></block>');
        await ideEval(page, ide => ide.runScripts());
        await expect.poll(() => ideEval(page, ide =>
            String(ide.globalVariables.getVar('result')))).toBe('84');
    });
});

test.describe('python project: in Snap! itself', () => {
    test('snap.html opens the project, loads the extension it names, and shows the text', async ({ page }) => {
        // make the project in the Python page ...
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
        await editor(page).fill(PROGRAM);
        await settled(page);
        const xml = await projectXML(page);
        // ... and open it in plain Snap!
        await configurePython(page, TEXTAREA.config);
        await loadSnap(page);
        expect(await page.evaluate(() => typeof window.SnapPython)).toBe('undefined');
        await ideEval(page, (ide, source) => ide.openProjectString(source), xml);
        await waitForPane(page);
        await expect(editor(page)).toHaveValue(PROGRAM, { timeout: 20000 });
        // the palette does not show the hidden variables
        const visible = await ideEval(page, ide => ide.currentSprite
            .freshPalette('variables').contents.children
            .filter(morph => morph instanceof BlockMorph &&
                morph.selector === 'reportGetVar')
            .map(morph => morph.blockSpec));
        expect(visible).toEqual(['steps']);
    });

    test('Snap! without the extension keeps what it does not know', async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
        await editor(page).fill(PROGRAM);
        await settled(page);
        const xml = await projectXML(page);
        const state = await ideEval(page, ide =>
            ide.globalVariables.vars.__python__.value);
        // a Snap! that cannot get the extension at all
        await page.route('**/libraries/python/**', route => route.abort());
        await loadSnap(page);
        await ideEval(page, (ide, source) => ide.openProjectString(source), xml);
        await page.waitForFunction(() => {
            const ide = world.children.find(m => m instanceof IDE_Morph);
            return !!ide.globalVariables.vars.__python__;
        }, null, { timeout: 20000 });
        // the scripts are ordinary blocks (Python-only code sits in
        // custom blocks of the project) ...
        const scripts = await ideEval(page, ide => ide.currentSprite.scripts
            .children.filter(morph => morph instanceof BlockMorph).length);
        expect(scripts).toBe(2);
        // ... and saving again carries the Python state along untouched
        const again = await projectXML(page);
        expect(await ideEval(page, ide =>
            ide.globalVariables.vars.__python__.value)).toBe(state);
        expect(again).toContain('<variable name="__python__" hidden="true">');
        expect(again).toContain('<variable name="__module__python__" hidden="true">');
    });
});

test.describe('python project: views, the green flag, the stop sign', () => {
    test.beforeEach(async ({ page }) => {
        await loadPython(page, TEXTAREA);
        await loadRuntime(page);
    });

    const view = page => page.evaluate(() => window.CodePane.pane.view);
    const runs = page => page.evaluate(() => window.SnapPython.runtime.runCount);
    const idle = page => page.waitForFunction(() => {
        const ide = world.children.find(m => m instanceof IDE_Morph);
        return window.SnapPython.runtime.state === 'idle' &&
            !window.SnapPython.scheduler.threads.size &&
            ide.stage.threads.processes.length === 0;
    }, null, { timeout: 20000 });

    test('Code only is a Python editor with a stage; the view is saved with the project', async ({ page }) => {
        await editor(page).fill('move(10)\n');
        await settled(page);
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Code only' }));
        expect(await view(page)).toBe('code');
        // the blocks are out of the way, the stage is there
        const shown = await ideEval(page, ide => ({
            appMode: ide.isAppMode,
            palette: ide.palette.isVisible,
            stage: ide.stage.isVisible
        }));
        expect(shown).toEqual({ appMode: true, palette: false, stage: true });
        expect(await ideEval(page, ide =>
            window.CodePane.project.store.get(ide, 'view'))).toBe('code');
        const xml = await projectXML(page);
        // back in the other view, a new project
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Blocks and code' }));
        expect(await view(page)).toBe('split');
        expect(await ideEval(page, ide => ide.isAppMode)).toBe(false);
        await ideEval(page, ide => ide.newProject());
        await expect.poll(() => editor(page).inputValue()).toBe('');
        expect(await view(page)).toBe('split');
        // the saved project comes back the way it was left
        await openProject(page, xml);
        await expect.poll(() => view(page)).toBe('code');
        await expect(editor(page)).toHaveValue('move(10)\n');
        await expect(page.getByRole('toolbar', { name: 'Code pane' })
            .getByRole('button', { name: 'Code only' }))
            .toHaveAttribute('aria-pressed', 'true');
    });

    test('the green flag runs the blocks next to the code, and the Python program in the Python view', async ({ page }) => {
        await editor(page).fill([
            'move(10)',
            'print("started")',
            '',
            '@when_flag_clicked',
            'def on_flag():',
            '    print("flag handler")',
            ''
        ].join('\n'));
        await settled(page);
        // Blocks and code: Snap! runs its scripts, as always
        const before = await runs(page);
        await ideEval(page, ide => ide.pressStart());
        await expect.poll(() => consoleText(page)).toContain('flag handler\n');
        await idle(page);
        expect(await runs(page)).toBe(before);
        expect(await ideEval(page, ide => Math.round(ide.currentSprite.xPosition()))).toBe(10);
        expect((await consoleText(page)).split('\n').sort())
            .toEqual(['', 'flag handler', 'started']);
        // Code only: the flag is "Run"
        await page.evaluate(() => {
            window.CodePane.pane.clearConsole();
            window.CodePane.pane.setView('code');
        });
        await ideEval(page, ide => {
            ide.currentSprite.gotoXY(0, 0);
            ide.pressStart();
        });
        await expect.poll(() => runs(page)).toBe(before + 1);
        await expect.poll(() => consoleText(page)).toBe('started\nflag handler\n');
        await idle(page);
        await expect(page.locator('#cp-status')).toHaveText('Finished');
        expect(await ideEval(page, ide => Math.round(ide.currentSprite.xPosition()))).toBe(10);
        // Run is Python in either view
        await page.evaluate(() => window.CodePane.pane.setView('split'));
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
        await expect.poll(() => runs(page)).toBe(before + 2);
    });

    test('one engine at a time, and the stop sign stops either', async ({ page }) => {
        await editor(page).fill([
            '@when_key_pressed("space")',
            'def on_space():',
            '    print("space")',
            '',
            '@when_flag_clicked',
            'def on_flag():',
            '    while True:',
            '        turn_right(1)',
            ''
        ].join('\n'));
        await settled(page);
        // the Python program runs ...
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
        await expect.poll(() => runState(page)).toBe('running');
        expect(await ideEval(page, ide => ide.stage.threads.processes.length)).toBe(0);
        // ... while it does, a key is Python's alone
        await ideEval(page, ide => ide.stage.fireKeyEvent('space', true));
        await expect.poll(() => consoleText(page)).toBe('space\n');
        // the green flag (blocks and code): the blocks take over
        await ideEval(page, ide => ide.pressStart());
        await expect.poll(() => runState(page)).toBe('idle');
        await expect.poll(() => ideEval(page, ide =>
            ide.stage.threads.processes.length)).toBe(1);
        expect(await page.evaluate(() => window.SnapPython.scheduler.threads.size)).toBe(0);
        // Run: Python takes over from the blocks
        await press(page.getByRole('toolbar', { name: 'Code pane' }).getByRole('button', { name: 'Run' }));
        await expect.poll(() => runState(page)).toBe('running');
        await expect.poll(() => ideEval(page, ide => ide.stage.threads.processes
            .filter(process => process.isRunning()).length)).toBe(0);
        // Snap!'s stop sign stops Python, too
        await ideEval(page, ide => ide.stopAllScripts());
        await expect.poll(() => runState(page)).toBe('idle');
        // (the script is told to stop and ends at its next step)
        await expect.poll(() => page.evaluate(() =>
            window.SnapPython.scheduler.threads.size)).toBe(0);
        const direction = await ideEval(page, ide => ide.currentSprite.direction());
        await page.waitForTimeout(200);
        expect(await ideEval(page, ide => ide.currentSprite.direction())).toBe(direction);
    });
});
