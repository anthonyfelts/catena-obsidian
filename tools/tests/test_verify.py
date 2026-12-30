import json
import os
import stat
from pathlib import Path

import pytest

from catena_tools.__main__ import main
from catena_tools.epub import file_sha256
from catena_tools.import_bible import import_bible
from catena_tools.import_book import import_book
from catena_tools.profile import BIBLE_PROFILES, NASB2020
from catena_tools.regions import END, START
from catena_tools.verify import Mismatch, verify
from conftest import LIB, make_epub

CH = ('<p class="head">GENESIS 1 <a href="x"><span>[Books]</span></a></p><p class="head2"><i>The Creation</i></p>'
      '<p class="aleft"><span class="small1"><b class="calibre9">1</b></span> Invented verse 1. '
      '<small class="small1"><sup class="calibre14">2</sup></small>Then a made-up line was filler.</p>')
PAGE = "Bible/Genesis/Genesis 1.md"


def _setup(tmp_path):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    vault.mkdir(parents=True)
    epub = make_epub(root / "library" / "bibles", [("c1.xhtml", CH)])
    import_bible(vault, root, epub, NASB2020, make_default=True)
    book = make_epub(root / "library" / "commentaries", [("c1.xhtml", "<p>See Genesis 1:1.</p>")],
                     title="Comm: Thing")
    import_book(vault, root, book, "comm", "Comm")
    return root, vault, epub, book


def test_clean(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    assert verify(vault, root) == []


def test_region_edit(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    p = vault / PAGE
    p.write_text(p.read_text().replace("Invented verse 1", "In the middle"))
    res = verify(vault, root)
    assert len(res) == 1 and res[0].kind == "region" and res[0].path == PAGE
    assert res[0].actual and res[0].actual != res[0].expected


def test_notes_edit_ok(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    p = vault / PAGE
    p.write_text(p.read_text() + "\n## Notes\nmy thoughts\n")
    assert verify(vault, root) == []


def test_markers_gone(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    p = vault / PAGE
    p.write_text(p.read_text().replace(END, ""))
    assert verify(vault, root) == [Mismatch("region", PAGE, verify(vault, root)[0].expected, None)]


def test_missing_page(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    (vault / PAGE).unlink()
    res = verify(vault, root)
    assert [(m.kind, m.path, m.actual) for m in res] == [("missing", PAGE, None)]


def test_copy_modified(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    c = vault / "_system/epubs/nasb2020.epub"
    c.chmod(c.stat().st_mode | stat.S_IWUSR)
    c.write_bytes(c.read_bytes() + b"x")
    res = verify(vault, root)
    assert [(m.kind, m.path) for m in res] == [("copy", "_system/epubs/nasb2020.epub")]


def test_source_modified_and_missing(tmp_path):
    root, vault, epub, book = _setup(tmp_path)
    _rewrite_zip(epub, change=("OEBPS/c1.xhtml", lambda d: d + b" "))
    book.unlink()
    res = {(m.kind, m.path) for m in verify(vault, root)}
    assert res == {("source", "library/bibles/book.epub"), ("missing", "library/commentaries/book.epub")}


def _rewrite_zip(path, extra=None, change=None):
    import zipfile
    items = []
    with zipfile.ZipFile(path) as z:
        for i in z.infolist():
            data = z.read(i.filename)
            if change and i.filename == change[0]:
                data = change[1](data)
            items.append((i.filename, data))
    with zipfile.ZipFile(path, "w") as z:
        for n, d in items + ([extra] if extra else []):
            z.writestr(n, d)


def test_source_metadata_only(tmp_path, capsys):
    root, vault, epub, _ = _setup(tmp_path)
    _rewrite_zip(epub, extra=("META-INF/calibre_bookmarks.txt", b"bookmark"))
    res = verify(vault, root)
    assert [(m.kind, m.path) for m in res] == [("source-metadata", "library/bibles/book.epub")]
    assert main(["verify", "--vault", str(vault)]) == 0
    out = capsys.readouterr().out.splitlines()
    assert "All sources verified" in out
    assert any(l.startswith("note\tsource-metadata\tlibrary/bibles/book.epub\t") for l in out)


def test_source_spine_change(tmp_path, capsys):
    root, vault, epub, _ = _setup(tmp_path)
    _rewrite_zip(epub, change=("OEBPS/c1.xhtml", lambda d: d.replace(b"filler", b"filleR")))
    assert [(m.kind, m.path) for m in verify(vault, root)] == [("source", "library/bibles/book.epub")]
    assert main(["verify", "--vault", str(vault)]) == 1
    assert "All sources verified" not in capsys.readouterr().out


def test_missing_copy(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    (vault / "_system/epubs/comm.epub").unlink()
    assert [(m.kind, m.path) for m in verify(vault, root)] == [("missing", "_system/epubs/comm.epub")]


def _mtimes(root):
    return {str(p): p.stat().st_mtime_ns for p in root.rglob("*")}


def test_read_only(tmp_path):
    root, vault, _, _ = _setup(tmp_path)
    before = _mtimes(root)
    verify(vault, root)
    assert _mtimes(root) == before


def test_cli(tmp_path, capsys):
    root, vault, _, _ = _setup(tmp_path)
    assert main(["verify", "--vault", str(vault)]) == 0
    out = capsys.readouterr().out
    assert "All sources verified" in out.splitlines()
    assert "checked" in out
    p = vault / PAGE
    p.write_text(p.read_text().replace("Invented verse 1", "X"))
    assert main(["verify", "--vault", str(vault)]) == 1
    line = next(l for l in capsys.readouterr().out.splitlines() if l.startswith("region\t"))
    assert line.split("\t")[1] == PAGE and line.split("\t")[2].startswith("expected ")
    assert "actual " in line


@pytest.mark.library
@pytest.mark.skipif(not (LIB / "bibles").is_dir(), reason="library absent")
def test_library_integrity(tmp_path):
    epubs = sorted(LIB.rglob("*.epub"))
    before = {str(p): file_sha256(p) for p in epubs}
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    vault.mkdir(parents=True)
    default = True
    for p in sorted((LIB / "bibles").glob("*.epub")):
        pid = ("nasb2020" if "NASB" in p.name else "esv2007" if "ESV" in p.name else "nkjv")
        import_bible(vault, LIB.parent, p, BIBLE_PROFILES[pid], make_default=default)
        default = False
    for p in epubs:
        if "bibles" not in p.relative_to(LIB).parts:
            import_book(vault, LIB.parent, p, None, None)
    assert {str(p): file_sha256(p) for p in epubs} == before
    assert verify(vault, LIB.parent) == []


def test_verify_checks_sources_list(tmp_path):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    src = root / "library" / "g.txt"
    src.parent.mkdir(parents=True)
    src.write_text("one", encoding="utf-8")
    from catena_tools.manifest import write_json_atomic
    write_json_atomic(vault / "_system" / "greek" / "tagnt" / "manifest.json", {
        "sources": [{"path": "library/g.txt", "sha256": file_sha256(src)},
                    {"path": "library/gone.txt", "sha256": "abc"}]})
    bad = verify(vault, root)
    assert [(m.kind, m.path) for m in bad] == [("missing", "library/gone.txt")]
    src.write_text("two", encoding="utf-8")
    kinds = {(m.kind, m.path) for m in verify(vault, root)}
    assert kinds == {("source", "library/g.txt"), ("missing", "library/gone.txt")}


def test_verify_dictionary_sha_mismatch(tmp_path):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    src = root / "library" / "d.pdf"
    src.parent.mkdir(parents=True)
    src.write_bytes(b"%PDF")
    from catena_tools.manifest import write_json_atomic
    write_json_atomic(vault / "_system" / "dictionaries" / "abd" / "manifest.json", {
        "sources": [{"path": "library/d.pdf", "sha256": "0" * 64}]})
    assert [(m.kind, m.path) for m in verify(vault, root)] == [("source", "library/d.pdf")]
