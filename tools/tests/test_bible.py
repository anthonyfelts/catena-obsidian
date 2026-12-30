from pathlib import Path

import pytest

from catena_tools.bible import Chapter, parse_bible, versemap_json
from catena_tools.epub import Epub
from catena_tools.location import Location
from catena_tools.profile import BIBLE_PROFILES, ESV2007, NASB2020, NKJV
from catena_tools.versification import OMITTED_VERSES, RENUMBER
from conftest import LIB, make_epub

needs_lib = pytest.mark.skipif(not (LIB / "bibles").is_dir(), reason="library absent")

CH = ('<p class="head">GENESIS 1 <a href="x"><span>[Books]</span></a></p><p class="head2"><i>The Creation</i></p>'
      '<p class="aleft"><span class="small1"><b class="calibre9">1</b></span> Invented verse 1. '
      '<small class="small1"><sup class="calibre14">2</sup></small>Then a made-up line was a '
      '<small class="small1"><sup class="calibre14"><a epub:type="noteref" href="n#f">a</a></sup></small>filler void.</p>')


def test_parse_chapter(tmp_path):
    with Epub(make_epub(tmp_path, [("c1.xhtml", CH)])) as e:
        [ch] = parse_bible(e, NASB2020)
    assert (ch.book, ch.chapter, [v.number for v in ch.verses]) == ("Genesis", 1, [1, 2])
    assert ch.verses[0].text == "Invented verse 1."
    assert ch.verses[1].text == "Then a made-up line was a filler void."
    assert ch.verses[0].heading == "The Creation"
    assert ch.verses[1].heading is None


def test_verse_locations_are_exact_and_trimmed(tmp_path):
    with Epub(make_epub(tmp_path, [("c1.xhtml", CH)])) as e:
        [ch] = parse_bible(e, NASB2020)
    v1, v2 = ch.verses
    # v1 text is the tail of <span> (p's 1st text node) " Invented verse 1. "
    assert v1.start == Location(0, "OEBPS/c1.xhtml", "/p[3]", 1, 1)
    assert v1.end == Location(0, "OEBPS/c1.xhtml", "/p[3]", 1, 18)
    # v2 starts in the tail of the 1st <small>, ends at the end of the 2nd <small>'s tail
    assert v2.start == Location(0, "OEBPS/c1.xhtml", "/p[3]", 2, 0)
    assert v2.end == Location(0, "OEBPS/c1.xhtml", "/p[3]", 3, len("filler void."))


PS = ('<p class="head">COPYRIGHT</p><p>All rights reserved 2020.</p>'
      '<p class="head">Psalm 23 <a href="x">[Books]</a></p><p class="head2">The Quill, the Writer\'s Friend.</p>'
      '<div class="block"><span class="small1"><b class="calibre9">1</b></span> The Q<span class="small1">UILL</span> is my pen,</div>'
      '<div class="block">I will not run dry.</div>'
      '<p class="aleft"><small class="small1"><sup class="calibre14">2</sup></small>It writes all day.</p>'
      '<p class="footnote">Chapter 23</p>'
      '<aside id="f1" epub:type="footnote"><a epub:type="noteref" href="x">a 23:1 Lit secret note</a></aside>'
      '<p>Trailing matter</p>')


def test_psalm_and_footnote_cutoff(tmp_path):
    with Epub(make_epub(tmp_path, [("c1.xhtml", PS)])) as e:
        chs = parse_bible(e, NASB2020)
    assert [(c.book, c.chapter) for c in chs] == [("Psalms", 23)]   # COPYRIGHT ignored
    v1, v2 = chs[0].verses
    assert v1.text == "The QUILL is my pen, I will not run dry."   # blocks joined by a space
    assert v2.text == "It writes all day."
    assert all("secret" not in v.text and "Trailing" not in v.text and "Chapter" not in v.text
               for v in chs[0].verses)


def test_heading_between_verses_is_not_verse_text(tmp_path):
    body = ('<p class="head">ROMANS 8</p><p class="aleft"><span class="small1"><b class="calibre9">27</b></span> One.</p>'
            '<p class="head2"><i>Our Victory</i></p>'
            '<p class="aleft"><small class="small1"><sup class="calibre14">28</sup></small>Two.</p>'
            '<p class="head">COPYRIGHT</p><p>Back matter.</p>')
    with Epub(make_epub(tmp_path, [("c.xhtml", body)])) as e:
        [ch] = parse_bible(e, NASB2020)
    assert [(v.number, v.text, v.heading) for v in ch.verses] == [
        (27, "One.", None), (28, "Two.", "Our Victory")]


def test_chapter_continues_across_spine_items(tmp_path):
    a = '<p class="head">JOHN 3</p><p><b class="calibre9">16</b> Some invented words</p>'
    b = '<p>continue here.</p><p><sup class="calibre14">17</sup>Another made-up verse</p>'
    with Epub(make_epub(tmp_path, [("a.xhtml", a), ("b.xhtml", b)])) as e:
        [ch] = parse_bible(e, NASB2020)
    v16, v17 = ch.verses
    assert v16.text == "Some invented words continue here."
    assert (v16.start.spine, v16.end.spine, v16.end.href) == (0, 1, "OEBPS/b.xhtml")
    assert v17.number == 17


ESV_CH = ('<h1 id="v01000000" class="book">GENESIS</h1><h2 class="ahead-title">A Made-up Heading</h2>'
          '<p class="chapter-first"><b id="v01003001"><big>3</big>:1&nbsp;</b>Now the fox was quiet. '
          '<b><sup>2</sup></b>And the owl said, Your lunch shall be for<sup><a href="#f01-23" id="b01-23">[23]</a></sup> your guest.</p>')


def test_parse_esv_verse_id(tmp_path):
    with Epub(make_epub(tmp_path, [("ch001.xhtml", ESV_CH)])) as e:
        [ch] = parse_bible(e, ESV2007)
    assert (ch.book, ch.chapter, [v.number for v in ch.verses]) == ("Genesis", 3, [1, 2])
    assert ch.verses[0].text == "Now the fox was quiet."
    assert ch.verses[1].text == "And the owl said, Your lunch shall be for your guest."   # footnote marker removed
    assert ch.verses[0].heading == "A Made-up Heading"
    # the chapter-start id element's own text "3:1 " is not verse text
    assert ch.verses[0].start == Location(0, "OEBPS/ch001.xhtml", "/p", 1, 0)


def test_esv_single_chapter_book(tmp_path):
    body = ('<h1 id="v64000000" class="book">3 JOHN</h1>'
            '<p><b id="v64001001">1&nbsp;</b>The scribe to a friend named Ivo. <b><sup>2</sup></b>Friend, I hope.</p>')
    with Epub(make_epub(tmp_path, [("ch070.xhtml", body)])) as e:
        [ch] = parse_bible(e, ESV2007)
    assert (ch.book, ch.chapter) == ("3 John", 1)
    assert [(v.number, v.text) for v in ch.verses] == [
        (1, "The scribe to a friend named Ivo."), (2, "Friend, I hope.")]


def test_esv_front_matter_ignored(tmp_path):
    front = '<h1 id="preface" class="book">Preface</h1><p>See Genesis <b><sup>3</sup></b> here.</p>'
    with Epub(make_epub(tmp_path, [("ch002.xhtml", front), ("ch004.xhtml", ESV_CH)])) as e:
        chs = parse_bible(e, ESV2007)
    assert [(c.book, c.chapter) for c in chs] == [("Genesis", 3)]


NK = ('<div class="chapter"><p class="ahaft">An Invented Heading</p>'
      '<p class="pf"><span class="ver" id="v01001001"><a class="xref" href="x#com01001001">1</a></span>'
      'In the <a class="fnref" href="y">a</a>opening a maker shaped the hills and the sea.'
      '<span class="idx" id="idx1">creation</span></p>'
      '<p><span class="ver" id="v01001002"><strong><a class="xref" href="x#c">2</a></strong></span>'
      'The sea was <a class="enref" href="z">1</a><em>was</em> calm.</p></div>')
NK_NOTES = '<p class="note">1:1 opening: study note text.</p>'


def test_nkjv_span_ver(tmp_path):
    with Epub(make_epub(tmp_path, [("t.xhtml", NK), ("n.xhtml", NK_NOTES)])) as e:
        [ch] = parse_bible(e, NKJV)
    assert (ch.book, ch.chapter) == ("Genesis", 1)
    assert [(v.number, v.text) for v in ch.verses] == [
        (1, "In the opening a maker shaped the hills and the sea."),
        (2, "The sea was was calm.")]
    assert ch.verses[0].heading == "An Invented Heading"


def test_nkjv_chapter_label_is_not_verse_text(tmp_path):
    body = ('<div class="chapter"><p class="cn"><a class="xref" href="t">Genesis 1</a></p>'
            '<p><span class="ver" id="v01001031">31</span>Day six text.</p></div>'
            '<div class="chapter"><p class="cn"><a class="xref" href="t">Genesis 2</a></p>'
            '<p><span class="ver" id="v01002001">1</span>Thus the hills.</p></div>')
    with Epub(make_epub(tmp_path, [("t.xhtml", body)])) as e:
        chs = parse_bible(e, NKJV)
    assert [(c.chapter, [v.text for v in c.verses]) for c in chs] == [
        (1, ["Day six text."]), (2, ["Thus the hills."])]


def test_esv_footnote_list_is_not_verse_text(tmp_path):
    body = ESV_CH + ('<h2 class="ahead-title">Footnotes</h2>'
                     '<p>[23] <a href="#b01-23" id="f01-23">3:16</a> Or <em>against</em></p>')
    with Epub(make_epub(tmp_path, [("ch004.xhtml", body)])) as e:
        [ch] = parse_bible(e, ESV2007)
    assert ch.verses[-1].text == "And the owl said, Your lunch shall be for your guest."


def test_nkjv_mid_verse_heading_and_apparatus(tmp_path):
    body = ('<div class="chapter"><p class="cn"><a href="t">2 Samuel 12</a></p>'
            '<p><span class="ver" id="v10012015">15</span>Then the visitor went home.</p>'
            '<p class="ah">A Synthetic Heading</p>'
            '<p class="bhaft">(<em><a class="xbr" href="t">Ps. 51</a></em>)</p>'
            '<p class="paft">And the rain struck the field.</p>'
            '<p class="ch"><span class="heb">x</span> ALEPH</p>'
            '<p><span class="ver" id="v10012016">16</span>The farmer waited.</p>'
            '<p class="cs">A Song of Someone.</p><p class="dt">BOOK TWO</p><p class="dtsub">Psalms 42\u201472</p></div>')
    with Epub(make_epub(tmp_path, [("t.xhtml", body)])) as e:
        [ch] = parse_bible(e, NKJV)
    assert [(v.number, v.text, v.heading) for v in ch.verses] == [
        (15, "Then the visitor went home. And the rain struck the field.", None),
        (16, "The farmer waited.", "A Synthetic Heading")]


def test_versemap_json_canonical_numbering(tmp_path, monkeypatch):
    with Epub(make_epub(tmp_path, [("c1.xhtml", CH)])) as e:
        chs = parse_bible(e, NASB2020)
    monkeypatch.setitem(RENUMBER, "nasb2020", {("Genesis", 1, 2): ("Genesis", 2, 1)})
    vm = versemap_json(chs, NASB2020)
    assert (vm["translation"], vm["label"]) == ("nasb2020", "NASB 2020")
    v1 = vm["books"]["Genesis"]["1"]["1"]
    assert v1 == {"text": "Invented verse 1.", "start": chs[0].verses[0].start.to_json(),
                  "end": chs[0].verses[0].end.to_json(), "heading": "The Creation"}
    assert "2" not in vm["books"]["Genesis"]["1"]
    assert vm["books"]["Genesis"]["2"]["1"]["text"] == "Then a made-up line was a filler void."
    assert vm["books"]["Genesis"]["2"]["1"]["heading"] is None


def test_versification_tables():
    assert {21} <= OMITTED_VERSES[("Matthew", 17)]
    assert {4} <= OMITTED_VERSES[("John", 5)]
    assert RENUMBER.get("esv2007", {}) == {}
    assert set(RENUMBER) <= set(BIBLE_PROFILES)


# ---- library ----

def parse_lib(tid):
    names = {
        "nasb2020": "New American Standard Bible - NASB 2020 Holy Bible (The Lockman Foundation).epub",
        "esv2007": "The Holy Bible English Standard Version (ESV) (Crossway Bibles).epub",
        "nkjv": "The NKJV Study Bible [Full-Color Edition] (Thomas Nelson).epub",
    }
    if tid not in _CACHE:
        with Epub(LIB / "bibles" / names[tid]) as e:
            _CACHE[tid] = parse_bible(e, BIBLE_PROFILES[tid])
    return _CACHE[tid]


_CACHE: dict[str, list[Chapter]] = {}


def numbers(chs, book, ch):
    return [v.number for c in chs if (c.book, c.chapter) == (book, ch) for v in c.verses]


def verse_count_diffs(a, b):
    ca = {(c.book, c.chapter): len(c.verses) for c in a}
    cb = {(c.book, c.chapter): len(c.verses) for c in b}
    return {k: (ca.get(k, 0), cb.get(k, 0)) for k in ca.keys() | cb.keys() if ca.get(k) != cb.get(k)}


def _well_formed(chs):
    for c in chs:
        nums = [v.number for v in c.verses]
        assert nums == sorted(set(nums)), (c.book, c.chapter, nums)
        assert all(v.text for v in c.verses), (c.book, c.chapter)


@pytest.mark.library
@needs_lib
def test_real_nasb_counts():
    chs = parse_lib("nasb2020")
    assert len({c.book for c in chs}) == 66 and len(chs) == 1189
    assert sum(len(c.verses) for c in chs) == 31090
    assert len(next(c for c in chs if (c.book, c.chapter) == ("Psalms", 119)).verses) == 176
    _well_formed(chs)


@pytest.mark.library
@needs_lib
def test_real_esv_against_nasb():
    esv, nasb = parse_lib("esv2007"), parse_lib("nasb2020")
    assert len(esv) == 1189 and len({c.book for c in esv}) == 66
    _well_formed(esv)
    nkjv = parse_lib("nkjv")
    assert sum(len(c.verses) for c in nkjv) == 31102
    _well_formed(nkjv)
    # every verse-count difference must be a verse one translation omits (textual variant), never a renumbering
    for (book, ch), (ne, nn) in verse_count_diffs(esv, nasb).items():
        assert set(numbers(esv, book, ch)) ^ set(numbers(nasb, book, ch)) <= OMITTED_VERSES[(book, ch)]
