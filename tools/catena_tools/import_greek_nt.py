"""Import TAGNT into per-chapter word files and a lemma index (NA28 words only)."""
from __future__ import annotations

import shutil
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from .epub import file_sha256
from .greek import normalize, shard
from .manifest import read_json, relative_path, write_json_atomic
from .tagnt import BOOKS, assign_verses, in_na28, parse_rows

ATTRIBUTION = "Greek data: STEP Bible (stepbible.org), CC BY 4.0"


@dataclass
class GreekReport:
    words: int
    verses: int
    lemmas: int
    kjv_chapters: list = field(default_factory=list)
    empty: list = field(default_factory=list)
    orphans: list = field(default_factory=list)


def _key(book: str, c: int, v: int) -> str:
    return f"{book} {c}:{v}"


def import_greek_nt(vault: Path, project_root: Path, files: list[Path],
                    translation: str = "nasb2020", no_original: bool = False) -> GreekReport:
    """`no_original`: the files are temporary, so only their names and hashes are recorded (an
    original already on record for the same file is kept)."""
    vault, project_root = Path(vault), Path(project_root)
    vmap = vault / "_system" / "bibles" / translation / "versemap.json"
    if not vmap.is_file():
        raise ValueError(f"missing verse map: {vmap}")
    nasb = read_json(vmap, {}).get("books", {})

    words = []
    for f in files:
        with open(f, encoding="utf-8") as fh:
            words += [w for w in parse_rows(fh) if in_na28(w)]
    asg = assign_verses(words, nasb)
    if asg.orphans:
        keys = ", ".join(_key(*o) for o in asg.orphans)
        raise ValueError(f"TAGNT verses not in the {translation} verse map: {keys}")

    nt = set(BOOKS.values())
    chapters: dict[tuple[str, int], dict[str, list[dict]]] = {}
    lemmas: dict[str, dict] = {}
    n_words = n_verses = 0
    for book, chs in nasb.items():
        if book not in nt:
            continue
        for c in sorted(chs, key=int):
            out: dict[str, list[dict]] = {}
            omitted = [str(v) for b, ch, v in asg.omitted if (b, ch) == (book, int(c))]
            for v in sorted([*chs[c], *omitted], key=int):
                ws = asg.verses.get((book, int(c), int(v)), [])
                out[v] = [{"surface": w.surface, "translit": w.translit,
                           "clean": normalize(w.surface), "lemma": w.lemma, "strongs": w.strongs,
                           "morph": w.morph, "gloss": w.gloss} for w in ws]
                if ws:
                    n_verses += 1
                for i, w in enumerate(ws):
                    n_words += 1
                    e = lemmas.setdefault(normalize(w.lemma), {
                        "lemma": w.lemma, "gloss": w.lemma_gloss, "strongs": [], "count": 0,
                        "occ": []})
                    if w.strongs not in e["strongs"]:
                        e["strongs"].append(w.strongs)
                    e["count"] += 1
                    e["occ"].append([_key(book, int(c), int(v)), i])
            chapters[(book, int(c))] = out

    shards: dict[str, dict] = {}
    for k, e in lemmas.items():
        shards.setdefault(shard(k), {})[k] = e

    base = vault / "_system" / "greek" / "tagnt"
    known = {s["sha256"]: s for s in read_json(base / "manifest.json", {}).get("sources", [])}
    sources = []
    for f in files:
        sha = file_sha256(f)
        if no_original:
            sources.append(known.get(sha) or {"name": Path(f).name, "sha256": sha})
        else:
            sources.append({"path": relative_path(f, project_root), "sha256": sha})
    for sub in ("chapters", "lemmas"):
        shutil.rmtree(base / sub, ignore_errors=True)
    for (book, c), data in chapters.items():
        write_json_atomic(base / "chapters" / book / f"{c}.json", data)
    for name, data in shards.items():
        write_json_atomic(base / "lemmas" / f"{name}.json", data)

    empty = [_key(*e) for e in asg.empty]
    kjv = [[b, c] for b, c in asg.kjv_chapters]
    write_json_atomic(base / "manifest.json", {
        "sources": sources,
        "edition": "NA28", "attribution": ATTRIBUTION,
        "words": n_words, "verses": n_verses, "lemmas": len(lemmas),
        "kjv_chapters": kjv, "empty": empty,
        "imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    })
    return GreekReport(n_words, n_verses, len(lemmas), kjv, empty, [])
