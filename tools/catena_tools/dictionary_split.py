"""Anchor Bible Dictionary: split extracted body text into articles."""
from __future__ import annotations

import re
from bisect import bisect_left
from dataclasses import dataclass, field
from typing import Literal

from catena_tools.dictionary_index import (
    _TRAILING_COORD,
    IndexEntry,
    clean_text,
    lookup_key,
    lookup_keys,
)

LOOKAHEAD = 3


@dataclass
class Block:
    type: Literal["h", "p", "table"]
    text: str
    level: int | None = None
    rows: list[list[str]] | None = None


@dataclass
class Article:
    id: str
    title: str
    category: str | None
    number: str | None
    authors: list[str]
    outline: list[str]
    blocks: list[Block]
    bibliography: list[str]
    stub: bool = False
    parts: list[str] = field(default_factory=list)


@dataclass
class SplitResult:
    articles: list[Article]
    unmatched: list[IndexEntry]
    orphans: int
    merged: list[tuple[IndexEntry, str]] = field(default_factory=list)


def article_id(title: str, category: str | None, number: str | None, taken: set[str]) -> str:
    base = lookup_key(_TRAILING_COORD.sub("", title).strip()).replace(" ", "-")
    if category:
        base += "-" + category.lower().replace(" ", "-")
    if number:
        base += "-" + number
    out, n = base, 1
    while out in taken:
        n += 1
        out = f"{base}-{n}"
    taken.add(out)
    return out


def reflow(lines: list[str]) -> list[str]:
    """Join lines into paragraphs (see module rules); applies clean_text first."""
    paras: list[str] = []
    cur = ""
    for raw in lines:
        line = clean_text(raw)
        stripped = line.strip()
        ends = len(line) - len(line.rstrip(" ")) >= 2
        if stripped:
            if not cur:
                cur = stripped
            elif cur.endswith("-"):
                cur += stripped
            else:
                cur += " " + stripped
        if ends and cur:
            paras.append(cur)
            cur = ""
    if cur:
        paras.append(cur)
    return paras


_AFTER_RUN = re.compile(r"(?:\s*\((?P<cat>[A-Z][A-Z ]*)\))?(?:\s+\d+(?:-\d+)?)?(?:\s\[|[.:]|\s\()")
_ORPHAN = re.compile(r"^(?P<run>[A-Z][A-Z’'\- ,]{2,}) \((?P<cat>PERSON|PLACE|DEITY|PERSONS|ANGEL|EMPEROR)\)")
_H1 = re.compile(r"^[A-Z]\. \S")
_H2 = re.compile(r"^\d{1,2}\. \S")
_SIGNATURE = re.compile(r"^[A-Z .\-'’•]+$")
_DASHES = re.compile(r"^—+$")
_TABLE = re.compile(r"^Table \d+\.")
_CELLS = re.compile(r"\s{2,}")
_OUTLINE_ITEM_MAX = 150
_TABLE_ROW_MAX = 130
_TABLE_ROWS_MAX = 400
_BOUNDARY = re.compile(r"(?=[\s.:,(\[;])|$")


def _upper_run_keys(para: str) -> dict[str, list[int]]:
    """Map lookup_key of each uppercase prefix of para to its end offsets."""
    end = len(para)
    for i, c in enumerate(para[:200]):
        if c.islower():
            end = i
            break
    else:
        end = min(end, 200)
    out: dict[str, list[int]] = {}
    for m in _BOUNDARY.finditer(para, 0, end):
        pos = m.start()
        if pos == 0:
            continue
        k = lookup_key(para[:pos])
        if k:
            out.setdefault(k, []).append(pos)
    return out


def _is_signature(p: str) -> bool:
    return len(p) <= 80 and bool(_SIGNATURE.match(p)) and any(c.isalpha() for c in p)


def _title_case(run: str) -> str:
    return re.sub(r"(^|[ \-])([a-z])", lambda m: m.group(1) + m.group(2).upper(), run.strip().lower())


def _is_part_title(p: str, part_keys: dict[str, str]) -> str | None:
    if len(p) > 120:
        return None
    return part_keys.get(lookup_key(p.rstrip(". ")))


def _heading_like(p: str, part_keys: dict[str, str]) -> bool:
    if len(p) >= 120 or not any(c.islower() for c in p):
        return False
    return bool(_H1.match(p) or _H2.match(p) or re.match(r"^[A-Z]: ", p) or _is_part_title(p, part_keys))


def _top_outline(paras: list[str], part_keys: dict[str, str]) -> int:
    """Length of an unmarked contents list right after the first paragraph: a run of at least
    three heading-like lines, at least half of which reappear later in the article. 0 if none."""
    j, seen = 1, set()
    while j < len(paras) and _heading_like(paras[j], part_keys) and lookup_key(paras[j])[:20] not in seen:
        seen.add(lookup_key(paras[j])[:20])
        j += 1
    run = paras[1:j]
    if len(run) < 3:
        return 0
    later = {lookup_key(p)[:20] for p in paras[j:]}
    again = sum(1 for t in run if lookup_key(t)[:20] in later)
    return len(run) if again * 2 >= len(run) else 0


def _table_end(paras: list[str], i: int, part_at: dict[int, str]) -> int:
    """Index just past the table whose caption is paras[i]: the short lines that follow it."""
    j = i + 1
    while (j < len(paras) and j not in part_at and len(paras[j]) <= _TABLE_ROW_MAX
           and paras[j] != "Bibliography" and not _TABLE.match(paras[j]) and j - i <= _TABLE_ROWS_MAX
           and not (_is_signature(paras[j]) and (j == len(paras) - 1 or j + 1 in part_at))):
        j += 1
    return j


def _dash_outlines(paras: list[str]) -> dict[int, int]:
    """Contents lists fenced by "———" lines: opening index -> closing index. Fences whose
    contents include body-length text are not contents lists (their dashes are noise)."""
    out: dict[int, int] = {}
    i, n = 1, len(paras)
    while i < n:
        if _TABLE.match(paras[i]) and len(paras[i]) <= _TABLE_ROW_MAX:
            i = _table_end(paras, i, {})  # dash rules inside a table are not fences
            continue
        if _DASHES.match(paras[i]):
            j = next((k for k in range(i + 1, n) if _DASHES.match(paras[k])), None)
            if j is not None and all(len(x) <= _OUTLINE_ITEM_MAX for x in paras[i + 1:j]):
                out[i] = j
                i = j + 1
                continue
        i += 1
    return out


def _process(paras: list[str], part_entries: list[IndexEntry]):
    """Turn one article's paragraphs into (blocks, outline, bibliography, matched part titles)."""
    # A "Bibliography" index entry is the article's bibliography, not a part.
    part_keys = {lookup_key(e.title): e.title for e in part_entries if e.title != "Bibliography"}
    top = _top_outline(paras, part_keys)
    fenced = _dash_outlines(paras)
    inside = {k for a, b in fenced.items() for k in range(a, b + 1)}
    seen_parts: set[str] = set()
    part_at: dict[int, str] = {}
    for i, p in enumerate(paras):
        if i <= top or i in inside:
            continue
        t = _is_part_title(p, part_keys)
        if t and t not in seen_parts:
            seen_parts.add(t)
            part_at[i] = t
    blocks: list[Block] = []
    outline: list[str] = list(paras[1:top + 1])
    bib: list[str] = []
    parts: list[str] = []
    in_bib = False
    i, n = 0, len(paras)
    while i < n:
        p = paras[i]
        if i == 0:
            blocks.append(Block("p", p))
            i = top + 1
            continue
        if i in part_at:
            blocks.append(Block("h", part_at[i], 1))
            parts.append(part_at[i])
            in_bib = False
            i += 1
            continue
        if i in fenced:
            outline.extend(paras[i + 1:fenced[i]])
            i = fenced[i] + 1
            continue
        if _DASHES.match(p):
            i += 1
            continue
        if _is_signature(p) and (i == n - 1 or (i + 1) in part_at):
            i += 1
            continue
        if not in_bib and _TABLE.match(p) and len(p) <= _TABLE_ROW_MAX:
            j = _table_end(paras, i, part_at)
            rows = paras[i + 1:j]
            caption = p
            if rows and not _CELLS.search(rows[0]) and p.rstrip(".").split()[-1].isdigit():
                caption = f"{p} {rows.pop(0)}"
            blocks.append(Block("table", caption, rows=[_CELLS.split(r) for r in rows]))
            i = j
            continue
        if p == "Bibliography":
            in_bib = True
        elif in_bib:
            bib.append(p)
        elif len(p) < 120 and any(c.islower() for c in p) and _H1.match(p):
            blocks.append(Block("h", p, 1))
        elif len(p) < 120 and any(c.islower() for c in p) and _H2.match(p):
            blocks.append(Block("h", p, 2))
        else:
            blocks.append(Block("p", p))
        i += 1
    return blocks, outline, bib, parts


def split_articles(pages: list[str], index: list[IndexEntry]) -> SplitResult:
    lines: list[str] = []
    for page in pages:
        lines.extend(page.split("\n"))
    paras = reflow(lines)
    # one pass: heading key -> sorted paragraph indices
    cand: dict[str, list[tuple[int, str | None]]] = {}
    for i, para in enumerate(paras):
        for k, poss in _upper_run_keys(para).items():
            for pos in poss:
                m = _AFTER_RUN.match(para, pos)
                if m:
                    cand.setdefault(k, []).append((i, m["cat"]))
                    break

    entries = [e for e in index if not e.redirect and not e.parent]
    parts_of: dict[str, list[IndexEntry]] = {}
    for e in index:
        if e.parent and not e.redirect:
            parts_of.setdefault(e.parent, []).append(e)
    entry_keys = [lookup_keys(e) for e in entries]

    def first_from(ei: int, lo: int) -> int | None:
        cat = entries[ei].category
        best = None
        for k in entry_keys[ei]:
            lst = cand.get(k)
            if lst:
                j = bisect_left(lst, (lo,))
                while j < len(lst):
                    i, shown = lst[j]
                    if cat is None or shown is None or shown == cat:
                        if best is None or i < best:
                            best = i
                        break
                    j += 1
        return best

    def accepted(ei: int, c: int) -> bool:
        rivals = (first_from(ej, cursor) for ej in range(ei + 1, min(len(entries), ei + 1 + LOOKAHEAD)))
        return not any(r is not None and r < c for r in rivals)

    starts: dict[int, int] = {}  # entry position -> paragraph index
    merge_into: dict[int, int] = {}  # entry position -> host entry position
    cursor = 0
    prev: int | None = None
    for ei in range(len(entries)):
        c = first_from(ei, cursor)
        if prev is not None and first_from(ei, starts[prev]) == starts[prev] and (c is None or not accepted(ei, c)):
            merge_into[ei] = prev
            continue
        if c is None or not accepted(ei, c):
            continue
        starts[ei] = c
        cursor = c + 1
        prev = ei
    bounds = sorted(starts.values())

    merged_by: dict[int, list[int]] = {}
    for mj, host in merge_into.items():
        merged_by.setdefault(host, []).append(mj)
    def _ekey(e: IndexEntry) -> str:
        return lookup_key(_TRAILING_COORD.sub('', e.title))

    # only matched entries suppress an in-span heading; a stub's heading is split off and given to it
    indexed = {(_ekey(e), e.category) for ei, e in enumerate(entries) if ei in starts or ei in merge_into}
    stub_slots: dict[str, list[int]] = {}
    for ei, e in enumerate(entries):
        if ei not in starts and ei not in merge_into:
            stub_slots.setdefault(_ekey(e), []).append(ei)
    stub_art: dict[int, Article] = {}
    fills: dict[int, list[str]] = {}
    taken: set[str] = set()
    articles: list[Article] = []
    unmatched: list[IndexEntry] = []
    orphans = 0
    ids: dict[int, str] = {}
    for ei, e in enumerate(entries):
        part_entries = parts_of.get(e.title, [])
        authors = list(e.authors)
        for pe in part_entries:
            for a in pe.authors:
                if a not in authors:
                    authors.append(a)
        if ei in merge_into:
            continue
        for mj in merged_by.get(ei, ()):
            for a in entries[mj].authors:
                if a not in authors:
                    authors.append(a)
        aid = article_id(e.title, e.category, e.number, taken)
        ids[ei] = aid
        if ei not in starts:
            unmatched.append(e)
            stub_art[ei] = Article(aid, e.title, e.category, e.number, authors, [], [], [], stub=True)
            articles.append(stub_art[ei])
            continue
        s = starts[ei]
        nxt = next((b for b in bounds if b > s), len(paras))
        span = paras[s:nxt]
        part_keys = {lookup_key(pe.title) for pe in part_entries}
        # split off orphan articles
        segs: list[tuple[re.Match | None, list[str], int | None]] = [(None, [span[0]], None)]
        for p in span[1:]:
            m = _ORPHAN.match(p)
            if m and lookup_key(p.rstrip(". ")) not in part_keys and (lookup_key(m["run"]), m["cat"]) not in indexed:
                slot = next((j for j in stub_slots.get(lookup_key(m["run"]), ())
                             if j not in fills and entries[j].category in (None, m["cat"])), None)
                if slot is not None:
                    fills[slot] = [p]
                segs.append((m, fills[slot] if slot is not None else [p], slot))
            else:
                segs[-1][1].append(p)
        blocks, outline, bib, parts = _process(segs[0][1], part_entries)
        articles.append(Article(aid, e.title, e.category, e.number, authors, outline, blocks, bib, parts=parts))
        for m, sp, slot in segs[1:]:
            if slot is not None:
                continue
            title = _title_case(m["run"])
            ob, oo, obib, _ = _process(sp, [])
            orphans += 1
            articles.append(Article(article_id(title, m["cat"], None, taken), title, m["cat"], None, [], oo, ob, obib))
    for ej, sp in fills.items():
        art = stub_art[ej]
        art.blocks, art.outline, art.bibliography, art.parts = _process(sp, parts_of.get(entries[ej].title, []))
        art.stub = False
        unmatched.remove(entries[ej])
    merged = [(entries[mj], ids[h]) for mj, h in merge_into.items()]
    return SplitResult(articles, unmatched, orphans, merged)
