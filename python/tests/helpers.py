import textwrap
import xml.etree.ElementTree as ET

from snap_python import to_blocks, to_python


def dedent(src):
    return textwrap.dedent(src).lstrip('\n')


def blocks(src, **kw):
    result = to_blocks(dedent(src), **kw)
    assert result.ok, result.diagnostics
    return result


def scripts_xml(src, **kw):
    """Just the <scripts> part of the bundle, for compact assertions."""
    root = ET.fromstring(blocks(src, **kw).xml)
    return ''.join(ET.tostring(s, encoding='unicode')
                   for s in root.find('scripts'))


def selectors(src, **kw):
    root = ET.fromstring(blocks(src, **kw).xml)
    return [b.attrib.get('s') or b.attrib.get('var')
            for b in root.iter() if b.tag in ('block', 'custom-block')]


def roundtrip(src, **kw):
    return to_python(blocks(src, **kw).xml)


def body(src):
    """Python text without the `from snap import *` header."""
    lines = src.split('\n')
    while lines and (lines[0].startswith('from snap import') or
                     lines[0].startswith('import ') or not lines[0]):
        lines.pop(0)
    return '\n'.join(lines)
