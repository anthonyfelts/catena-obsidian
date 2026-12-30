import pytest
from catena_tools.dictionary_index import clean_text, lookup_key, parse_index, lookup_keys, IndexEntry

KEY_CASES = [  # shared with TS (Task 4) — keep identical
    ("Apollos", "apollos"),
    ("‘Ajjul, Tell el-", "ajjul tell el"),
    ("Chisloth-Tabor", "chisloth tabor"),
    ("  Day   of Atonement ", "day of atonement"),
    ("Ṣidon", "sidon"),
    ("Ḥebron", "hebron"),
    ("Kittim’s", "kittims"),
    ("Apollos,", "apollos"),
    ("ʿAin Feshkha", "ain feshkha"),
    ("Tel-Abib", "tel abib"),
    ("a\u02d3b\u02d2c", "abc"),
    ("a\u02c3b\u02c2c", "a b c"),
    ("Straße", "straße"),
]

@pytest.mark.parametrize("raw,key", KEY_CASES)
def test_lookup_key(raw, key):
    assert lookup_key(raw) == key

def test_clean_text():
    assert clean_text("Jesus‎might‎be ―King,‖") == "Jesus might be “King,”"
    assert clean_text("a ‎b") == "a b"
    assert clean_text("end.‎  ") == "end.  "

def test_parse_shapes():
    es = parse_index([
        "ABD Article Index ", "5 ",
        "Aaron (PERSON) + 1:1-6 Spencer, John R.",
        "Ab.  See also Calendar 1:6",
        "Abaddon 1:6 Grether, Herbert G.",
        "Abagtha (PERSON).  See Mehuman (PERSON)",
        "Al ’Ubaid (30º59'N; 46º03'E) + 1:141-142 Margueron, Jean-Claude; Sager, Paul (trans.) ",
        "Alemeth (PERSON) 1-2 + 1:145-146 Brettler, Marc Zvi ",
        "Isaiah, Book of: 3:472-507 ",
        " First Isaiah + 3:472-488 Seitz, Christopher R.  ",
        "  Isaiah 24-27 (Little Apocalypse) + 3:488-490 Millar, William R. ",
        "Iscah (PERSON) + 3:509 Hess, Richard S. ",
    ])
    by = {e.title: e for e in es}
    assert by["Aaron"] == IndexEntry("Aaron", "PERSON", None, ("Spencer, John R.",), 1, "1-6", None, None)
    assert by["Ab"].redirect is None and by["Ab"].volume == 1
    assert by["Abaddon"].category is None
    assert by["Abagtha"].redirect == "Mehuman (PERSON)" and by["Abagtha"].volume is None
    assert by["Al ’Ubaid (30º59'N; 46º03'E)"].authors == ("Margueron, Jean-Claude", "Sager, Paul (trans.)")
    assert by["Alemeth"].number == "1-2"
    assert by["First Isaiah"].parent == "Isaiah, Book of"
    assert by["Isaiah 24-27 (Little Apocalypse)"].parent == "Isaiah, Book of"
    assert by["Iscah"].parent is None
    assert "5" not in by and "ABD Article Index" not in by

def test_keys_inverted():
    e = IndexEntry("Atonement, Day of", None, None, (), 1, "1", None, None)
    assert lookup_keys(e) == ["atonement day of", "day of atonement"]

def test_keys_strip_coordinates():
    e = IndexEntry("Amarna, Tell el- (27º38'N; 30º52'E)", None, None, (), 1, "1", None, None)
    assert lookup_keys(e)[:2] == ["amarna tell el", "tell el amarna"]
    e2 = IndexEntry("Abila of the Decapolis (M.R. 231231)", None, None, (), 1, "1", None, None)
    assert lookup_keys(e2) == ["abila of the decapolis"]

def test_keys_part():
    e = IndexEntry("First Isaiah", None, None, (), 3, "472-488", None, "Isaiah, Book of")
    assert set(lookup_keys(e)) == {"first isaiah", "isaiah book of first isaiah"}

def test_parse_real_shapes():
    es = parse_index([
        "Alalakh.  See also Amuq Plain + 1:142-145 Astour, Michael C. ",
        "Acts of Philip.  See, Philip, Acts of ",
        "Acts of Pilate, See Pilate, Acts of ",
        "Isaac (PERSON) + 3:462-470 Martin-Achard, Robert; Prendergast, ",
        "Terrence (trans.) ",
        "Gods.  See Anger of God; Fear of God; ",
        "Wrath of God ",
        "Babylon (PLACE): ",
        " Babylon, City + 1:563-565 Doe, Jane ",
        "Anatolia:  1:228-240 ",
        " See also Hitttites ",
        " Prehistory of Anatolia + 1:228-233 Gorny, Ronald L. ",
        " See also Scriptural Authority; Theology (Biblical) ",
        " Hittite Culture + 1:234-236 Roe, Rich ",
        "Biblical Criticism. 1:725-736 ",
        " History of Criticism + 1:725-730 Poe, Edgar ",
        "Zebulon (PERSON) + 6:1 Last, Author ",
    ])
    by = {e.title: e for e in es}
    a = by["Alalakh"]
    assert (a.volume, a.pages, a.authors, a.redirect) == (1, "142-145", ("Astour, Michael C.",), None)
    assert by["Acts of Philip"].redirect == "Philip, Acts of"
    assert by["Acts of Pilate"].redirect == "Pilate, Acts of"
    assert by["Isaac"].authors == ("Martin-Achard, Robert", "Prendergast, Terrence (trans.)")
    assert by["Gods"].redirect == "Anger of God; Fear of God; Wrath of God"
    b = by["Babylon"]
    assert (b.category, b.volume, b.parent) == ("PLACE", None, None)
    assert by["Babylon, City"].parent == "Babylon"
    assert by["Anatolia"].volume == 1 and by["Anatolia"].pages == "228-240"
    assert by["Prehistory of Anatolia"].parent == "Anatolia"
    assert by["Hittite Culture"].parent == "Anatolia"
    assert by["History of Criticism"].parent == "Biblical Criticism"
    assert by["Zebulon"].parent is None
    assert not any(e.title.startswith(("See", "Terrence", "Wrath")) for e in es)

def test_redirect_with_target_page():
    es = parse_index([
        "Abib.  See Calendars 1:14 ",
        "Addon (PLACE).  See Addan (PLACE) 1:71 ",
        "Astarte (DEITY).  See Ashtoreth (DEITY) 1:504 ",
        "Ab.  See also Calendar 1:6",
    ])
    by = {e.title: e for e in es}
    assert (by["Abib"].redirect, by["Abib"].volume) == ("Calendars", None)
    assert by["Addon"].redirect == "Addan (PLACE)" and by["Addon"].category == "PLACE"
    assert by["Astarte"].redirect == "Ashtoreth (DEITY)" and by["Astarte"].volume is None
    assert by["Ab"].redirect is None and by["Ab"].volume == 1
