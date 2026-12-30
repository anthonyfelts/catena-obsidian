"""Location accuracy against the real Bibles: every verse's start/end Location, resolved by an
independent walk of a fresh parse of its spine item, must bracket exactly the verse text."""
import re
from pathlib import Path

import pytest

from catena_tools.bible import parse_bible
from catena_tools.dom import parse_xhtml
from catena_tools.epub import Epub
from catena_tools.profile import BIBLE_PROFILES
from conftest import LIB

BIBLES = LIB / "bibles"
NAMES = {
    "nasb2020": "New American Standard Bible - NASB 2020 Holy Bible (The Lockman Foundation).epub",
    "esv2007": "The Holy Bible English Standard Version (ESV) (Crossway Bibles).epub",
    "nkjv": "The NKJV Study Bible [Full-Color Edition] (Thomas Nelson).epub",
}
_STEP = re.compile(r"([^\[]+)(?:\[(\d+)\])?")


def _local(tag) -> str | None:
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else None


def _text_nodes(body) -> list[tuple[object, int, str]]:
    """(owner element, 1-based index among its non-empty direct text nodes, text), doc order."""
    out = []

    def walk(el):
        idx = 0
        if el.text:
            idx += 1
            out.append((el, idx, el.text))
        for child in el:
            if isinstance(child.tag, str):
                walk(child)
            if child.tail:
                idx += 1
                out.append((el, idx, child.tail))

    walk(body)
    return out


def _resolve(body, path: str):
    el = body
    for step in path.strip("/").split("/") if path else []:
        m = _STEP.fullmatch(step)
        tag, n = m.group(1), int(m.group(2) or 1)
        el = [c for c in el if _local(c.tag) == tag][n - 1]
    return el


class _Doc:
    def __init__(self, epub: Epub, href: str):
        self.body = parse_xhtml(epub.read(href))
        self.nodes = _text_nodes(self.body)
        self.pos = {(id(o), i): k for k, (o, i, _) in enumerate(self.nodes)}

    def index(self, loc) -> int:
        return self.pos[(id(_resolve(self.body, loc.path)), loc.text_index)]


def _raw_range(epub: Epub, docs: dict, start, end) -> str:
    """The raw source text between two Locations (spanning spine items if needed)."""
    def doc(href):
        if href not in docs:
            docs.clear()  # keep memory bounded; verses are visited in document order
            docs[href] = _Doc(epub, href)
        return docs[href]

    if start.href == end.href:
        d = doc(start.href)
        ks, ke = d.index(start), d.index(end)
        if ks == ke:
            return d.nodes[ks][2][start.offset:end.offset]
        return (d.nodes[ks][2][start.offset:] + "".join(t for _, _, t in d.nodes[ks + 1:ke])
                + d.nodes[ke][2][:end.offset])
    d = _Doc(epub, start.href)
    ks = d.index(start)
    raw = d.nodes[ks][2][start.offset:] + "".join(t for _, _, t in d.nodes[ks + 1:])
    for item in epub.spine[start.spine + 1:end.spine]:
        raw += "".join(t for _, _, t in _Doc(epub, item.href).nodes)
    d = doc(end.href)
    ke = d.index(end)
    return raw + "".join(t for _, _, t in d.nodes[:ke]) + d.nodes[ke][2][:end.offset]


def _is_subsequence(needle: str, hay: str) -> bool:
    it = iter(hay)
    return all(ch in it for ch in needle)


@pytest.mark.library
@pytest.mark.parametrize("tid", sorted(NAMES))
def test_verse_locations_bracket_verse_text(tid):
    path = BIBLES / NAMES[tid]
    if not path.is_file():
        pytest.skip("library absent")
    bad: list[str] = []
    total = 0
    docs: dict = {}
    with Epub(path) as epub:
        for ch in parse_bible(epub, BIBLE_PROFILES[tid]):
            for v in ch.verses:
                total += 1
                raw = _raw_range(epub, docs, v.start, v.end)
                text = v.text.strip()
                where = f"{ch.book} {ch.chapter}:{v.number}"
                if not raw or raw[0] != text[0] or raw[-1] != text[-1]:
                    bad.append(f"edge {where}: {raw[:20]!r}…{raw[-20:]!r}")
                elif not _is_subsequence("".join(text.split()), "".join(raw.split())):
                    bad.append(f"text {where}")
    assert total > 30000
    assert bad == [], f"{len(bad)} of {total} verses: {bad[:10]}"
