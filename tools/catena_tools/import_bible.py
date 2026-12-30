"""import-bible: copy the EPUB, write machine data, and (for the default) study pages."""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

from . import progress
from .bible import Chapter, parse_bible, versemap_json
from .epub import Epub, content_fingerprint, copy_readonly
from .manifest import build_manifest, original, read_json, relative_path, update_settings, write_json_atomic
from .profile import BIBLE_PROFILES, BibleProfile
from .studybible import extract_study_bible, studynotes_json, xrefs_json
from .studypages import write_study_page

_STUDY_MARK = re.compile(rb'<p\b[^>]*\bclass="[^"]*\b(?:com|fn)\b')


@dataclass
class ImportReport:
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    skipped: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)  # verses the previous default had and this one lacks


def _is_study_bible(epub: Epub) -> bool:
    for item in epub.spine:
        if "html" in item.media_type and _STUDY_MARK.search(epub.read(item.href)):
            return True
    return False


def import_bible(vault: Path, project_root: Path, epub_path: Path, profile: BibleProfile,
                 make_default: bool, no_original: bool = False,
                 allow_skipped: bool = False) -> ImportReport:
    """`allow_skipped`: make it the default even if some study pages had to be left alone."""
    vault, project_root, epub_path = Path(vault), Path(project_root), Path(epub_path)
    settings = read_json(vault / "_system" / "settings.json", {})
    current = settings.get("default_translation")
    write_pages = make_default or not current or current == profile.id

    copy_rel = f"_system/epubs/{profile.id}.epub"
    copied = copy_readonly(epub_path, vault / copy_rel)

    report = ImportReport()
    regions: dict[str, str] | None = None
    out = vault / "_system" / "bibles" / profile.id
    with Epub(epub_path) as epub:
        chapters = parse_bible(epub, profile)
        write_json_atomic(out / "versemap.json", versemap_json(chapters, profile))
        write_json_atomic(out / "profile.json", asdict(profile))
        if _is_study_bible(epub):
            counts: dict[tuple[str, int], int] = {}
            for ch in chapters:
                if ch.verses:
                    counts[(ch.book, ch.chapter)] = max(v.number for v in ch.verses)
            notes, xrefs = extract_study_bible(epub)
            write_json_atomic(out / "studynotes.json", studynotes_json(notes, counts))
            write_json_atomic(out / "xrefs.json", xrefs_json(xrefs))
        fingerprint = content_fingerprint(epub)

    if write_pages:
        regions = {}
        for i, ch in enumerate(chapters, 1):
            progress.report("Writing study pages", i, len(chapters))
            r = write_study_page(vault, ch, profile.label)
            if r.status.startswith("skipped"):
                report.skipped.append(str(r.path))
                continue
            setattr(report, r.status, getattr(report, r.status) + 1)
            regions[relative_path(r.path, vault)] = r.region_sha256

    manifest = build_manifest(
        origin=original(vault, project_root, epub_path, copy_rel, out / "manifest.json",
                        copied.source_sha256, no_original),
        copy=copy_rel, copy_sha256=copied.copy_sha256, content_fingerprint=fingerprint,
        regions=regions)
    if report.skipped:
        manifest["skipped"] = [relative_path(Path(p), vault) for p in report.skipped]
    write_json_atomic(out / "manifest.json", manifest)

    becomes_default = write_pages and (allow_skipped or not report.skipped)
    if becomes_default and current and current != profile.id:
        # the previous default's pages now hold this translation's text
        prev = vault / "_system" / "bibles" / current / "manifest.json"
        m = read_json(prev, None)
        if m is not None and "regions" in m:
            del m["regions"]
            write_json_atomic(prev, m)
    update_settings(vault, profile.id, profile.label, becomes_default)
    return report


def _verse_keys(vault: Path, translation: str) -> list[str]:
    books = read_json(Path(vault) / "_system/bibles" / translation / "versemap.json", {}).get("books", {})
    return [f"{b} {c}:{v}" for b, chs in books.items() for c, vs in chs.items() for v in vs]


def set_default(vault: Path, project_root: Path, translation: str) -> ImportReport:
    """Make an imported Bible the default: rewrite the study pages' verse text from the vault's own
    EPUB copy. The setting changes last, so running it again finishes an interrupted switch."""
    vault = Path(vault)
    copy = vault / "_system/epubs" / f"{translation}.epub"
    if translation not in BIBLE_PROFILES or not copy.is_file():
        raise ValueError(f"{translation!r} is not imported in this vault")
    before = read_json(vault / "_system/settings.json", {}).get("default_translation")
    report = import_bible(vault, project_root, copy, BIBLE_PROFILES[translation], True, allow_skipped=True)
    if before and before != translation:
        have = set(_verse_keys(vault, translation))
        report.missing = [k for k in _verse_keys(vault, before) if k not in have]
    return report


def check_complete(chapters: list[Chapter], label: str) -> None:
    """A detected layout must also read as a whole Bible, or its text can't be trusted."""
    books, verses = {c.book for c in chapters}, sum(len(c.verses) for c in chapters)
    if len(books) != 66 or len({(c.book, c.chapter) for c in chapters}) != 1189 or verses < 31000:
        raise ValueError(f"this looks like {label}, but it doesn't read as a whole Bible "
                         f"({len(books)} books, {verses} verses)")


# Editions that share a layout differ in wording: (book, chapter, verse, words only this edition has).
_EDITION = {"nasb2020": ("Romans", 1, 13, "brothers and sisters"),
            "esv2007": ("1 Corinthians", 7, 21, "you a slave")}


def check_edition(chapters: list[Chapter], profile: BibleProfile) -> None:
    """The same publisher's other editions must not be imported under this edition's name."""
    if profile.id not in _EDITION:
        return
    book, chapter, verse, words = _EDITION[profile.id]
    for c in chapters:
        if (c.book, c.chapter) == (book, chapter):
            if any(v.number == verse and words in v.text for v in c.verses):
                return
    raise ValueError(f"this looks like a different edition of {profile.label}, which Catena doesn't know yet")
