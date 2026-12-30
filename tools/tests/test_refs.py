import pytest

from catena_tools.refs import RefContext, detect

exists = lambda b, c, v: (b, c) != ("Jeremiah", 39) or v <= 18  # noqa: E731

REV = RefContext("Revelation", 1, True, exists)
NONE = RefContext(None, None, False, exists)


def t(text, ctx=REV):
    return [(m.label, m.target.book, m.target.chapter, m.target.verse, m.confidence) for m in detect(text, ctx)]


def test_named_and_list():
    assert t("patterned after Dan. 2:28–30, 45–47 (cf. LXX)") == [
        ("Dan. 2:28–30", "Daniel", 2, 28, "named"), ("45–47", "Daniel", 2, 45, "list")]


def test_long_list_inherits():
    r = t("Luke 5:1; 8:11, 21; 11:28; Acts 4:31; 6:2, 7; 8:14, 25; 11:1; 12:24")
    assert r[-1] == ("12:24", "Acts", 12, 24, "list") and r[1] == ("8:11", "Luke", 8, 11, "list")


def test_bare_and_local():
    assert t("in vv 1–3 and in 22:7.") == [("vv 1–3", "Revelation", 1, 1, "local"), ("22:7", "Revelation", 22, 7, "default")]


def test_non_canonical_skipped():
    assert t("(Test. Dan 6:1–6)") == [] and t("Wis. 3:7; 5:5–6") == [] and t("Gen. Rab. 81.2") == []


def test_period_style_nonbiblical():
    assert t("would never be abolished (15.6).") == []


def test_invalid_verse_dropped():
    assert [x[2:4] for x in t("Jer. 37:2; 39:44")] == [(37, 2)]


def test_no_default_book():
    assert t("see 3:4", NONE) == []


def test_collisions():
    assert t("1 John 3:1")[0][1] == "1 John" and t("John 3:1")[0][1] == "John"
    assert t("Jude 3:1 and Judg. 3:1")[1][1] == "Judges" and t("Phlm 1:4")[0][1] == "Philemon"


def test_typography():
    assert t("Rev. ﻿1:1")[0][1:4] == ("Revelation", 1, 1)
    assert t("1:4a and 1:8b")[0][3] == 4
    assert [m.label for m in detect("Rev. 1:1", REV)] == ["Rev. 1:1"]   # label is original text


def test_cross_chapter_range():
    m = detect("Rev 2:1–3:22", REV)[0]
    assert (m.target.chapter_end, m.target.verse_end) == (3, 22)


# --- controller rulings / additional behavior ---

def test_lowercase_alias_not_a_book():
    assert detect("de 3:4 and le 4:30", NONE) == []


def test_alias_must_not_start_mid_word():
    assert t("Prev 1:1", NONE) == []


def test_range_ends():
    one = detect("Rev 2:1", REV)[0].target
    same = detect("Dan. 2:28–30", REV)[0].target
    assert (one.chapter_end, one.verse_end) == (2, 1)
    assert (same.chapter, same.verse, same.chapter_end, same.verse_end) == (2, 28, 2, 30)


def test_offsets_map_to_original_text():
    text = "See Rev. ​1:5 now"
    m = detect(text, REV)[0]
    assert text[m.start:m.end] == m.label and m.label.startswith("Rev.") and m.label.endswith("1:5")
    assert m.target.book == "Revelation"


def test_period_form_allowed_when_not_nonbiblical():
    assert t("Rom. 8.28", NONE) == [("Rom. 8.28", "Romans", 8, 28, "named")]


def test_local_needs_context():
    assert t("in v. 5", NONE) == [] and t("in v. 5") == [("v. 5", "Revelation", 1, 5, "local")]


def test_numbered_non_canonical_book_skipped():
    assert t("4 Ezra 7:28; 1 Macc 2:3") == []


# --- review fix round 1 ---


@pytest.mark.parametrize("text,first", [
    ("Isa 6:3, 1QS 3:4", ("Isa 6:3", "Isaiah", 6, 3, "named")),
    ("Rev 1:5, 1 En. 1:9", ("Rev 1:5", "Revelation", 1, 5, "named")),
    ("Rev 1:5, 1 Macc 2:3", ("Rev 1:5", "Revelation", 1, 5, "named")),
    ("Dan 7:13, 4 Ezra 13:3", ("Dan 7:13", "Daniel", 7, 13, "named")),
    ("Rev 1:5, 7 angels", ("Rev 1:5", "Revelation", 1, 5, "named")),
])
def test_bare_verse_does_not_swallow_next_citation(text, first):
    assert t(text) == [first]


def test_parentheses_separate_chain():
    assert t("Dan 7:13 (cf. 7:9)") == [("Dan 7:13", "Daniel", 7, 13, "named"), ("7:9", "Daniel", 7, 9, "list")]
    assert t("Isa 6:1–3 (and 6:9)")[1] == ("6:9", "Isaiah", 6, 9, "list")
    assert t("Dan 7:13. Later in 22:7 it recurs.")[1] == ("22:7", "Revelation", 22, 7, "default")


@pytest.mark.parametrize("text", ["Ign. Eph. 3:4", "Pol. Phil. 3:2", "Ep. Jer. 1:5", "Mart. Isa. 3:4", "Tg. Isa. 6:1"])
def test_more_non_canonical_works(text):
    assert t(text) == []


def test_continuation_keyword_before_alias_still_links():
    assert t("See Rev. 1:1") == [("Rev. 1:1", "Revelation", 1, 1, "named")]
    assert t("cf. Rev. 1:1") == [("Rev. 1:1", "Revelation", 1, 1, "named")]


@pytest.mark.parametrize("text,label,book", [
    ("the church in Rome. Rev. 1:1 says", "Rev. 1:1", "Revelation"),
    ("the Lamb. Rev. 5:6", "Rev. 5:6", "Revelation"),
    ("in Egypt. Exod. 19:6", "Exod. 19:6", "Exodus"),
    ("the Son. Dan. 7:13", "Dan. 7:13", "Daniel"),
    ("in Asia. Rev. 1:4", "Rev. 1:4", "Revelation"),
])
def test_sentence_end_before_citation_still_links(text, label, book):
    assert [x[:2] for x in t(text)] == [(label, book)]


def test_bare_verse_ends_before_version_or_dash():
    assert t("Isa 6:3, 5 LXX")[1] == ("5", "Isaiah", 6, 5, "list")
    assert t("Isa 6:3, 5—the seraphim")[1] == ("5", "Isaiah", 6, 5, "list")


def r(text, ctx=REV):
    return [(m.label, m.target.book, m.target.chapter, m.target.verse, m.target.chapter_end,
             m.target.verse_end) for m in detect(text, ctx)]


def test_zero_width_is_token_boundary():
    # footnote calls glued on after a BOM must not extend the range
    assert r("Rev 1:12–18.﻿19") == [("Rev 1:12–18", "Revelation", 1, 12, 1, 18)]
    assert r("Rev 19:1–22:21﻿9") == [("Rev 19:1–22:21", "Revelation", 19, 1, 22, 21)]
    assert r("see 2:3​4 here") == [("2:3", "Revelation", 2, 3, 2, 3)]
    assert r("v 5﻿6") == [("v 5", "Revelation", 1, 5, 1, 5)]


def test_bad_range_end_keeps_start():
    assert r("Rev 3:5–2:1") == [("Rev 3:5", "Revelation", 3, 5, 3, 5)]
    assert r("Jer. 39:10–20") == [("Jer. 39:10", "Jeremiah", 39, 10, 39, 10)]


def test_on_invalid_called_for_rejected_starts_only():
    seen = []
    ctx = RefContext("Revelation", 1, True, exists, on_invalid=lambda: seen.append(1))
    detect("Jer. 39:20; Jer. 39:10–20", ctx)
    assert len(seen) == 1



# --- final review fixes ---


def test_mt_is_masoretic_text_not_matthew():
    assert t("Ps 22:1 (MT 22:2)") == [("Ps 22:1", "Psalms", 22, 1, "named"),
                                      ("22:2", "Psalms", 22, 2, "list")]
    assert t("Dan. 5:31 (MT 6:1)") == [("Dan. 5:31", "Daniel", 5, 31, "named"),
                                       ("6:1", "Daniel", 6, 1, "list")]


@pytest.mark.parametrize("text", ["Mt 5:3", "Mt. 5:3"])
def test_mt_abbreviation_is_matthew(text):
    assert t(text) == [(text, "Matthew", 5, 3, "named")]


@pytest.mark.parametrize("text,label,book,ch,v", [
    ("﻿99﻿ Dan. 7:14", "Dan. 7:14", "Daniel", 7, 14),
    ("Rom 15:58 Isa. 65:25", "Isa. 65:25", "Isaiah", 65, 25),
    ("text﻿3﻿ Isa. 6:1", "Isa. 6:1", "Isaiah", 6, 1),
])
def test_named_ref_after_footnote_number_links(text, label, book, ch, v):
    assert (label, book, ch, v, "named") in t(text)


def test_numbered_non_canonical_prefix_still_skipped():
    assert t("4 Ezra 13:3") == [] and t("1 En. 1:9") == []


@pytest.mark.parametrize("text,book,ch,v", [
    ("I John 4:1", "1 John", 4, 1),
    ("II Cor 5:17", "2 Corinthians", 5, 17),
    ("III John 1:4", "3 John", 1, 4),
    ("I Tim. 3:15", "1 Timothy", 3, 15),
])
def test_roman_numeral_book_prefix(text, book, ch, v):
    assert t(text) == [(text, book, ch, v, "named")]
