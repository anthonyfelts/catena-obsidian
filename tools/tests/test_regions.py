import builtins
import os
import stat

import pytest

from catena_tools import regions
from catena_tools.regions import END, START, write_region

PAGE = f"---\ntitle: x\n---\n{START}\nold\n{END}\n\n## Notes\nmy precious notes\n"


def _fail_on_write(monkeypatch):
    real_open = builtins.open

    class Boom:
        def __init__(self, f):
            self.f = f

        def write(self, s):
            self.f.write(s[: len(s) // 2])
            self.f.flush()
            raise OSError("disk full")

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            self.f.close()

    def fake_open(file, mode="r", *a, **k):
        f = real_open(file, mode, *a, **k)
        return Boom(f) if any(c in mode for c in "wxa") else f

    monkeypatch.setattr(builtins, "open", fake_open)


def test_failed_write_leaves_original_intact(tmp_path, monkeypatch):
    p = tmp_path / "Romans 8.md"
    p.write_text(PAGE, encoding="utf-8")
    _fail_on_write(monkeypatch)
    with pytest.raises(OSError):
        write_region(p, "\nnew\n", lambda: "unused")
    monkeypatch.undo()
    assert p.read_text(encoding="utf-8") == PAGE
    assert sorted(x.name for x in tmp_path.iterdir()) == ["Romans 8.md"]


def test_failed_replace_leaves_original_intact(tmp_path, monkeypatch):
    p = tmp_path / "Romans 8.md"
    p.write_text(PAGE, encoding="utf-8")

    def boom(*a, **k):
        assert p.read_text(encoding="utf-8") == PAGE
        raise OSError("interrupted")

    monkeypatch.setattr(regions.os, "replace", boom)
    with pytest.raises(OSError):
        write_region(p, "\nnew\n", lambda: "unused")
    monkeypatch.undo()
    assert p.read_text(encoding="utf-8") == PAGE
    assert sorted(x.name for x in tmp_path.iterdir()) == ["Romans 8.md"]


def test_update_preserves_mode(tmp_path):
    p = tmp_path / "Romans 8.md"
    p.write_text(PAGE, encoding="utf-8")
    os.chmod(p, 0o640)
    assert write_region(p, "\nnew\n", lambda: "unused").status == "updated"
    assert stat.S_IMODE(os.stat(p).st_mode) == 0o640
    assert "\nnew\n" in p.read_text(encoding="utf-8") and "my precious notes" in p.read_text(encoding="utf-8")


def test_failed_create_leaves_no_file(tmp_path, monkeypatch):
    p = tmp_path / "Romans 8.md"
    _fail_on_write(monkeypatch)
    with pytest.raises(OSError):
        write_region(p, "\nnew\n", lambda: PAGE)
    monkeypatch.undo()
    assert list(tmp_path.iterdir()) == []


def test_create_never_overwrites_file_that_appeared(tmp_path):
    p = tmp_path / "Romans 8.md"

    def page():
        p.write_text("owner wrote this first\n", encoding="utf-8")  # appears after the check
        return PAGE

    res = write_region(p, "\nnew\n", page)
    assert p.read_text(encoding="utf-8") == "owner wrote this first\n"
    assert res.status == "skipped-missing-markers"
    assert sorted(x.name for x in tmp_path.iterdir()) == ["Romans 8.md"]
