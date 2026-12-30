import re

import pytest

from catena_tools.canon import ALIAS_PATTERN, BOOKS, book_folder, note_name, resolve_book


def test_66_books():
    assert len(BOOKS) == 66 and BOOKS[18] == "Psalms" and BOOKS[-1] == "Revelation"
    assert len(set(BOOKS)) == 66


@pytest.mark.parametrize("tok,book", [
    ("Rev.", "Revelation"), ("1Cor", "1 Corinthians"), ("1 Cor", "1 Corinthians"),
    ("Jud", "Jude"), ("Judg", "Judges"), ("Phil", "Philippians"), ("Phlm", "Philemon"),
    ("Jn", "John"), ("1 Jn", "1 John"), ("SONG OF SOLOMON", "Song of Solomon"),
    ("Psalm", "Psalms"), ("Pss", "Psalms"), ("1 SAMUEL", "1 Samuel"), ("Ps.", "Psalms"),
    ("Is.", "Isaiah"), ("Gen.", "Genesis"), ("Heb.", "Hebrews"), ("Matt.", "Matthew"),
    ("Apoc", "Revelation"), ("1 Chron", "1 Chronicles"), ("2 Kgs", "2 Kings"),
    ("3 Jn", "3 John"), ("Qoh", "Ecclesiastes"), ("Cant", "Song of Solomon"),
])
def test_resolve(tok, book):
    assert resolve_book(tok) == book


def test_unknown():
    for t in ("Test", "Wis", "Sir", "Tob", "Macc", "1 Macc", ""):
        assert resolve_book(t) is None


def test_every_book_resolves_to_itself():
    for b in BOOKS:
        assert resolve_book(b) == b
        assert resolve_book(b.upper()) == b


def test_names():
    assert note_name("Psalms", 23) == "Psalm 23" and note_name("Romans", 8) == "Romans 8"
    assert book_folder("Psalms") == "Psalms" and book_folder("Romans") == "Romans"


def test_pattern_longest_first():
    pat = re.compile(ALIAS_PATTERN, re.I)
    assert pat.match("1 John").group(0) == "1 John"
    assert pat.match("1John 3").group(0) == "1John"
    assert pat.match("Judg 3").group(0) == "Judg"
    assert pat.match("Song of Solomon 2").group(0) == "Song of Solomon"
    assert pat.match("Matt. 5").group(0) == "Matt."
    assert resolve_book(pat.match("Phlm 4").group(0)) == "Philemon"


def test_roman_numeral_aliases():
    assert resolve_book("I John") == "1 John" and resolve_book("III John") == "3 John"
    assert resolve_book("II Cor.") == "2 Corinthians" and resolve_book("I Tim") == "1 Timothy"
    assert resolve_book("John") == "John"
