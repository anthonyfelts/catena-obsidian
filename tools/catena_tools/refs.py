"""Scripture reference detector (spec 7.6).

Detection runs on `norm_for_match` text; spans are mapped back so RefMatch
offsets and labels refer to the ORIGINAL text.

Rules, in order: named refs (book alias + C:V), other works (capitalized
non-Bible title + N:N / N.N, start a non-biblical chain), continuations of a
chain, bare C:V (default book), local v/vv refs, then verse validation.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Callable

from .canon import ALIAS_PATTERN, resolve_book
from .dom import norm_for_match


@dataclass(frozen=True)
class Target:
    book: str
    chapter: int
    verse: int
    chapter_end: int
    verse_end: int


@dataclass(frozen=True)
class RefMatch:
    start: int
    end: int
    label: str
    target: Target
    confidence: str


@dataclass(frozen=True)
class RefContext:
    default_book: str | None
    current_chapter: int | None
    period_is_nonbiblical: bool
    verse_exists: Callable[[str, int, int], bool]
    on_invalid: Callable[[], None] | None = None  # called when a ref's start verse doesn't exist


_DASH = r"\s*[-–—]\s*"
_END = r"(?!\d|[:.]\d)"
# C:V or C.V with optional a-c suffix and a range -V2 or -C2:V2
_CV = re.compile(
    r"(?<![\w.:])(\d{1,3})([:.])(\d{1,3})[a-c]?"
    r"(?:" + _DASH + r"(\d{1,3})(?:[:.](\d{1,3}))?[a-c]?)?" + _END
)
# local: v N, v. N, vv N–M
_LOCAL = re.compile(
    r"(?<![A-Za-z0-9])vv?\.?\s+(\d{1,3})[a-c]?(?:" + _DASH + r"(\d{1,3})[a-c]?)?" + _END
)
# bare verse continuation after a ref: ", 21" / ", 6–8" / ", and 9"; must be followed
# by a terminator so ", 1QS 3:4" / ", 4 Ezra 13:3" / ", 7 angels" are not taken as verses
_BARE_V = re.compile(
    r"\s*,\s*(?:and\s+)?((\d{1,3})[a-c]?(?:" + _DASH + r"(\d{1,3})[a-c]?)?)" + _END
    + r"(?=\s*(?:[;,.:()\[\]—]|and\b|cf\.|LXX\b|MT\b|Theod\.|$))"
)
# book alias ending just before a C:V (searched in a window ending at the C:V)
_ALIAS_BEFORE = re.compile(r"(?<![A-Za-z0-9])(" + ALIAS_PATTERN + r")\s+$", re.I)
# a numbered book starting at a position (so ", 2 Kgs 3:4" is not a bare verse "2")
_NAMED_AT = re.compile(r"(?:" + ALIAS_PATTERN + r")\s+\d{1,3}[:.]\d", re.I)
_NONCANON_PREFIX = re.compile(
    r"(?<![A-Za-z0-9])(?:Test\.|T\.|Jub\.|(?:1|4|11)Q\w*|Pss\.\s*Sol\.|Sib\.\s*Or\.|"
    r"Jos\.\s*Asen\.|Apoc\.|Asc\.|Sir\.?|Wis\.?|Tob\.?|Bar\.?|Macc\.?|En\.|Esd\.?|"
    r"Midr\.|Sifre|Pesikta|Ant\.|J\.W\.|Gen\.\s*Rab\.|Ign\.|Pol\.|Ep\.|Mart\.|"
    r"Liv\.\s*Pro\.|Tg\.)\s*$"
)
# "4 Ezra", "3 Macc": numbered non-canonical book. Only a lone digit 1-4 directly before the
# alias counts; "15:58 Isa." or a footnote call "99 Dan." does not.
_DIGIT_BEFORE = re.compile(r"(?<![\d:.])[1-4]\s?$")
# capitalized title word ending just before an N:N (e.g. "Wis.", "Ant.", "1QS", "J.W.")
_TITLE_BEFORE = re.compile(r"(?<![A-Za-z0-9])((?:\d\s?)?[A-Z][A-Za-z'’.]*)\s+$")
_TITLE_STOP = {
    "see", "cf", "also", "and", "lxx", "mt", "theod", "in", "on", "at", "as", "to",
    "from", "with", "by", "for", "of", "the", "this", "that", "then", "thus", "so",
    "but", "or", "compare", "contrast", "note", "esp", "e.g", "i.e", "viz", "both",
    "chapter", "chapters", "ch", "chap", "verse", "verses", "ibid",
}
_CONT_GAP = re.compile(r"^[\s;,()\[\]]*((and|cf\.|also|see|LXX|MT|Theod\.)[\s;,()\[\]]*)*$", re.I)
_WINDOW = 40


@dataclass
class _Chain:
    biblical: bool
    book: str | None
    chapter: int | None
    end: int


def _boundaries(cmap: list[int]) -> list[int]:
    """Positions in the normalized text where zero-width characters were removed."""
    return [i for i in range(1, len(cmap)) if cmap[i] - cmap[i - 1] > 1]


def _clip(rx: re.Pattern, norm: str, m: re.Match | None, bounds: list[int]) -> re.Match | None:
    """Re-match `m` so it does not span a removed zero-width character; None if it can't."""
    if m is None:
        return None
    b = next((b for b in bounds if m.start() < b < m.end()), None)
    return m if b is None else rx.match(norm, m.start(), b)


def _search(rx: re.Pattern, norm: str, pos: int, bounds: list[int]) -> re.Match | None:
    while (m := rx.search(norm, pos)) is not None:
        c = _clip(rx, norm, m, bounds)
        if c is not None:
            return c
        pos = m.start() + 1
    return None


def detect(text: str, ctx: RefContext) -> list[RefMatch]:
    norm, cmap = norm_for_match(text)
    bounds = _boundaries(cmap)
    out: list[RefMatch] = []
    chain: _Chain | None = None
    pos = 0

    def emit(s: int, e: int, book: str, ch: int, v: int, ch2: int, v2: int, conf: str,
             start_end: int | None = None) -> None:
        """`start_end`: where the start reference ends, if the span carries a range."""
        if not ctx.verse_exists(book, ch, v):
            if ctx.on_invalid is not None:
                ctx.on_invalid()
            return
        if (ch2, v2) != (ch, v) and ((ch2, v2) < (ch, v) or not ctx.verse_exists(book, ch2, v2)):
            ch2, v2 = ch, v  # bad range end: keep the start-only reference
            if start_end is not None:
                e = start_end
        start, end = cmap[s], cmap[e - 1] + 1
        out.append(RefMatch(start, end, text[start:end], Target(book, ch, v, ch2, v2), conf))

    while True:
        cv = _search(_CV, norm, pos, bounds)
        loc = _search(_LOCAL, norm, pos, bounds)
        if cv is None and loc is None:
            break

        if loc is not None and (cv is None or loc.start() < cv.start()):
            v = int(loc.group(1))
            v2 = int(loc.group(2)) if loc.group(2) else v
            if ctx.default_book and ctx.current_chapter:
                emit(loc.start(), loc.end(), ctx.default_book, ctx.current_chapter, v,
                     ctx.current_chapter, v2, "local", loc.end(1))
                chain = _Chain(True, ctx.default_book, ctx.current_chapter, loc.end())
            else:
                chain = _Chain(False, None, None, loc.end())
            pos = loc.end()
        else:
            s, e = cv.start(), cv.end()
            ch, v = int(cv.group(1)), int(cv.group(3))
            if cv.group(5):
                ch2, v2 = int(cv.group(4)), int(cv.group(5))
            else:
                ch2, v2 = ch, int(cv.group(4)) if cv.group(4) else v
            sep_ok = cv.group(2) == ":" or not ctx.period_is_nonbiblical
            lo = max(pos, s - _WINDOW)

            named = _ALIAS_BEFORE.search(norm, lo, s)
            if named and not (named.group(1)[0].isupper() or named.group(1)[0].isdigit()):
                named = None
            if named and named.group(1) == "MT":  # Masoretic Text, not Matthew
                named = None
            title = None if named else _TITLE_BEFORE.search(norm, lo, s)
            if title and title.group(1).rstrip(".").lower() in _TITLE_STOP:
                title = None

            if named:
                a = named.start(1)
                book = resolve_book(named.group(1))
                pre = max(0, a - _WINDOW)
                digit = _DIGIT_BEFORE.search(norm, pre, a)
                if digit and any(digit.start() < b <= a for b in bounds):
                    digit = None  # a removed zero-width char ends the number (footnote call)
                prefixed = bool(_NONCANON_PREFIX.search(norm, pre, a) or digit)
                if book and sep_ok and not prefixed:
                    emit(a, e, book, ch, v, ch2, v2, "named", cv.end(3))
                    chain = _Chain(True, book, ch2, e)
                else:
                    chain = _Chain(False, None, None, e)
            elif title:
                chain = _Chain(False, None, None, e)
            elif chain is not None and _CONT_GAP.match(norm[chain.end:s]):
                if chain.biblical and sep_ok:
                    emit(s, e, chain.book, ch, v, ch2, v2, "list", cv.end(3))
                    chain = _Chain(True, chain.book, ch2, e)
                else:
                    chain.end = e
            elif sep_ok and ctx.default_book:
                emit(s, e, ctx.default_book, ch, v, ch2, v2, "default", cv.end(3))
                chain = _Chain(True, ctx.default_book, ch2, e)
            else:
                chain = _Chain(False, None, None, e) if not sep_ok else None
            pos = e

        # bare-verse continuations: ", 21" / ", 6–8" (same book and chapter)
        while chain is not None:
            m = _clip(_BARE_V, norm, _BARE_V.match(norm, pos), bounds)
            if m is None or _NAMED_AT.match(norm, m.start(1)):
                break
            if chain.biblical:
                v = int(m.group(2))
                v2 = int(m.group(3)) if m.group(3) else v
                emit(m.start(1), m.end(1), chain.book, chain.chapter, v, chain.chapter, v2, "list",
                     m.end(2))
            pos = chain.end = m.end()

    return out
