"""Verse sections of commentaries (synthetic text only)."""
import pytest

from catena_tools.dom import iter_blocks, parse_xhtml
from catena_tools.epub import Epub
from catena_tools.sections import find_sections, guess_style, parse_labels
from conftest import make_epub

VERSES = {
    "Matthew": {1: 25, 2: 23, 11: 30, 12: 50, 13: 58},
    "Revelation": {4: 11, 5: 14, 6: 17},
    "1 Thessalonians": {1: 10, 2: 20}, "2 Thessalonians": {1: 12},
    "Mark": {1: 45}, "Jude": {1: 25},
}
BOOKS = {b: {str(c): {str(v): {} for v in range(1, n + 1)} for c, n in cs.items()} for b, cs in VERSES.items()}


def run(tmp_path, spine, style, book="Matthew", toc=None):
    toc = toc or [("Start", spine[0][0])]
    path = make_epub(tmp_path, spine, title="T", toc=toc)
    with Epub(path) as e:
        return find_sections(e, style, book, BOOKS)


def labels(res):
    return [s["label"] for s in res.sections]


def text_of(tmp_path, spine, s):
    """Block texts covered by a section's parts."""
    docs = dict(spine)
    out = []
    for p in s["parts"]:
        body = parse_xhtml(f"<html><body>{docs[p['start']['href'].split('/')[-1]]}</body></html>".encode())
        on = False
        for b in iter_blocks(body):
            paths = {g.path for g in b.segments}
            on = on or p["start"]["path"] in paths
            if on and b.text.strip():
                out.append(b.text.strip())
            if p["end"]["path"] in paths:
                break
    return out


def test_parse_labels():
    assert parse_labels("43-45", 12) == [((12, 43), (12, 45))]
    assert parse_labels("33b–34", 12) == [((12, 33), (12, 34))]
    assert parse_labels("4a", 1) == [((1, 4), (1, 4))]
    assert parse_labels("1:6, 10") == [((1, 6), (1, 6)), ((1, 10), (1, 10))]
    assert parse_labels("1:26–27; 2:2; 4:3") == [((1, 26), (1, 27)), ((2, 2), (2, 2)), ((4, 3), (4, 3))]
    assert parse_labels("8:58–9:1") == [((8, 58), (9, 1))]
    assert parse_labels("12") is None
    assert parse_labels("Luke") is None


def test_numbered_paragraphs(tmp_path):
    spine = [("a.xhtml",
              "<h3>4. The Sign (12:41-45)</h3>"
              "<p><i>43 “When an unclean spirit</i></p>"
              "<p>Intro prose.</p>"
              "<p><b>41-42</b> Jesus compared.</p><p>A parallel.</p>"
              "<p><b>43-45</b> This tale.</p><p>Wry humour.</p><p>Unwise.</p>"
              "<h3>5. Family (12:46-50)</h3><p>x</p><p><b>46</b> Now.</p>")]
    r = run(tmp_path, spine, "numbered")
    assert labels(r) == ["12:41-42", "12:43-45", "12:46"]
    i = labels(r).index("12:43-45")
    for v in (43, 44, 45):
        assert r.verses[f"Matthew 12:{v}"] == [i]
    assert text_of(tmp_path, spine, r.sections[i]) == ["43-45 This tale.", "Wry humour.", "Unwise."]
    assert r.skipped == []


def test_bold_class_counts_as_bold(tmp_path):
    spine = [("a.xhtml", '<h3>S (12:1-9)</h3><div><span class="x"><span class="bold">7</span> Text.</span></div>')]
    assert labels(run(tmp_path, spine, "numbered")) == ["12:7"]


def test_chapter_and_text_carry_across_files(tmp_path):
    spine = [("a.xhtml", "<h2>Unit (11:28-12:5)</h2><p><b>30</b> End.</p>"),
             ("b.xhtml", "<p>continued in the next file</p><p><b>1-2</b> Next chapter.</p>")]
    r = run(tmp_path, spine, "numbered")
    assert labels(r) == ["11:30", "12:1-2"]
    assert [p["start"]["spine"] for p in r.sections[0]["parts"]] == [0, 1]
    assert text_of(tmp_path, spine, r.sections[0]) == ["30 End.", "continued in the next file"]


def test_verse_outside_heading_is_skipped_and_ends_the_section(tmp_path):
    spine = [("a.xhtml", "<h3>S (12:1-9)</h3><p><b>9</b> Ok.</p><p><b>40</b> Stray.</p><p>stray prose</p>")]
    r = run(tmp_path, spine, "numbered")
    assert labels(r) == ["12:9"]
    assert len(r.skipped) == 1 and r.skipped[0]["label"] == "40"
    assert text_of(tmp_path, spine, r.sections[0]) == ["9 Ok."]


def test_parent_heading_range_is_used_after_a_narrower_one(tmp_path):
    spine = [("a.xhtml", "<h2>P (12:1-20)</h2><h3>C (12:1-2)</h3><p><b>1</b> a</p><p><b>3</b> b</p>")]
    assert labels(run(tmp_path, spine, "numbered")) == ["12:1", "12:3"]


def test_no_heading_yet_means_no_section(tmp_path):
    spine = [("a.xhtml", "<h2>Introduction</h2><p><b>3</b> A numbered point.</p>")]
    r = run(tmp_path, spine, "numbered")
    assert r.sections == [] and len(r.skipped) == 1


def test_subheadings_stay_in_the_section_but_an_excursus_ends_it(tmp_path):
    spine = [("a.xhtml", "<h3>S (4:1-9)</h3><p><b>1</b> a</p><p><b>THE THRONE</b></p><p>more on 1</p>"
                         "<p><b>Excursus: Thrones</b></p><p>long</p><p><b>2a</b> b</p>")]
    r = run(tmp_path, spine, "numbered", "Revelation")
    assert labels(r) == ["4:1", "4:2a"]
    assert text_of(tmp_path, spine, r.sections[0]) == ["1 a", "THE THRONE", "more on 1"]


def test_plain_enumerated_heading_with_a_range(tmp_path):
    spine = [("a.xhtml", "<h3>S (12:1-9)</h3><p><b>2</b> a</p><p>(3) Divorce (12:3-4)</p><p>on divorce</p>"
                         "<p>(4) Oaths (12:5-6)</p><p>x</p><p><b>5</b> b</p>")]
    r = run(tmp_path, spine, "numbered")
    assert labels(r) == ["12:2", "12:3-4", "12:5"]
    assert text_of(tmp_path, spine, r.sections[0]) == ["2 a"]


def test_plain_number_continuing_the_sequence_opens_a_section(tmp_path):
    spine = [("a.xhtml", "<h3>S (12:26-29)</h3><p>26 “Translated text</p><p>27 “more text</p><p><b>26</b> a</p>"
                         "<p>27-28 Jesus likens it.</p><p>40 Days passed.</p>")]
    r = run(tmp_path, spine, "numbered")
    assert labels(r) == ["12:26", "12:27-28"]
    assert text_of(tmp_path, spine, r.sections[1])[-1] == "40 Days passed."


def test_end_matter_is_not_section_text(tmp_path):
    spine = [("a.xhtml", "<h3>S (12:1-9)</h3><p><b>9</b> a</p>"), ("b.xhtml", "<p>LXX Septuagint</p>")]
    r = run(tmp_path, spine, "numbered", toc=[("S", "a.xhtml"), ("Abbreviations", "b.xhtml")])
    assert len(r.sections[0]["parts"]) == 1
    spine = [spine[0], ("i.xhtml", "<p>12:3</p>"), ("c.xhtml", "<p>Aberbach, M.</p>")]
    r = run(tmp_path, spine, "numbered", toc=[("S", "a.xhtml"), ("Index", "i.xhtml")])
    assert len(r.sections[0]["parts"]) == 1


def test_heading_only_passage_becomes_a_section(tmp_path):
    spine = [("a.xhtml", "<h2>Big (5:1-14)</h2><p>big intro</p><h3>A Book (5:1)</h3><p>About the book.</p>"
                         "<h3>Worthy (5:2-3)</h3><p><b>2</b> who</p>")]
    r = run(tmp_path, spine, "numbered", "Revelation")
    assert labels(r) == ["5:1", "5:2"]
    assert text_of(tmp_path, spine, r.sections[0]) == ["About the book."]


def test_index_and_chapter_label_are_not_section_text(tmp_path):
    spine = [("a.xhtml", "<h3>S (12:1-9)</h3><p><b>9</b> a</p>"),
             ("b.xhtml", "<p>CHAPTER TWO</p><h3>S (13:1-9)</h3><p><b>1</b> b</p>"),
             ("i.xhtml", "<p>12:3</p><p><b>4</b> x</p>")]
    r = run(tmp_path, spine, "numbered", toc=[("S", "a.xhtml"), ("Index of Scripture", "i.xhtml")])
    assert labels(r) == ["12:9", "13:1"]
    assert [len(s["parts"]) for s in r.sections] == [1, 1]


def test_verse_heading_books_come_from_the_contents(tmp_path):
    spine = [("m.xhtml", H.format("1:1") + '<p>a</p><p class="t"><b>1 Thessalonians</b></p><p>b</p>' + H.format("1:2") + "<p>c</p>"),
             ("t.xhtml", '<p class="h"><b>Letter Opening (1 Thess. 1:1–10)</b></p>' + H.format("1:4") + "<p>d</p>"
              + '<p class="h"><b>Mark</b></p><p class="h"><b>Thanks (2 Thess. 1:3–12)</b></p>' + H.format("1:8") + "<p>e</p>"
              + '<p class="x"><b>1:3; 1:4</b></p><p>z</p><p class="x">as 1 Thessalonians 4</p>' + H.format("1:9") + "<p>q</p>"
              + '<p class="h1">1 Thess. 2:3</p><p>f</p>'),
             ("j.xhtml", H.format("Verse 4") + "<p>g</p>" + H.format("Verses 11–12 (Cain)") + "<p>h</p>")]
    r = run(tmp_path, spine, "verse-headings", None,
            toc=[("Matthew", "m.xhtml"), ("1–2 Thessalonians", "t.xhtml"), ("Jude", "j.xhtml")])
    assert [(s["book"], s["label"]) for s in r.sections] == [
        ("Matthew", "1:1"), ("Matthew", "1:2"), ("1 Thessalonians", "1:4"), ("2 Thessalonians", "1:8"),
        ("2 Thessalonians", "1:3; 1:4"), ("2 Thessalonians", "1:9"),
        ("1 Thessalonians", "2:3"), ("Jude", "1:4"), ("Jude", "1:11–12")]
    assert r.skipped == []


def test_prose_before_a_late_first_number_covers_the_opening_verses(tmp_path):
    spine = [("a.xhtml", "<h3>John (4:1-3)</h3><p>In v 1 John speaks.</p><p>More.</p><p><b>2b-3</b> x</p>"
                         "<h3>Next (4:4-6)</h3><p>General introduction.</p><p><b>4</b> y</p>")]
    r = run(tmp_path, spine, "numbered", "Revelation")
    assert labels(r) == ["4:1", "4:2b-3", "4:4"]
    assert text_of(tmp_path, spine, r.sections[0]) == ["In v 1 John speaks.", "More."]


def test_tables_contents_and_notes_are_ignored(tmp_path):
    notes = "".join(f"<p>{n}. See (12:3).</p>" for n in range(1, 29))
    spine = [("c.xhtml", "<p>1. The Sign (12:1-9)</p><p>2. Family (12:10-20)</p><p>x</p>"),
             ("a.xhtml", "<h3>S (12:1-9)</h3><p><b>2</b> a</p><table><tr><td><p><b>12:7</b> cell</p></td>"
                         "<td><b>12:8</b></td></tr></table><p>after</p>"),
             ("n.xhtml", notes + "<p>(5) See Smith (12:4-5)</p><p>x</p><p><b>6</b> y</p>")]
    r = run(tmp_path, spine, "numbered")
    assert labels(r) == ["12:2"] and r.skipped == []
    assert text_of(tmp_path, spine, r.sections[0]) == ["2 a", "12:7 cell", "12:8", "after"]


def test_section_does_not_run_into_a_file_that_is_not_commentary(tmp_path):
    spine = [("a.xhtml", "<h3>S (12:1-9)</h3><p><b>9</b> a</p>"), ("z.xhtml", "<p>APPENDIX</p><p>text</p>")]
    assert len(run(tmp_path, spine, "numbered").sections[0]["parts"]) == 1


H = '<p class="h1"><span class="bold1">{}</span></p>'


def test_verse_headings_across_books(tmp_path):
    spine = [("m.xhtml", '<p class="h"><b>Matthew 1:18–25</b></p><p>passage intro</p>' + H.format("1:23")
              + "<p>A. NT Context.</p><p>2. In Judaism.</p>" + '<p class="h1">2:6</p><p>B.</p>'
              + '<p class="list">2:15</p><p class="h"><b>Bibliography</b></p><p>Book</p>'),
             ("t.xhtml", H.format("1:3") + "<p>unknown letter</p>"
              + '<p class="h"><b>1 Thessalonians</b></p>' + H.format("1:6, 10") + "<p>c</p>"
              + '<p class="h"><b>2 Thessalonians 1</b></p>' + H.format("1:8") + "<p>d</p>")]
    r = run(tmp_path, spine, "verse-headings", None,
            toc=[("Matthew", "m.xhtml"), ("1–2 Thessalonians", "t.xhtml")])
    assert labels(r) == ["1:23", "2:6", "1:6, 10", "1:8"]
    assert text_of(tmp_path, spine, r.sections[0]) == ["A. NT Context.", "2. In Judaism."]
    assert text_of(tmp_path, spine, r.sections[1]) == ["B.", "2:15"]
    assert r.verses["1 Thessalonians 1:10"] == [2] and "1 Thessalonians 1:7" not in r.verses
    assert r.verses["2 Thessalonians 1:8"] == [3]
    assert [s["label"] for s in r.skipped] == ["1:3"]


def test_capitals_make_a_heading(tmp_path):
    spine = [("m.xhtml", H.format("1:1") + "<p>LXX MT</p><p>a</p><p>THE SIGNS AND ISRAEL’s REJECTION (1:2–9)</p><p>prose</p>")]
    r = run(tmp_path, spine, "verse-headings", None, toc=[("Matthew", "m.xhtml")])
    assert text_of(tmp_path, spine, r.sections[0]) == ["LXX MT", "a"]


def test_passage_headings_keep_the_views_inside(tmp_path):
    views = "".join(f'<h2 class="v">{v}</h2><p>{v.lower()} text</p>' for v in ("HISTORICIST", "PRETERIST"))
    spine = [("a.xhtml", "<h1>PART II REVELATION 4–7</h1><p>intro</p>"
              f'<h2 class="p">THE THIRD SEAL REVELATION 6:5–6</h2>{views}<p><b>a bold line</b></p><p>more</p>'
              f'<h2 class="p">THE FOURTH SEAL REVELATION 6:7–8</h2>{views}<h2 class="n">NOTES</h2><p>1. note</p>')]
    r = run(tmp_path, spine, "passage-headings", "Revelation")
    assert labels(r) == ["6:5–6", "6:7–8"]
    assert text_of(tmp_path, spine, r.sections[0]) == [
        "HISTORICIST", "historicist text", "PRETERIST", "preterist text", "a bold line", "more"]
    assert text_of(tmp_path, spine, r.sections[1])[-1] == "preterist text"
    assert r.verses["Revelation 6:5"] == [0]


@pytest.mark.parametrize("html,book,want", [
    ("<h3>S (12:1-50)</h3>" + "".join(f"<p><b>{v}</b> t</p>" for v in range(1, 9)), "Matthew", "numbered"),
    ('<p class="h"><b>Matthew 1</b></p>' + "".join(H.format(f"1:{v}") + "<p>t</p>" for v in range(1, 9)), None, "verse-headings"),
    ("".join(f"<h2>SCENE REVELATION 6:{v}</h2><p>t</p>" for v in range(1, 9)), "Revelation", "passage-headings"),
    ("<h2>Themes</h2><p>God (12:1-3) is.</p>", "Revelation", "none"),
])
def test_guess_style(tmp_path, html, book, want):
    path = make_epub(tmp_path, [("a.xhtml", html)], title="T", toc=[("Matthew", "a.xhtml")])
    with Epub(path) as e:
        assert guess_style(e, book, BOOKS) == want
