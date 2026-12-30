import json
import zipfile

import pytest

from catena_tools.__main__ import main
from catena_tools.tyndale import parse_ref, split_title, title_keys
from test_import_dictionary import _make_vault

NS = "TyndaleOpenBibleDictionary"


def _item(name, title, body, kind="Article"):
    return (f'<item typename="{kind}" product="{NS}" name="{name}"><title>{title}</title><body>'
            f'<p class="h1">{title.upper()}</p>{body}</body></item>')


def _see(name, text):
    return f'<a href="?item={name}_Article_{NS}">{text}</a>'


ARTICLES = [
    _item("Zorbel", "Zorbel* (Person)",
          '<p class="fl">A man\n of  Zor (<a href="?bref=Gen.1.1-2,5">Gn 1:1-2, 5</a>; <a href="?bref=Gen.1.1-31">Gn 1</a>; '
          '<a href="?bref=1Macc.1.1">1 Macc 1:1</a>; <a href="?bref=Rom.99.1">Rom 99:1</a>) '
          '<span class="sc">kjv</span>. The <span class="divine-name">Lord</span>.</p>'
          '<include_items src="../Textboxes/Textboxes.xml" name="ZorbelSHat"/>'
          f'<p><span class="ital">See also</span> {_see("PlainsZorof", "Zor, Plains of")}.</p>'),
    _item("PlainsZorof", "Zor*, Plains of",
          '<p class="h2-preview">Preview</p><p class="preview-list-first">•\u00a0<a href="#Name">Name</a></p>'
          '<p class="h2" id="Name">Name</p><p class="fl">Text.</p><p class="h3">Deeper</p>'
          '<include_items src="../Charts/Charts.xml" name="Kings"/><p>More.</p>'),
    _item("PlainsofZor", "Plains of Zor", f'<p class="fl"><span class="ital">See</span> {_see("PlainsZorof", "Zor, Plains of")}.</p>'),
    _item("JohnLettersof", "John, Letters of", '<p class="fl">Three letters.</p>'),
    _item("JohnGospelof", "John, Gospel of", '<p class="fl">A Gospel.</p>'),
]


def _zip(path, articles=ARTICLES):
    letter = '<item typename="DictionaryLetter" name="Z" product="X"><body><p class="h1">Z</p></body></item>'
    chart = _item("Kings", "The Kings", "<table><tr><td><p>Saul</p></td><td><p>40</p></td></tr></table>", "Chart")
    box = _item("ZorbelsHat", "Zorbel’s Hat", '<p class="box-first">Of felt.</p>', "Textbox")
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("_README.txt", "x")
        for folder, name, items in (("Articles", "Z", [letter, *articles]), ("Charts", "Charts", [chart]), ("Textboxes", "Textboxes", [box])):
            z.writestr(f"{folder}/{name}.xml", f'<items release="1.6">{"".join(items)}</items>')
    return path


@pytest.fixture
def base(tmp_path):
    vault = _make_vault(tmp_path / "proj")
    assert main(["import-tyndale-dictionary", str(_zip(tmp_path / "t.zip")), "--no-original", "--vault", str(vault)]) == 0
    return vault / "_system" / "dictionaries" / "tyndale"


def _read(base, name):
    return json.loads((base / name).read_text())


def test_article_text_links_and_box(base):
    a = _read(base, "articles/z.json")["zorbel-person"]
    assert (a["title"], a["category"]) == ("Zorbel", "PERSON")
    p = a["blocks"][0]
    assert p["text"] == "A man of Zor (Gn 1:1-2, 5; Gn 1; 1 Macc 1:1; Rom 99:1) KJV. The LORD."
    assert [(r["label"], r["target"]) for r in p["refs"]] == [
        ("Gn 1:1-2, 5", {"book": "Genesis", "chapter": 1, "verse": 1, "chapter_end": 1, "verse_end": 2}),
        ("Gn 1", {"book": "Genesis", "chapter": 1, "verse": 1, "chapter_end": 1, "verse_end": 31})]
    see = a["blocks"][1]
    link = see["links"][0]
    assert (see["text"][link["start"]:link["end"]], link["id"]) == ("Zor, Plains of", "zor-plains-of")
    assert [(b["type"], b["text"]) for b in a["blocks"][2:]] == [("h", "Zorbel’s Hat"), ("p", "Of felt.")]


def test_outline_and_chart(base):
    a = _read(base, "articles/z.json")["zor-plains-of"]
    assert a["outline"] == ["Name"]
    assert [(b["type"], b["text"], b.get("level")) for b in a["blocks"]] == [
        ("h", "Name", 1), ("p", "Text.", None), ("h", "Deeper", 2), ("table", "The Kings", None), ("p", "More.", None)]
    assert a["blocks"][3]["rows"] == [["Saul", "40"]]


def test_cites_every_verse_but_not_whole_chapters(base):
    cites = _read(base, "cites/Genesis.json")
    assert list(cites) == ["Genesis 1:1", "Genesis 1:2", "Genesis 1:5"]
    c = cites["Genesis 1:5"][0]
    assert (c["id"], c["label"], c["block"], c["start"]) == ("zorbel-person", "Zorbel", 0, 14)


def test_lookup_keys(base):
    keys = _read(base, "index.json")["keys"]
    assert keys["zorbel"] == ["zorbel-person"]
    assert keys["plains of zor"] == ["zor-plains-of"]  # not the article that only says "See Zor, Plains of"
    assert keys["zor"] == ["zor-plains-of"]
    assert keys["1 john"] == ["john-letters-of"]
    assert keys["john"] == ["john-letters-of", "john-gospel-of"]


def test_manifest_credits_the_publisher(base):
    m = _read(base, "manifest.json")
    assert m["articles"] == 5 and list(m["sources"][0]) == ["name", "sha256"]
    assert "Tyndale House Publishers" in m["attribution"] and "CC BY-SA 4.0" in m["attribution"]


def test_another_file_changes_nothing(tmp_path, capsys):
    vault = _make_vault(tmp_path / "proj")
    (tmp_path / "x.zip").write_bytes(b"not a zip")
    with zipfile.ZipFile(tmp_path / "y.zip", "w") as z:
        z.writestr("a.txt", "x")
    for name in ("x.zip", "y.zip"):
        assert main(["import-tyndale-dictionary", str(tmp_path / name), "--vault", str(vault)]) == 1
        assert "not the Tyndale Open Bible Dictionary" in capsys.readouterr().err
    assert not (vault / "_system" / "dictionaries").exists()


def test_parse_ref():
    def short(ref):
        got = parse_ref(ref)
        return got and [(t["book"], t["chapter"], t["verse"], t["chapter_end"], t["verse_end"]) for t in got]

    assert short("Exod.40.12-15,20") == [("Exodus", 40, 12, 40, 15), ("Exodus", 40, 20, 40, 20)]
    assert short("Dan.2.4b-7.28") == [("Daniel", 2, 4, 7, 28)]
    assert short("1Kgs.12.1-2Kgs.17.41") == [("1 Kings", 12, 1, 12, 1)]
    assert short("Tb.1.1") is None and short("") is None


def test_titles():
    assert split_title("Salmon* (Place)") == ("Salmon", "PLACE")
    assert split_title("Chronology of the Bible (Old Testament)") == ("Chronology of the Bible (Old Testament)", None)
    assert title_keys("Sacar, Sachar", set()) == (["sacar sachar", "sachar", "sacar"], [])
    assert title_keys("Hor, Mount", {"Mount"}) == (["hor mount", "mount hor"], ["hor"])
    assert "apostle paul" in title_keys("Paul, the Apostle", set())[0]
    assert "1 samuel" in title_keys("Samuel, Books of First and Second", set())[0]
