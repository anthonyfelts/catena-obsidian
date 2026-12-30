"""Bible EPUB parser: chapters and verses with exact EPUB locations, and the verse map."""
from __future__ import annotations

import re
import warnings
import zipfile
from dataclasses import dataclass, field

from lxml.cssselect import CSSSelector

from . import progress
from .canon import BOOKS, resolve_book
from .dom import Segment, iter_blocks, parse_xhtml
from .epub import Epub
from .location import Location
from .profile import EPUB_NS, BibleProfile
from .versification import canonical

_OPS = "{%s}" % EPUB_NS["epub"]
_VERSE_ID = re.compile(r"^v(\d{2})(\d{3})(\d{3})$")
_CHAPTER_HEAD = re.compile(r"(.+?)\s+(\d+)\b")
_HEADING_TAGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
# Everything from the first match on is apparatus, not Bible text, for the rest of the
# spine item: EPUB 3 footnotes, and the "Chapter N" label NASB 2020 puts before them.
_CUTOFF = "[epub|type~='footnote'], p.footnote"
# A section heading with this text starts ESV's per-book footnote list.
_FOOTNOTE_HEADINGS = frozenset({"footnotes"})


@dataclass
class Verse:
    number: int
    text: str
    start: Location
    end: Location
    heading: str | None = None


@dataclass
class Chapter:
    book: str
    chapter: int
    verses: list[Verse] = field(default_factory=list)


def _sel(selectors) -> CSSSelector | None:
    selectors = [s for s in selectors if s]
    return CSSSelector(", ".join(selectors), namespaces=EPUB_NS) if selectors else None


def _normalize(body) -> None:
    """Drop the XHTML namespace from tags and give HTML-parsed `epub:type` attributes their
    namespace, so CSS selectors work on both parse paths. Paths and text are unchanged."""
    for el in body.iter():
        if not isinstance(el.tag, str):
            continue
        if "}" in el.tag:
            el.tag = el.tag.rsplit("}", 1)[1]
        if "epub:type" in el.attrib:
            el.set(_OPS + "type", el.attrib.pop("epub:type"))


def _matches(sel, body) -> set:
    return set(sel(body)) if sel is not None else set()


def _text(el, skip: set) -> str:
    """Whitespace-collapsed text of el, leaving out skipped subtrees."""
    parts = []

    def walk(e):
        if e in skip:
            return
        if e.text:
            parts.append(e.text)
        for c in e:
            if isinstance(c.tag, str):
                walk(c)
            if c.tail:
                parts.append(c.tail)
    walk(el)
    return " ".join("".join(parts).split())


def _events(block_el):
    """Yield ("open", element) and ("text", innermost element) in document order; text
    events line up one-to-one with dom.Block.segments."""
    def walk(e):
        yield "open", e
        if e.text:
            yield "text", e
        for c in e:
            if isinstance(c.tag, str):
                yield from walk(c)
            if c.tail:
                yield "text", e
    yield from walk(block_el)


@dataclass
class _Piece:
    spine: int
    href: str
    seg: Segment
    text: str
    block_start: bool


class _Builder:
    def __init__(self) -> None:
        self.chapters: list[Chapter] = []
        self.chapter: Chapter | None = None
        self.pieces: list[_Piece] | None = None  # pieces of the open verse
        self.number = 0
        self.heading: str | None = None
        self.verse_heading: str | None = None

    def close_verse(self) -> None:
        if self.pieces is not None and self.chapter is not None:
            v = _make_verse(self.number, self.pieces, self.verse_heading)
            if v is not None:
                self.chapter.verses.append(v)
        self.pieces = None

    def end_chapter(self) -> None:
        self.close_verse()
        self.chapter = None

    def start_chapter(self, book: str, chapter: int) -> None:
        self.close_verse()
        self.chapter = Chapter(book, chapter)
        self.chapters.append(self.chapter)

    def start_verse(self, number: int) -> None:
        self.close_verse()
        if self.chapter is None:
            return
        self.number, self.pieces = number, []
        self.verse_heading, self.heading = self.heading, None

    def add(self, piece: _Piece) -> None:
        if self.pieces is not None:
            self.pieces.append(piece)


def _make_verse(number: int, pieces: list[_Piece], heading: str | None) -> Verse | None:
    raw, first = [], True
    for p in pieces:
        if p.block_start and not first:
            raw.append(" ")
        raw.append(p.text)
        first = False
    text = " ".join("".join(raw).split())
    if not text:
        return None
    start = end = None
    for p in pieces:
        stripped = p.text.lstrip()
        if stripped:
            off = len(p.text) - len(stripped)
            start = Location(p.spine, p.href, p.seg.path, p.seg.text_index, off)
            break
    for p in reversed(pieces):
        stripped = p.text.rstrip()
        if stripped:
            end = Location(p.spine, p.href, p.seg.path, p.seg.text_index, len(stripped))
            break
    return Verse(number, text, start, end, heading)


def _is_digits(s: str) -> bool:
    s = s.strip()
    return s.isascii() and s.isdigit()


def parse_bible(epub: Epub, profile: BibleProfile) -> list[Chapter]:
    if profile.strategy not in ("heading", "verse-id"):
        raise ValueError(f"unknown Bible strategy {profile.strategy!r}")
    by_id = profile.strategy == "verse-id"
    sel_chapter = _sel([profile.chapter_heading]) if not by_id else None
    sel_section = _sel([profile.section_heading])
    sel_marker = _sel(profile.verse_markers)
    sel_skip = _sel(profile.skip)
    sel_cut = _sel([_CUTOFF])
    b = _Builder()

    for item in epub.spine:
        progress.report("Reading the Bible", item.index + 1, len(epub.spine))
        if "html" not in item.media_type:
            continue
        try:
            body = parse_xhtml(epub.read(item.href))
        except (ValueError, KeyError, zipfile.BadZipFile) as e:
            warnings.warn(f"skipped unreadable spine item {item.href}: {e}", stacklevel=2)
            continue
        _normalize(body)
        skip = _matches(sel_skip, body)
        # R2: a marker counts only if its text without skipped parts is all digits
        markers = {m: int(_text(m, skip)) for m in _matches(sel_marker, body)
                   if _is_digits(_text(m, skip))}
        ids: dict = {}
        if by_id:
            for el in body.iter():
                m = _VERSE_ID.match(el.get("id", "")) if isinstance(el.tag, str) else None
                if m and int(m.group(1)) >= 1 and int(m.group(2)) >= 1 and int(m.group(3)) >= 1:
                    bk = int(m.group(1))
                    if bk <= len(BOOKS):
                        ids[el] = (BOOKS[bk - 1], int(m.group(2)), int(m.group(3)))
        if not markers and not ids:
            b.close_verse()  # not Bible text (front matter, study notes, footnote files)
            continue
        chapter_heads = _matches(sel_chapter, body)
        sections = _matches(sel_section, body)
        cuts = sel_cut(body) if sel_cut is not None else []
        order = {el: i for i, el in enumerate(body.iter())}
        cut_at = min((order[c] for c in cuts), default=None)
        excluded = skip | set(markers) | set(ids) | chapter_heads | sections

        stop = False
        for block in iter_blocks(body):
            if stop or (cut_at is not None and order[block.element] >= cut_at):
                break
            if block.element not in chapter_heads and _is_chapter_label(block, skip, markers, ids):
                continue
            segs = iter(block.segments)
            first_text = True
            for kind, el in _events(block.element):
                if kind == "open":
                    if cut_at is not None and order[el] >= cut_at:
                        stop = True
                        break
                    if el in chapter_heads:
                        b.end_chapter()
                        b.heading = None
                        m = _CHAPTER_HEAD.match(_text(el, skip))
                        book = resolve_book(m.group(1)) if m else None
                        if book is not None:
                            b.start_chapter(book, int(m.group(2)))
                    elif el in sections:
                        title = _text(el, skip)
                        if title.lower() in _FOOTNOTE_HEADINGS:
                            stop = True
                            break
                        # headings can fall mid-verse (2 Sam 12:15 NKJV): the open verse
                        # continues; the heading labels the next verse to start
                        b.heading = title or b.heading
                    elif el in ids:
                        book, ch, vs = ids[el]
                        if b.chapter is None or (b.chapter.book, b.chapter.chapter) != (book, ch):
                            b.start_chapter(book, ch)
                        b.start_verse(vs)
                    elif el in markers:
                        b.start_verse(markers[el])
                    continue
                seg = next(segs)
                if _excluded(el, block.element, excluded):
                    continue
                b.add(_Piece(item.index, item.href, seg,
                             block.text[seg.start:seg.end], first_text))
                first_text = False
        if stop:
            b.close_verse()
    b.close_verse()
    return [c for c in b.chapters if c.verses]


def _is_chapter_label(block, skip: set, markers: dict, ids: dict) -> bool:
    """A marker-free block reading just "<book> <n>" (NKJV's p.cn) labels a chapter."""
    if any(d in markers or d in ids for d in block.element.iter()):
        return False
    m = _CHAPTER_HEAD.fullmatch(_text(block.element, skip))
    return bool(m) and resolve_book(m.group(1)) is not None


def _excluded(el, block_el, excluded: set) -> bool:
    while el is not None:
        if el in excluded or (isinstance(el.tag, str) and el.tag in _HEADING_TAGS):
            return True
        if el is block_el:
            break
        el = el.getparent()
    # the block itself may sit inside an excluded element (e.g. a heading div)
    el = block_el.getparent()
    while el is not None:
        if el in excluded:
            return True
        el = el.getparent()
    return False


def versemap_json(chapters: list[Chapter], profile: BibleProfile) -> dict:
    books: dict = {}
    for ch in chapters:
        for v in ch.verses:
            book, c, n = canonical(profile.id, ch.book, ch.chapter, v.number)
            books.setdefault(book, {}).setdefault(str(c), {})[str(n)] = {
                "text": v.text, "start": v.start.to_json(), "end": v.end.to_json(),
                "heading": v.heading}
    return {"translation": profile.id, "label": profile.label, "books": books}
