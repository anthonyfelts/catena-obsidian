import json

from catena_tools.export import canon_data, export_canon
from catena_tools import canon


def test_canon_data_shape():
    d = canon_data()
    assert len(d["books"]) == 66
    assert d["aliases"]["1cor"] == "1 Corinthians"
    assert d["aliases"]["mt"] == "Matthew"
    assert d["aliases"]["icor"] == "1 Corinthians"
    assert d["noteNames"]["Psalms"] == "Psalm"
    assert d["noteNames"]["Genesis"] == "Genesis"
    assert d["folders"]["Psalms"] == "Psalms"


def test_aliases_match_resolve_book():
    d = canon_data()
    for key, book in d["aliases"].items():
        assert canon.resolve_book(key) == book


def test_export_canon_writes_json(tmp_path):
    out = tmp_path / "sub" / "canon.json"
    export_canon(out)
    assert json.loads(out.read_text())["books"][0] == "Genesis"


def test_location_fixtures_cover_every_offset_and_required_cases(tmp_path):
    from catena_tools.dom import block_location, iter_blocks, parse_xhtml
    from catena_tools.export import export_location_fixtures, location_fixture_data

    d = location_fixture_data()
    names = {c["name"] for c in d["cases"]}
    for required in ("nested-inline", "repeated-siblings", "whitespace-tails", "astral",
                     "nbsp-bom", "comment", "namespaced", "first-child-element",
                     "same-tag-different-depths", "br", "entity-ref", "div-text-and-p"):
        assert required in names
    for case in d["cases"]:
        blocks = [b for b in iter_blocks(parse_xhtml(case["xhtml"].encode())) if b.text]
        by_path = {b.path: b for b in blocks}
        expected = sum(len(b.text) + 1 for b in blocks)
        assert len(case["points"]) == expected, case["name"]
        for p in case["points"]:
            b = by_path[p["block_path"]]
            loc = block_location(b, 0, "x.xhtml", p["char_offset"])
            assert p["location"] == loc.to_json()
            assert p["location"]["spine"] == 0 and p["location"]["href"] == "x.xhtml"
    astral = next(c for c in d["cases"] if c["name"] == "astral")
    assert "\U0001d50a" in astral["xhtml"]

    out = tmp_path / "f" / "locations.json"
    export_location_fixtures(out)
    assert json.loads(out.read_text(encoding="utf-8")) == d


def test_cli_export_location_fixtures(tmp_path):
    from catena_tools.__main__ import main

    out = tmp_path / "locations.json"
    assert main(["export-location-fixtures", str(out)]) == 0
    assert json.loads(out.read_text(encoding="utf-8"))["cases"]


def test_fingerprint_fixture_matches_epub_module(tmp_path):
    from catena_tools.epub import Epub, content_fingerprint
    from catena_tools.export import export_fingerprint_fixture

    export_fingerprint_fixture(tmp_path / "a")
    epub_path = tmp_path / "a" / "synthetic.epub"
    expected = json.loads((tmp_path / "a" / "expected.json").read_text(encoding="utf-8"))
    with Epub(epub_path) as e:
        assert expected["content_fingerprint"] == content_fingerprint(e)
        hrefs = [s.href for s in e.spine]
    assert expected["spine"] == hrefs
    # nested OPF dir, '..' and URL-encoded hrefs resolve; the dangling itemref is skipped
    assert "OEBPS/Text/chapter one.xhtml" in hrefs
    assert "OEBPS/Text/café.xhtml" in hrefs
    assert "OEBPS/Text/a&b.xhtml" in hrefs
    assert len(hrefs) == 4
    assert expected["skipped_idrefs"] == ["missing-item"]
    # deterministic bytes
    export_fingerprint_fixture(tmp_path / "b")
    assert (tmp_path / "b" / "synthetic.epub").read_bytes() == epub_path.read_bytes()


def test_cli_export_fingerprint_fixture(tmp_path):
    from catena_tools.__main__ import main

    assert main(["export-fingerprint-fixture", str(tmp_path)]) == 0
    assert (tmp_path / "synthetic.epub").exists()
