from pathlib import Path

import pytest

from catena_tools import epub as epub_mod
from catena_tools.epub import (
    CopyConflict, CopyResult, Epub, TocEntry, content_fingerprint, copy_readonly, file_sha256,
)
from conftest import make_epub


def test_spine_order_and_read(tmp_path):
    p = make_epub(tmp_path, [("a.xhtml", "<p>A</p>"), ("b.xhtml", "<p>B</p>")])
    with Epub(p) as e:
        assert [s.href for s in e.spine] == ["OEBPS/a.xhtml", "OEBPS/b.xhtml"]
        assert e.spine[1].index == 1
        assert e.spine[0].media_type == "application/xhtml+xml"
        assert b"<p>B</p>" in e.read("OEBPS/b.xhtml")
        assert e.title == "T"
        assert e.creator == "Author"


def test_fingerprint_ignores_opf_metadata(tmp_path):
    a = make_epub(tmp_path / "a", [("a.xhtml", "<p>A</p>")])
    b = make_epub(tmp_path / "b", [("a.xhtml", "<p>A</p>")],
                  opf_extra="<meta name='calibre:x' content='1'/>")
    with Epub(a) as ea, Epub(b) as eb:
        assert file_sha256(a) != file_sha256(b)
        assert content_fingerprint(ea) == content_fingerprint(eb)


def test_fingerprint_changes_with_content(tmp_path):
    a = make_epub(tmp_path / "a", [("a.xhtml", "<p>A</p>")])
    b = make_epub(tmp_path / "b", [("a.xhtml", "<p>B</p>")])
    with Epub(a) as ea, Epub(b) as eb:
        assert content_fingerprint(ea) != content_fingerprint(eb)


def test_copy_readonly(tmp_path):
    src = make_epub(tmp_path, [("a.xhtml", "<p>A</p>")])
    dst = tmp_path / "out/x.epub"
    h = file_sha256(src)
    assert copy_readonly(src, dst) == CopyResult(h, h)
    assert (dst.stat().st_mode & 0o222) == 0
    assert copy_readonly(src, dst) == CopyResult(h, h)
    other = make_epub(tmp_path / "o", [("a.xhtml", "<p>Z</p>")])
    with pytest.raises(CopyConflict, match="content differs"):
        copy_readonly(other, dst)
    assert file_sha256(dst) == h


def test_copy_readonly_metadata_only_change_keeps_copy(tmp_path):
    src = make_epub(tmp_path / "a", [("a.xhtml", "<p>A</p>")])
    dst = tmp_path / "out/x.epub"
    old = copy_readonly(src, dst).copy_sha256
    changed = make_epub(tmp_path / "b", [("a.xhtml", "<p>A</p>")],
                        opf_extra="<meta name='calibre:x' content='1'/>")
    res = copy_readonly(changed, dst)
    assert res == CopyResult(file_sha256(changed), old) and res.source_sha256 != old
    assert file_sha256(dst) == old


def test_interrupted_copy_leaves_no_dst(tmp_path, monkeypatch):
    src = make_epub(tmp_path, [("a.xhtml", "<p>A</p>")])
    dst = tmp_path / "out/x.epub"

    def partial(s, d, *a, **k):
        Path(d).write_bytes(Path(s).read_bytes()[:10])
        raise OSError("interrupted")

    monkeypatch.setattr(epub_mod.shutil, "copyfile", partial)
    with pytest.raises(OSError):
        copy_readonly(src, dst)
    assert not dst.exists() and list(dst.parent.iterdir()) == []


def test_toc_from_ncx(tmp_path):
    p = make_epub(tmp_path, [("a.xhtml", "<p>A</p>")],
                  toc=[("1:1–20: PROLOGUE", "a.xhtml#x")])
    with Epub(p) as e:
        assert e.toc() == [TocEntry("1:1–20: PROLOGUE", "OEBPS/a.xhtml")]
