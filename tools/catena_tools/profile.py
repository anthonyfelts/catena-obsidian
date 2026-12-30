"""Book profiles (steer the reference detector) and Bible profiles (publisher markup)."""
from __future__ import annotations

import json
import re
import warnings
import zipfile
from dataclasses import asdict, dataclass, field
from pathlib import Path, PurePosixPath
from typing import Callable, Literal

from lxml.cssselect import CSSSelector

from .canon import resolve_book
from .dom import iter_blocks, parse_xhtml
from .epub import Epub

EPUB_NS = {"epub": "http://www.idpf.org/2007/ops"}

_TEXT_LIMIT = 200 * 1024
_COLON = re.compile(r"\b\d+:\d+\b")
_PERIOD = re.compile(r"\b\d+\.\d+\b")
_TOC_CV = re.compile(r"^\s*(\d+):\d+")


@dataclass
class BookProfile:
    default_book: str | None
    period_is_nonbiblical: bool
    chapter_hints: dict[str, int] = field(default_factory=dict)
    # heading style of the verse sections (see sections.STYLES), "none", or None = not guessed yet
    section_style: str | None = None
    # "commentary" or "other" when the user said so, None for books imported without saying
    kind: str | None = None

    def to_json(self) -> str:
        d = asdict(self)
        if self.section_style is None:
            del d["section_style"]
        if self.kind is None:
            del d["kind"]
        return json.dumps(d, indent=2, ensure_ascii=False)

    @classmethod
    def from_json(cls, text: str) -> "BookProfile":
        d = json.loads(text)
        return cls(d["default_book"], bool(d["period_is_nonbiblical"]),
                   {k: int(v) for k, v in d["chapter_hints"].items()}, d.get("section_style"), d.get("kind"))


def _spine_text(epub: Epub) -> str:
    parts, size = [], 0
    for item in epub.spine:
        if "html" not in item.media_type:
            continue
        try:
            body = parse_xhtml(epub.read(item.href))
        except (ValueError, KeyError, zipfile.BadZipFile) as e:
            warnings.warn(f"skipped unreadable spine item {item.href}: {e}", stacklevel=3)
            continue
        # block text keeps inline markup intact ("<big>3</big>:1" -> "3:1")
        t = " ".join(b.text for b in iter_blocks(body))
        parts.append(t)
        size += len(t)
        if size >= _TEXT_LIMIT:
            break
    return " ".join(parts)[:_TEXT_LIMIT]


def guess_book_profile(epub: Epub, library_relpath: str) -> BookProfile:
    parts = PurePosixPath(library_relpath).parts
    default_book = None
    if len(parts) >= 3 and parts[0] == "commentaries":
        default_book = resolve_book(parts[1])
    hints: dict[str, int] = {}
    for entry in epub.toc():
        m = _TOC_CV.match(entry.title)
        if m and entry.href not in hints:
            hints[entry.href] = int(m.group(1))
    text = _spine_text(epub)
    colons, periods = len(_COLON.findall(text)), len(_PERIOD.findall(text))
    return BookProfile(default_book, colons > 0 and colons >= 3 * periods, hints)


def load_or_guess(path: Path, guess: Callable[[], BookProfile]) -> BookProfile:
    path = Path(path)
    if path.exists():
        return BookProfile.from_json(path.read_text(encoding="utf-8"))
    profile = guess()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(profile.to_json(), encoding="utf-8")
    return profile


@dataclass(frozen=True)
class BibleProfile:
    id: str
    label: str
    strategy: Literal["heading", "verse-id"]
    chapter_heading: str | None
    section_heading: str
    verse_markers: list[str]
    skip: list[str]


NASB2020 = BibleProfile("nasb2020", "NASB 2020", "heading", "p.head", "p.head2",
                        ["sup.calibre14", "b.calibre9"], ["a[epub|type=noteref]"])
ESV2007 = BibleProfile("esv2007", "ESV 2007", "verse-id", None, "h2.ahead-title",
                       ["b > sup"], ["sup > a[href^='#f']"])
# NKJV: p.ah = mid-chapter section heading; p.bhaft = parallel-passage refs; p.ch/p.chaft =
# Ps 119 letters and Song speaker labels; p.cs = psalm superscription (unnumbered, as ESV h3);
# p.dt/p.dtsub = Psalter book divisions.
NKJV = BibleProfile("nkjv", "NKJV", "verse-id", None, "p.ahaft, p.ah",
                    ["span.ver"], ["a.fnref", "a.enref", "span.idx", "p.bhaft", "p.bh",
                                   "p.ch", "p.chaft", "p.cs", "p.dt", "p.dtsub"])
# The EPUB made by build_bsb.py. h1/h3 need no selector: heading tags are never verse text.
BSB = BibleProfile("bsb", "BSB", "verse-id", None, "h2.section", ["sup.v"],
                   ["a.note", "p.parallel", "p.division", "p.psalm-title", "p.acrostic"])
BIBLE_PROFILES = {p.id: p for p in (NASB2020, ESV2007, NKJV, BSB)}


# What only this publisher's layout has, and how often at least, counted over the whole EPUB.
_SIGNATURES = {"nasb2020": "sup.calibre14, b.calibre9", "esv2007": "b[id^='v'] > big",
               "nkjv": "span.ver[id]", "bsb": "sup.v[id]"}
_MIN_SIGNATURE = 300


def detect_bible_profile(epub: Epub) -> BibleProfile | None:
    """The Bible profile whose markup this EPUB uses, or None. NASB's class names are generic, so it
    also needs chapter heads that name Bible chapters."""
    sels = {k: CSSSelector(v) for k, v in _SIGNATURES.items()}
    head = CSSSelector(NASB2020.chapter_heading)
    counts, heads = dict.fromkeys(sels, 0), 0
    for item in epub.spine:
        if "html" not in item.media_type:
            continue
        try:
            body = parse_xhtml(epub.read(item.href))
        except (ValueError, KeyError, zipfile.BadZipFile):
            continue
        for el in body.iter():
            if isinstance(el.tag, str) and "}" in el.tag:
                el.tag = el.tag.rsplit("}", 1)[1]
        for k, sel in sels.items():
            counts[k] += len(sel(body))
        for h in head(body):
            m = re.match(r"\s*(.+?)\s+\d+\b", "".join(h.itertext()))
            heads += bool(m and resolve_book(m[1]))
        best = max(counts, key=counts.get)
        if counts[best] >= _MIN_SIGNATURE and (best != "nasb2020" or heads >= 10):
            return BIBLE_PROFILES[best]
    return None


# Quick look at the raw bytes, so ordinary books don't pay for the full detection.
_RAW_SIGNATURE = re.compile(rb'class="(?:calibre14|calibre9|v)"|<span[^>]*\bclass="ver"|<b\b[^>]*\bid="v\d')


def is_bible(epub: Epub) -> BibleProfile | None:
    """The Bible profile this EPUB fits; None for any other book."""
    n = 0
    for item in epub.spine:
        if "html" in item.media_type:
            try:
                n += len(_RAW_SIGNATURE.findall(epub.read(item.href)))
            except (KeyError, zipfile.BadZipFile):
                continue
            if n >= _MIN_SIGNATURE:
                return detect_bible_profile(epub)
    return None
