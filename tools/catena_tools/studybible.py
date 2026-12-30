"""NKJV Study Bible: verse-keyed study notes and exact cross-references."""
from __future__ import annotations

import re
import warnings
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass

from .canon import BOOKS
from .dom import block_location, iter_blocks, parse_xhtml, _local
from .epub import Epub
from .location import Location
from .refs import Target

SOURCE = "NKJV Study Bible"
_VID = re.compile(r"^(?:v|com|f)(\d{2})(\d{3})(\d{3})(?![0-9])")
_DASH = r"\s*[-–—]\s*"
_CV = re.compile(r"(\d{1,3}):(\d{1,3})")
_RANGE = re.compile(r"(\d{1,3}):(\d{1,3})[a-c]?" + _DASH + r"(?:(\d{1,3}):)?(\d{1,3})")
_PREVIEW = 280


def verse_key(book: str, chapter: int, verse: int) -> str:
    return f"{book} {chapter}:{verse}"


def parse_vid(s: str) -> tuple[str, int, int] | None:
    m = _VID.match(s or "")
    if not m:
        return None
    bk, ch, vs = (int(g) for g in m.groups())
    if not 1 <= bk <= len(BOOKS) or ch < 1 or vs < 0:
        return None
    # superscriptions (verse 000) are verse 1: translations keep the title with v1
    return BOOKS[bk - 1], ch, max(vs, 1)


@dataclass(frozen=True)
class StudyNote:
    id: str
    target: Target
    label: str
    start: Location
    end: Location
    preview: str


@dataclass(frozen=True)
class CrossRef:
    source: Target
    target: Target
    label: str


def _classes(el) -> set[str]:
    return set((el.get("class") or "").split())


def _text(el) -> str:
    return " ".join("".join(el.itertext()).split())


def _ranged(book, ch, vs, m) -> Target:
    """Target at (ch, vs); a regex match `C:V–V` / `C:V–C:V` for the same start sets the end."""
    if m and (int(m.group(1)), int(m.group(2))) == (ch, vs):
        return Target(book, ch, vs, int(m.group(3) or ch), int(m.group(4)))
    return Target(book, ch, vs, ch, vs)


def _target(book, ch, vs, text: str) -> Target:
    return _ranged(book, ch, vs, _RANGE.match(text.strip()))


def _link_target(book, ch, vs, text: str) -> Target:
    return _ranged(book, ch, vs, _RANGE.search(text))


def _is_figure(el) -> bool:
    """Figures (image + caption) between notes are not note text."""
    if any(c.startswith("fig") for c in _classes(el)):
        return True
    return any(isinstance(d.tag, str) and (_local(d) == "img" or any(c.startswith("fig") for c in _classes(d)))
               for d in el.iter())


def _note_blocks(p, blocks: dict) -> list:
    out, el = [], p
    while el is not None:
        if el is not p and isinstance(el.tag, str) and (el.get("id") or "").startswith("com"):
            break
        if isinstance(el.tag, str):
            if el is not p and _is_figure(el):
                break  # a figure ends the note: its caption is not note text
            out += [blocks[d] for d in el.iter() if d in blocks and blocks[d].text.strip()]
        el = el.getnext()
    return out


def _extract_item(body, spine: int, href: str, notes: list, xrefs: list) -> None:
    blocks = None
    for el in body.iter():
        if not isinstance(el.tag, str) or _local(el) != "p":
            continue
        cls, eid = _classes(el), el.get("id") or ""
        if "com" in cls and eid.startswith("com"):
            v = parse_vid(eid)
            if v is None:
                warnings.warn(f"{href}: study note with unparseable id {eid!r} skipped", stacklevel=2)
                continue
            if blocks is None:
                blocks = {b.element: b for b in iter_blocks(body)}
            bl = _note_blocks(el, blocks)
            if not bl:
                warnings.warn(f"{href}: study note {eid} has no text and was skipped", stacklevel=2)
                continue
            strong = next((c for c in el.iter() if isinstance(c.tag, str) and _local(c) == "strong"), None)
            label = _text(strong) if strong is not None else ""
            preview = " ".join(" ".join(b.text for b in bl).split())[:_PREVIEW]
            notes.append(StudyNote(
                eid, _target(*v, label), label,
                block_location(bl[0], spine, href, 0),
                block_location(bl[-1], spine, href, len(bl[-1].text)), preview))
        elif "fn" in cls and eid.startswith("f"):
            v = parse_vid(eid)
            if v is None:
                warnings.warn(f"{href}: cross-reference note with unparseable id {eid!r} skipped",
                              stacklevel=2)
                continue
            source = Target(*v, v[1], v[2])
            for a in el.iter():
                if not isinstance(a.tag, str) or _local(a) != "a" or "xbr" not in _classes(a):
                    continue
                t = parse_vid("v" + a.get("href", "").rpartition("#v")[2]) if "#v" in a.get("href", "") else None
                if t is None:
                    continue
                label = _text(a)
                xrefs.append(CrossRef(source, _link_target(*t, label), label))


def extract_study_bible(epub: Epub) -> tuple[list[StudyNote], list[CrossRef]]:
    notes: list[StudyNote] = []
    xrefs: list[CrossRef] = []
    for item in epub.spine:
        if "html" not in item.media_type:
            continue
        try:
            raw = epub.read(item.href)
            body = parse_xhtml(raw)
        except (ValueError, KeyError, zipfile.BadZipFile) as e:
            warnings.warn(f"skipped unreadable spine item {item.href}: {e}", stacklevel=2)
            continue
        _extract_item(body, item.index, item.href, notes, xrefs)
    return notes, xrefs


def target_json(t: Target) -> dict:
    return {"book": t.book, "chapter": t.chapter, "verse": t.verse,
            "chapter_end": t.chapter_end, "verse_end": t.verse_end}


def _covered(t: Target, max_seen: dict, counts: Mapping[tuple[str, int], int] | None) -> list[tuple[int, int]]:
    out = []
    for ch in range(t.chapter, t.chapter_end + 1):
        first = t.verse if ch == t.chapter else 1
        if ch == t.chapter_end:
            last = t.verse_end
        elif counts is not None and (t.book, ch) in counts:
            last = counts[(t.book, ch)]
        elif ch == t.chapter:
            # no verse counts: run to the highest verse any note starts at in this chapter
            last = max(max_seen.get((t.book, ch), first), first)
        else:
            continue  # middle chapter without counts cannot be keyed
        out += [(ch, v) for v in range(first, max(first, last) + 1)]
    return out


def studynotes_json(notes: list[StudyNote],
                    verse_counts: Mapping[tuple[str, int], int] | None = None) -> dict:
    """Notes keyed by every verse they cover. `verse_counts` maps (book, chapter) to its last
    verse and lets notes that span chapters cover every verse; without it the start chapter
    only runs to the last verse a note starts at, and middle chapters are not keyed."""
    max_seen: dict = {}
    for n in notes:
        k = (n.target.book, n.target.chapter)
        max_seen[k] = max(max_seen.get(k, 0), n.target.verse)
    out: dict[str, list] = {}
    for n in notes:
        entry = {"id": n.id, "label": n.label, "target": target_json(n.target),
                 "start": n.start.to_json(), "end": n.end.to_json(), "preview": n.preview}
        for ch, vs in _covered(n.target, max_seen, verse_counts):
            out.setdefault(verse_key(n.target.book, ch, vs), []).append(entry)
    return {"source": SOURCE, "notes": out}


def xrefs_json(xrefs: list[CrossRef]) -> dict:
    out: dict[str, list] = {}
    for x in xrefs:
        out.setdefault(verse_key(x.source.book, x.source.chapter, x.source.verse), []).append(
            {"target": target_json(x.target), "label": x.label})
    return {"source": SOURCE, "xrefs": out}
