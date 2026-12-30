"""Importer support for running inside Obsidian: no hard links, no library original, choosing the
Bible book, detecting a Bible's layout, switching the default Bible, and progress."""
import dataclasses
import json
import os
import shutil

import pytest

from catena_tools import progress
from catena_tools.__main__ import main
from catena_tools.epub import CopyConflict, Epub, copy_readonly, file_sha256
from catena_tools.fsutil import link_or_copy
from catena_tools.import_bible import import_bible, set_default
from catena_tools.import_book import import_book
from catena_tools.profile import BSB, NASB2020, detect_bible_profile
from catena_tools.verify import verify
from conftest import LIB, make_epub

NASB_CH = ('<p class="head">GENESIS 1</p><p class="head2">The Creation</p>'
           '<p><b class="calibre9">1</b> Invented verse 1. <sup class="calibre14">2</sup>A second one. '
           '<sup class="calibre14">3</sup>A third.'
           + "".join(f'<sup class="calibre14">{n}</sup>Verse {n}. ' for n in range(4, 8)) + '</p>')
BSB_CH = ('<h1>Genesis 1</h1><h2 class="section">Beginnings</h2>'
          '<p><sup class="v" id="v01001001">1</sup>Other verse 1. <sup class="v" id="v01001002">2</sup>Other two.</p>')
COMMENTARY = "".join(f'<h2>Unit (1:{n})</h2><p><b>{n}</b> Comment on this verse, see v. 2 and 1:1.</p>'
                     for n in range(1, 7))


@pytest.fixture
def two(tmp_path):
    """A vault with NASB (default) and BSB imported from library originals."""
    root = tmp_path / "proj"
    vault = root / "vault"
    vault.mkdir(parents=True)
    a = make_epub(root / "library/bibles/a", [("c1.xhtml", NASB_CH)])
    b = make_epub(root / "library/bibles/b", [("c1.xhtml", BSB_CH)])
    import_bible(vault, root, a, NASB2020, make_default=True)
    import_bible(vault, root, b, BSB, make_default=False)
    return root, vault


def _json(p):
    return json.loads(p.read_text(encoding="utf-8"))


# ---- no hard links ----

@pytest.fixture(params=["link", "no-link", "refused"])
def links(request, monkeypatch):
    if request.param == "no-link":
        monkeypatch.delattr(os, "link")
    elif request.param == "refused":
        def refuse(*a, **k):
            raise PermissionError(1, "Operation not permitted")
        monkeypatch.setattr(os, "link", refuse)


def test_link_or_copy_creates_but_never_overwrites(tmp_path, links):
    a, b = tmp_path / "a", tmp_path / "b"
    a.write_bytes(b"new")
    os.chmod(a, 0o444)
    link_or_copy(a, b)
    assert b.read_bytes() == b"new" and (b.stat().st_mode & 0o777) == 0o444
    c = tmp_path / "c"
    c.write_bytes(b"mine")
    with pytest.raises(FileExistsError):
        link_or_copy(a, c)
    assert c.read_bytes() == b"mine"


def test_failed_copy_leaves_nothing(tmp_path, monkeypatch):
    monkeypatch.delattr(os, "link")
    a = tmp_path / "a"
    a.write_bytes(b"x")
    monkeypatch.setattr(shutil, "copyfileobj", lambda *_: (_ for _ in ()).throw(OSError("disk full")))
    with pytest.raises(OSError, match="disk full"):
        link_or_copy(a, tmp_path / "b")
    assert not (tmp_path / "b").exists()


def test_whole_import_without_hard_links(tmp_path, monkeypatch):
    monkeypatch.delattr(os, "link")
    vault = tmp_path / "vault"
    vault.mkdir()
    e = make_epub(tmp_path / "library", [("c1.xhtml", NASB_CH)])
    assert import_bible(vault, tmp_path, e, NASB2020, make_default=True).created == 1
    other = make_epub(tmp_path / "x", [("c1.xhtml", NASB_CH.replace("third", "3rd"))])
    with pytest.raises(CopyConflict):
        copy_readonly(other, vault / "_system/epubs/nasb2020.epub")


# ---- which Bible book ----

def _book(two, **kw):
    root, vault = two
    e = make_epub(root / "elsewhere", [("c1.xhtml", COMMENTARY)], title="Comm")
    import_book(vault, root, e, "comm", "Comm", **kw)
    return vault / "_system/books/comm"


def test_bible_book_can_be_given(two):
    d = _book(two, bible_book="Genesis")
    assert _json(d / "profile.json")["default_book"] == "Genesis"
    assert any(r["target"]["book"] == "Genesis" for r in _json(d / "refs.json")["refs"])
    assert len(_json(d / "sections.json")["sections"]) == 6


def test_giving_the_right_book_later_equals_giving_it_first(two, tmp_path):
    right = _book(two, bible_book="Genesis")
    want = {n: (right / n).read_text() for n in ("profile.json", "refs.json", "cites.json", "sections.json")}
    shutil.rmtree(right)
    d = _book(two, bible_book="none")
    assert _json(d / "refs.json")["refs"] == []
    d = _book(two, bible_book="Genesis")
    assert {n: (d / n).read_text() for n in want} == want


def test_saved_book_is_kept_when_none_is_given(two):
    _book(two, bible_book="Genesis")
    p = two[1] / "_system/books/comm/profile.json"
    p.write_text(json.dumps({**_json(p), "section_style": "none"}))  # set by hand
    assert _json(_book(two) / "profile.json") == _json(p)
    assert _json(_book(two, bible_book="Genesis") / "profile.json")["section_style"] == "none"


def test_unknown_bible_book_writes_nothing(two):
    with pytest.raises(ValueError, match="Genisis"):
        _book(two, bible_book="Genisis")
    assert not (two[1] / "_system/books/comm").exists()
    assert not (two[1] / "_system/epubs/comm.epub").exists()


# ---- no library original ----

def test_import_without_an_original(two, tmp_path, capsys):
    root, vault = two
    e = make_epub(tmp_path / "staged", [("c1.xhtml", COMMENTARY)], title="Comm")
    assert main(["import-book", str(e), "--id", "comm", "--title", "Comm", "--no-original",
                 "--vault", str(vault)]) == 0
    m = _json(vault / "_system/books/comm/manifest.json")
    assert "source" not in m and "source_sha256" not in m and m["copy_sha256"] == file_sha256(e)
    shutil.rmtree(tmp_path / "staged")
    assert verify(vault, root) == []


def test_reimport_from_the_vault_copy_keeps_the_original_on_record(two):
    root, vault = two
    d = _book(two, bible_book="Genesis")
    before = _json(d / "manifest.json")
    import_book(vault, root, vault / "_system/epubs/comm.epub", "comm", "Comm")
    after = _json(d / "manifest.json")
    assert {k: v for k, v in after.items() if k != "imported_at"} == {
        k: v for k, v in before.items() if k != "imported_at"}


# ---- detection ----

def _many(chapter, times=400):
    return [(f"c{i}.xhtml", chapter) for i in range(times)]


def test_detects_layout_and_refuses_unknown(tmp_path):
    for n, ch, want in (("n", NASB_CH, NASB2020), ("b", BSB_CH, BSB), ("x", "<p>1 Hello.</p>", None)):
        with Epub(make_epub(tmp_path / n, _many(ch))) as e:
            assert detect_bible_profile(e) == want


def test_auto_profile_rejects_a_partial_bible(tmp_path, capsys):
    e = make_epub(tmp_path / "b", _many(BSB_CH))
    vault = tmp_path / "vault"
    vault.mkdir()
    assert main(["import-bible", str(e), "--profile", "auto", "--vault", str(vault)]) == 1
    assert "whole Bible" in capsys.readouterr().err
    assert list(vault.iterdir()) == []


def test_auto_profile_unknown_layout(tmp_path, capsys):
    e = make_epub(tmp_path / "b", [("a.xhtml", "<p>Hi</p>")])
    (tmp_path / "vault").mkdir()
    assert main(["import-bible", str(e), "--profile", "auto", "--vault", str(tmp_path / "vault")]) == 1
    assert "not a Bible layout" in capsys.readouterr().err


@pytest.mark.library
@pytest.mark.skipif(not (LIB / "bibles").is_dir(), reason="library absent")
def test_detects_the_real_bibles_and_no_commentary():
    want = {"NASB": "nasb2020", "ESV": "esv2007", "NKJV": "nkjv"}
    for p in sorted((LIB / "bibles").glob("*.epub")):
        with Epub(p) as e:
            assert detect_bible_profile(e).id == next(v for k, v in want.items() if k in p.name)
    for p in sorted((LIB / "commentaries").rglob("*.epub")):
        with Epub(p) as e:
            assert detect_bible_profile(e) is None, p.name


# ---- default Bible ----

PAGE = "Bible/Genesis/Genesis 1.md"


def test_switch_and_back_keeps_everything_else(two):
    root, vault = two
    page = vault / PAGE
    page.write_text(page.read_text() + "My note on ^v3 —  \n\nmore\n")
    original = page.read_bytes()
    rep = set_default(vault, root, "bsb")
    assert rep.missing == [f"Genesis 1:{n}" for n in range(3, 8)] and rep.updated == 1
    text = page.read_text()
    assert "Other verse 1." in text and "text: BSB" in text and text.endswith("My note on ^v3 —  \n\nmore\n")
    assert _json(vault / "_system/settings.json")["default_translation"] == "bsb"
    assert verify(vault, root) == []
    assert set_default(vault, root, "nasb2020").missing == []
    assert page.read_bytes() == original
    assert verify(vault, root) == []


def test_damaged_page_is_left_alone_and_listed(two):
    root, vault = two
    (vault / PAGE).write_text("all mine")
    rep = set_default(vault, root, "bsb")
    assert rep.skipped == [str(vault / PAGE)] and (vault / PAGE).read_text() == "all mine"
    assert _json(vault / "_system/settings.json")["default_translation"] == "bsb"


def test_default_changes_only_after_the_pages(two, monkeypatch):
    root, vault = two

    def boom(*a, **k):
        raise OSError("disk full")
    monkeypatch.setattr("catena_tools.import_bible.write_study_page", boom)
    with pytest.raises(OSError):
        set_default(vault, root, "bsb")
    assert _json(vault / "_system/settings.json")["default_translation"] == "nasb2020"


def test_set_default_cli(two, capsys):
    root, vault = two
    assert main(["set-default", "bsb", "--vault", str(vault)]) == 0
    out = capsys.readouterr().out
    assert "no text in BSB: Genesis 1:3" in out
    assert main(["set-default", "kjv", "--vault", str(vault)]) == 1
    assert "not imported" in capsys.readouterr().err


# ---- progress ----

def test_progress_is_reported(two, tmp_path, capsys):
    root, vault = two
    seen = []
    with progress.listen(lambda *a: seen.append(a)):
        set_default(vault, root, "bsb")
    assert seen[-1] == ("Writing study pages", 1, 1) and seen[0][0] == "Reading the Bible"
    progress.report("nobody listens", 1, 1)
    main(["--progress", "set-default", "nasb2020", "--vault", str(vault)])
    assert "progress\t1\t1\tWriting study pages" in capsys.readouterr().out.splitlines()
