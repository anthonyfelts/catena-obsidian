import json
import os
from pathlib import Path

import pytest

from catena_tools.__main__ import main
from catena_tools.dictionary_index import lookup_keys
from catena_tools.import_dictionary import block_refs, extract_pages, find_sections, import_dictionary
from catena_tools.refs import RefContext
from conftest import LIB

PDF = LIB / "dictionaries/The Anchor Bible Dictionary (David Noel Freedman).pdf"


def _versemap(chapters):
    books = {}
    for book, ch, n in chapters:
        books.setdefault(book, {})[str(ch)] = {str(v): {"text": "x"} for v in range(1, n + 1)}
    return {"translation": "tst", "label": "TST 2000", "books": books}


def _make_vault(root):
    vault = root / "logos-vault"
    sysdir = vault / "_system"
    (sysdir / "bibles" / "tst").mkdir(parents=True)
    (sysdir / "settings.json").write_text(json.dumps(
        {"default_translation": "tst", "translations": {"tst": "TST 2000"}}))
    vm = _versemap([("Genesis", 1, 31), ("Romans", 3, 31), ("Malachi", 3, 18), ("Malachi", 4, 6)])
    (sysdir / "bibles" / "tst" / "versemap.json").write_text(json.dumps(vm))
    return vault


@pytest.fixture
def project_root(tmp_path):
    return tmp_path / "proj"


@pytest.fixture
def vault(project_root):
    return _make_vault(project_root)


@pytest.fixture
def ctx():
    vm = _versemap([("Genesis", 1, 31), ("Malachi", 3, 18), ("Malachi", 4, 6)])["books"]
    return RefContext(None, None, True, lambda b, c, v: str(v) in vm.get(b, {}).get(str(c), {}))


PAGES = ["ABD Article Index \n1 \nZorbel (PERSON) + 1:1 Doe, J.\nZorb.  See Zorbel (PERSON)\n",
         "ZORBEL (PERSON) [x]. Named in Gen 1:1 and again Gen 1:1; see Rom 3:21.  \nJ. DOE  \n",
         "ABD Author Index \n"]


def _pdf(tmp_path):
    pdf = tmp_path / "abd.pdf"
    pdf.write_bytes(b"%PDF-fake")
    return pdf


def test_eng_alternative(ctx):
    refs = block_refs("as in Mal 3:19 (Eng 4:1) and Gen 1:1", ctx)
    assert [(r["target"]["book"], r["target"]["chapter"], r["target"]["verse"]) for r in refs] == [
        ("Malachi", 4, 1), ("Genesis", 1, 1)]
    assert refs[0]["label"] == "Mal 3:19"


def test_find_sections():
    pages = ["Title page", "ABD Article Index \nA (PLACE) + 1:1 X\n", "ABD Article Index \nB + 1:2 Y\n",
             "Preface text", "AARON (PERSON) [x]. body.  \n", "more body", "ABD Author Index \nfoo", "tail"]
    idx, body = find_sections(pages)
    assert any("A (PLACE)" in l for l in idx) and any("B + 1:2" in l for l in idx)
    assert body == ["AARON (PERSON) [x]. body.  \n", "more body"]


def test_import_writes_files(vault, project_root, tmp_path):
    rep = import_dictionary(vault, project_root, _pdf(tmp_path), "abd", "Anchor Bible Dictionary", pages=PAGES)
    base = vault / "_system/dictionaries/abd"
    idx = json.loads((base / "index.json").read_text())
    assert idx["keys"]["zorbel"] == ["zorbel-person"] and idx["keys"]["zorb"] == ["zorbel-person"]
    assert not (base / "cites.json").exists()
    cites = json.loads((base / "cites" / "Genesis.json").read_text())
    assert len(cites["Genesis 1:1"]) == 1 and cites["Genesis 1:1"][0]["label"] == "Zorbel"
    art = json.loads((base / "articles/z.json").read_text())["zorbel-person"]
    b = art["blocks"][0]
    r = b["refs"][0]
    assert b["text"][r["start"]:r["end"]] == "Gen 1:1"
    assert "chapter_end" not in r["target"]
    assert "Romans 3:21" in json.loads((base / "cites" / "Romans.json").read_text())
    assert rep.matched == 1 and rep.redirects == 1
    m = json.loads((base / "manifest.json").read_text())
    assert m["sources"][0]["sha256"] and m["articles"] == 1


def test_reimport_no_duplicates(vault, project_root, tmp_path):
    base = vault / "_system/dictionaries/abd"
    pdf = _pdf(tmp_path)
    import_dictionary(vault, project_root, pdf, "abd", "T", pages=PAGES)
    first = sorted(os.listdir(base / "articles"))
    cites = (base / "cites" / "Genesis.json").read_text()
    (base / "articles" / "stale.json").write_text("{}")
    (base / "cites" / "Stale.json").write_text("{}")
    (base / "cites.json").write_text("{}")
    import_dictionary(vault, project_root, pdf, "abd", "T", pages=PAGES)
    assert sorted(os.listdir(base / "articles")) == first
    assert sorted(os.listdir(base / "cites")) == ["Genesis.json", "Romans.json"]
    assert (base / "cites" / "Genesis.json").read_text() == cites
    assert not (base / "cites.json").exists()


def test_offsets_on_cleaned_text(vault, project_root, tmp_path):
    pages = [PAGES[0], "ZORBEL (PERSON). A‎b ―x‖ Gen 1:1.  \n", PAGES[2]]
    import_dictionary(vault, project_root, _pdf(tmp_path), "abd", "T", pages=pages)
    art = json.loads((vault / "_system/dictionaries/abd/articles/z.json").read_text())["zorbel-person"]
    b = art["blocks"][0]
    assert "‎" not in b["text"] and "A b “x” Gen 1:1." in b["text"]
    r = b["refs"][0]
    assert b["text"][r["start"]:r["end"]] == "Gen 1:1"


def test_cli_missing_versemap(tmp_path, capsys):
    vault = tmp_path / "v"
    vault.mkdir()
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"%PDF-fake")
    assert main(["import-dictionary", str(pdf), "--id", "abd", "--title", "T", "--vault", str(vault)]) == 1
    assert "error" in capsys.readouterr().err


@pytest.mark.library
@pytest.mark.skipif(not PDF.is_file(), reason="library absent")
def test_real_abd_smoke():
    from catena_tools.dictionary_index import parse_index
    from catena_tools.dictionary_split import split_articles
    idx_lines, body = find_sections(extract_pages(PDF))
    index = parse_index(idx_lines)
    res = split_articles(body, index)
    indexed = len([e for e in index if not e.redirect and not e.parent])
    matched = indexed - len(res.unmatched)
    print(f"matched {matched}/{indexed}")
    assert matched / indexed >= 0.97


PARTS_PAGES = [
    "ABD Article Index \n"
    "Zeph, Book of:\n"
    "  First Zeph + 1:2 Roe, A.\n"
    "  Second Zeph + 1:3 Poe, B.\n"
    "Zorbel (PERSON) 1-2 + 1:4 Doe, J.\n"
    "Zorbel (PERSON) 3 + 1:5 Roe, A.\n",
    "ZEPH, BOOK OF. Intro text.  \nFirst Zeph  \nSee Gen 1:1 here.  \nA. ROE  \n"
    "Second Zeph  \nPart two.  \nB. POE  \n"
    "ZORBEL (PERSON) [x]. Both persons.  \nMore.  \nJ. DOE  \n",
    "ABD Author Index \n"]


def test_parts_and_merged(vault, project_root, tmp_path):
    rep = import_dictionary(vault, project_root, _pdf(tmp_path), "abd", "T", pages=PARTS_PAGES)
    base = vault / "_system/dictionaries/abd"
    idx = json.loads((base / "index.json").read_text())
    zeph = "zeph-book-of"
    assert idx["keys"]["first zeph"] == [zeph]
    assert idx["keys"]["zeph book of first zeph"] == [zeph]
    assert idx["parts"][zeph] == ["First Zeph", "Second Zeph"]
    cite = json.loads((base / "cites" / "Genesis.json").read_text())["Genesis 1:1"]
    assert [c["label"] for c in cite] == ["Zeph, Book of: First Zeph"]
    host = next(a for a, v in idx["articles"].items() if v["title"] == "Zorbel")
    assert idx["keys"]["zorbel"] == [host]
    assert [a for a, v in idx["articles"].items() if v["title"] == "Zorbel"] == [host]
    assert idx["articles"][host]["authors"] == ["Doe, J.", "Roe, A."]
    assert rep.indexed == 3 and rep.matched == 3 and rep.stubs == []


def _redirect_fixture():
    from catena_tools.dictionary_index import IndexEntry
    from catena_tools.dictionary_split import Article
    arts = [("zorbel-person-1", "Zorbel", "PERSON", "1"), ("zorbel-person-2", "Zorbel", "PERSON", "2"),
            ("quillan-deity", "Quillan", "DEITY", None), ("vessels-names-of", "Vessels, Names of", None, None),
            ("pharisees", "Pharisees", None, None), ("temple", "Temple", None, None),
            ("plain-place", "Plain", "PLACE", None)]
    articles = [Article(i, t, c, n, [], [], [], []) for i, t, c, n in arts]
    ents = [IndexEntry(t, c, n, (), 1, "1", None, None) for _, t, c, n in arts]
    keys: dict[str, list[str]] = {}
    from catena_tools.import_dictionary import _add
    for a, e in zip(articles, ents):
        for k in lookup_keys(e):
            _add(keys, k, a.id)

    def R(title, target, cat=None, num=None):
        return IndexEntry(title, cat, num, (), None, None, target, None)
    return articles, keys, R


def test_redirect_targets_resolve_real_shapes():
    from catena_tools.import_dictionary import resolve_redirects
    articles, keys, R = _redirect_fixture()
    index = [
        R("Zorb", "Zorbel (PERSON) 2", "PERSON", "1"),             # category and number, number picks the article
        R("Idol", "Quillan (DEITY); Zorbel (PERSON) 1"),            # ";" gives two targets
        R("Holy Names", "Names of Vessels"),                        # article is titled inverted
        R("Pharisee", "Pharisee"),                                  # singular source, plural article
        R("Shrine", "Temples"),                                     # plural target
        R("Plain", "Quillan (DEITY)", "PLACE"),                     # source also is an article key
        R("Lost", "Nowhere Land"),
    ]
    unresolved = resolve_redirects(index, keys, articles)
    assert unresolved == ["Lost"]
    assert keys["zorb"] == ["zorbel-person-2"]
    assert keys["idol"] == ["quillan-deity", "zorbel-person-1"]
    assert keys["holy names"] == ["vessels-names-of"]
    assert keys["pharisee"] == ["pharisees"]
    assert keys["shrine"] == ["temple"]
    assert keys["plain"] == ["plain-place", "quillan-deity"]


def test_redirect_sources_accumulate_and_inverted_source_gets_natural_key():
    from catena_tools.import_dictionary import resolve_redirects
    articles, keys, R = _redirect_fixture()
    index = [R("Mary", "Temple"), R("Mary", "Quillan (DEITY)"), R("Holy, Names of", "Temple"), R("Mary", "Temple")]
    assert resolve_redirects(index, keys, articles) == []
    assert keys["mary"] == ["temple", "quillan-deity"]
    assert keys["holy names of"] == ["temple"] and keys["names of holy"] == ["temple"]


def test_redirect_chain_resolves_on_second_pass():
    from catena_tools.import_dictionary import resolve_redirects
    articles, keys, R = _redirect_fixture()
    assert resolve_redirects([R("Alpha", "Beta"), R("Beta", "Temple")], keys, articles) == []
    assert keys["alpha"] == ["temple"]


def test_import_redirects_in_keys_and_report(vault, project_root, tmp_path):
    pages = [PAGES[0].replace("Zorb.  See Zorbel (PERSON)\n", "Zorb.  See Zorbel (PERSON) 1\nLost.  See Nowhere\n"), PAGES[1], PAGES[2]]
    rep = import_dictionary(vault, project_root, _pdf(tmp_path), "abd", "T", pages=pages)
    idx = json.loads((vault / "_system/dictionaries/abd/index.json").read_text())
    assert idx["keys"]["zorb"] == ["zorbel-person"] and "lost" not in idx["keys"]
    assert rep.redirects == 2 and rep.unresolved == ["Lost"]


def test_table_block_written_with_rows(vault, project_root, tmp_path):
    pages = [PAGES[0], "ZORBEL (PERSON) [x]. Named in Gen 1:1.  \nTable 1.  \nThe Kings  \nSaul  40  \nDavid  40  \nJ. DOE  \n", PAGES[2]]
    import_dictionary(vault, project_root, _pdf(tmp_path), "abd", "Anchor Bible Dictionary", pages=pages)
    art = json.loads((vault / "_system/dictionaries/abd/articles/z.json").read_text())["zorbel-person"]
    t = art["blocks"][1]
    assert t["type"] == "table" and t["text"] == "Table 1. The Kings" and t["rows"] == [["Saul", "40"], ["David", "40"]]
    assert "rows" not in art["blocks"][0]


def _blank_pdf(path, pages):
    from pypdf import PdfWriter
    w = PdfWriter()
    for _ in range(pages):
        w.add_blank_page(72, 72)
    w.write(path)
    return path


def test_another_pdf_is_refused_without_reading_it_all(tmp_path, vault, capsys):
    pdf = _blank_pdf(tmp_path / "x.pdf", 230)
    assert len(extract_pages(pdf)) == 200
    assert main(["import-dictionary", str(pdf), "--id", "abd", "--title", "A", "--vault", str(vault)]) == 1
    assert "not the Anchor Bible Dictionary PDF" in capsys.readouterr().err
    pdf.write_bytes(b"not a pdf")
    assert main(["import-dictionary", str(pdf), "--id", "abd", "--title", "A", "--vault", str(vault)]) == 1
    assert "can't be read" in capsys.readouterr().err


def test_temporary_file_is_recorded_by_name(tmp_path, project_root, vault):
    import_dictionary(vault, project_root, _pdf(tmp_path), "abd", "ABD", pages=PAGES, no_original=True)
    m = json.loads((vault / "_system/dictionaries/abd/manifest.json").read_text())
    assert [list(s) for s in m["sources"]] == [["name", "sha256"]]
