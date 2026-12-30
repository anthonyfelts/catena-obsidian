"""Manifest and settings JSON, written atomically."""
from __future__ import annotations

import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path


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


def build_manifest(*, source: str, source_sha256: str, copy: str, copy_sha256: str,
                   content_fingerprint: str, regions: dict[str, str] | None = None) -> dict:
    m = {"source": source, "source_sha256": source_sha256, "copy": copy,
         "copy_sha256": copy_sha256, "content_fingerprint": content_fingerprint,
         "imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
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
