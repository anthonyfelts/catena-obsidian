"""import-bible: copy the EPUB, write machine data, and (for the default) study pages."""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .bible import parse_bible, versemap_json
from .epub import Epub, content_fingerprint, copy_readonly
from .manifest import build_manifest, read_json, relative_path, update_settings, write_json_atomic
from .profile import BibleProfile
from .studybible import extract_study_bible, studynotes_json, xrefs_json
from .studypages import write_study_page

_STUDY_MARK = re.compile(rb'<p\b[^>]*\bclass="[^"]*\b(?:com|fn)\b')


@dataclass
class ImportReport:
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    skipped: list[str] = field(default_factory=list)


def _is_study_bible(epub: Epub) -> bool:
    for item in epub.spine:
        if "html" in item.media_type and _STUDY_MARK.search(epub.read(item.href)):
            return True
    return False


def import_bible(vault: Path, project_root: Path, epub_path: Path, profile: BibleProfile,
                 make_default: bool) -> ImportReport:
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
        for ch in chapters:
            r = write_study_page(vault, ch, profile.label)
            if r.status.startswith("skipped"):
                report.skipped.append(str(r.path))
                continue
            setattr(report, r.status, getattr(report, r.status) + 1)
            regions[relative_path(r.path, vault)] = r.region_sha256

    manifest = build_manifest(
        source=relative_path(epub_path, project_root), source_sha256=copied.source_sha256,
        copy=copy_rel, copy_sha256=copied.copy_sha256, content_fingerprint=fingerprint,
        regions=regions)
    if report.skipped:
        manifest["skipped"] = report.skipped
    write_json_atomic(out / "manifest.json", manifest)

    becomes_default = write_pages and not report.skipped
    if becomes_default and current and current != profile.id:
        # the previous default's pages now hold this translation's text
        prev = vault / "_system" / "bibles" / current / "manifest.json"
        m = read_json(prev, None)
        if m is not None and "regions" in m:
            del m["regions"]
            write_json_atomic(prev, m)
    update_settings(vault, profile.id, profile.label, becomes_default)
    return report
