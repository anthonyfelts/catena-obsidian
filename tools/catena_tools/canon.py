"""Canonical Protestant book list and book-name alias resolution.

No Apocrypha/deuterocanon: Wis, Sir, Tob, Macc etc. resolve to None.

ALIAS_PATTERN contains short aliases that are common English words ("Is",
"Am", "Job", "Mark", ...). It does NOT guard word boundaries; the Scripture
reference detector must wrap it with its own boundaries and only accept a
match when it is followed by a chapter:verse. Alternatives are ordered
longest-first so "1 John" beats "John" and "Judg" beats "Jud".
"""
from __future__ import annotations

import re

# canonical name -> aliases (the canonical name itself is added automatically)
_ALIASES: dict[str, str] = {
    "Genesis": "Gen Ge Gn",
    "Exodus": "Exod Exo Ex",
    "Leviticus": "Lev Lv Le",
    "Numbers": "Num Nm Nu",
    "Deuteronomy": "Deut Dt De",
    "Joshua": "Josh Jos",
    "Judges": "Judg Jdg Jg",
    "Ruth": "Ru",
    "1 Samuel": "1 Sam 1 Sm",
    "2 Samuel": "2 Sam 2 Sm",
    "1 Kings": "1 Kgs 1 Ki",
    "2 Kings": "2 Kgs 2 Ki",
    "1 Chronicles": "1 Chr 1 Chron",
    "2 Chronicles": "2 Chr 2 Chron",
    "Ezra": "Ezr",
    "Nehemiah": "Neh",
    "Esther": "Esth Est",
    "Job": "Jb",
    "Psalms": "Psalm Ps Pss Psa",
    "Proverbs": "Prov Prv Pr",
    "Ecclesiastes": "Eccl Eccles Eccle Qoh",
    "Song of Solomon": "Song Song of Songs Cant Canticles SOS",
    "Isaiah": "Isa Is",
    "Jeremiah": "Jer",
    "Lamentations": "Lam",
    "Ezekiel": "Ezek Eze",
    "Daniel": "Dan Dn",
    "Hosea": "Hos",
    "Joel": "Jl",
    "Amos": "Am",
    "Obadiah": "Obad Ob",
    "Jonah": "Jon",
    "Micah": "Mic",
    "Nahum": "Nah",
    "Habakkuk": "Hab",
    "Zephaniah": "Zeph",
    "Haggai": "Hag",
    "Zechariah": "Zech",
    "Malachi": "Mal",
    "Matthew": "Matt Mt",
    "Mark": "Mk",
    "Luke": "Lk",
    "John": "Jn",
    "Acts": "Ac",
    "Romans": "Rom",
    "1 Corinthians": "1 Cor",
    "2 Corinthians": "2 Cor",
    "Galatians": "Gal",
    "Ephesians": "Eph",
    "Philippians": "Phil",
    "Colossians": "Col",
    "1 Thessalonians": "1 Thess 1 Thes",
    "2 Thessalonians": "2 Thess 2 Thes",
    "1 Timothy": "1 Tim",
    "2 Timothy": "2 Tim",
    "Titus": "Tit",
    "Philemon": "Phlm Philem",
    "Hebrews": "Heb",
    "James": "Jas",
    "1 Peter": "1 Pet",
    "2 Peter": "2 Pet",
    "1 John": "1 Jn",
    "2 John": "2 Jn",
    "3 John": "3 Jn",
    "Jude": "Jud",
    "Revelation": "Rev Apoc",
}

BOOKS: list[str] = list(_ALIASES)

_ALIAS_WORDS = re.compile(r"(?:\d )?[A-Za-z]+(?: of [A-Za-z]+)?")


def _split_aliases(spec: str) -> list[str]:
    return _ALIAS_WORDS.findall(spec)


def _key(s: str) -> str:
    s = s.strip().lower()
    if s.endswith("."):
        s = s[:-1]
    return re.sub(r"\s+", "", s)


_LOOKUP: dict[str, str] = {}
_DISPLAY: list[str] = []
for _book, _spec in _ALIASES.items():
    for _a in [_book, *_split_aliases(_spec)]:
        _k = _key(_a)
        assert _LOOKUP.get(_k, _book) == _book, f"alias clash: {_a}"
        _LOOKUP[_k] = _book
        if _a not in _DISPLAY:
            _DISPLAY.append(_a)
_LOOKUP["psalm"] = "Psalms"

# Roman-numeral prefixes for numbered books: "I John", "II Cor", "III Jn"
_ROMAN = {"1": "I", "2": "II", "3": "III"}
for _a in list(_DISPLAY):
    _m = re.fullmatch(r"([123]) (.+)", _a)
    if _m:
        _r = f"{_ROMAN[_m.group(1)]} {_m.group(2)}"
        _k = _key(_r)
        assert _k not in _LOOKUP, f"alias clash: {_r}"
        _LOOKUP[_k] = _LOOKUP[_key(_a)]
        _DISPLAY.append(_r)


def resolve_book(token: str) -> str | None:
    """Map a book name/abbreviation (case/period/inner-space tolerant) to its canonical name."""
    return _LOOKUP.get(_key(token))


def note_name(book: str, chapter: int) -> str:
    return f"{'Psalm' if book == 'Psalms' else book} {chapter}"


def book_folder(book: str) -> str:
    return book


def _alias_regex(alias: str) -> str:
    m = re.fullmatch(r"(\d) (.+)", alias)
    if m:
        return re.escape(m.group(1)) + r"\s?" + re.escape(m.group(2))
    return r"\s+".join(re.escape(w) for w in alias.split(" "))


ALIAS_PATTERN: str = (
    "(?:"
    + "|".join(_alias_regex(a) for a in sorted(_DISPLAY, key=lambda a: (-len(a), a)))
    + r")\.?"
)
