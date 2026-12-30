"""Tolerant XHTML parsing, block extraction, and text-segment -> Location mapping."""
from __future__ import annotations

import codecs
import html.entities
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Iterator

from lxml import etree, html as lxml_html

from .location import Location

BLOCK_TAGS = frozenset({"p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote",
                        "dt", "dd", "td", "th", "pre", "div"})
_XML_ENTS = {"amp", "lt", "gt", "quot", "apos"}
# Comments, CDATA and script/style are matched (and left alone) so only real
# text-level entities are rewritten.
_ENT = re.compile(
    rb"<!--.*?-->|<!\[CDATA\[.*?\]\]>|<(script|style)\b.*?</\1\s*>|&([A-Za-z][A-Za-z0-9]*);",
    re.S | re.I,
)
_META = re.compile(rb"""<meta[^>]+charset\s*=\s*["']?([\w.:-]+)""", re.I)
_DECL = re.compile(rb"""^\s*<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']""", re.I)


def _local(el) -> str:
    tag = el.tag
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _replace_entity(m: re.Match) -> bytes:
    if m.group(2) is None:
        return m.group(0)
    name = m.group(2).decode()
    if name in _XML_ENTS:
        return m.group(0)
    cp = html.entities.name2codepoint.get(name)
    # numeric reference works whatever the document's declared encoding is
    return f"&#{cp};".encode("ascii") if cp else m.group(0)


def _guess_encoding(data: bytes) -> str:
    if data.startswith(codecs.BOM_UTF8):
        return "utf-8"
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return "utf-16"
    for rx in (_DECL, _META):
        m = rx.search(data[:2048])
        if m:
            enc = m.group(1).decode("ascii")
            try:
                codecs.lookup(enc)
                return enc
            except LookupError:
                pass
    return "utf-8"


def _body(root):
    if root is None:
        return None
    if _local(root) == "body":
        return root
    for el in root.iter():
        if _local(el) == "body":
            return el
    return None


def parse_xhtml(data: bytes):
    """Return the <body> element. Strict XML first (entities fixed up); on failure
    fall back to the HTML parser, which repairs unclosed tags like <p>."""
    try:
        root = etree.fromstring(
            _ENT.sub(_replace_entity, data),
            etree.XMLParser(recover=False, resolve_entities=False, no_network=True),
        )
        body = _body(root)
        if body is not None:
            return body
    except etree.XMLSyntaxError:
        pass
    try:
        root = lxml_html.document_fromstring(
            data, parser=lxml_html.HTMLParser(encoding=_guess_encoding(data)))
    except (etree.ParserError, etree.XMLSyntaxError) as e:
        raise ValueError(f"unparseable XHTML: {e}") from e
    body = _body(root)
    if body is None:
        raise ValueError("no <body> found")
    return body


@dataclass(frozen=True)
class Segment:
    start: int
    end: int
    path: str
    text_index: int


@dataclass
class Block:
    element: object
    path: str
    text: str
    segments: list[Segment] = field(default_factory=list)


def _is_element(el) -> bool:
    return isinstance(el.tag, str)


def _steps_under(parent) -> dict:
    """Path step of every element child of `parent` (`/p[3]`; no number for an only child)."""
    kids = [(c, _local(c)) for c in parent if _is_element(c)]
    total = Counter(tag for _, tag in kids)
    seen: Counter = Counter()
    out = {}
    for c, tag in kids:
        seen[tag] += 1
        out[c] = f"/{tag}[{seen[tag]}]" if total[tag] > 1 else f"/{tag}"
    return out


def _path(el, body, memo: dict) -> str:
    """`memo` (parent -> steps of its children) is shared across one document: counting the
    siblings anew for each element made large flat files quadratic."""
    steps = []
    while el is not None and el is not body:
        parent = el.getparent()
        if parent is None:
            steps.append(f"/{_local(el)}")
            break
        if parent not in memo:
            memo[parent] = _steps_under(parent)
        steps.append(memo[parent][el])
        el = parent
    return "".join(reversed(steps))


def _has_block_descendant(el) -> bool:
    return any(_is_element(d) and _local(d) in BLOCK_TAGS for d in el.iterdescendants())


def _pieces(el) -> Iterator[tuple[object, int, str]]:
    """Yield (owner element, 1-based text index, text) in document order."""
    def walk(e):
        idx = 0
        if e.text:
            idx += 1
            yield e, idx, e.text
        for child in e:
            if _is_element(child):
                yield from walk(child)
            if child.tail:
                idx += 1
                yield e, idx, child.tail
    yield from walk(el)


def iter_blocks(body) -> Iterator[Block]:
    memo: dict = {}
    for el in body.iter():
        if not _is_element(el) or _local(el) not in BLOCK_TAGS or _has_block_descendant(el):
            continue
        parts, segs, pos = [], [], 0
        for owner, idx, text in _pieces(el):
            segs.append(Segment(pos, pos + len(text), _path(owner, body, memo), idx))
            parts.append(text)
            pos += len(text)
        yield Block(el, _path(el, body, memo), "".join(parts), segs)


def block_location(block: Block, spine: int, href: str, char_offset: int) -> Location:
    if not block.segments:
        raise ValueError("block has no text")
    if not 0 <= char_offset <= len(block.text):
        raise ValueError("offset outside block")
    seg = block.segments[-1]
    for s in block.segments:
        if s.start <= char_offset < s.end:
            seg = s
            break
    return Location(spine, href, seg.path, seg.text_index, char_offset - seg.start)


_SPACES = set("              　")
_ZERO = set("﻿​‌‍⁠")


def norm_for_match(text: str) -> tuple[str, list[int]]:
    out, mapping = [], []
    for i, ch in enumerate(text):
        if ch in _ZERO:
            continue
        out.append(" " if ch in _SPACES else ch)
        mapping.append(i)
    return "".join(out), mapping
