"""Anchor Bible Dictionary: text cleaning, lookup keys, and the Article Index parser."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

_LRM_RUN = re.compile("‎+")
_DROP_IN_KEY = "\u02be\u02bf\u02d3\u02d2\u2018\u2019'`"  # modifier letters ayin/alef, ˓ ˒, quotes, apostrophe, backtick


def clean_text(s: str) -> str:
    """Resolve U+200E and map U+2015/U+2016 to curly double quotes.

    In the source U+200E stands in for the space between words, so a run between two
    non-space characters becomes one space; any other run is deleted. Never makes a
    double space (trailing double spaces mark paragraph ends).
    """
    def repl(m: re.Match) -> str:
        before = s[m.start() - 1] if m.start() > 0 else " "
        after = s[m.end()] if m.end() < len(s) else " "
        return " " if not before.isspace() and not after.isspace() else ""

    out = _LRM_RUN.sub(repl, s)
    return out.replace("―", "“").replace("‖", "”")


def lookup_key(s: str) -> str:
    """NFKD, drop marks and apostrophe-like chars, lowercase, punctuation to spaces, collapse."""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.category(c).startswith("M"))
    s = "".join(c for c in s if c not in _DROP_IN_KEY).lower()
    s = "".join(c if c.isalnum() or c.isspace() else " " for c in s)
    return " ".join(s.split())


@dataclass(frozen=True)
class IndexEntry:
    title: str
    category: str | None
    number: str | None
    authors: tuple[str, ...]
    volume: int | None
    pages: str | None
    redirect: str | None
    parent: str | None


_LOCATION = re.compile(r"^(?P<head>.*?)\s+(?:\+\s+)?(?P<vol>\d+):(?P<pages>\d+(?:-\d+)?)(?:\s+(?P<authors>\S.*))?$")
_SEE_ALSO_TAIL = re.compile(r"[.,]?\s+See also\b.*$")
_REDIRECT = re.compile(r"^(?P<title>.+?)[.,]?\s+See,?\s+(?!also\b)(?=\S)(?P<target>.+)$")
_TARGET_PAGE = re.compile(r"\s+\d+:\d+(?:-\d+)?$")
_CATEGORY = re.compile(r"^(?P<title>.*?)\s*\((?P<cat>[A-Z][A-Z ]*)\)(?:\s+(?P<num>\d+(?:-\d+)?))?$")


def _split_head(head: str) -> tuple[str, str | None, str | None]:
    m = _CATEGORY.match(head)
    if m:
        return m["title"].strip(), m["cat"], m["num"]
    return head.strip(), None, None


def _logical_lines(lines: list[str]) -> list[tuple[bool, str]]:
    """(indented, text) per entry: headers, page numbers and standalone "See also" notes
    are dropped; a line with no location that is not a redirect or a parent continues
    the previous line (wrapped author list or redirect target list)."""
    out: list[tuple[bool, str]] = []
    for raw in lines:
        line = raw.rstrip()
        text = line.strip()
        if not text or text == "ABD Article Index" or text.isdigit() or text.startswith("See also"):
            continue
        standalone = _LOCATION.match(text) or _REDIRECT.match(text) or text.endswith(":")
        if not standalone and out:
            out[-1] = (out[-1][0], f"{out[-1][1]} {text}")
        else:
            out.append((line[0] == " ", text))
    return out


def parse_index(lines: list[str]) -> list[IndexEntry]:
    entries: list[IndexEntry] = []
    parent: str | None = None
    for indented, text in _logical_lines(lines):
        if not indented:
            parent = None
        m = _REDIRECT.match(text)
        if m:
            title, cat, num = _split_head(m["title"])
            target = _TARGET_PAGE.sub("", m["target"]).strip()  # target's own page cite
            entries.append(IndexEntry(title, cat, num, (), None, None, target, parent))
            continue
        m = _LOCATION.match(text)
        if not m:  # parent with no location, e.g. "Babylon (PLACE):"
            title, cat, num = _split_head(text[:-1])
            entries.append(IndexEntry(title, cat, num, (), None, None, None, parent))
            parent = title
            continue
        head = _SEE_ALSO_TAIL.sub("", m["head"]).strip()
        authors = tuple(a.strip() for a in (m["authors"] or "").split("; ") if a.strip())
        if not authors and head.endswith((":", ".")) and not _CATEGORY.match(head):
            head = head[:-1]
            title, cat, num = _split_head(head)
            entries.append(IndexEntry(title, cat, num, (), int(m["vol"]), m["pages"], None, parent))
            parent = title
            continue
        title, cat, num = _split_head(head)
        entries.append(IndexEntry(title, cat, num, authors, int(m["vol"]), m["pages"], None, parent))
    return entries


_TRAILING_COORD = re.compile(r"\s*\(\s*(?:M\.R\.|NHC|\d)[^)]*\)\s*$")


def lookup_keys(e: IndexEntry) -> list[str]:
    title = _TRAILING_COORD.sub("", e.title).strip()
    keys = [lookup_key(title)]
    parts = title.split(", ")
    if len(parts) == 2:
        keys.append(lookup_key(f"{parts[1]} {parts[0]}"))
    if e.parent:
        keys.append(lookup_key(f"{e.parent} {title}"))
    return list(dict.fromkeys(k for k in keys if k))
