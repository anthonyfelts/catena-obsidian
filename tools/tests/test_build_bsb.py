import zipfile

import pytest

from catena_tools.bible import parse_bible
from catena_tools.build_bsb import build_bsb
from catena_tools.epub import Epub, file_sha256
from catena_tools.profile import BSB

GEN = r"""\id GEN test
\h Genesis
\toc1 Genesis
\mt1 Genesis
\c 1
\s1 A Heading
\r (\ref John 1:1–2|JHN 1:1-2\ref*)
\p \v 1 First words \add were\add* here.
\p \v 2 Second words—with a dash— and\f + \fr 1:2 \ft Or \fqa other words\ft ; see \ref John 1:2|JHN 1:2\ref*\f* more. \v 3 Third words.
\s2 The First Part
\lf And third goes on.
\c 2
\p \v 1 Next chapter.
"""
PSA = r"""\id PSA test
\h Psalms
\mt1 Psalms
\c 1
\ms BOOK I
\d Psalms 1–41
\s1 Two Paths
\q1 \v 1 Happy one,
\q2 not walking so.
\c 2
\s1 A Cry
\d \v 1 A Psalm of nobody.\f + \fr 2:1 \ft A note.\f*
\b
\q1 How many foes!
\qr Selah
\qa א
\qa ALEPH
\q1 \v 2 Next line.
"""
JHN = r"""\id JHN test
\h John
\c 1
\p \v 1 \wj “Spoken,”\wj* he said.
\p \v 2 And more.
"""
ZEC = r"""\id ZEC test
\h Zechariah
\c 1
\d \v 1 This is real verse text.
\p It goes on.
"""


@pytest.fixture
def built(tmp_path):
    src = tmp_path / "bsb_usfm.zip"
    with zipfile.ZipFile(src, "w") as z:
        for n, t in (("ZEC", ZEC), ("PSA", PSA), ("JHN", JHN), ("GEN", GEN)):
            z.writestr(zipfile.ZipInfo(f"{n}.usfm", (2026, 11, 29, 0, 0, 0)), t)
    out = tmp_path / "bsb.epub"
    build_bsb(src, out)
    return src, out


def _verses(out):
    with Epub(out) as e:
        return {(c.book, c.chapter, v.number): v for c in parse_bible(e, BSB) for v in c.verses}


def test_text_is_only_verse_text(built):
    v = {k: x.text for k, x in _verses(built[1]).items()}
    assert v == {
        ("Genesis", 1, 1): "First words were here.",
        ("Genesis", 1, 2): "Second words—with a dash—and more.",
        ("Genesis", 1, 3): "Third words. And third goes on.",
        ("Genesis", 2, 1): "Next chapter.",
        ("Psalms", 1, 1): "Happy one, not walking so.",
        ("Psalms", 2, 1): "How many foes! Selah",
        ("Psalms", 2, 2): "Next line.",
        ("Zechariah", 1, 1): "This is real verse text. It goes on.",
        ("John", 1, 1): "“Spoken,” he said.",
        ("John", 1, 2): "And more."}


def test_headings(built):
    v = _verses(built[1])
    assert v["Genesis", 1, 1].heading == "A Heading"
    assert v["Psalms", 2, 1].heading == "A Cry"


def test_books_in_bible_order_with_toc(built):
    with Epub(built[1]) as e:
        names = [i.href.rsplit("/", 1)[1] for i in e.spine]
        assert names == ["title.xhtml", "GEN-001.xhtml", "GEN-002.xhtml", "PSA-001.xhtml",
                         "PSA-002.xhtml", "ZEC-001.xhtml", "JHN-001.xhtml"]
        titles = [t.title for t in e.toc()]
        assert titles[:3] == ["Genesis", "Genesis 1", "Genesis 2"] and "Psalm 2" in titles


def test_links_and_notes(built):
    with Epub(built[1]) as e:
        g = e.read(next(i.href for i in e.spine if "GEN-001" in i.href)).decode()
    assert 'href="JHN-001.xhtml#v43001001"' in g
    assert 'epub:type="noteref" href="#fn1"' in g and 'epub:type="footnote" id="fn1"' in g
    assert "<i>other words</i>" in g
    assert "\\" not in g and "|" not in g
    assert "<style>" in g and "<link" not in g  # Obsidian blocks linked stylesheets


def test_title_page_states_source(built):
    with Epub(built[1]) as e:
        t = e.read(e.spine[0].href).decode()
        assert e.title == "Berean Standard Bible"
    assert "public domain" in t and "2026-11-29" in t and "not endorsed" in t


def test_same_source_same_file(built, tmp_path):
    again = tmp_path / "again.epub"
    build_bsb(built[0], again)
    assert file_sha256(again) == file_sha256(built[1])


def test_publisher_slips_are_cleaned(tmp_path):
    src = tmp_path / "s.zip"
    with zipfile.ZipFile(src, "w") as z:
        z.writestr("JHN.usfm", "\\id JHN x\n\\h John\n\\c 1\n"
                   "\\p \\v 1 Named him Sam,\\f + \\fr 1:1 \\ft Note.\\f*saying so\\f + \\fr 1:1 \\ft B.\\f*, he left.\n"
                   "\\p \\v 2 It was \\add . . .\\add* 45 (or so . . .) men.\n"
                   "\\p \\v 3 \\wj ‘Say, ‘Amen!’’’\\wj*\n")
    build_bsb(src, tmp_path / "s.epub")
    assert [v.text for v in _verses(tmp_path / "s.epub").values()] == [
        "Named him Sam, saying so, he left.", "It was 45 (or so) men.", "‘Say, ‘Amen!’"]


def test_unknown_marker_is_an_error(tmp_path):
    src = tmp_path / "x.zip"
    with zipfile.ZipFile(src, "w") as z:
        z.writestr("GEN.usfm", GEN + "\\zz surprise\n")
    with pytest.raises(ValueError, match=r"GEN.*\\zz"):
        build_bsb(src, tmp_path / "x.epub")
    assert not (tmp_path / "x.epub").exists()
