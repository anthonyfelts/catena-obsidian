import pytest

from catena_tools.tagnt import BOOKS, TagntWord, assign_verses, in_na28, parse_rows


def row(ref, greek="λόγος (logos)", gloss="word", strongs="G3056=N-NSM", lemma="λόγος=word", ed="NA28+TR"):
    return "\t".join([ref, greek, gloss, strongs, lemma, ed, "", "", "Y"])


def word(book, ch, v, alt=None, kind=None, surface="x"):
    return TagntWord(book, ch, v, alt, kind, surface, "", "", "G1", "N", "l", "g", ("NA28",))


def test_parse_simple_row():
    r = "Mat.1.1#01=NKO\tΒίβλος (Biblos)\t[The] book\tG0976=N-NSF\tβίβλος=book\tNA28+NA27+TR\t…"
    (w,) = list(parse_rows([r]))
    assert (w.ref_book, w.chapter, w.verse) == ("Matthew", 1, 1)
    assert (w.surface, w.translit, w.gloss) == ("Βίβλος", "Biblos", "[The] book")
    assert (w.strongs, w.morph) == ("G0976", "N-NSF")
    assert (w.lemma, w.lemma_gloss) == ("βίβλος", "book")
    assert w.alt is None and w.alt_kind is None
    assert w.editions == ("NA28", "NA27", "TR")


def test_parse_compound_fields():
    (a,) = parse_rows([row("Mat.1.1#01=NKO", strongs="G1473=P-1NS + G2532=CONJ", lemma="κἀγώ=and I + x=y")])
    assert a.strongs == "G1473" and a.lemma == "κἀγώ" and a.lemma_gloss == "and I"
    (b,) = parse_rows([row("Mat.1.1#01=NKO", strongs="H3327|G2464«G2464=N-ASM-P")])
    assert b.strongs == "G2464" and b.morph == "N-ASM-P"
    (c,) = parse_rows([row("Mat.1.1#01=NKO", lemma="μήποτε=lest + πότε=when")])
    assert c.lemma == "μήποτε" and c.lemma_gloss == "lest"
    (d,) = parse_rows([row("Mat.1.1#01=NKO", strongs="G2424G=N-GSM")])
    assert d.strongs == "G2424G"


def test_parse_alt_ref():
    (w,) = parse_rows([row("Rev.12.18[13.1]#01=NKO")])
    assert (w.chapter, w.verse, w.alt, w.alt_kind) == (12, 18, (13, 1), "[")
    (w,) = parse_rows([row("1Jn.1.2(3.4)#01=NKO")])
    assert w.ref_book == "1 John" and w.alt == (3, 4) and w.alt_kind == "("


def test_skips_non_data_lines():
    lines = ["# Mat.1.1\tfoo", "#_Translation\tbar", "", "Mat.1.1\tno hash"]
    assert list(parse_rows(lines)) == []


def test_unknown_book():
    with pytest.raises(ValueError):
        list(parse_rows([row("Xyz.1.1#01=NKO")]))


def test_books():
    assert BOOKS["Jud"] == "Jude" and BOOKS["3Jn"] == "3 John" and len(BOOKS) == 27


def test_in_na28():
    def w(*ed):
        return TagntWord("Matthew", 1, 1, None, None, "", "", "", "", "", "", "", ed)

    assert in_na28(w("NA28»1", "TR"))
    assert in_na28(w("NA28«2"))
    assert in_na28(w("NA28"))
    assert not in_na28(w("NA27", "TR"))
    assert not in_na28(w("TR"))


def _nasb(book, ch, n):
    return {book: {str(ch): {str(i): {} for i in range(1, n + 1)}}}


def test_assign_kjv_merge():
    nasb = {"Revelation": {"12": {str(i): {} for i in range(1, 18)}, "13": {"1": {}, "2": {}}}}
    w17 = word("Revelation", 12, 17)
    w18 = word("Revelation", 12, 18, (13, 1), "[")
    w131 = word("Revelation", 13, 1)
    a = assign_verses([w17, w18, w131], nasb)
    assert a.verses[("Revelation", 13, 1)] == [w18, w131]
    assert a.kjv_chapters == [("Revelation", 12)]
    assert a.orphans == []
    assert ("Revelation", 13, 2) in a.empty


def test_assign_kjv_split():
    nasb = _nasb("2 Corinthians", 13, 14)
    ws = [
        word("2 Corinthians", 13, 12),
        word("2 Corinthians", 13, 12, (13, 13), "["),
        word("2 Corinthians", 13, 13, (13, 14), "["),
    ]
    a = assign_verses(ws, nasb)
    for v in (12, 13, 14):
        assert len(a.verses[("2 Corinthians", 13, v)]) == 1
    assert a.kjv_chapters == [("2 Corinthians", 13)]


def test_assign_primary_when_it_fits():
    nasb = _nasb("3 John", 1, 15)
    ws = [word("3 John", 1, 14), word("3 John", 1, 15, (1, 14), "[")]
    a = assign_verses(ws, nasb)
    assert len(a.verses[("3 John", 1, 15)]) == 1
    assert a.kjv_chapters == []


def test_assign_reports_empty_and_orphans():
    nasb = _nasb("Jude", 1, 3)
    ws = [word("Jude", 1, 1), word("Jude", 1, 9)]
    a = assign_verses(ws, nasb)
    assert ("Jude", 1, 2) in a.empty and ("Jude", 1, 3) in a.empty
    assert a.orphans == [("Jude", 1, 9)]


def test_a_verse_the_bible_omits_is_not_an_orphan():
    nasb = {"Matthew": {"12": {"46": {}, "48": {}}}}
    a = assign_verses([word("Matthew", 12, v) for v in (46, 47, 48)], nasb)
    assert a.orphans == [] and a.omitted == [("Matthew", 12, 47)]
