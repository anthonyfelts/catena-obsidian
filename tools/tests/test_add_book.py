"""What Add a book needs from the importer: kinds, Bibles recognised, protected files refused."""
import json
import zipfile

import pytest

from catena_tools import job
from catena_tools.epub import Epub, ProtectedBook
from catena_tools.import_bible import import_bible
from catena_tools.profile import NASB2020
from conftest import LIB, make_epub
from test_stage1 import BSB_CH, COMMENTARY, NASB_CH, _many


@pytest.fixture
def root(tmp_path):
    (tmp_path / "vault").mkdir()
    a = make_epub(tmp_path / "bible", [("c1.xhtml", NASB_CH)])
    import_bible(tmp_path / "vault", tmp_path, a, NASB2020, True, no_original=True)
    make_epub(tmp_path / "input", [("c1.xhtml", COMMENTARY)], title="Comm").rename(tmp_path / "input/book.epub")
    return tmp_path


def _add(root, *args, epub="input/book.epub"):
    return job.run(root, [{"argv": ["import-book", epub, "--id", "comm", "--title", "Comm", "--no-original", *args]}])


def _files(root):
    d = root / "vault/_system/books/comm"
    return {n: (d / n).read_text() for n in ("profile.json", "refs.json", "cites.json", "sections.json")}


def _profile(root):
    return json.loads(_files(root)["profile.json"])


KINDS = {"commentary": ["--kind", "commentary", "--bible-book", "Genesis"],
         "several": ["--kind", "commentary", "--bible-book", "none"],
         "other": ["--kind", "other", "--bible-book", "none"]}


def test_kind_is_saved_and_other_books_have_no_sections(root):
    assert _add(root, *KINDS["commentary"])["ok"]
    assert _profile(root)["kind"] == "commentary" and json.loads(_files(root)["sections.json"])["sections"]
    assert _add(root, *KINDS["other"])["ok"]
    p = _profile(root)
    assert (p["kind"], p["default_book"], p["section_style"]) == ("other", None, "none")
    assert json.loads(_files(root)["sections.json"])["sections"] == []


@pytest.mark.parametrize("wrong", KINDS)
@pytest.mark.parametrize("right", KINDS)
def test_corrected_later_equals_right_the_first_time(root, right, wrong):
    _add(root, *KINDS[right])
    want = _files(root)
    for p in (root / "vault/_system/books/comm").iterdir():
        p.unlink()
    _add(root, *KINDS[wrong])
    _add(root, *KINDS[right], epub="vault/_system/epubs/comm.epub")
    assert _files(root) == want


def test_a_profile_without_a_kind_stays_as_it_was(root):
    _add(root, "--bible-book", "Genesis")
    assert "kind" not in _profile(root)


def test_a_bible_is_recognised(root):
    make_epub(root / "b", _many(BSB_CH)).rename(root / "input/bible.epub")
    r = _add(root, epub="input/bible.epub")
    assert not r["ok"] and r["error"] == "this is a Bible: BSB" and r["written"] == []


def test_a_product_number_is_not_used_as_the_title(root):
    make_epub(root / "p", [("c1.xhtml", COMMENTARY)], title="B003ISJBT2 EBOK").rename(root / "input/book.epub")
    _add(root, *KINDS["other"])
    note = (root / "vault/Books/Comm.md").read_text()
    assert 'title: "Comm"' in note and "# Comm\n" in note


def _protect(path, uri):
    with zipfile.ZipFile(path, "a") as z:
        z.writestr("META-INF/encryption.xml", f"""<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
 xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:CipherData>
 <enc:CipherReference URI="{uri}"/></enc:CipherData></enc:EncryptedData></encryption>""")


def test_encrypted_text_is_refused_but_encrypted_fonts_are_fine(tmp_path):
    p = make_epub(tmp_path / "a", [("c1.xhtml", COMMENTARY)])
    with Epub(p) as e:
        href = e.spine[0].href
    _protect(p, "OEBPS/fonts/x.otf")
    Epub(p)
    q = make_epub(tmp_path / "b", [("c1.xhtml", COMMENTARY)])
    _protect(q, href)
    with pytest.raises(ProtectedBook, match="copy protection"):
        Epub(q)


@pytest.mark.parametrize("command", [
    ["import-book", "input/x.epub", "--id", "x", "--title", "X"],
    ["import-bible", "input/x.epub", "--profile", "auto"]])
def test_not_an_epub(root, command):
    (root / "input/x.epub").write_bytes(b"%PDF-1.7 not a zip")
    r = job.run(root, [{"argv": command}])
    assert not r["ok"] and r["error"] == "this is not a readable EPUB file" and r["written"] == []


@pytest.mark.library
@pytest.mark.skipif(not LIB.is_dir(), reason="library absent")
def test_no_library_book_is_protected():
    paths = [p for p in LIB.rglob("*.epub")]
    assert paths
    for p in paths:
        with Epub(p):
            pass
