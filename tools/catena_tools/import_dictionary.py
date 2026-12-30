"""import-dictionary: split the ABD PDF into articles, a lookup index, references and cites."""
from __future__ import annotations

import re
import shutil
from dataclasses import dataclass, field, replace
from pathlib import Path

from .dictionary_index import IndexEntry, lookup_key, lookup_keys, parse_index
from .dictionary_split import Article, split_articles
from .import_book import _load_versemap, _verses
from .manifest import import_stamp, source_record, write_json_atomic
from .progress import report
from .refs import RefContext, detect

_SNIPPET = 80
_INDEX_HEAD = "ABD Article Index"
_INDEX_WITHIN = 200  # pages; it starts on the second
_AUTHOR_HEAD = "ABD Author Index"
_BODY_START = re.compile(r"^[A-Z][A-Z’'\-, ]*[A-Z] (?:\((?:PERSON|PLACE)\)|\[)", re.M)
_ENG = re.compile(r".{0,3}?\(Eng\s+(?:(\d{1,3}):(\d{1,3})|(\d{1,3}))")
_CAT_ANY = re.compile(r"\(([A-Z][A-Z ]*)\)")
_NUM_ANY = re.compile(r"(?<![\w-])(\d+(?:-\d+)?)(?![\w-])")


@dataclass
class DictReport:
    indexed: int
    matched: int
    stubs: list[str] = field(default_factory=list)
    orphans: int = 0
    redirects: int = 0
    unresolved: list[str] = field(default_factory=list)
    cites: int = 0
    invalid: int = 0


def extract_pages(pdf: Path) -> list[str]:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError
    out: list[str] = []
    try:
        pages = PdfReader(str(pdf)).pages
        for i, p in enumerate(pages):
            if i % 10 == 0:
                report("Reading the PDF", i, len(pages))
            if i == _INDEX_WITHIN and not any(t.strip().startswith(_INDEX_HEAD) for t in out):
                break  # a wrong file is refused without reading all of it
            out.append(p.extract_text() or "")
    except PyPdfError as e:
        raise ValueError(f"this PDF can't be read ({e})") from e
    return out


def find_sections(pages: list[str]) -> tuple[list[str], list[str]]:
    idx_pages = [i for i, p in enumerate(pages) if p.strip().startswith(_INDEX_HEAD)]
    if not idx_pages:
        raise ValueError("this is not the Anchor Bible Dictionary PDF Catena knows: it has no 'ABD Article Index' pages")
    lines: list[str] = []
    for i in idx_pages:
        lines.extend(pages[i].split("\n"))
    start = next((i for i in range(idx_pages[-1] + 1, len(pages)) if _BODY_START.search(pages[i])), None)
    if start is None:
        raise ValueError("no article body found after the index")
    end = next((i for i in range(start, len(pages)) if pages[i].strip().startswith(_AUTHOR_HEAD)), len(pages))
    return lines, pages[start:end]


def block_refs(text: str, ctx: RefContext) -> list[dict]:
    # Detect twice: a reference whose Hebrew-versification start verse does not exist in the
    # English versemap is only kept when an "(Eng c:v)" alternative follows and exists.
    real = detect(text, replace(ctx, on_invalid=None))
    seen = {m.start for m in real}
    found = [(m, False) for m in real]
    for m in detect(text, replace(ctx, verse_exists=lambda b, c, v: True, on_invalid=None)):
        if m.start in seen:
            continue
        t = m.target
        e = _ENG.match(text, m.end)
        if e and ctx.verse_exists(t.book, *_eng_cv(e, t.chapter)):
            found.append((m, True))
        elif not ctx.verse_exists(t.book, t.chapter, t.verse) and ctx.on_invalid:
            ctx.on_invalid()
    out = []
    for m, _ in sorted(found, key=lambda x: x[0].start):
        t = m.target
        book, ch, v, ch2, v2 = t.book, t.chapter, t.verse, t.chapter_end, t.verse_end
        e = _ENG.match(text, m.end)
        if e and ctx.verse_exists(book, *_eng_cv(e, ch)):
            ch, v = _eng_cv(e, ch)
            ch2, v2 = ch, v
        elif not ctx.verse_exists(book, ch, v):
            continue
        out.append({"start": m.start, "end": m.end, "label": m.label,
                    "target": {"book": book, "chapter": ch, "verse": v, "chapter_end": ch2, "verse_end": v2}})
    return out


def _eng_cv(e: re.Match, chapter: int) -> tuple[int, int]:
    return (int(e[1]), int(e[2])) if e[1] else (chapter, int(e[3]))


def _shard(title: str) -> str:
    k = lookup_key(title)
    return k[0] if k and "a" <= k[0] <= "z" else "other"


def _strip_ends(target: dict) -> dict:
    t = dict(target)
    if t["chapter_end"] == t["chapter"] and t["verse_end"] == t["verse"]:
        del t["chapter_end"], t["verse_end"]
    return t


def _add(keys: dict[str, list[str]], key: str, aid: str) -> None:
    ids = keys.setdefault(key, [])
    if aid not in ids:
        ids.append(aid)


def _article_ids(index: list[IndexEntry], articles: list[Article], merged: dict[int, str],
                 keys: dict[str, list[str]]) -> None:
    """Fill `keys` from every non-redirect entry and each orphan's title."""
    queues: dict[tuple, list[str]] = {}
    for a in articles:
        queues.setdefault((a.title, a.category, a.number), []).append(a.id)
    current: tuple[str, str] | None = None  # (title, id) of the last top-level entry
    for e in index:
        if e.redirect:
            continue
        if e.parent:
            if current and current[0] == e.parent:
                for k in lookup_keys(e):
                    _add(keys, k, current[1])
            continue
        if id(e) in merged:
            aid = merged[id(e)]
        else:
            q = queues.get((e.title, e.category, e.number))
            if not q:
                continue
            aid = q.pop(0)
        current = (e.title, aid)
        for k in lookup_keys(e):
            _add(keys, k, aid)


def _variants(q: str) -> list[str]:
    """Same lookup variants as the plugin's lookup(): s/es plural forms and a leading article."""
    def forms(x: str) -> list[str]:
        return [x, re.sub(r"es$", "", x), re.sub(r"s$", "", x), x + "s", x + "es"]
    out = forms(q)
    stripped = re.sub(r"^(the|an|a) ", "", q)
    if stripped != q:
        out += forms(stripped)
    return list(dict.fromkeys(v for v in out if v))


def _target_ids(part: str, keys: dict[str, list[str]], infos: dict[str, Article]) -> list[str]:
    """Resolve one redirect target ("Abijah (PERSON) 2", "Names of God") to article ids, or []."""
    part = part.strip().rstrip(".").strip()
    cats = _CAT_ANY.findall(part)
    cat = cats[0] if cats else None
    bare = _CAT_ANY.sub(" ", part)
    nums = _NUM_ANY.findall(bare)
    num = nums[0] if nums else None
    texts = [bare, _NUM_ANY.sub(" ", bare)] if num else [bare]
    for text in texts:
        text = " ".join(text.split()).strip(" ,")
        forms = [text]
        sides = text.split(", ")
        if len(sides) == 2:
            forms.append(f"{sides[1]} {sides[0]}")
        for f in forms:
            for v in _variants(lookup_key(f)):
                ids = keys.get(v)
                if not ids:
                    continue
                if cat:
                    ids = [i for i in ids if infos[i].category == cat] or ids
                if num:
                    ids = [i for i in ids if infos[i].number == num] or ids
                return list(ids)
    return []


def resolve_redirects(index: list[IndexEntry], keys: dict[str, list[str]], articles: list[Article]) -> list[str]:
    """Add every redirect source's lookup keys to `keys` with its resolved target ids.

    Returns the unresolved sources (titles). A second pass lets a target resolve through another redirect.
    """
    infos = {a.id: a for a in articles}
    pending = [e for e in index if e.redirect]
    for _ in range(2):
        left = []
        for e in pending:
            ids: list[str] = []
            for part in e.redirect.split(";"):
                for i in _target_ids(part, keys, infos):
                    if i not in ids:
                        ids.append(i)
            if not ids:
                left.append(e)
                continue
            for k in lookup_keys(e):
                for i in ids:
                    _add(keys, k, i)
        if len(left) == len(pending):
            break
        pending = left
    return [e.title for e in pending]


class DictionaryWriter:
    """Collects articles, and writes them with their index and the verses they cite."""

    def __init__(self, books: dict, keys: dict[str, list[str]] | None = None):
        self.books = books
        self.keys = {} if keys is None else keys
        self.cite_count = 0
        self._index: dict[str, dict] = {}
        self._parts: dict[str, list[str]] = {}
        self._shards: dict[str, dict] = {}
        self._cites: dict[str, dict[str, list[dict]]] = {}

    def add(self, aid: str, *, title: str, blocks: list[dict], category: str | None = None, number: str | None = None,
            authors: list[str] = [], outline: list[str] = [], bibliography: list[str] = [], stub: bool = False,
            parts: list[str] = []) -> None:
        """A block's refs may have "cites": the ranges they cite, when not just their target."""
        shard = _shard(title)
        self._index[aid] = {"title": title, "category": category, "number": number, "authors": authors,
                            "parent": None, "shard": shard, "stub": stub}
        if parts:
            self._parts[aid] = list(parts)
        out = []
        part: str | None = None
        seen: set[tuple[int, str]] = set()
        for bi, b in enumerate(blocks):
            if b["type"] == "h" and b.get("level") == 1 and b["text"] in parts:
                part = b["text"]
            label = title if part is None else f"{title}: {part}"
            for r in b.get("refs", []):
                for target in r.get("cites", [r["target"]]):
                    for ch, v in _verses(self.books, target):
                        key = f'{target["book"]} {ch}:{v}'
                        if (bi, key) in seen:
                            continue
                        seen.add((bi, key))
                        lo, hi = max(0, r["start"] - _SNIPPET), r["end"] + _SNIPPET
                        self._cites.setdefault(target["book"], {}).setdefault(key, []).append({
                            "id": aid, "block": bi, "start": r["start"], "end": r["end"],
                            "label": label, "snippet": b["text"][lo:hi]})
                        self.cite_count += 1
            if "refs" in b:
                b = b | {"refs": [{k: x for k, x in r.items() if k != "cites"} | {"target": _strip_ends(r["target"])}
                                  for r in b["refs"]]}
            out.append(b)
        self._shards.setdefault(shard, {})[aid] = {
            "title": title, "category": category, "authors": authors, "outline": outline,
            "blocks": out, "bibliography": bibliography, "stub": stub, "parts": parts}

    def write(self, base: Path, manifest: dict) -> None:
        shutil.rmtree(base / "articles", ignore_errors=True)
        shutil.rmtree(base / "cites", ignore_errors=True)
        (base / "cites.json").unlink(missing_ok=True)
        for name, data in self._shards.items():
            write_json_atomic(base / "articles" / f"{name}.json", data)
        write_json_atomic(base / "index.json", {"articles": self._index, "keys": self.keys,
                                                "redirects": {}, "parts": self._parts})
        for book, data in self._cites.items():
            write_json_atomic(base / "cites" / f"{book}.json", data)
        write_json_atomic(base / "manifest.json", {**manifest, "articles": len(self._index), **import_stamp()})


def import_dictionary(vault: Path, project_root: Path, pdf: Path, dict_id: str, title: str,
                      pages: list[str] | None = None, no_original: bool = False) -> DictReport:
    vault, project_root, pdf = Path(vault), Path(project_root), Path(pdf)
    books = _load_versemap(vault)
    if pages is None:
        pages = extract_pages(pdf)
    idx_lines, body = find_sections(pages)
    report("Finding the articles", 0, 0)
    index = parse_index(idx_lines)
    res = split_articles(body, index)

    invalid = 0

    def on_invalid() -> None:
        nonlocal invalid
        invalid += 1

    ctx = RefContext(None, None, True,
                     lambda b, c, v: str(v) in books.get(b, {}).get(str(c), {}), on_invalid)

    merged = {id(e): host for e, host in res.merged}
    keys: dict[str, list[str]] = {}
    _article_ids(index, res.articles, merged, keys)
    indexed_ids = {a for ids in keys.values() for a in ids}
    for a in res.articles:  # orphans: not reachable from the index
        if a.id not in indexed_ids:
            _add(keys, lookup_key(a.title), a.id)

    unresolved = resolve_redirects(index, keys, res.articles)

    writer = DictionaryWriter(books, keys)
    for a in res.articles:
        blocks = []
        for b in a.blocks:
            d: dict = {"type": b.type, "text": b.text}
            if b.level is not None:
                d["level"] = b.level
            if b.rows is not None:
                d["rows"] = b.rows
            refs = block_refs(b.text, ctx)
            if refs:
                d["refs"] = refs
            blocks.append(d)
        writer.add(a.id, title=a.title, category=a.category, number=a.number, authors=a.authors, outline=a.outline,
                   blocks=blocks, bibliography=a.bibliography, stub=a.stub, parts=a.parts)
    writer.write(vault / "_system" / "dictionaries" / dict_id,
                 {"title": title, "sources": [source_record(pdf, project_root, no_original)]})
    indexed = sum(1 for e in index if not e.redirect and not e.parent)
    stubs = [e.title for e in res.unmatched]
    return DictReport(indexed, indexed - len(stubs), stubs, res.orphans, sum(1 for e in index if e.redirect),
                      unresolved, writer.cite_count, invalid)
