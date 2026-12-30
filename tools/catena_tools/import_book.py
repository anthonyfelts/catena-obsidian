"""import-book: copy the EPUB, index its Scripture references and citations, write the book note."""
from __future__ import annotations

import json
import re
import warnings
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote

from .dom import Block, _local, block_location, iter_blocks, parse_xhtml
from .epub import Epub, content_fingerprint, copy_readonly
from . import progress
from .canon import resolve_book
from .manifest import build_manifest, original, read_json, write_json_atomic
from .profile import BookProfile, guess_book_profile, is_bible, load_or_guess
from .refs import RefContext, detect
from .sections import SectionResult, find_sections, guess_style
from .regions import END, START, frontmatter_end, write_region

CONFIDENCES = ("named", "list", "default", "local")
_SNIPPET = 160
_HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
_BOLD = {"b", "strong"}
_HEAD_CV = re.compile(r"\((\d{1,3}):\d|^(\d{1,3}):\d")
_BAD_FILENAME = re.compile(r'[/\\:*?"<>|]')
_INDEX_TITLE = re.compile(r"\bindex\b", re.I)
# a shop's product number where the title should be ("B003ISJBT2 EBOK")
_NO_TITLE = re.compile(r"B0[0-9A-Z]{8}\b")
_VALID_ID = re.compile(r"[a-z0-9-]+")
_NOTE_BOOK_ID = re.compile(r"^book_id:[ \t]*(\S+)[ \t]*\r?$", re.M)


@dataclass
class BookReport:
    refs: int = 0
    by_confidence: dict[str, int] = field(default_factory=dict)
    skipped_invalid: int = 0
    skipped_index: int = 0
    section_style: str = "none"
    sections: int = 0
    skipped_sections: list[dict] = field(default_factory=list)
    chapters_without_sections: list[str] = field(default_factory=list)


# ---- naming ----

def _surname(creator: str | None) -> str:
    if not creator:
        return ""
    if "," in creator:
        return creator.split(",", 1)[0].strip()
    words = creator.split()
    return words[-1] if words else ""


def default_book_id(title: str, creator: str | None) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", f"{_surname(creator)}-{title}".lower()).strip("-")
    return slug[:40].strip("-") or "book"


def default_short_title(title: str) -> str:
    return title.split(":", 1)[0].strip() or title.strip()


def note_filename(short_title: str) -> str:
    name = " ".join(_BAD_FILENAME.sub(" ", short_title).split()).strip(". ")
    return name or "Untitled"


# ---- verse map ----

def _load_versemap(vault: Path) -> dict:
    settings = read_json(vault / "_system" / "settings.json", {})
    default = settings.get("default_translation")
    if not default:
        raise ValueError("no default translation: import a Bible with import-bible first")
    path = vault / "_system" / "bibles" / default / "versemap.json"
    if not path.exists():
        raise ValueError(f"default translation {default!r} has no verse map at {path}")
    books = read_json(path, {}).get("books")
    if not isinstance(books, dict):
        raise ValueError(f"versemap {path} has no \"books\" table; re-import the Bible")
    return books


def _verses(books: dict, t: dict) -> list[tuple[int, int]]:
    """Every existing (chapter, verse) in the target range."""
    chapters = books.get(t["book"], {})
    start, end = (t["chapter"], t["verse"]), (t["chapter_end"], t["verse_end"])
    if end < start:
        end = start
    out = []
    for ch in range(start[0], end[0] + 1):
        vs = chapters.get(str(ch), {})
        for v in sorted(int(k) for k in vs):
            if start <= (ch, v) <= end:
                out.append((ch, v))
    return out


# ---- detection ----

def _heading_like(block: Block) -> bool:
    el = block.element
    if _local(el) in _HEADINGS:
        return True
    texts = el.xpath(".//text()")
    if not any(t.strip() for t in texts):
        return False
    for t in texts:
        if not t.strip():
            continue
        owner = t.getparent()
        if t.is_tail:
            owner = owner.getparent()
        while owner is not None and owner is not el and _local(owner) not in _BOLD:
            owner = owner.getparent()
        if owner is None or owner is el:
            return False
    return True


def _heading_chapter(block: Block) -> int | None:
    if not _heading_like(block):
        return None
    m = _HEAD_CV.search(block.text.strip())
    return int(m.group(1) or m.group(2)) if m else None


def _snippet(text: str, start: int, end: int) -> str:
    mid = (start + end) // 2
    lo = max(0, min(mid - _SNIPPET // 2, len(text) - _SNIPPET))
    return " ".join(text[lo:lo + _SNIPPET].split())


def _ref_id(loc: dict) -> str:
    return f'{loc["spine"]}:{loc["path"]}:{loc["text"]}:{loc["offset"]}'


def _index_hrefs(epub: Epub) -> set[str]:
    """Spine hrefs whose TOC entry is an index (Scripture, subject, author, ancient writings)."""
    return {e.href for e in epub.toc() if _INDEX_TITLE.search(e.title)}


def _detect_all(epub: Epub, profile: BookProfile, books: dict) -> tuple[list[dict], int, int]:
    invalid = 0

    def verse_exists(book: str, ch: int, v: int) -> bool:
        return str(v) in books.get(book, {}).get(str(ch), {})

    def on_invalid() -> None:
        nonlocal invalid
        invalid += 1

    refs: list[dict] = []
    index_hrefs = _index_hrefs(epub)
    skipped_index = 0
    for item in epub.spine:
        progress.report("Finding verse references", item.index + 1, len(epub.spine))
        if "html" not in item.media_type:
            continue
        if item.href in index_hrefs:
            skipped_index += 1
            continue
        try:
            body = parse_xhtml(epub.read(item.href))
        except (ValueError, KeyError, zipfile.BadZipFile) as e:
            warnings.warn(f"skipped unreadable spine item {item.href}: {e}", stacklevel=2)
            continue
        chapter = profile.chapter_hints.get(item.href)
        for block in iter_blocks(body):
            if not block.text.strip():
                continue
            chapter = _heading_chapter(block) or chapter
            ctx = RefContext(profile.default_book, chapter, profile.period_is_nonbiblical,
                             verse_exists, on_invalid)
            for m in detect(block.text, ctx):
                start = block_location(block, item.index, item.href, m.start).to_json()
                last = block_location(block, item.index, item.href, m.end - 1)
                end = last.to_json() | {"offset": last.offset + 1}
                refs.append({
                    "id": _ref_id(start), "start": start, "end": end, "label": m.label,
                    "target": {"book": m.target.book, "chapter": m.target.chapter,
                               "verse": m.target.verse, "chapter_end": m.target.chapter_end,
                               "verse_end": m.target.verse_end},
                    "confidence": m.confidence, "snippet": _snippet(block.text, m.start, m.end),
                })
    return refs, invalid, skipped_index


def _cites(refs: list[dict], books: dict) -> dict[str, list[str]]:
    cites: dict[str, list[str]] = {}
    for r in refs:
        t = r["target"]
        for ch, v in _verses(books, t):
            ids = cites.setdefault(f'{t["book"]} {ch}:{v}', [])
            if not ids or ids[-1] != r["id"]:
                ids.append(r["id"])
    return cites


# ---- verse sections ----

def _chapters_without(found: SectionResult, default_book: str | None, books: dict) -> list[str]:
    """Chapters of a one-book commentary that no section covers (a hint that its style was misread)."""
    if not default_book or not found.sections:
        return []
    covered = {k.rsplit(":", 1)[0] for k in found.verses}
    return [c for ch in books.get(default_book, {}) if (c := f"{default_book} {ch}") not in covered]


# ---- book note ----

def _escape_link_text(s: str) -> str:
    return re.sub(r"([\[\]\\])", r"\\\1", s)


def _note_between(epub: Epub, book_id: str) -> str:
    lines = []
    for entry in epub.toc():
        if not entry.title:
            continue
        url = f"obsidian://catena?book={book_id}&href={quote(entry.href, safe='')}"
        lines.append(f"- [{_escape_link_text(entry.title)}]({url})\n")
    return "\n" + "".join(lines) + "\n"


def _new_note(book_id: str, title: str, author: str, fingerprint: str, between: str) -> str:
    return (
        f"---\ntype: book\nbook_id: {book_id}\ntitle: {json.dumps(title, ensure_ascii=False)}\n"
        f"author: {json.dumps(author, ensure_ascii=False)}\ncontent_fingerprint: {fingerprint}\n---\n"
        f"# {title}\n\n{START}{between}{END}\n\n## Notes\n\n"
    )


# ---- command ----

def _library_relpath(epub_path: Path, project_root: Path) -> str:
    try:
        return epub_path.resolve().relative_to((project_root / "library").resolve()).as_posix()
    except ValueError:
        return ""


def _check_note_owner(note: Path, book_id: str) -> None:
    """Refuse to reuse a book note that belongs to another imported book."""
    if not note.is_file():
        return
    try:
        head = note.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return  # write_region skips unreadable notes
    end = frontmatter_end(head)
    m = _NOTE_BOOK_ID.search(head, 0, end) if end != -1 else None
    if m and m.group(1) != book_id:
        raise ValueError(
            f"{note} belongs to another book (book_id {m.group(1)}), not {book_id}; "
            "pass --title to give this book its own note")


def _bible_book(name: str | None) -> str | None:
    if name is None or name.lower() == "none":
        return None
    book = resolve_book(name)
    if book is None:
        raise ValueError(f"unknown Bible book {name!r}")
    return book


def import_book(vault: Path, project_root: Path, epub_path: Path, book_id: str | None,
                short_title: str | None, bible_book: str | None = None,
                no_original: bool = False, kind: str | None = None) -> BookReport:
    """`bible_book` is the book a commentary covers, or "none"; it replaces a saved answer. When it
    is not given, the saved answer or the library folder decides. `kind`: "commentary" looks for
    verse sections, "other" never does."""
    vault, project_root, epub_path = Path(vault), Path(project_root), Path(epub_path)
    books = _load_versemap(vault)
    chosen = _bible_book(bible_book)
    with Epub(epub_path) as epub:
        bible = is_bible(epub)
        if bible is not None:
            raise ValueError(f"this is a Bible: {bible.label}")
        title, author = epub.title, epub.creator or ""
        book_id = default_book_id(title, author) if book_id is None else book_id
        if not _VALID_ID.fullmatch(book_id):
            raise ValueError(f"invalid book id {book_id!r}: use only a-z, 0-9 and '-'")
        short_title = short_title or default_short_title(title)
        if _NO_TITLE.match(title):
            title = short_title
        note = vault / "Books" / f"{note_filename(short_title)}.md"
        _check_note_owner(note, book_id)
        out = vault / "_system" / "books" / book_id

        copy_rel = f"_system/epubs/{book_id}.epub"
        copied = copy_readonly(epub_path, vault / copy_rel)

        profile = load_or_guess(
            out / "profile.json",
            lambda: guess_book_profile(epub, _library_relpath(epub_path, project_root)))
        if kind is not None and profile.kind != kind:
            if profile.kind is not None or kind != "commentary":
                profile.section_style = None  # else keep it: it may have been set by hand
            profile.kind = kind
        if bible_book is not None and profile.default_book != chosen:
            profile.default_book, profile.section_style = chosen, None  # the style depends on the book
        if profile.section_style is None:
            profile.section_style = ("none" if profile.kind == "other"
                                     else guess_style(epub, profile.default_book, books))
        (out / "profile.json").write_text(profile.to_json(), encoding="utf-8")
        found = find_sections(epub, profile.section_style, profile.default_book, books)
        refs, invalid, skipped_index = _detect_all(epub, profile, books)
        # Raw detections only: the plugin applies overrides.json at read time (one rule everywhere).
        write_json_atomic(out / "refs.json", {"book_id": book_id, "refs": refs})
        write_json_atomic(out / "cites.json", _cites(refs, books))

        write_json_atomic(out / "sections.json", {
            "book_id": book_id, "style": profile.section_style,
            "sections": found.sections, "verses": found.verses})

        fingerprint = content_fingerprint(epub)
        between = _note_between(epub, book_id)
    res = write_region(note, between,
                       lambda: _new_note(book_id, title, author, fingerprint, between))
    if res.status.startswith("skipped"):
        warnings.warn(f"book note not updated ({res.status}): {note}", stacklevel=2)

    write_json_atomic(out / "manifest.json", build_manifest(
        origin=original(vault, project_root, epub_path, copy_rel, out / "manifest.json",
                        copied.source_sha256, no_original),
        copy=copy_rel, copy_sha256=copied.copy_sha256, content_fingerprint=fingerprint))

    by_conf = {c: n for c in CONFIDENCES if (n := sum(r["confidence"] == c for r in refs))}
    return BookReport(len(refs), by_conf, invalid, skipped_index, profile.section_style,
                      len(found.sections), found.skipped,
                      _chapters_without(found, profile.default_book, books))
