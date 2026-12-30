"""Read-only integrity check: sources, vault EPUB copies, and generated study-page regions."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from .epub import Epub, content_fingerprint, file_sha256
from .manifest import read_json
from .regions import extract_region, sha256_text

Kind = Literal["source", "copy", "region", "missing", "source-metadata"]


@dataclass(frozen=True)
class Mismatch:
    kind: Kind
    path: str
    expected: str
    actual: str | None


@dataclass
class Counts:
    sources: int = 0
    copies: int = 0
    regions: int = 0


def _manifests(vault: Path) -> list[Path]:
    out: list[Path] = []
    for kind in ("bibles", "books", "greek", "lexicons", "dictionaries"):
        base = vault / "_system" / kind
        if base.is_dir():
            out += sorted(base.glob("*/manifest.json"))
    return out


def _content_unchanged(path: Path, fingerprint: str | None) -> bool:
    """True when the EPUB's spine content still matches the manifest fingerprint."""
    if not fingerprint:
        return False
    try:
        with Epub(path) as e:
            return content_fingerprint(e) == fingerprint
    except Exception:  # unreadable or corrupt archive: treat as changed
        return False


def _check_file(path: Path, rel: str, expected: str, kind: Kind, out: list[Mismatch],
                fingerprint: str | None = None) -> None:
    if not path.is_file():
        out.append(Mismatch("missing", rel, expected, None))
        return
    actual = file_sha256(path)
    if actual != expected:
        if kind == "source" and _content_unchanged(path, fingerprint):
            kind = "source-metadata"  # informational: only non-spine/OPF bytes changed
        out.append(Mismatch(kind, rel, expected, actual))


def verify(vault: Path, project_root: Path, counts: Counts | None = None) -> list[Mismatch]:
    vault, project_root = Path(vault), Path(project_root)
    counts = counts if counts is not None else Counts()
    out: list[Mismatch] = []
    for mpath in _manifests(vault):
        m = read_json(mpath, {})
        if "source" in m:
            counts.sources += 1
            _check_file(project_root / m["source"], m["source"], m["source_sha256"], "source", out,
                        m.get("content_fingerprint"))
        for src in m.get("sources") or []:
            if "path" not in src:
                continue  # no original was kept
            counts.sources += 1
            _check_file(project_root / src["path"], src["path"], src["sha256"], "source", out)
        if "copy" in m:
            counts.copies += 1
            _check_file(vault / m["copy"], m["copy"], m["copy_sha256"], "copy", out)
        for rel, expected in (m.get("regions") or {}).items():
            counts.regions += 1
            page = vault / rel
            if not page.is_file():
                out.append(Mismatch("missing", rel, expected, None))
                continue
            try:
                with open(page, encoding="utf-8", newline="") as f:
                    region = extract_region(f.read())
            except UnicodeDecodeError:
                region = None
            actual = None if region is None else sha256_text(region)
            if actual != expected:
                out.append(Mismatch("region", rel, expected, actual))
    return out
