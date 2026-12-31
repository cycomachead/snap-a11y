// The table of "every block as Python" for the manual
// (docs/python/manual/reference.md). It is made from the live block map,
// so the manual cannot say something the translation does not do:
// tools/docs-reference.js writes the file, 88-python-docs.spec.js checks
// that the file is what would be written now.

const HEADER = `---
title: "The snap module: every block as Python"
short_title: Block by block
---

Each block of Snap<em>!</em>'s palette has a spelling in Python. Most are
functions of the \`snap\` module — which every document of a project can
use without importing it — and some are Python's own syntax. This table is
generated from the block map the translation itself uses
(\`libraries/python/blockmap.js\`), by \`npm run docs:reference\` in
\`tests/\`.

In the examples \`a\`, \`b\`, \`c\` stand for whatever is put into an empty
slot; other values are the block's defaults.

:::{note}
The functions act on the sprite the code belongs to. To address another
one: \`Sprite("name").move(10)\`.
:::
`;

/**
 * Build the Markdown of the reference page from the block map of the
 * page (python.html must be loaded).
 */
async function buildReference(page) {
    const data = await page.evaluate(() => {
        const ide = window.SnapPython.ide,
            map = window.SnapPython.blockmap,
            sprite = ide.currentSprite,
            blocks = SpriteMorph.prototype.blocks,
            categories = SpriteMorph.prototype.categories.slice(),
            rows = {},
            hats = [];

        function label(spec) {
            return map.specWords(spec).map(word => {
                if (word[0] === '$') {
                    // a picture in the label
                    return {
                        $clockwise: '↻',
                        $counterclockwise: '↺',
                        $greenflag: '⚑',
                        $flag: '⚑'
                    }[word.split('-')[0]] || '';
                }
                if (word[0] !== '%' || word.length === 1) { return word; }
                const slot = map.slot(word);
                switch (slot.kind) {
                case 'boolean':
                    return '⟨ ⟩';
                case 'cslot':
                    return '[ … ]';
                case 'ring':
                case 'ringslot':
                    return '(λ)';
                case 'multi':
                    // a slot that takes any number of inputs
                    return slot.infix ? '( ) ' + slot.infix + ' ( ) ◂▸' :
                        '( ) ◂▸';
                case 'upvar':
                    return '(name)';
                case 'list':
                    return '(☰)';
                case 'option':
                case 'variable':
                    return '[ ▾]';
                case 'color':
                    return '(■)';
                default:
                    return '( )';
                }
            }).filter(word => word !== '').join(' ');
        }

        function example(selector) {
            // the block with its defaults; what is empty gets a, b, c
            const block = sprite.blockForSelector(selector, true),
                names = ['a', 'b', 'c', 'd', 'e'];
            let next = 0;
            const fill = holder => holder.inputs().forEach(input => {
                if (input instanceof MultiArgMorph) {
                    fill(input);
                } else if (input instanceof InputSlotMorph &&
                        !(input instanceof TemplateSlotMorph) &&
                        !input.isReadOnly && input.isEmptySlot() &&
                        next < names.length) {
                    holder.replaceInput(input,
                        sprite.variableBlock(names[next]));
                    next += 1;
                } else if (input instanceof BooleanSlotMorph &&
                        input.isEmptySlot() && next < names.length) {
                    holder.replaceInput(input,
                        sprite.variableBlock(names[next]));
                    next += 1;
                }
            });
            fill(block);
            sprite.scripts.add(block);
            let text;
            try {
                text = window.SnapPython.generate(sprite, ide).text;
            } finally {
                block.destroy();
            }
            const lines = text.replace(/\n$/, '').split('\n'),
                start = lines.findIndex(line => line.startsWith('def '));
            return lines.slice(start + 1)
                .map(line => line.replace(/^ {4}/, ''))
                .join('\n')
                .replace(/^return /, '');
        }

        sprite.scripts.children.slice().forEach(morph => morph.destroy());
        Object.keys(blocks).forEach(selector => {
            const info = blocks[selector];
            if (info.type === 'ring' || map.legacy.has(selector) ||
                    info.category === 'other' && !info.spec) {
                return;
            }
            if (info.type === 'hat') {
                hats.push([label(info.spec), map.hats[selector] ||
                    'when_hat("' + selector + '", …)']);
                return;
            }
            let code;
            try {
                code = example(selector);
            } catch (err) {
                code = map.pyName(selector) + '(…)';
            }
            (rows[info.category] = rows[info.category] || []).push(
                [label(info.spec), code, info.type]);
        });
        return {
            categories: categories.filter(name => rows[name])
                .concat(Object.keys(rows).filter(name =>
                    !categories.includes(name))),
            rows,
            hats
        };
    });

    const cell = text => String(text).replace(/\|/g, '\\|').replace(/\n/g, '<br>');
    const code = text => text.split('\n').map(line =>
        '`' + line.replace(/`/g, '\\`') + '`').join('<br>');
    let out = HEADER + '\n## Scripts and their hat blocks\n\n' +
        'A script is a function; its hat block is a decorator. A script without\n' +
        'a hat is `@script`. See [](blocks-and-code.md).\n\n' +
        '| Hat block | Decorator |\n| --- | --- |\n' +
        data.hats.map(([label, name]) =>
            `| ${cell(label)} | \`@${name}\` |`).join('\n') + '\n';
    data.categories.forEach(category => {
        out += `\n## ${category[0].toUpperCase()}${category.slice(1)}\n\n` +
            '| Block | Python |\n| --- | --- |\n' +
            data.rows[category].map(([label, text]) =>
                `| ${cell(label)} | ${code(text)} |`).join('\n') + '\n';
    });
    return out;
}

module.exports = { buildReference };
