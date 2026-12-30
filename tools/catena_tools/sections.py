"""Verse sections of a commentary: which part of the book comments on which verse.

Three heading styles are recognized (see STYLES):
- numbered: body paragraphs that open with a bold verse number ("43-45 This tale ...").
  The chapter comes from the nearest heading with a range ("(12:38-45)").
- verse-headings: a heading that is only a reference ("1:23"); the Bible book is a running
  value taken from the table of contents and from headings that name one ("Colossians 2").
- passage-headings: a heading ending in the default book and a range ("... REVELATION 6:5-6").

Only locations are recorded, never text. Anything whose book or chapter is not certain is
skipped and reported.
"""
from __future__ import annotations

import re
import warnings
import zipfile
from collections import Counter
from dataclasses import dataclass, field

from .canon import resolve_book
from .dom import Block, _local, block_location, iter_blocks, parse_xhtml
from .epub import Epub

STYLES = ("numbered", "verse-headings", "passage-headings")
NO_STYLE = "none"
_MIN_SECTIONS = 5  # fewer hits than this is coincidence, not a style

_H = {"h1", "h2", "h3", "h4", "h5", "h6"}
_BOLD_TAGS = {"b", "strong"}
_BOLD_CLASS = re.compile(r"bold\d*")
_ZERO = dict.fromkeys(map(ord, "\ufeff\u200b\u200c\u200d\u2060"))
_END_MATTER = re.compile(r"\b(?:index|indexes|indices|abbreviations|bibliography)\b", re.I)
_CHAPTER_LABEL = re.compile(r"(?:chapter|part)\s+[\w-]+", re.I)
_EXCURSUS = re.compile(r"excursus\b", re.I)
_ENUMERATED = re.compile(r"^\(?\w{1,4}[.)]\s")  # "(3) Divorce (5:31-32)" set as plain text
_PLAIN_LEAD = re.compile(r"^(\d{1,3}(?:[-–—]\d{1,3})?)\s+[\"“‘'A-Z]")
_NOTE = re.compile(r"^\d{1,4}[.\s]")
_VERSE_WORD = re.compile(r"^verses?\s+(\d[\d–—\-a-d, ]*?)\s*(?:\([^)]*\))?$", re.I)
_D = r"\s*[-–—]\s*"
_RANGE = r"\d{1,3}:\d{1,3}[a-d]?(?:" + _D + r"(?:\d{1,3}:)?\d{1,3}[a-d]?)?"
_PIECE = re.compile(r"(?:(\d{1,3}):)?(\d{1,3})[a-d]?(?:" + _D + r"(?:(\d{1,3}):)?(\d{1,3})[a-d]?)?")
_PAREN_RANGE = re.compile(r"\((" + _RANGE + r")\)\W*$")
_LEAD_RANGE = re.compile(r"^(" + _RANGE + r"):\s")

Point = tuple[int, int]
Range = tuple[Point, Point]


@dataclass
class SectionResult:
    sections: list[dict] = field(default_factory=list)
    verses: dict[str, list[int]] = field(default_factory=dict)
    skipped: list[dict] = field(default_factory=list)
    hits: int = 0  # blocks that show the style itself (not heading-only fallbacks)


@dataclass
class _B:
    spine: int
    href: str
    block: Block
    text: str
    tag: str
    cls: str
    bold: bool  # every visible character is bold
    in_table: bool
    lead: str  # the bold text the block opens with ("" when it does not)


def parse_labels(text: str, chapter: int | None = None) -> list[Range] | None:
    """`43-45` (with a chapter), `1:6, 10`, `1:26–27; 2:2`, `8:58–9:1`; None when not a reference."""
    out: list[Range] = []
    for piece in re.split(r"[,;]", text):
        m = _PIECE.fullmatch(piece.strip())
        if not m:
            return None
        chapter = int(m[1]) if m[1] else chapter
        if chapter is None:
            return None
        start = (chapter, int(m[2]))
        if m[4]:
            chapter = int(m[3]) if m[3] else chapter
            end = (chapter, int(m[4]))
        else:
            end = start
        if end < start:
            return None
        out.append((start, end))
    return out


# ---- reading blocks ----

def _is_bold(owner, block_el) -> bool:
    while owner is not None:
        if _local(owner) in _BOLD_TAGS or any(_BOLD_CLASS.fullmatch(c) for c in (owner.get("class") or "").split()):
            return True
        if owner is block_el:
            return False
        owner = owner.getparent()
    return False


def _clean(s: str) -> str:
    return " ".join(s.translate(_ZERO).split())


def _read_block(spine: int, href: str, block: Block) -> _B:
    el = block.element
    lead, leading, bold = [], True, True
    for t in el.xpath(".//text()"):
        s = str(t).translate(_ZERO)
        if not s.strip():
            if leading:
                lead.append(s)
            continue
        owner = t.getparent()
        if t.is_tail:
            owner = owner.getparent()
        if _is_bold(owner, el):
            if leading:
                lead.append(s)
        else:
            leading = bold = False
    return _B(spine, href, block, _clean(block.text), _local(el), el.get("class") or "",
              bold, any(_local(a) in ("td", "th") for a in (el, *el.iterancestors())),
              _clean("".join(lead)))


def _blocks(epub: Epub) -> list[_B]:
    titles: dict[str, list[str]] = {}
    for e in epub.toc():
        titles.setdefault(e.href, []).append(e.title)
    end_matter = {h for h, ts in titles.items() if all(_END_MATTER.search(t) for t in ts)}
    out: list[_B] = []
    for item in epub.spine:
        if "html" not in item.media_type or item.href in end_matter:
            continue
        try:
            body = parse_xhtml(epub.read(item.href))
        except (ValueError, KeyError, zipfile.BadZipFile) as e:
            warnings.warn(f"skipped unreadable spine item {item.href}: {e}", stacklevel=2)
            continue
        out.extend(b for x in iter_blocks(body) if (b := _read_block(item.index, item.href, x)).text)
    return out


def _in_capitals(text: str) -> bool:
    letters = [c for c in text if c.isalpha()]
    return len(text) < 130 and len(letters) >= 6 and sum(c.isupper() for c in letters) >= 0.9 * len(letters)


def _is_heading(b: _B) -> bool:
    if b.in_table:
        return False
    return (b.tag in _H or b.bold or _in_capitals(b.text) or bool(_CHAPTER_LABEL.fullmatch(b.text))
            or (len(b.text) < 120 and bool(_ENUMERATED.match(b.text) and _PAREN_RANGE.search(b.text))))


# ---- collecting ----

class _Collector:
    def __init__(self, books: dict):
        self.books = books
        self.res = SectionResult()
        self.open: dict | None = None

    def exists(self, book: str, ch: int, v: int) -> bool:
        return str(v) in self.books.get(book, {}).get(str(ch), {})

    def keys(self, book: str, ranges: list[Range]) -> list[str]:
        out = []
        for (c1, v1), (c2, v2) in ranges:
            for ch in range(c1, c2 + 1):
                for v in sorted(map(int, self.books.get(book, {}).get(str(ch), {}))):
                    k = f"{book} {ch}:{v}"
                    if (c1, v1) <= (ch, v) <= (c2, v2) and k not in out:
                        out.append(k)
        return out

    def skip(self, b: _B, label: str, why: str) -> None:
        self.close()
        self.res.skipped.append({"label": label, "href": b.href, "why": why})

    def begin(self, b: _B, book: str, label: str, ranges: list[Range]) -> bool:
        """Open a section whose heading or first paragraph is `b`."""
        self.close()
        keys = self.keys(book, ranges)
        if not keys:
            self.skip(b, label, "no such verse")
            return False
        self.open = {"book": book, "label": label, "keys": keys, "at": b, "blocks": []}
        return True

    def add(self, b: _B) -> None:
        if self.open is None:
            return
        done = self.open["blocks"]
        if done and b.spine > done[-1].spine + 1:  # an index or other left-out file lies between
            self.close()
            return
        done.append(b)

    def close(self) -> None:
        s, self.open = self.open, None
        if s is None or not s["blocks"]:
            return
        parts: list[dict] = []
        for b in s["blocks"]:
            end = _end(b)
            if parts and parts[-1]["end"]["spine"] == b.spine:
                parts[-1]["end"] = end
            else:
                parts.append({"start": _start(b), "end": end})
        n = len(self.res.sections)
        self.res.sections.append({"label": s["label"], "book": s["book"],
                                  "start": _start(s["at"]), "parts": parts})
        for k in s["keys"]:
            self.res.verses.setdefault(k, []).append(n)


def _start(b: _B) -> dict:
    return block_location(b.block, b.spine, b.href, 0).to_json()


def _end(b: _B) -> dict:
    last = block_location(b.block, b.spine, b.href, len(b.block.text) - 1)
    return last.to_json() | {"offset": last.offset + 1}


def _range_of(text: str, book: str | None) -> Range | None:
    m = _PAREN_RANGE.search(text) or _LEAD_RANGE.search(text) or _trailing(text, book)
    got = parse_labels(m[1]) if m else None
    return got[0] if got else None


def _trailing(text: str, book: str | None) -> re.Match | None:
    return re.search(rf"\b{re.escape(book)}\s+({_RANGE})\W*$", text, re.I) if book else None


def _within(inner: Range, outer: Range) -> bool:
    return outer[0] <= inner[0] and inner[1] <= outer[1]


# ---- the styles ----

def _has_lead(b: _B) -> bool:
    return (not b.in_table and not _is_heading(b) and bool(re.match(r"\d", b.lead))
            and parse_labels(b.lead, 1) is not None)


def _is_notes(bs: list[_B]) -> bool:
    return len(bs) >= 20 and sum(bool(_NOTE.match(b.text)) and not _has_lead(b) for b in bs) > 0.4 * len(bs)


def _commentary_files(blocks: list[_B]) -> set[int]:
    """Spine items that hold numbered comments: not contents pages, endnotes or appendices."""
    by_file: dict[int, list[_B]] = {}
    for b in blocks:
        by_file.setdefault(b.spine, []).append(b)
    return {n for n, bs in by_file.items() if any(map(_has_lead, bs)) and not _is_notes(bs)}


def _numbered(blocks: list[_B], book: str | None, books: dict) -> SectionResult:
    c = _Collector(books)
    if book is None:
        return c.res
    context: list[Range] = []  # enclosing headings, outermost first
    last: Point = (0, 0)
    passage: tuple[_B, Range, list[_B]] | None = None  # leaf heading with no numbered paragraph yet

    def flush_passage() -> None:
        nonlocal passage
        p, passage = passage, None
        if p and p[2]:
            c.begin(p[0], book, _label(p[1]), [p[1]])
            for x in p[2]:
                c.add(x)
            c.close()

    end: Point | None = None  # last verse of the numbered paragraph being read
    lead_cls = ""
    files = _commentary_files(blocks)
    for b in blocks:
        if b.spine not in files:
            c.close()
            flush_passage()
            end = None
            if _is_heading(b) and (rng := _range_of(b.text, book)):
                # unit titles can have a file of their own
                while context and not _within(rng, context[-1]):
                    context.pop()
                context.append(rng)
                last = min(last, rng[0]) if not rng[0] <= last <= rng[1] else last
            continue
        if _is_heading(b):
            rng = _range_of(b.text, book)
            if rng is None:
                if _EXCURSUS.match(b.text) or _CHAPTER_LABEL.fullmatch(b.text):
                    c.close()
                    flush_passage()
                    end = None
                else:  # a sub-heading: part of the comment on this verse
                    c.add(b)
                    if passage:
                        passage[2].append(b)
                continue
            c.close()
            end = None
            if passage and _within(rng, passage[1]):
                passage = None  # it has sub-headings: an introduction, not a verse section
            flush_passage()
            while context and not _within(rng, context[-1]):
                context.pop()
            context.append(rng)
            last = min(last, rng[0]) if not rng[0] <= last <= rng[1] else last
            passage = (b, rng, [])
            continue
        lead = b.lead if _has_lead(b) else ""
        if not lead and end and c.open and not b.in_table and b.cls == lead_cls and (m := _PLAIN_LEAD.match(b.text)):
            # a verse number the publisher forgot to embolden, if it is exactly the next verse
            if parse_labels(m[1], end[0])[0][0] == (end[0], end[1] + 1):
                lead = m[1]
        if lead:
            got = _place(lead, context, last)
            if passage and got and _within(got[0], passage[1]) and passage[1][0] < got[0][0]:
                # the prose before a late first number is the comment on the opening verses
                (ch, _), (to_ch, to_v) = first, before = passage[1][0], (got[0][0][0], got[0][0][1] - 1)
                if ch == to_ch and to_v >= 1:
                    passage = (passage[0], (first, before), passage[2])
                    c.close()
                    flush_passage()
            passage = None
            end = None
            if got is None:
                c.skip(b, lead, "no heading gives its chapter")
                continue
            if c.begin(b, book, _full_label(lead, got), got):
                last, end, lead_cls = got[0][0], got[-1][1], b.cls
                c.res.hits += 1
                c.add(b)
            continue
        if passage:
            passage[2].append(b)
        c.add(b)
    c.close()
    flush_passage()
    return c.res


def _place(text: str, context: list[Range], last: Point) -> list[Range] | None:
    """The label's verses in the innermost enclosing heading that contains them."""
    for outer in reversed(context):
        fits = [r for ch in range(outer[0][0], outer[1][0] + 1)
                if (r := parse_labels(text, ch)) and all(_within(x, outer) for x in r)]
        if len(fits) > 1:  # the heading spans chapters: comments run in verse order
            fits = [r for r in fits if r[0][0] >= last][:1]
        if fits:
            return fits[0]
    return None


def _label(r: Range) -> str:
    (c1, v1), (c2, v2) = r
    return f"{c1}:{v1}" + ("" if r[0] == r[1] else f"-{v2}" if c1 == c2 else f"-{c2}:{v2}")


def _full_label(text: str, ranges: list[Range]) -> str:
    return text if ":" in text else f"{ranges[0][0][0]}:{text}"


def _books_in_title(title: str) -> list[str]:
    """`Mark`; `1–2 Timothy and Titus` -> 1 Timothy, 2 Timothy, Titus; [] for other titles."""
    out = []
    for piece in re.split(r"\s*(?:,|&|\band\b)\s*", title.strip()):
        m = re.fullmatch(r"([1-3])" + _D + r"([1-3])\s+(.+)", piece)
        names = [f"{n} {m[3]}" for n in range(int(m[1]), int(m[2]) + 1)] if m else [piece]
        found = [resolve_book(n) for n in names]
        if not all(found):
            return []
        out += found
    return out


def _named_book(text: str, allowed: list[str]) -> str | None:
    """The one allowed book a heading names, alone or before a reference."""
    named = set()
    for m in re.finditer(r"((?:[1-3]\s+)?[A-Za-z]+)\.?(?=\s+\d|\s*$)", text):
        got = resolve_book(m[1].title() if m[1].isupper() else m[1])
        if got in allowed and (m.start() == 0 or text[m.end():].strip(". ")):
            named.add(got)
    return named.pop() if len(named) == 1 else None


def _verse_headings(blocks: list[_B], epub: Epub, book: str | None, books: dict) -> SectionResult:
    c = _Collector(books)

    def is_ref(text: str) -> bool:
        return ":" in text and len(text) < 40 and parse_labels(text) is not None

    classes = {b.cls for b in blocks if b.cls and b.bold and not b.in_table and is_ref(b.text)}
    by_file = {e.href: e.title for e in reversed(epub.toc())}
    allowed = [book] if book else []
    current, seen_file = book, None
    for b in blocks:
        if b.href != seen_file:
            seen_file = b.href
            if book is None and b.href in by_file:
                c.close()
                allowed = _books_in_title(by_file[b.href])
                current = allowed[0] if len(allowed) == 1 else None
        if b.in_table or not (_is_heading(b) or b.cls in classes):
            c.add(b)
            continue
        if len(allowed) > 1 and _is_heading(b):
            current = _named_book(b.text, allowed) or current
        label = b.text
        if b.cls in classes and (m := re.match(r"(.*[A-Za-z]\.?)\s+(\d.*)$", label)) and is_ref(m[2]) \
                and (named := resolve_book(m[1].rstrip("."))) in allowed:
            current, label = named, m[2]
        elif (m := _VERSE_WORD.match(label)) and current and len(books.get(current, {})) == 1:
            label = f"1:{m[1]}"
        if is_ref(label):
            if current is None:
                c.skip(b, label, "Bible book not known")
            else:
                c.begin(b, current, label, parse_labels(label))
        elif _is_heading(b):
            c.close()
        else:
            c.add(b)
    c.close()
    c.res.hits = len(c.res.sections)
    return c.res


def _passage_headings(blocks: list[_B], book: str | None, books: dict) -> SectionResult:
    c = _Collector(books)
    if book is None:
        return c.res
    rows = [(b, _trailing(b.text, book) if _is_heading(b) else None) for b in blocks]
    # the headings repeated inside passages ("Historicist", "Futurist") belong to them
    inside: Counter = Counter()
    seen = False
    for b, m in rows:
        seen = seen or m is not None
        if seen and m is None and b.tag in _H:
            inside[(b.tag, b.cls)] += 1
    inner = inside.most_common(1)[0][0] if inside else None
    for b, m in rows:
        if m is not None:
            c.begin(b, book, m[1], parse_labels(m[1]) or [])
        elif b.tag in _H and (b.tag, b.cls) != inner:
            c.close()
        else:
            c.add(b)
    c.close()
    c.res.hits = len(c.res.sections)
    return c.res


def _run(epub: Epub, blocks: list[_B], style: str, book: str | None, books: dict) -> SectionResult:
    if style == "numbered":
        return _numbered(blocks, book, books)
    if style == "verse-headings":
        return _verse_headings(blocks, epub, book, books)
    if style == "passage-headings":
        return _passage_headings(blocks, book, books)
    if style == NO_STYLE:
        return SectionResult()
    raise ValueError(f"unknown section style {style!r}: use one of {', '.join((*STYLES, NO_STYLE))}")


def find_sections(epub: Epub, style: str, default_book: str | None, books: dict) -> SectionResult:
    """`books` is the verse map's table: book -> chapter -> verse."""
    return _run(epub, _blocks(epub), style, default_book, books)


def guess_style(epub: Epub, default_book: str | None, books: dict) -> str:
    """The style that finds the most sections, or "none"."""
    blocks = _blocks(epub)
    found = {s: _run(epub, blocks, s, default_book, books).hits for s in STYLES}
    best = max(STYLES, key=lambda s: found[s])
    return best if found[best] >= _MIN_SECTIONS else NO_STYLE
