from pathlib import Path

import pytest

from catena_tools.epub import Epub
from catena_tools.studybible import (extract_study_bible, parse_vid, studynotes_json,
                                     verse_key, xrefs_json)
from conftest import LIB, make_epub

needs_lib = pytest.mark.skipif(not (LIB / "bibles").is_dir(), reason="library absent")

NOTES = ('<div class="notes"><p class="com" id="com01001001"><strong><a class="xbr" href="t.html#v01001001">1:1</a> Invented verse 1</strong> is a thesis statement.</p>'
         '<p class="sbul">More of the same note.</p></div>'
         '<div class="notes"><p class="com" id="com01001002"><strong><a class="xbr" href="t.html#v01001002">1:2</a></strong> Chaos.</p></div>')
XREF = ('<p class="fn" id="f01001001-0002002f"><span class="fnnum"><a class="xref" href="t#rf">b</a></span> <strong>1:1</strong> '
        '<a class="xbr" href="p.html#v19008003">Ps. 8:3</a>; <a class="xbr" href="p.html#v19089011">89:11</a>; <a class="xbr" href="j.html#v43001001">John 1:1–3</a></p>')
RANGE_NOTES = ('<div class="notes"><p class="com" id="com01001003"><strong>1:3–5 Light</strong> Invented text.</p>'
               '<p class="com" id="com02002001"><strong>2:1–3:5 Long</strong> Invented.</p></div>')
XREF2 = ('<p class="fn" id="f01001001-00020001"><strong>1:1</strong> '
         '<a class="xbr" href="p.html#v19008003">Ps. 8:3</a>; <a class="xbr" href="j.html#v43002001">2:1–3:5</a></p>')


def test_parse_vid():
    assert parse_vid("v01001001") == ("Genesis", 1, 1)
    assert parse_vid("com19008003") == ("Psalms", 8, 3)
    assert parse_vid("f43001001-0002002f") == ("John", 1, 1)
    assert parse_vid("x01001001") is None and parse_vid("v99001001") is None
    assert parse_vid("f19142000-2040001f") == ("Psalms", 142, 1)  # superscription -> v1
    assert verse_key("Genesis", 1, 1) == "Genesis 1:1"


def test_study_notes(tmp_path):
    with Epub(make_epub(tmp_path, [("n.html", NOTES)])) as e:
        notes, _ = extract_study_bible(e)
    assert [n.id for n in notes] == ["com01001001", "com01001002"]
    assert notes[0].label == "1:1 Invented verse 1" and "More of the same note." in notes[0].preview
    assert notes[0].target.verse == 1 and notes[0].target.verse_end == 1
    assert notes[0].start.path == "/div[1]/p[1]/strong/a" and notes[0].start.offset == 0
    assert notes[0].end.path == "/div[1]/p[2]" and notes[0].end.offset == len("More of the same note.")


def test_note_ranges(tmp_path):
    with Epub(make_epub(tmp_path, [("n.html", RANGE_NOTES)])) as e:
        notes, _ = extract_study_bible(e)
    a, b = notes
    assert (a.target.verse, a.target.chapter_end, a.target.verse_end) == (3, 1, 5)
    assert (b.target.chapter, b.target.verse, b.target.chapter_end, b.target.verse_end) == (2, 1, 3, 5)


def test_cross_refs(tmp_path):
    with Epub(make_epub(tmp_path, [("f.html", XREF)])) as e:
        _, xr = extract_study_bible(e)
    assert [(x.target.book, x.target.chapter, x.target.verse, x.target.verse_end) for x in xr] == [
        ("Psalms", 8, 3, 3), ("Psalms", 89, 11, 11), ("John", 1, 1, 3)]
    assert all((x.source.book, x.source.chapter, x.source.verse) == ("Genesis", 1, 1) for x in xr)


def test_cross_chapter_range(tmp_path):
    with Epub(make_epub(tmp_path, [("f.html", XREF2)])) as e:
        _, xr = extract_study_bible(e)
    t = xr[1].target
    assert (t.book, t.chapter, t.verse, t.chapter_end, t.verse_end) == ("John", 2, 1, 3, 5)


def test_json(tmp_path):
    with Epub(make_epub(tmp_path, [("n.html", RANGE_NOTES + XREF)])) as e:
        notes, xr = extract_study_bible(e)
    sj = studynotes_json(notes)
    assert sj["source"] == "NKJV Study Bible"
    assert [n["id"] for n in sj["notes"]["Genesis 1:4"]] == ["com01001003"]
    assert set(k for k in sj["notes"] if k.startswith("Genesis")) == {f"Genesis 1:{v}" for v in (3, 4, 5)}
    n = sj["notes"]["Genesis 1:3"][0]
    assert set(n) == {"id", "label", "target", "start", "end", "preview"} and n["start"]["spine"] == 0
    xj = xrefs_json(xr)
    assert xj["xrefs"]["Genesis 1:1"][0]["label"] == "Ps. 8:3"
    assert xj["xrefs"]["Genesis 1:1"][0]["target"]["book"] == "Psalms"


@pytest.mark.library
@needs_lib
def test_real_nkjv():
    p = next((LIB / "bibles").glob("The NKJV Study Bible*.epub"))
    with Epub(p) as e:
        notes, xr = extract_study_bible(e)
    keys = {k for k in studynotes_json(notes)["notes"]}
    assert len(keys) >= 15007 and len(xr) > 50000


# ---- fix round 1 ----
ADJ = ('<div class="notes"><p class="com" id="com02002001"><strong>2:1–3:5 Span</strong> First invented.</p>'
       '<p class="sbul">Continued invented.</p>'
       '<p class="com" id="com02003006"><strong>3:6</strong> Second invented.</p>'
       '<div class="figure"><p class="fig"><img src="x.jpg" alt=""/></p><p class="figcap">Invented caption.</p></div>'
       '<p class="com" id="com02003007"><strong>3:7</strong> Third invented.</p>'
       '<div class="figure"><p class="fig"><img src="x.jpg" alt=""/></p><p class="figcap">Another caption.</p></div></div>')


def _adj(tmp_path):
    with Epub(make_epub(tmp_path, [("n.html", ADJ)])) as e:
        return extract_study_bible(e)[0]


def test_note_does_not_absorb_next_note_or_figure(tmp_path):
    n1, n2, n3 = _adj(tmp_path)
    assert n1.end.path == "/div/p[2]" and "Second" not in n1.preview
    assert n1.preview.endswith("Continued invented.")
    assert n2.preview == "3:6 Second invented." and "caption" not in n2.preview
    assert n2.end.path == "/div/p[3]"
    assert "caption" not in n3.preview.lower() and n3.end.path == "/div/p[4]"


def test_cross_chapter_keys_with_verse_counts(tmp_path):
    notes = _adj(tmp_path)
    keys = studynotes_json(notes, {("Exodus", 2): 25})["notes"]
    got = {k for k, v in keys.items() if any(n["id"] == "com02002001" for n in v)}
    want = {f"Exodus 2:{v}" for v in range(1, 26)} | {f"Exodus 3:{v}" for v in range(1, 6)}
    assert got == want


def test_middle_chapter_keys(tmp_path):
    body = '<div class="notes"><p class="com" id="com02001003"><strong>1:3–3:2 Wide</strong> Invented.</p></div>'
    with Epub(make_epub(tmp_path, [("n.html", body)])) as e:
        notes, _ = extract_study_bible(e)
    keys = studynotes_json(notes, {("Exodus", 1): 22, ("Exodus", 2): 25})["notes"]
    want = ({f"Exodus 1:{v}" for v in range(3, 23)} | {f"Exodus 2:{v}" for v in range(1, 26)}
            | {f"Exodus 3:{v}" for v in (1, 2)})
    assert set(keys) == want


def test_silent_skips_warn(tmp_path):
    body = ('<p class="com" id="comXXXX">Bad id.</p><p class="fn" id="fbad"><a class="xbr" href="a#v01001001">x</a></p>'
            '<p class="com" id="com01001001"></p>')
    with Epub(make_epub(tmp_path, [("n.html", body)])) as e:
        with pytest.warns(UserWarning) as w:
            notes, xr = extract_study_bible(e)
    assert notes == [] and xr == []
    assert len(w) == 3


def test_superscription_maps_to_verse_one(tmp_path):
    body = ('<p class="fn" id="f19142000-2040001f"><a class="xbr" href="a#v19003000">Ps. 3</a></p>'
            '<p class="com" id="com19003000"><strong>3 title</strong> Invented.</p>')
    with Epub(make_epub(tmp_path, [("n.html", body)])) as e:
        notes, xr = extract_study_bible(e)
    assert (xr[0].source.chapter, xr[0].source.verse) == (142, 1) and xr[0].target.verse == 1
    assert notes[0].target.verse == 1
    assert not any(k.endswith(":0") for k in xrefs_json(xr)["xrefs"])
