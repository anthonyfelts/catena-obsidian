import pytest
from lxml.cssselect import CSSSelector

from catena_tools.epub import Epub
from catena_tools.profile import (BIBLE_PROFILES, BibleProfile, EPUB_NS, ESV2007, BSB, NASB2020, NKJV,
                                  BookProfile, guess_book_profile, load_or_guess)


def _guess(tmp_path, body, rel, toc=None):
    from conftest import make_epub
    with Epub(make_epub(tmp_path, [("a.xhtml", body)], toc=toc)) as e:
        return guess_book_profile(e, rel)


def test_commentary_path_gives_default_book(tmp_path):
    p = _guess(tmp_path, "<p>x</p>", "commentaries/revelation/Beale.epub")
    assert p.default_book == "Revelation"


def test_top_level_path_gives_none(tmp_path):
    assert _guess(tmp_path, "<p>x</p>", "Beale.epub").default_book is None


def test_toc_chapter_hints(tmp_path):
    p = _guess(tmp_path, "<p>x</p>", "commentaries/revelation/B.epub",
               toc=[("1:1–20: PROLOGUE", "a.xhtml")])
    assert p.chapter_hints == {"OEBPS/a.xhtml": 1}


def test_toc_hint_en_dash_range_second_chapter(tmp_path):
    p = _guess(tmp_path, "<p>x</p>", "x.epub",
               toc=[("2:1–3:22: THE LETTERS", "a.xhtml")])
    assert p.chapter_hints == {"OEBPS/a.xhtml": 2}


def test_period_flag_true_when_colons_dominate(tmp_path):
    p = _guess(tmp_path, "<p>1:1 2:2 3:3 4:4 5:5 6:6 1.1</p>", "x.epub")
    assert p.period_is_nonbiblical is True


def test_period_flag_false_otherwise(tmp_path):
    assert _guess(tmp_path, "<p>See 1.1, 2.3 and 4.5.</p>", "x.epub").period_is_nonbiblical is False
    assert _guess(tmp_path, "<p>1:1 2:2 1.1 2.2</p>", "x.epub").period_is_nonbiblical is False
    assert _guess(tmp_path, "<p>no numbers</p>", "x.epub").period_is_nonbiblical is False


def test_load_or_guess_existing_wins(tmp_path):
    f = tmp_path / "profile.json"
    f.write_text(BookProfile("John", False, {"a": 1}).to_json())

    def boom():
        raise AssertionError("guess called")
    assert load_or_guess(f, boom) == BookProfile("John", False, {"a": 1})


def test_load_or_guess_saves_new(tmp_path):
    f = tmp_path / "sub" / "profile.json"
    got = load_or_guess(f, lambda: BookProfile(None, True, {}))
    assert got == BookProfile.from_json(f.read_text())


def test_json_keys():
    import json
    assert list(json.loads(BookProfile("John", False, {}).to_json())) == [
        "default_book", "period_is_nonbiblical", "chapter_hints"]


def test_bible_profiles():
    assert set(BIBLE_PROFILES) == {"nasb2020", "esv2007", "nkjv", "bsb"}
    assert NKJV.strategy == "verse-id" and NASB2020.strategy == "heading"
    assert ESV2007.chapter_heading is None


@pytest.mark.parametrize("p", [NASB2020, ESV2007, NKJV, BSB])
def test_selectors_compile(p):
    sels = [p.section_heading, *p.verse_markers, *p.skip]
    if p.chapter_heading:
        sels.append(p.chapter_heading)
    for s in sels:
        CSSSelector(s, namespaces=EPUB_NS)


def test_inline_markup_does_not_split_reference(tmp_path):
    p = _guess(tmp_path, "<p><big>3</big>:1 <big>4</big>:2 <big>5</big>:3</p>", "x.epub")
    assert p.period_is_nonbiblical is True


def test_unreadable_spine_item_warns_not_silent(tmp_path):
    from conftest import make_epub
    with Epub(make_epub(tmp_path, [("a.xhtml", "<p>1:1 2:2 3:3</p>"), ("b.xhtml", "<p>x</p>")])) as e:
        real = e.read

        def read(href):
            if href.endswith("b.xhtml"):
                raise KeyError(href)
            return real(href)
        e.read = read
        with pytest.warns(UserWarning, match="b.xhtml"):
            guess_book_profile(e, "x.epub")


def test_unexpected_error_propagates(tmp_path):
    from conftest import make_epub
    with Epub(make_epub(tmp_path, [("a.xhtml", "<p>x</p>")])) as e:
        e.read = lambda href: (_ for _ in ()).throw(RuntimeError("boom"))
        with pytest.raises(RuntimeError):
            guess_book_profile(e, "x.epub")


def test_bible_profile_literals():
    assert NASB2020 == BibleProfile("nasb2020", "NASB 2020", "heading", "p.head", "p.head2",
                                    ["sup.calibre14", "b.calibre9"], ["a[epub|type=noteref]"])
    assert ESV2007 == BibleProfile("esv2007", "ESV 2007", "verse-id", None, "h2.ahead-title",
                                   ["b > sup"], ["sup > a[href^='#f']"])
    assert NKJV == BibleProfile("nkjv", "NKJV", "verse-id", None, "p.ahaft, p.ah",
                                ["span.ver"], ["a.fnref", "a.enref", "span.idx", "p.bhaft", "p.bh",
                                               "p.ch", "p.chaft", "p.cs", "p.dt", "p.dtsub"])
