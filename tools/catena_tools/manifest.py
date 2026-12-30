"""Manifest and settings JSON, written atomically."""
from __future__ import annotations

import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from . import __version__


def write_json_atomic(path: Path, data) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def read_json(path: Path, default):
    path = Path(path)
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def relative_path(path: Path, root: Path) -> str:
    """POSIX path of `path` relative to `root` (absolute path string if on another drive)."""
    try:
        return Path(os.path.relpath(Path(path).resolve(), Path(root).resolve())).as_posix()
    except ValueError:
        return str(path)


def original(vault: Path, project_root: Path, epub_path: Path, copy_rel: str, manifest: Path,
             sha256: str, no_original: bool) -> dict:
    """The manifest's record of the library original. None is recorded when there is no lasting
    original; re-importing from the vault's own copy keeps what was recorded before."""
    copy = Path(vault) / copy_rel
    if copy.exists() and os.path.samefile(epub_path, copy):
        old = read_json(manifest, {})
        return {k: old[k] for k in ("source", "source_sha256") if k in old}
    if no_original:
        return {}
    return {"source": relative_path(epub_path, project_root), "source_sha256": sha256}


def source_record(path: Path, project_root: Path, no_original: bool) -> dict:
    """A `sources` item. Without a lasting original, only its name and hash are recorded."""
    from .epub import file_sha256

    where = {"name": Path(path).name} if no_original else {"path": relative_path(path, project_root)}
    return {**where, "sha256": file_sha256(path)}


def import_stamp() -> dict:
    """When and by which version something was imported, so a later version can tell what to import again."""
    return {"imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "importer": __version__}


def build_manifest(*, origin: dict, copy: str, copy_sha256: str,
                   content_fingerprint: str, regions: dict[str, str] | None = None) -> dict:
    m = {**origin, "copy": copy,
         "copy_sha256": copy_sha256, "content_fingerprint": content_fingerprint,
         **import_stamp()}
    if regions is not None:
        m["regions"] = regions
    return m


def update_settings(vault: Path, translation_id: str, label: str, make_default: bool) -> None:
    path = Path(vault) / "_system" / "settings.json"
    s = read_json(path, {"default_translation": None, "translations": {}})
    s.setdefault("translations", {})[translation_id] = label
    if make_default:
        s["default_translation"] = translation_id
    write_json_atomic(path, s)
