import pytest

from catena_tools.location import Location, from_xpointer, to_xpointer


def test_xpointer_roundtrip():
    hrefs = ["a", "b", "c", "d"]
    xp = "/body/DocFragment[4]/body/div/p[23]/text().120"
    loc = from_xpointer(xp, hrefs)
    assert loc == Location(3, "d", "/div/p[23]", 1, 120) and to_xpointer(loc) == xp


def test_xpointer_text_index():
    xp = "/body/DocFragment[1]/body/div/p/span[2]/text()[3].7"
    loc = from_xpointer(xp, ["a"])
    assert (loc.text_index, loc.offset, loc.path) == (3, 7, "/div/p/span[2]")
    assert to_xpointer(loc) == xp


def test_json_roundtrip():
    loc = Location(1, "x.xhtml", "/p", 2, 5)
    d = loc.to_json()
    assert d == {"spine": 1, "href": "x.xhtml", "path": "/p", "text": 2, "offset": 5}
    assert Location.from_json(d) == loc


@pytest.mark.parametrize("bad", ["/body/foo", "/body/DocFragment[1]/body/p", "x", "/body/DocFragment[9]/body/p/text().1"])
def test_bad_xpointer(bad):
    with pytest.raises(ValueError):
        from_xpointer(bad, ["a"])
