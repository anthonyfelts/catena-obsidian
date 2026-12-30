from catena_tools.koreader_export import lua_literal, effective_refs


def test_lua_literal_scalars_and_tables():
    assert lua_literal(None) == "nil" and lua_literal(True) == "true" and lua_literal(3) == "3"
    assert lua_literal('a"b\\c\nd') == '"a\\"b\\\\c\\nd"'
    assert lua_literal("Ἐν ἀρχῇ") == '"Ἐν ἀρχῇ"'  # UTF-8 passes through
    assert lua_literal([1, "x"]) == '{1, "x"}'
    assert lua_literal({"b": 1, "a": 2}) == '{["a"] = 2, ["b"] = 1}'
    assert lua_literal({2: "x", 10: "y"}) == '{[2] = "x", [10] = "y"}'


def R(id, label, book="Romans"):
    return {"id": id, "label": label, "target": {"book": book, "chapter": 8, "verse": 28, "chapter_end": 8, "verse_end": 28}}


def test_effective_refs_rules():
    refs = [R("3:/p[2]:1:5", "8:28"), R("3:/p[2]:1:40", "9:1"), R("4:/p[1]:1:0", "1:3")]
    t = {"book": "Genesis", "chapter": 1, "verse": 1, "chapter_end": 1, "verse_end": 1}
    ovs = [
        {"ref_id": "3:/p[2]:1:5", "label": "8:28", "action": "remove", "target": None},  # exact id
        {"ref_id": "3:/p[2]:1:99", "label": "9:1", "action": "retarget", "target": t},  # orphan: same path + label
        {"ref_id": "bad", "label": "1:3", "action": "remove", "target": None},  # unparsable id: ignored
    ]
    out = effective_refs(refs, ovs)
    assert [r["label"] for r in out] == ["9:1", "1:3"]
    assert out[0]["target"] == t and out[0]["confidence"] == "named"
    assert effective_refs(refs, []) == refs


import json
import zipfile

from catena_tools.__main__ import main
from catena_tools.koreader_export import export_koreader


def _epub(path, title, creator):
    opf = (
        '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>{title}</dc:title><dc:creator>{creator}</dc:creator></metadata>"
        '<manifest><item id="i0" href="a.xhtml" media-type="application/xhtml+xml"/></manifest>'
        '<spine><itemref idref="i0"/></spine></package>'
    )
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml",
                   '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
                   '</rootfiles></container>')
        z.writestr("OEBPS/content.opf", opf)
        z.writestr("OEBPS/a.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>x</p></body></html>')


def _ref(spine, idx, text, off, label):
    loc = {"spine": spine, "href": "a.xhtml", "path": f"/html/body/p[{idx}]", "text": 1, "offset": off}
    return {"id": f"{spine}:/html/body/p[{idx}]:1:{off}", "start": loc, "end": {**loc, "offset": off + 3},
            "label": label,
            "target": {"book": "Romans", "chapter": 8, "verse": 28, "chapter_end": 8, "verse_end": 28},
            "confidence": "named", "snippet": "SNIP"}


def make_vault(tmp_path):
    v = tmp_path / "vault"
    sysd = v / "_system"
    (sysd / "bibles" / "nasb2020").mkdir(parents=True)
    (sysd / "bibles" / "nasb2020" / "versemap.json").write_text(json.dumps({
        "translation": "nasb2020", "label": "NASB 2020",
        "books": {"Romans": {"8": {"28": {"text": "r28", "start": 1, "end": 2, "heading": "h"},
                                   "29": {"text": "r29"}, "30": {"text": "r30"}}},
                  "Genesis": {"1": {"1": {"text": "g1"}, "2": {"text": "g2"}, "3": {"text": "g3"}}}}}))
    (sysd / "epubs").mkdir()
    _epub(sysd / "epubs" / "zz-test.epub", "Test Book: A Subtitle", "Jane Q. Doe")
    b = sysd / "books" / "zz-test"
    b.mkdir(parents=True)
    refs = [_ref(3, 2, 1, 40, "8:28"), _ref(3, 1, 1, 5, "8:29"), _ref(5, 1, 1, 0, "8:30"), _ref(5, 2, 1, 9, "8:31")]
    (b / "refs.json").write_text(json.dumps({"book_id": "zz-test", "refs": refs}))
    (b / "overrides.json").write_text(json.dumps({"overrides": [
        {"ref_id": refs[3]["id"], "label": "8:31", "action": "remove", "target": None}]}))
    (b / "profile.json").write_text(json.dumps({"default_book": "Romans"}))
    return v


def test_export_writes_lua_files(tmp_path):
    vault, out = make_vault(tmp_path), tmp_path / "out"
    (out / "bible").mkdir(parents=True)
    (out / "bible" / "Stale.lua").write_text("return {}")
    counts = export_koreader(vault, out)
    assert counts["bible_books"] == 2 and counts["books"] == 1 and counts["refs"] == 3
    assert counts["cases"] == 15
    assert not (out / "bible" / "Stale.lua").exists()
    rom = (out / "bible" / "Romans.lua").read_text()
    assert rom.startswith("return {") and '["label"] = "NASB 2020"' in rom
    assert '"r28"' in rom and "start" not in rom and "heading" not in rom
    books = (out / "books.lua").read_text()
    assert '"Test Book: A Subtitle"' in books and '"Jane Q. Doe"' in books and '"Romans"' in books
    assert not (out / "refs" / "zz-test.lua").exists()  # old single-file layout is gone
    rdir = out / "refs" / "zz-test"
    assert sorted(p.name for p in rdir.iterdir()) == ["3.lua", "5.lua", "index.lua"]
    assert (rdir / "index.lua").read_text() == "return {3, 5}\n"
    refs = (rdir / "3.lua").read_text()
    assert refs.startswith("return {") and "[3]" not in refs
    assert "snippet" not in refs and "confidence" not in refs
    assert refs.index("8:29") < refs.index("8:28")  # sorted by path index within spine 3
    assert "8:31" not in refs and "8:31" not in (rdir / "5.lua").read_text()
    assert (out / "canon.lua").read_text().startswith("return {")
    cases = json.loads((out / "shared-cases.json").read_text())
    assert len(cases) == 15
    assert cases[0] == {"text": "Rom 8:28", "book": "Romans", "chapter": 8, "verse": 28, "chapter_end": 8, "verse_end": 28}


def test_cli_export_koreader(tmp_path, capsys):
    vault, out = make_vault(tmp_path), tmp_path / "out"
    assert main(["export-koreader", str(out), "--vault", str(vault)]) == 0
    assert "refs: 3" in capsys.readouterr().out
