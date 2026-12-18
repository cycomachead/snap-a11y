"""A tiny intermediate representation of Snap! scripts.

Both translation directions go through these classes:

* ``py2snap`` builds IR from a Python ``ast`` and serializes it to Snap! XML
  with :func:`to_xml`;
* ``snap2py`` parses Snap! XML into IR with :func:`from_element` and then
  emits Python.

The IR mirrors Snap!'s XML vocabulary (``store.js``) one-to-one, so that
serializing never needs to know anything about block semantics.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import List, Optional, Union
import xml.etree.ElementTree as ET


# --------------------------------------------------------------------------
# nodes

@dataclass
class Lit:
    """A literal in an input slot: ``<l>value</l>``."""
    value: str = ''


@dataclass
class Opt:
    """A dropdown choice: ``<l><option>value</option></l>``."""
    value: str


@dataclass
class BoolLit:
    """A boolean toggle in a slot: ``<l><bool>true</bool></l>``."""
    value: bool


@dataclass
class Color:
    """A color slot: ``<color>r,g,b,a</color>``."""
    r: float
    g: float
    b: float
    a: float = 1


@dataclass
class Var:
    """A variable getter: ``<block var="name"/>``."""
    name: str


@dataclass
class Block:
    """A primitive block: ``<block s="selector">inputs</block>``."""
    selector: str
    inputs: List['Input'] = field(default_factory=list)
    comment: Optional[str] = None


@dataclass
class Custom:
    """A custom block call: ``<custom-block s="abstract spec">``."""
    spec: str
    inputs: List['Input'] = field(default_factory=list)
    comment: Optional[str] = None
    local: bool = False  # sprite-local block (scope="local")


@dataclass
class Script:
    """A sequence of command blocks: ``<script>…</script>``."""
    blocks: List['Input'] = field(default_factory=list)
    x: Optional[float] = None
    y: Optional[float] = None


@dataclass
class Multi:
    """A variadic input: ``<list>…</list>``."""
    items: List['Input'] = field(default_factory=list)


@dataclass
class Ring:
    """A ring (``reifyReporter`` / ``reifyPredicate`` / ``reifyScript``).

    ``body`` is a reporter (Block/Custom/Var/…) for reporter and predicate
    rings, a :class:`Script` for command rings, or ``None`` when empty.
    """
    selector: str
    body: Optional['Input'] = None
    params: List[str] = field(default_factory=list)


@dataclass
class Raw:
    """Verbatim XML we pass through untouched."""
    xml: str


Input = Union[Lit, Opt, BoolLit, Color, Var, Block, Custom, Script, Multi,
              Ring, Raw, None]


# --------------------------------------------------------------------------
# serializing (IR -> Snap! XML text)

def escape(text) -> str:
    """Escape text the way Snap!'s XML_Element.escape does.

    Snap!'s own parser only understands &amp; &apos; &quot; &lt; &gt;
    &#xD; (newline) and &#126; (tilde), so we must not emit anything else.
    """
    out = []
    for ch in str(text):
        if ch == '&':
            out.append('&amp;')
        elif ch == '<':
            out.append('&lt;')
        elif ch == '>':
            out.append('&gt;')
        elif ch == '"':
            out.append('&quot;')
        elif ch == "'":
            out.append('&apos;')
        elif ch == '\n':
            out.append('&#xD;')
        elif ch == '~':
            out.append('&#126;')
        else:
            out.append(ch)
    return ''.join(out)


def _comment_xml(comment):
    if comment is None:
        return ''
    return ('<comment w="120" collapsed="false">' + escape(comment) +
            '</comment>')


def to_xml(node: Input) -> str:
    if node is None:
        return '<l></l>'
    if isinstance(node, Lit):
        return '<l>' + escape(node.value) + '</l>'
    if isinstance(node, Opt):
        return '<l><option>' + escape(node.value) + '</option></l>'
    if isinstance(node, BoolLit):
        return '<l><bool>' + ('true' if node.value else 'false') + '</bool></l>'
    if isinstance(node, Color):
        return '<color>%s,%s,%s,%s</color>' % tuple(
            _num(v) for v in (node.r, node.g, node.b, node.a))
    if isinstance(node, Var):
        return '<block var="' + escape(node.name) + '"/>'
    if isinstance(node, Block):
        return ('<block s="' + escape(node.selector) + '">' +
                ''.join(to_xml(i) for i in node.inputs) +
                _comment_xml(node.comment) + '</block>')
    if isinstance(node, Custom):
        return ('<custom-block s="' + escape(node.spec) + '"' +
                (' scope="local"' if node.local else '') + '>' +
                ''.join(to_xml(i) for i in node.inputs) +
                _comment_xml(node.comment) + '</custom-block>')
    if isinstance(node, Script):
        pos = ''
        if node.x is not None:
            pos = ' x="%s" y="%s"' % (_num(node.x), _num(node.y))
        return ('<script' + pos + '>' +
                ''.join(to_xml(b) for b in node.blocks) + '</script>')
    if isinstance(node, Multi):
        return '<list>' + ''.join(to_xml(i) for i in node.items) + '</list>'
    if isinstance(node, Ring):
        if node.body is None:
            body = '<script></script>'
        elif isinstance(node.body, Script):
            body = to_xml(node.body)
        else:
            body = '<autolambda>' + to_xml(node.body) + '</autolambda>'
        params = '<list>' + ''.join(
            '<l>' + escape(p) + '</l>' for p in node.params) + '</list>'
        return '<block s="' + node.selector + '">' + body + params + '</block>'
    if isinstance(node, Raw):
        return node.xml
    raise TypeError('cannot serialize %r' % (node,))


def _num(value) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


# --------------------------------------------------------------------------
# parsing (Snap! XML element -> IR)

def text_of(elem) -> str:
    """Element text with Snap!'s &#xD; newlines turned back into \\n."""
    return (elem.text or '').replace('\r\n', '\n').replace('\r', '\n')


def from_element(elem) -> Input:
    tag = elem.tag
    if tag == 'l':
        option = elem.find('option')
        if option is not None:
            return Opt(text_of(option))
        boolean = elem.find('bool')
        if boolean is not None:
            return BoolLit(text_of(boolean) == 'true')
        return Lit(text_of(elem))
    if tag == 'bool':
        return BoolLit(text_of(elem) == 'true')
    if tag == 'color':
        parts = [float(p) for p in text_of(elem).split(',')]
        while len(parts) < 4:
            parts.append(1)
        return Color(*parts[:4])
    if tag == 'block':
        if 'var' in elem.attrib:
            return Var(elem.attrib['var'])
        selector = elem.attrib.get('s', '')
        if selector in ('reifyReporter', 'reifyPredicate', 'reifyScript'):
            return _ring_from(selector, elem)
        return Block(selector, [from_element(c) for c in elem
                                if c.tag != 'comment'], _comment_of(elem))
    if tag == 'custom-block':
        return Custom(elem.attrib.get('s', ''),
                      [from_element(c) for c in elem if c.tag != 'comment'],
                      _comment_of(elem), elem.attrib.get('scope') == 'local')
    if tag == 'script':
        x = elem.attrib.get('x')
        y = elem.attrib.get('y')
        return Script([from_element(c) for c in elem if c.tag != 'comment'],
                      float(x) if x is not None else None,
                      float(y) if y is not None else None)
    if tag == 'list':
        if 'struct' in elem.attrib or 'id' in elem.attrib or (
                len(elem) and elem[0].tag == 'item'):
            return Raw(ET.tostring(elem, encoding='unicode'))
        return Multi([from_element(c) for c in elem])
    if tag == 'autolambda':
        return from_element(elem[0]) if len(elem) else None
    return Raw(ET.tostring(elem, encoding='unicode'))


def _comment_of(elem):
    c = elem.find('comment')
    return text_of(c) if c is not None else None


def _ring_from(selector, elem) -> Ring:
    body = None
    params = []
    for child in elem:
        if child.tag == 'autolambda':
            body = from_element(child[0]) if len(child) else None
        elif child.tag == 'script':
            script = from_element(child)
            if script.blocks:
                if selector != 'reifyScript' and len(script.blocks) == 1:
                    body = script.blocks[0]
                else:
                    body = script
        elif child.tag == 'list':
            params = [text_of(p) for p in child]
        elif child.tag in ('block', 'custom-block'):
            body = from_element(child)
    return Ring(selector, body, params)


def parse_xml(text: str):
    """Parse Snap! XML text with ElementTree (Snap!'s escapes are standard
    XML, except that &#xD; means newline, which :func:`text_of` handles)."""
    return ET.fromstring(text)
