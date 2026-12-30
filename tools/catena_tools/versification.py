"""Versification: textual-variant verses and per-translation renumbering to canonical.

Canonical numbering is the English (KJV-tradition) numbering that NASB 2020, ESV and
NKJV share. A verse a translation omits is simply absent from its verse map.
"""
from __future__ import annotations

# (book, chapter) -> verses some English translations omit (or bracket) as textual variants
OMITTED_VERSES: dict[tuple[str, int], set[int]] = {
    ("Matthew", 12): {47},  # ESV 2007 omits; NASB 2020 includes (bracketed)
    ("Matthew", 17): {21},
    ("Matthew", 18): {11},
    ("Matthew", 23): {14},
    ("Mark", 7): {16},
    ("Mark", 9): {44, 46},
    ("Mark", 11): {26},
    ("Mark", 15): {28},
    ("Luke", 17): {36},
    ("Luke", 23): {17},
    ("John", 5): {4},
    ("Acts", 8): {37},
    ("Acts", 15): {34},
    ("Acts", 24): {7},
    ("Acts", 28): {29},
    ("Romans", 16): {24},
}

# translation id -> {(book, chapter, verse) as numbered in that translation: canonical (book, chapter, verse)}
RENUMBER: dict[str, dict[tuple[str, int, int], tuple[str, int, int]]] = {
    "nasb2020": {},
    "esv2007": {},
    "nkjv": {},
    "bsb": {},
}


def canonical(translation: str, book: str, chapter: int, verse: int) -> tuple[str, int, int]:
    return RENUMBER.get(translation, {}).get((book, chapter, verse), (book, chapter, verse))
