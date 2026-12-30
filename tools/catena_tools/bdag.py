"""Import the BDAG lexicon HTML into whitelisted per-lemma entries and a TAGNT lemma index."""
from __future__ import annotations

import re
import shutil
from dataclasses import dataclass, field
from datetime import datetime, timezone
from html import escape, unescape
from pathlib import Path

import lxml.html

from .epub import file_sha256
from .greek import bare, normalize, shard
from .manifest import relative_path, write_json_atomic

_SPAN = {"c71": "catena-bdag-hw", "c72": "catena-bdag-pp", "c73": "catena-bdag-sense",
         "c27": "catena-bdag-greek"}
_KEEP = {"div", "b", "i", "sup", "br"}
_DROP = {"script", "style"}
_ENTRY = "//div[contains(concat(' ', normalize-space(@class), ' '), ' c22 ')]"


@dataclass
class BdagEntry:
    headword: str
    lemma: str
    html: str


@dataclass
class LexReport:
    entries: int
    matched_occ: int
    total_occ: int
    unmatched: list = field(default_factory=list)
    skipped: int = 0


def _ser(el, out: list) -> None:
    tag = el.tag if isinstance(el.tag, str) else None
    if tag is None:  # comment / processing instruction: drop, keep tail only
        return
    if tag in _DROP:
        return
    classes = (el.get("class") or "").split()
    cls = None
    if tag == "span":
        cls = next((_SPAN[c] for c in classes if c in _SPAN), None)
    elif tag == "b" and ("c43" in classes or "c74" in classes):
        cls = "catena-bdag-gloss"
    keep = tag in _KEEP or cls is not None
    if keep:
        out.append(f'<{tag} class="{cls}">' if cls else f"<{tag}>")
    if tag == "br":
        return
    if el.text:
        out.append(escape(el.text, quote=False))
    for ch in el:
        _ser(ch, out)
        if ch.tail:
            out.append(escape(ch.tail, quote=False))
    if keep:
        out.append(f"</{tag}>")


def clean_entry(el) -> str:
    out: list[str] = []
    _ser(el, out)
    return "".join(out)


def _headword(div) -> str | None:
    hw = div.xpath(".//b[contains(concat(' ', normalize-space(@class), ' '), ' c5 ')]"
                   "/span[contains(concat(' ', normalize-space(@class), ' '), ' c71 ')]")
    return hw[0].text_content().strip() if hw else None


def _split(html: str) -> tuple[list[BdagEntry], int]:
    root = lxml.html.fromstring(html)
    entries, skipped = [], 0
    for div in root.xpath(_ENTRY):
        hw = _headword(div)
        if not hw:
            skipped += 1
            continue
        lemma = re.split(r"[,\s]", hw, maxsplit=1)[0].strip()
        entries.append(BdagEntry(hw, lemma, clean_entry(div)))
    return entries, skipped


def split_entries(html: str) -> list[BdagEntry]:
    return _split(html)[0]


def _tagnt_lemmas(vault: Path) -> dict[str, tuple[str, int]]:
    import json
    out: dict[str, tuple[str, int]] = {}
    d = vault / "_system" / "greek" / "tagnt" / "lemmas"
    for f in sorted(d.glob("*.json")) if d.is_dir() else []:
        for k, e in json.loads(f.read_text(encoding="utf-8")).items():
            out[k] = (e.get("lemma") or k, int(e.get("count", 0)))
    return out


def _match(k: str, groups: dict, bare_map: dict) -> str | None:
    if k in groups:
        return k
    c = bare_map.get(bare(k), [])
    return c[0] if len(c) == 1 else None


_TAG = re.compile(r"<[^>]+>")
_XREF = re.compile(r"\bs\.\s+([^\s,.;:()\u2014\-\d]+)")


def _stub_target(group: list[dict]) -> str | None:
    """If every entry in the group is a short BDAG cross-reference ("X s. Y"), the first target word."""
    target = None
    for e in group:
        text = unescape(_TAG.sub("", e["html"]))
        if len(text) >= 200 or " s. " not in text:
            return None
        m = _XREF.search(text)
        if target is None and m:
            target = m.group(1)
    return target or ""


def import_lexicon(vault: Path, project_root: Path, source: Path) -> LexReport:
    vault, project_root, source = Path(vault), Path(project_root), Path(source)
    entries, skipped = _split(source.read_text(encoding="utf-8"))

    groups: dict[str, list[dict]] = {}
    bare_map: dict[str, list[str]] = {}
    for e in entries:
        k = normalize(e.lemma)
        if not k:
            skipped += 1
            continue
        groups.setdefault(k, []).append({"headword": e.headword, "html": e.html})
    for k in groups:
        bare_map.setdefault(bare(k), []).append(k)

    tagnt: dict[str, str] = {}
    matched = total = 0
    unmatched: list[tuple[str, int]] = []
    for k, (lemma, n) in _tagnt_lemmas(vault).items():
        total += n
        # TAGNT lemmas can list several forms ("ὅς, ἥ"): try the whole, then each form in order.
        forms = [normalize(f) for f in re.split(r"[,\s]+", lemma.strip())]
        hits = [h for f in [k, *forms] if f and (h := _match(f, groups, bare_map))]
        # Prefer a form whose entry is real content over a cross-reference stub.
        hit = next((h for h in hits if _stub_target(groups[h]) is None), hits[0] if hits else None)
        if hit and (t := _stub_target(groups[hit])):  # follow one hop of "X s. Y"
            dest = _match(normalize(t), groups, bare_map)
            if dest and dest != hit:
                hit = dest
        if not hit:
            unmatched.append((lemma, n))
            continue
        tagnt[k] = hit
        matched += n
    unmatched.sort(key=lambda t: (-t[1], t[0]))

    shards: dict[str, dict] = {}
    for k, v in groups.items():
        shards.setdefault(shard(k), {})[k] = v

    base = vault / "_system" / "lexicons" / "bdag"
    shutil.rmtree(base / "entries", ignore_errors=True)
    for name, data in shards.items():
        write_json_atomic(base / "entries" / f"{name}.json", data)
    write_json_atomic(base / "index.json", {"bare": bare_map, "tagnt": tagnt})
    write_json_atomic(base / "manifest.json", {
        "sources": [{"path": relative_path(source, project_root), "sha256": file_sha256(source)}],
        "entries": len(entries),
        "imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    })
    return LexReport(len(entries), matched, total, unmatched, skipped)
