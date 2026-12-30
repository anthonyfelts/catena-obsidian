"""Import the Tyndale Open Bible Dictionary (the publisher's zip of XML files) in the same format as
the Anchor Bible Dictionary (see import_dictionary.py)."""
from __future__ import annotations

import re
import zipfile
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from lxml import etree

from .canon import BOOKS, resolve_book
from .dictionary_index import lookup_key
from .dictionary_split import article_id
from .import_book import _load_versemap, _verses
from .import_dictionary import DictionaryWriter, _add
from .manifest import source_record

ID, TITLE = "tyndale", "Tyndale Open Bible Dictionary"
ATTRIBUTION = ("Adapted from Tyndale Open Bible Dictionary. The original work by Tyndale House Publishers is "
               "available for free at http://www.tyndaleopenresources.com. CC BY-SA 4.0. Changes: layout and "
               "links converted for Catena; maps, pictures and text styles left out.")

_CODES = {"Hagg": "Haggai", "Jos": "Joshua", "Pr": "Proverbs", "Mt": "Matthew", "1Thes": "1 Thessalonians",
          "2Thes": "2 Thessalonians", "Jon": "Jonah"}
_CATEGORIES = {"Person", "Persons", "Place", "Tribe", "Idol", "Deity", "Month", "Animal", "Measure", "Measurement",
               "Garment", "Pillar", "Teaching", "God", "Noun", "Astronomy"}
_ORDINALS = {"First": 1, "Second": 2, "Third": 3}
_BOOKISH = re.compile(r"\b(Books?|Letters?|Gospel)\b")
_START = re.compile(r"(\w+)\.(\d+)\.(\d+)[a-z]?")
_REST = re.compile(r"(?:-(?:(\d+)\.)?(\d+)[a-z]?)?((?:,\s?\d+(?:-\d+)?)*)$")


@dataclass
class TyndaleReport:
    articles: int
    links: int
    cites: int
    invalid: int


def parse_ref(ref: str) -> list[dict] | None:
    """"Exod.40.12-15,20" as one target per range; None for books outside the Protestant canon.
    What follows the first verse is dropped when it is not understood (ranges across books)."""
    m = _START.match(ref)
    book = m and (_CODES.get(m[1]) or resolve_book(m[1]))
    if not book:
        return None
    ch, v = int(m[2]), int(m[3])

    def target(c: int, a: int, d: int, b: int) -> dict:
        return {"book": book, "chapter": c, "verse": a, "chapter_end": d, "verse_end": b}

    rest = _REST.match(ref, m.end())
    if not rest:
        return [target(ch, v, ch, v)]
    last = int(rest[1] or ch)
    out = [target(ch, v, last, int(rest[2] or v))]
    for part in re.findall(r"\d+(?:-\d+)?", rest[3]):
        a, _, b = part.partition("-")
        out.append(target(last, int(a), last, int(b or a)))
    return out


def _whole_chapter(books: dict, t: dict) -> bool:
    """Whether the range covers a chapter from its first verse to its last: too broad to cite a verse."""
    covered = set(_verses(books, t))
    return any(all((ch, int(v)) in covered for v in books[t["book"]].get(str(ch), {"0": 0}))
               for ch in range(t["chapter"], t["chapter_end"] + 1))


def split_title(raw: str) -> tuple[str, str | None]:
    """The title without its asterisks (they mark King James spellings), and its category."""
    title = " ".join(raw.replace("*", "").split())
    m = re.fullmatch(r"(.+?) \((\w+)\)", title)
    return (m[1], m[2].upper()) if m and m[2] in _CATEGORIES else (title, None)


def title_keys(title: str, common_tails: set[str]) -> tuple[list[str], list[str]]:
    """Lookup keys for a title, and keys to use only when no other article has them."""
    parts = re.sub(r"\s*\([^)]*\)", "", title).split(", ")
    head, tails = parts[0], parts[1:]
    strong, weak = [title, ", ".join(parts)], []
    if not tails:
        return _keys(strong), []
    alike = [t for t in tails if t[:2].lower() == head[:2].lower()]
    strong += alike
    (strong if alike or any(_BOOKISH.search(t) for t in tails) else weak).append(head)
    if len(tails) == 1 and not alike:
        tail = tails[0]
        strong += [f"{tail} {head}", f"{tail.removeprefix('the ')} {head}"]
        if tail[0].isupper() and tail not in common_tails and not re.search(r"\b(of|the|to|as|in)$", tail, re.I):
            weak.append(tail)
        if _BOOKISH.search(tail):
            for word, n in _ORDINALS.items():
                if word in tail:
                    strong += [f"{word} {head}", f"{n} {head}"]
    return _keys(strong), _keys(weak)


def _add_bible_books(keys: dict[str, list[str]], titles: dict, ids: dict[str, str]) -> None:
    """"Acts", "1 John" and "Book of Romans" for the articles on the books of the Bible."""
    about: dict[str, list[tuple[str, str]]] = {}
    for name, (title, _) in titles.items():
        head, _, tail = title.partition(", ")
        if _BOOKISH.search(tail):
            about.setdefault(head.removesuffix(" of the Apostles"), []).append((tail, ids[name]))
    for book in BOOKS:
        number, base = (book[0], book[2:]) if book[0].isdigit() else ("", book)
        found = [(t, i) for t, i in about.get(base, []) if not number or not t.startswith("Gospel")]
        one = [(t, i) for t, i in found if any(w in t and str(n) == number for w, n in _ORDINALS.items())] or found
        for _, aid in one:
            for k in _keys([book, f"Book of {book}", f"Letter to the {book}"]):
                if k == lookup_key(book) or k not in keys:
                    _add(keys, k, aid)


def _keys(names: list[str]) -> list[str]:
    return list(dict.fromkeys(k for k in map(lookup_key, names) if k))


def _runs(el):
    """(text, href) for each piece of text in a paragraph."""
    def walk(e, href, upper):
        if isinstance(e.tag, str):
            href = e.get("href") or href if e.tag == "a" else href
            upper = upper or e.get("class") in ("sc", "sc-ital", "divine-name")
            if e.text:
                yield e.text.upper() if upper else e.text, href
            for c in e:
                yield from walk(c, href, upper)
                if c.tail:
                    yield c.tail.upper() if upper else c.tail, href
    yield from walk(el, None, False)


def flatten(el) -> tuple[str, list[tuple[int, int, str]]]:
    """A paragraph's text with single spaces, and (start, end, href) of its links."""
    out, spans = "", []
    for text, href in _runs(el):
        text = re.sub(r"\s+", " ", text)
        if not out or out.endswith(" "):
            text = text.lstrip()
        start = len(out)
        out += text
        if href and text:
            if spans and spans[-1][1] == start and spans[-1][2] == href:
                start = spans.pop()[0]
            spans.append((start, len(out), href))
    out = out.rstrip()
    return out, [(s, min(e, len(out)), h) for s, e, h in spans if s < len(out)]


def _items(z: zipfile.ZipFile, folder: str) -> dict[str, etree._Element]:
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    out = {}
    for name in sorted(z.namelist()):
        if re.fullmatch(rf"{folder}/\w+\.xml", name):
            for it in etree.fromstring(z.read(name), parser):
                if isinstance(it.tag, str) and it.get("typename") != "DictionaryLetter":
                    # charts are named "DavidSExperiences" in one place and "DavidsExperiences" in another
                    out[it.get("name") if folder == "Articles" else it.get("name").lower()] = it
    return out


def import_tyndale(vault: Path, project_root: Path, source: Path, no_original: bool = False) -> TyndaleReport:
    vault, source = Path(vault), Path(source)
    books = _load_versemap(vault)
    try:
        with zipfile.ZipFile(source) as z:
            items, boxes, charts = (_items(z, f) for f in ("Articles", "Textboxes", "Charts"))
    except (zipfile.BadZipFile, etree.XMLSyntaxError):
        items = {}
    if not items:
        raise ValueError("this is not the Tyndale Open Bible Dictionary")

    taken: set[str] = set()
    titles = {name: split_title(it.findtext("title")) for name, it in items.items()}
    ids = {name: article_id(t, cat, None, taken) for name, (t, cat) in titles.items()}
    box_home = {inc.get("name").lower(): ids[name] for name, it in items.items() for inc in it.iter("include_items")}
    writer = DictionaryWriter(books)
    invalid = links = 0

    def block(kind: str, el, level: int | None = None) -> dict:
        nonlocal invalid, links
        text, spans = flatten(el)
        b: dict = {"type": kind, "text": text}
        if level is not None:
            b["level"] = level
        refs, see = [], []
        for start, end, href in spans:
            if m := re.match(r"\?item=(.+)_(Article|Textbox)_", href):
                to = ids.get(m[1]) if m[2] == "Article" else box_home.get(m[1].lower())
                if to:
                    see.append({"start": start, "end": end, "id": to})
            elif href.startswith("?bref=") or _START.match(href):
                targets = parse_ref(href.removeprefix("?bref="))
                if not targets:
                    continue
                first = targets[0]
                if str(first["verse"]) not in books.get(first["book"], {}).get(str(first["chapter"]), {}):
                    invalid += 1
                    continue
                refs.append({"start": start, "end": end, "label": text[start:end], "target": first,
                             "cites": [t for t in targets if not _whole_chapter(books, t)]})
        links += len(see)
        if refs:
            b["refs"] = refs
        if see:
            b["links"] = see
        return b

    def blocks_of(body, outline: list[str]) -> list[dict]:
        headings = {p.get("id"): flatten(p)[0] for p in body.iter("p") if re.match(r"h\d", p.get("class") or "")}
        out: list[dict] = []
        after: list[dict] = []
        preview = None
        for el in body:
            if el.tag == "include_items":
                name = el.get("name").lower()
                if name in boxes:  # after the article, so it doesn't interrupt the text
                    after.append({"type": "h", "text": split_title(boxes[name].findtext("title"))[0], "level": 1})
                    after += blocks_of(boxes[name].find("body"), [])
                elif name in charts:
                    out += _chart(charts[name])
                continue
            cls = el.get("class") or ""
            if el.tag != "p" or cls == "h1":
                continue
            if cls.startswith("preview-list"):
                hrefs = [h for _, _, h in flatten(el)[1]]
                if hrefs and hrefs[0].startswith("#") and hrefs[0][1:] in headings:
                    outline.append(headings[hrefs[0][1:]])
                    continue
                preview = None  # something to read in it: keep its heading
            if m := re.match(r"(?:box-)?h(\d)", cls):
                b = block("h", el, 1 if m[1] == "2" else 2)
                if cls == "h2-preview" and b["text"] == "Preview":
                    preview = b
            else:
                b = block("p", el)
            if b["text"]:
                out.append(b)
        if preview is not None:
            out = [b for b in out if b is not preview]
        return out + after

    def _chart(item) -> list[dict]:
        rows = [[flatten(td)[0] for td in tr.iter("td")] for tr in item.iter("tr")]
        notes = [block("p", p) for p in item.find("body") if p.tag == "p" and p.get("class") != "h1"]
        title = item.findtext("title")
        first = {"type": "table", "text": title, "rows": rows} if rows else {"type": "h", "text": title, "level": 1}
        return [first, *(n for n in notes if n["text"])]

    tails = Counter(t.split(", ", 1)[1] for t, _ in titles.values() if ", " in t)
    common = {t for t, n in tails.items() if n > 1}
    weak: list[tuple[str, str]] = []
    pointers: dict[str, str] = {}  # articles that only say "See ..."
    for name, it in items.items():
        title, category = titles[name]
        outline: list[str] = []
        blocks = blocks_of(it.find("body"), outline)
        writer.add(ids[name], title=title, category=category, outline=outline, blocks=blocks)
        see = blocks[0].get("links", []) if len(blocks) == 1 else []
        if len(see) == 1 and blocks[0]["text"][:see[0]["start"]] == "See ":
            pointers[ids[name]] = see[0]["id"]
        strong, others = title_keys(title, common)
        for k in strong:
            _add(writer.keys, k, ids[name])
        weak += [(k, ids[name]) for k in others]
    had = set(writer.keys)
    for k, aid in weak:
        if k not in had:
            _add(writer.keys, k, aid)
    _add_bible_books(writer.keys, titles, ids)
    for k, found in writer.keys.items():
        writer.keys[k] = [i for i in found if pointers.get(i) not in found]

    writer.write(vault / "_system" / "dictionaries" / ID, {
        "title": TITLE, "attribution": ATTRIBUTION,
        "sources": [source_record(source, project_root, no_original)]})
    return TyndaleReport(len(items), links, writer.cite_count, invalid)
