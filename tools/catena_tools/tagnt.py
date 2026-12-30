"""TAGNT (STEPBible Translators Amalgamated Greek NT) row parser and NA28 versification."""
from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field

BOOKS: dict[str, str] = {
    "Mat": "Matthew", "Mrk": "Mark", "Luk": "Luke", "Jhn": "John", "Act": "Acts",
    "Rom": "Romans", "1Co": "1 Corinthians", "2Co": "2 Corinthians", "Gal": "Galatians",
    "Eph": "Ephesians", "Php": "Philippians", "Col": "Colossians",
    "1Th": "1 Thessalonians", "2Th": "2 Thessalonians", "1Ti": "1 Timothy", "2Ti": "2 Timothy",
    "Tit": "Titus", "Phm": "Philemon", "Heb": "Hebrews", "Jas": "James",
    "1Pe": "1 Peter", "2Pe": "2 Peter", "1Jn": "1 John", "2Jn": "2 John", "3Jn": "3 John",
    "Jud": "Jude", "Rev": "Revelation",
}

_ROW = re.compile(
    r"^(?P<abbr>[1-3][A-Z][a-z]|[A-Z][a-z]{2})\.(?P<ch>\d+)\.(?P<v>\d+)"
    r"(?:(?P<kind>[\[\(\{])(?P<ach>\d+)\.(?P<av>\d+)[\]\)\}])?#\d+="
)
_GREEK = re.compile(r"^(?P<surface>.*?)\s*\((?P<translit>[^()]*)\)\s*$")


@dataclass(frozen=True)
class TagntWord:
    ref_book: str
    chapter: int
    verse: int
    alt: tuple[int, int] | None
    alt_kind: str | None
    surface: str
    translit: str
    gloss: str
    strongs: str
    morph: str
    lemma: str
    lemma_gloss: str
    editions: tuple[str, ...]


def _col(cols: list[str], i: int) -> str:
    return cols[i] if i < len(cols) else ""


def parse_rows(lines: Iterable[str]) -> Iterator[TagntWord]:
    for line in lines:
        m = _ROW.match(line)
        if not m:
            continue
        if m["abbr"] not in BOOKS:
            raise ValueError(f"unknown TAGNT book abbreviation: {m['abbr']}")
        cols = line.rstrip("\r\n").split("\t")
        g = _GREEK.match(_col(cols, 1))
        surface, translit = (g["surface"], g["translit"]) if g else (_col(cols, 1), "")
        strongs_part, _, morph = _col(cols, 3).split(" + ")[0].partition("=")
        strongs = strongs_part.split("«")[-1]
        lemma, _, lemma_gloss = _col(cols, 4).split(" + ")[0].partition("=")
        editions = tuple(t for t in _col(cols, 5).split("+") if t)
        alt = (int(m["ach"]), int(m["av"])) if m["kind"] else None
        yield TagntWord(
            BOOKS[m["abbr"]], int(m["ch"]), int(m["v"]), alt, m["kind"], surface, translit,
            _col(cols, 2), strongs, morph, lemma, lemma_gloss, editions,
        )


def in_na28(w: TagntWord) -> bool:
    return any(e == "NA28" or e.startswith(("NA28»", "NA28«")) for e in w.editions)


@dataclass
class Assignment:
    verses: dict[tuple[str, int, int], list[TagntWord]]
    kjv_chapters: list[tuple[str, int]]
    empty: list[tuple[str, int, int]]
    orphans: list[tuple[str, int, int]]
    omitted: list[tuple[str, int, int]] = field(default_factory=list)  # this Bible leaves them out


def _primary(w: TagntWord) -> tuple[str, int, int]:
    return (w.ref_book, w.chapter, w.verse)


def _bracketed(w: TagntWord) -> tuple[str, int, int]:
    if w.alt is not None and w.alt_kind == "[":
        return (w.ref_book, w.alt[0], w.alt[1])
    return _primary(w)


def assign_verses(words: list[TagntWord], nasb: dict[str, dict[str, dict]]) -> Assignment:
    def known(key: tuple[str, int, int]) -> bool:
        return str(key[2]) in nasb.get(key[0], {}).get(str(key[1]), {})

    chapters: dict[tuple[str, int], list[TagntWord]] = {}
    for w in words:
        chapters.setdefault((w.ref_book, w.chapter), []).append(w)

    verses: dict[tuple[str, int, int], list[TagntWord]] = {}
    kjv: list[tuple[str, int]] = []
    orphans: list[tuple[str, int, int]] = []
    for (book, ch), ws in chapters.items():
        schemes = {}
        for name, fn in (("P", _primary), ("K", _bracketed)):
            keys = [fn(w) for w in ws]
            covered = set(keys)
            ours = nasb.get(book, {}).get(str(ch), {})
            missing = sum(1 for v in ours if (book, ch, int(v)) not in covered)
            extra = sum(1 for k in covered if not known(k))
            schemes[name] = (keys, missing, extra)
        _, p_missing, p_extra = schemes["P"]
        _, k_missing, k_extra = schemes["K"]
        use_k = k_extra == 0 and (p_extra > 0 or k_missing < p_missing)
        keys = schemes["K" if use_k else "P"][0]
        if use_k:
            kjv.append((book, ch))
        for w, key in zip(ws, keys):
            verses.setdefault(key, []).append(w)
            if not known(key) and key not in orphans:
                orphans.append(key)

    # A gap between two verses the Bible has is a verse it omits (ESV: Matthew 12:47). Anything else
    # means the numbering went wrong.
    omitted = [(b, c, v) for b, c, v in orphans if known((b, c, v - 1)) and known((b, c, v + 1))]
    orphans = [o for o in orphans if o not in omitted]

    nt = set(BOOKS.values())
    empty = [
        (book, int(c), int(v))
        for book, chs in nasb.items() if book in nt
        for c, vs in chs.items()
        for v in vs
        if (book, int(c), int(v)) not in verses
    ]
    return Assignment(verses, kjv, empty, orphans, omitted)
