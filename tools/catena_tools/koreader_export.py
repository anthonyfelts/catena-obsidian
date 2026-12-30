"""Export Catena data as Lua files for the KOReader verse-popup plugin."""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
from pathlib import Path


def _lua_str(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r") + '"'


def lua_literal(value) -> str:
    """Serialise a Python value as a Lua literal (dict keys sorted for stable output)."""
    if value is None:
        return "nil"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, str):
        return _lua_str(value)
    if isinstance(value, (list, tuple)):
        return "{" + ", ".join(lua_literal(v) for v in value) + "}"
    if isinstance(value, dict):
        items = []
        for k in sorted(value, key=lambda k: (isinstance(k, str), k)):
            key = f"[{k}]" if isinstance(k, int) and not isinstance(k, bool) else f"[{_lua_str(str(k))}]"
            items.append(f"{key} = {lua_literal(value[k])}")
        return "{" + ", ".join(items) + "}"
    raise TypeError(f"cannot serialise {type(value).__name__}")


def _path_key(ref_id: str) -> str | None:
    """`spine\\0path` from `spine:path:text:offset` (path may contain ':'); None if unparsable."""
    parts = ref_id.split(":")
    if len(parts) < 4:
        return None
    return parts[0] + "\0" + ":".join(parts[1:-2])


def match_overrides(refs: list[dict], overrides: list[dict]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    if not overrides:
        return out
    ids = {r["id"] for r in refs}
    by_id: dict[str, dict] = {}
    orphans: dict[str, list[dict]] = {}
    for o in overrides:
        if o["ref_id"] in ids:
            by_id[o["ref_id"]] = o
            continue
        pk = _path_key(o["ref_id"])
        if pk is None:
            continue
        orphans.setdefault(pk + "\0" + o["label"], []).append(o)
    for r in refs:
        exact = by_id.get(r["id"])
        if exact:
            out[r["id"]] = exact
            continue
        pk = _path_key(r["id"])
        lst = orphans.get(pk + "\0" + r["label"]) if pk is not None else None
        if lst:
            out[r["id"]] = lst.pop(0)
    return out


def effective_refs(refs: list[dict], overrides: list[dict]) -> list[dict]:
    """Refs with the owner's corrections applied (port of catena-obsidian effectiveRefs)."""
    m = match_overrides(refs, overrides)
    if not m:
        return list(refs)
    out: list[dict] = []
    for r in refs:
        o = m.get(r["id"])
        if not o:
            out.append(r)
        elif o.get("action") == "retarget" and o.get("target"):
            out.append({**r, "target": o["target"], "confidence": "named"})
        elif o.get("action") != "remove":
            out.append(r)
    return out


SHARED_CASE_TEXTS = [
    "Rom 8:28", "Romans 8:28–30", "1 John 3:16-18", "I John 3:16", "1 Jn 3:16", "Gen 1:1",
    "Ps 23:1", "Psalm 23:1", "Rom 8:28–9:2", "Dan. 2:28–30", "Mt 5:3", "Rev 22:21",
    "Song of Songs 2:1", "2 Cor 5:17", "Heb 11:1",
]

_SEG = re.compile(r"\[(\d+)\]")


def _write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def _write_lua(path: Path, value) -> None:
    _write_text_atomic(path, "return " + lua_literal(value) + "\n")


def _sort_key(ref: dict):
    s = ref["start"]
    segs = tuple(int(m) for m in _SEG.findall(s["path"]))
    return (segs, s["text"], s["offset"])


def _ref_out(r: dict) -> dict:
    s, e, t = r["start"], r["end"], r["target"]
    return {
        "s": {"path": s["path"], "text": s["text"], "offset": s["offset"]},
        "e": {"spine": e["spine"], "path": e["path"], "text": e["text"], "offset": e["offset"]},
        "label": r["label"],
        "t": {k: t[k] for k in ("book", "chapter", "verse", "chapter_end", "verse_end")},
    }


def _swap_dir(out: Path, name: str, build) -> None:
    """Build `out/name` in a sibling temp dir, then replace the old one."""
    out.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(dir=out, prefix=name + ".", suffix=".tmp"))
    try:
        build(tmp)
        final = out / name
        if final.exists():
            shutil.rmtree(final)
        os.replace(tmp, final)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def _shared_cases() -> list[dict]:
    from .refs import RefContext, detect

    ctx = RefContext(None, None, False, lambda b, c, v: True)
    cases = []
    for text in SHARED_CASE_TEXTS:
        ms = detect(text, ctx)
        if not ms or ms[0].confidence != "named":
            raise ValueError(f"shared case {text!r} did not yield a named reference")
        t = ms[0].target
        cases.append({"text": text, "book": t.book, "chapter": t.chapter, "verse": t.verse,
                      "chapter_end": t.chapter_end, "verse_end": t.verse_end})
    return cases


def export_koreader(vault: Path, out: Path, translation: str = "nasb2020") -> dict:
    from .epub import Epub
    from .export import canon_data

    vault, out = Path(vault), Path(out)
    system = vault / "_system"
    vm = json.loads((system / "bibles" / translation / "versemap.json").read_text(encoding="utf-8"))

    def build_bible(d: Path) -> None:
        for book, chapters in vm["books"].items():
            data = {"label": vm["label"]}
            for ch, verses in chapters.items():
                data[int(ch)] = {int(v): e["text"] for v, e in verses.items()}
            _write_lua(d / f"{book}.lua", data)

    _swap_dir(out, "bible", build_bible)

    book_ids = sorted(p.parent.name for p in (system / "books").glob("*/refs.json"))
    books_list = []
    ref_total = 0

    def build_refs(d: Path) -> None:
        nonlocal ref_total
        for bid in book_ids:
            bdir = system / "books" / bid
            refs = json.loads((bdir / "refs.json").read_text(encoding="utf-8"))["refs"]
            ov_path = bdir / "overrides.json"
            overrides = (json.loads(ov_path.read_text(encoding="utf-8")).get("overrides", [])
                         if ov_path.exists() else [])
            eff = effective_refs(refs, overrides)
            ref_total += len(eff)
            grouped: dict[int, list[dict]] = {}
            for r in sorted(eff, key=_sort_key):
                grouped.setdefault(r["start"]["spine"], []).append(_ref_out(r))
            for spine, lst in grouped.items():
                _write_lua(d / bid / f"{spine}.lua", lst)
            _write_lua(d / bid / "index.lua", sorted(grouped))

            default_book = None
            prof = bdir / "profile.json"
            if prof.exists():
                default_book = json.loads(prof.read_text(encoding="utf-8")).get("default_book")
            with Epub(system / "epubs" / f"{bid}.epub") as ep:
                title, author = ep.title, ep.creator
            books_list.append({"id": bid, "title": title, "author": author, "default_book": default_book})

    _swap_dir(out, "refs", build_refs)
    _write_lua(out / "books.lua", books_list)
    _write_lua(out / "canon.lua", canon_data())
    cases = _shared_cases()
    _write_text_atomic(out / "shared-cases.json",
                       json.dumps(cases, ensure_ascii=False, separators=(", ", ": ")) + "\n")
    return {"bible_books": len(vm["books"]), "books": len(books_list), "refs": ref_total,
            "cases": len(cases)}
