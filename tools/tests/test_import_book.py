import json
import re
from pathlib import Path

import pytest

from catena_tools.__main__ import main
from catena_tools.dom import iter_blocks, parse_xhtml
from catena_tools.epub import Epub, file_sha256
from catena_tools.import_book import import_book
from catena_tools.studypages import END, START
from conftest import LIB, REAL_VAULT, make_epub

REAL_VERSEMAP = REAL_VAULT / Path("_system/bibles/nasb2020/versemap.json")

PARA = "<p>in vv 1–3 and in 22:7; see Dan. 2:28.</p>"
BOOK_ID = "author-the-book-a-commentary"


def _versemap(chapters):
    books = {}
    for book, ch, n in chapters:
        books.setdefault(book, {})[str(ch)] = {str(v): {"text": "x"} for v in range(1, n + 1)}
    return {"translation": "tst", "label": "TST 2000", "books": books}


def _vault(root):
    vault = root / "logos-vault"
    sysdir = vault / "_system"
    (sysdir / "bibles" / "tst").mkdir(parents=True)
    (sysdir / "settings.json").write_text(json.dumps(
        {"default_translation": "tst", "translations": {"tst": "TST 2000"}}))
    vm = _versemap([("Revelation", 1, 20), ("Revelation", 2, 29), ("Revelation", 3, 22),
                    ("Revelation", 22, 21), ("Daniel", 2, 49)])
    (sysdir / "bibles" / "tst" / "versemap.json").write_text(json.dumps(vm))
    return vault


def _setup(tmp_path, spine=None, toc=None):
    root = tmp_path / "proj"
    vault = _vault(root)
    lib = root / "library" / "commentaries" / "revelation"
    spine = spine or [("c1.xhtml", PARA)]
    toc = toc or [("1:1–20: PROLOGUE", "c1.xhtml")]
    epub = make_epub(lib, spine, title="The Book: A Commentary", toc=toc)
    return root, vault, epub


def _sys(vault, name):
    return json.loads((vault / "_system" / "books" / BOOK_ID / name).read_text())


def _char(epub_path, loc):
    """Inverse of block_location: (block text, char offset in it) for a Location dict."""
    with Epub(epub_path) as e:
        body = parse_xhtml(e.read(loc["href"]))
    for b in iter_blocks(body):
        for s in b.segments:
            if s.path == loc["path"] and s.text_index == loc["text"]:
                return b.text, s.start + loc["offset"]
    raise AssertionError(f"no segment for {loc}")


def test_refs_and_cites(tmp_path):
    root, vault, epub = _setup(tmp_path)
    rep = import_book(vault, root, epub, None, None)
    refs = _sys(vault, "refs.json")
    assert refs["book_id"] == BOOK_ID
    got = [(r["label"], r["confidence"]) for r in refs["refs"]]
    assert got == [("vv 1–3", "local"), ("22:7", "default"), ("Dan. 2:28", "named")]
    r0 = refs["refs"][0]
    assert r0["target"] == {"book": "Revelation", "chapter": 1, "verse": 1,
                            "chapter_end": 1, "verse_end": 3}
    assert set(r0) == {"id", "start", "end", "label", "target", "confidence", "snippet"}
    s = r0["start"]
    assert r0["id"] == f'{s["spine"]}:{s["path"]}:{s["text"]}:{s["offset"]}'
    for r in refs["refs"]:
        assert r["label"] in r["snippet"] and len(r["snippet"]) <= 160
    cites = _sys(vault, "cites.json")
    assert cites == {
        "Revelation 1:1": [r0["id"]], "Revelation 1:2": [r0["id"]], "Revelation 1:3": [r0["id"]],
        "Revelation 22:7": [refs["refs"][1]["id"]], "Daniel 2:28": [refs["refs"][2]["id"]],
    }
    assert rep.refs == 3
    assert rep.by_confidence == {"local": 1, "default": 1, "named": 1}
    assert rep.skipped_invalid == 0 and rep.skipped_index == 0


def test_invalid_verses_skipped(tmp_path):
    root, vault, epub = _setup(tmp_path, spine=[("c1.xhtml", "<p>see 23:4 and Dan. 2:99.</p>")])
    rep = import_book(vault, root, epub, None, None)
    assert rep.refs == 0 and rep.skipped_invalid == 2


def test_start_and_end_resolve_to_label(tmp_path):
    body = '<div><p>in <i>vv 1–3</i> and in <b>22</b>:7; see Dan. 2:28.</p></div>'
    root, vault, epub = _setup(tmp_path, spine=[("c1.xhtml", body)])
    import_book(vault, root, epub, None, None)
    refs = _sys(vault, "refs.json")["refs"]
    assert [r["label"] for r in refs] == ["vv 1–3", "22:7", "Dan. 2:28"]
    for r in refs:
        assert r["start"]["href"] == "OEBPS/c1.xhtml"
        text, a = _char(epub, r["start"])
        _, b = _char(epub, r["end"])
        assert text[a:b] == r["label"]


def test_headings_set_current_chapter(tmp_path):
    spine = [("c1.xhtml", PARA),
             ("c2.xhtml", "<h2>Comment (2:1–7)</h2><p>see v 5</p>"),
             ("c3.xhtml", "<p><strong>3:1–6 Sardis</strong></p><p>and v 2.</p>"
                          "<p><b>Note</b> on 3:9 (22:1) here</p><p>then v 4</p>")]
    root, vault, epub = _setup(tmp_path, spine=spine)
    import_book(vault, root, epub, None, None)
    local = [(r["target"]["chapter"], r["target"]["verse"])
             for r in _sys(vault, "refs.json")["refs"] if r["confidence"] == "local"]
    # the partly-bold paragraph containing "(22:1" is not heading-like
    assert local == [(1, 1), (2, 5), (3, 2), (3, 4)]


def test_chapter_resets_per_spine_item(tmp_path):
    spine = [("c1.xhtml", "<h2>Comment (22:6–21)</h2><p>v 7</p>"),
             ("intro.xhtml", "<p>v 19 is a chronological outline</p>"),
             ("c2.xhtml", "<p>v 3</p>")]
    toc = [("1:1–20: PROLOGUE", "c1.xhtml"), ("Introduction", "intro.xhtml"),
           ("2:1–3:22: LETTERS", "c2.xhtml")]
    root, vault, epub = _setup(tmp_path, spine=spine, toc=toc)
    import_book(vault, root, epub, None, None)
    local = [(r["start"]["href"], r["target"]["chapter"], r["target"]["verse"])
             for r in _sys(vault, "refs.json")["refs"] if r["confidence"] == "local"]
    assert local == [("OEBPS/c1.xhtml", 22, 7), ("OEBPS/c2.xhtml", 2, 3)]


def test_index_items_skipped(tmp_path):
    spine = [("c1.xhtml", PARA), ("idx.xhtml", "<h2>Genesis</h2><p>1:3</p><p>563</p>"),
             ("subj.xhtml", "<p>Daniel, 2:28</p>")]
    toc = [("1:1–20: PROLOGUE", "c1.xhtml"), ("Scripture Index", "idx.xhtml"),
           ("INDEX OF SUBJECTS", "subj.xhtml")]
    root, vault, epub = _setup(tmp_path, spine=spine, toc=toc)
    rep = import_book(vault, root, epub, None, None)
    refs = _sys(vault, "refs.json")["refs"]
    assert {r["start"]["href"] for r in refs} == {"OEBPS/c1.xhtml"}
    assert rep.refs == 3 and rep.skipped_index == 2


def test_overrides_file_ignored_even_if_malformed(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_book(vault, root, epub, None, None)
    first = _sys(vault, "refs.json")
    bad = {"overrides": [{"label": "22:7", "action": "remove"}, "junk",
                         {"ref_id": first["refs"][1]["id"], "action": "explode"}]}
    path = vault / "_system/books" / BOOK_ID / "overrides.json"
    path.write_text(json.dumps(bad))
    import_book(vault, root, epub, None, None)
    assert _sys(vault, "refs.json") == first
    assert json.loads(path.read_text()) == bad  # the owner's file is never rewritten


def test_versemap_without_books_is_clear_error(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    (vault / "_system/bibles/tst/versemap.json").write_text("{}")
    with pytest.raises(ValueError, match="versemap"):
        import_book(vault, root, epub, None, None)
    assert main(["import-book", str(epub), "--vault", str(vault)]) == 1
    assert "error:" in capsys.readouterr().err


def test_refs_and_cites_stay_raw_with_overrides(tmp_path):
    """The plugin applies overrides at read time; the importer writes raw detections only."""
    spine = [("c1.xhtml", "<p>in 22:7 and again 22:7; see Dan. 2:28.</p>")]
    root, vault, epub = _setup(tmp_path, spine=spine)
    import_book(vault, root, epub, None, None)
    raw_refs, raw_cites = _sys(vault, "refs.json"), _sys(vault, "cites.json")
    refs = raw_refs["refs"]
    assert [r["label"] for r in refs] == ["22:7", "22:7", "Dan. 2:28"]
    assert len({r["id"] for r in refs}) == 3
    overrides = {"overrides": [
        {"ref_id": refs[1]["id"], "label": "22:7", "action": "remove", "target": None},
        {"ref_id": refs[2]["id"], "label": "Dan. 2:28", "action": "retarget",
         "target": {"book": "Daniel", "chapter": 2, "verse": 29, "chapter_end": 2, "verse_end": 29}},
    ]}
    (vault / "_system/books" / BOOK_ID / "overrides.json").write_text(json.dumps(overrides))
    rep = import_book(vault, root, epub, None, None)
    assert _sys(vault, "refs.json") == raw_refs
    assert [r["label"] for r in _sys(vault, "refs.json")["refs"]] == ["22:7", "22:7", "Dan. 2:28"]
    assert _sys(vault, "cites.json") == raw_cites
    assert raw_cites["Revelation 22:7"] == [refs[0]["id"], refs[1]["id"]]
    assert raw_cites["Daniel 2:28"] == [refs[2]["id"]]
    assert rep.refs == 3


def test_book_note_and_notes_survive(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_book(vault, root, epub, None, None)
    note = vault / "Books" / "The Book.md"
    text = note.read_text()
    assert text.startswith("---\ntype: book\nbook_id: author-the-book-a-commentary\n")
    assert 'title: "The Book: A Commentary"\nauthor: "Author"\ncontent_fingerprint: ' in text
    assert "\n# The Book: A Commentary\n" in text
    link = "- [1:1–20: PROLOGUE](obsidian://catena?book=author-the-book-a-commentary&href=OEBPS%2Fc1.xhtml)"
    s, e = text.index(START), text.index(END)
    assert link in text[s:e]
    assert text.rstrip().endswith("## Notes")
    note.write_text(text + "My reading notes.\n")
    import_book(vault, root, epub, None, None)
    assert note.read_text() == text + "My reading notes.\n"


def test_reimport_idempotent_and_source_untouched(tmp_path):
    root, vault, epub = _setup(tmp_path)
    before = file_sha256(epub)
    import_book(vault, root, epub, None, None)
    d = vault / "_system/books" / BOOK_ID
    first = {n: (d / n).read_bytes() for n in ("refs.json", "cites.json", "profile.json")}
    import_book(vault, root, epub, None, None)
    assert {n: (d / n).read_bytes() for n in first} == first
    assert file_sha256(epub) == before
    m = _sys(vault, "manifest.json")
    assert set(m) == {"source", "source_sha256", "copy", "copy_sha256", "content_fingerprint",
                      "imported_at", "importer"}
    assert m["source"] == "library/commentaries/revelation/book.epub"
    assert m["copy"] == f"_system/epubs/{BOOK_ID}.epub"
    assert m["source_sha256"] == m["copy_sha256"] == before
    assert file_sha256(vault / m["copy"]) == before
    assert _sys(vault, "profile.json")["default_book"] == "Revelation"


def test_id_and_title_overrides_and_filename_sanitized(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_book(vault, root, epub, "my-book", 'What? A/B "x"')
    assert (vault / "_system/books/my-book/refs.json").exists()
    assert (vault / "_system/epubs/my-book.epub").exists()
    assert (vault / "Books" / "What A B x.md").exists()


def test_default_id_slug_truncated(tmp_path):
    root = tmp_path / "proj"
    vault = _vault(root)
    epub = make_epub(root / "library", [("c1.xhtml", PARA)],
                     title="A Very Long Title of a Book About Many Things", toc=[])
    import_book(vault, root, epub, None, None)
    ids = [p.name for p in (vault / "_system/books").iterdir()]
    assert ids == ["author-a-very-long-title-of-a-book-about"]
    assert len(ids[0]) <= 40
    # not under commentaries/: no default book, so only the named ref links
    refs = json.loads((vault / "_system/books" / ids[0] / "refs.json").read_text())["refs"]
    assert [r["label"] for r in refs] == ["Dan. 2:28"]


def test_no_default_translation(tmp_path):
    root, vault, epub = _setup(tmp_path)
    (vault / "_system/settings.json").unlink()
    with pytest.raises(ValueError, match="default translation"):
        import_book(vault, root, epub, None, None)


def test_cli(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    rc = main(["import-book", str(epub), "--id", "cli-book", "--title", "Short", "--vault", str(vault)])
    out = capsys.readouterr().out
    assert rc == 0
    # library/ is found beside the vault, so the folder gives the default book
    assert "refs: 3" in out and "named: 1" in out and "skipped invalid: 0" in out and "skipped index items: 0" in out
    assert (vault / "Books/Short.md").exists()
    (vault / "_system/settings.json").unlink()
    assert main(["import-book", str(epub), "--vault", str(vault)]) == 1
    assert "error:" in capsys.readouterr().err


# ---- library ----

def _block_char(blocks, loc):
    for b in blocks:
        for s in b.segments:
            if s.path == loc["path"] and s.text_index == loc["text"]:
                return b, s.start + loc["offset"]
    raise AssertionError(loc)


@pytest.mark.library
@pytest.mark.skipif(not (LIB / "commentaries").is_dir() or not REAL_VERSEMAP.exists(),
                    reason="library or real versemap absent")
def test_real_beale(tmp_path):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    (vault / "_system/bibles/nasb2020").mkdir(parents=True)
    (vault / "_system/settings.json").write_text(json.dumps(
        {"default_translation": "nasb2020", "translations": {"nasb2020": "NASB 2020"}}))
    (vault / "_system/bibles/nasb2020/versemap.json").symlink_to(REAL_VERSEMAP)
    epub = next((LIB / "commentaries/revelation").glob("*Beale*.epub"))
    before = file_sha256(epub)
    import_book(vault, LIB.parent, epub, "beale", "Beale NIGTC")
    refs = json.loads((vault / "_system/books/beale/refs.json").read_text())["refs"]
    sec = [r for r in refs if r["start"]["href"].endswith("NIGTC-Revelation_split_013.html")]
    conf = {c: sum(r["confidence"] == c for r in sec) for c in ("named", "list", "default", "local")}
    assert conf["named"] >= 330 and conf["list"] >= 100, conf
    acts = [r for r in sec if r["label"] == "12:24" and "Acts 4:31" in r["snippet"]]
    assert acts and all(r["target"]["book"] == "Acts" for r in acts)

    by_href = {}
    for r in refs:
        by_href.setdefault(r["start"]["href"], []).append(r)
    found = 0
    with Epub(epub) as e:
        for href, rs in by_href.items():
            blocks = list(iter_blocks(parse_xhtml(e.read(href))))
            spans = [(b.path, m.start(), m.end()) for b in blocks
                     for m in re.finditer(r"Test\.\s*Dan\s+6:1–6", b.text)]
            found += len(spans)
            for r in rs:
                b, c = _block_char(blocks, r["start"])
                assert not any(p == b.path and s <= c < en for p, s, en in spans), r
    assert found >= 1
    assert file_sha256(epub) == before


# ---- final review fixes ----

def test_same_short_title_different_book_is_an_error(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    import_book(vault, root, epub, None, None)
    note = vault / "Books" / "The Book.md"
    before = note.read_bytes()
    other = make_epub(root / "library" / "other", [("c1.xhtml", PARA)],
                      title="The Book: Another Commentary", toc=[("Intro", "c1.xhtml")])
    with pytest.raises(ValueError, match="--title"):
        import_book(vault, root, other, None, None)
    assert main(["import-book", str(other), "--vault", str(vault)]) == 1
    err = capsys.readouterr().err
    assert err.startswith("error:") and "--title" in err and BOOK_ID in err
    assert note.read_bytes() == before
    assert not (vault / "_system/books/author-the-book-another-commentary").exists()
    # re-importing the first book still works, and --title gives the second its own note
    import_book(vault, root, epub, None, None)
    import_book(vault, root, other, None, "The Other Book")
    assert "book_id: author-the-book-another-commentary" in (vault / "Books/The Other Book.md").read_text()


@pytest.mark.parametrize("bad", ["../escape", "a/b", "Upper", "x y", "", ".", "a_b"])
def test_invalid_id_rejected(tmp_path, capsys, bad):
    root, vault, epub = _setup(tmp_path)
    with pytest.raises(ValueError, match="id"):
        import_book(vault, root, epub, bad, None)
    assert main(["import-book", str(epub), "--id", bad, "--vault", str(vault)]) == 1
    assert capsys.readouterr().err.startswith("error:")
    assert not (vault / "_system/books").exists() and not (vault / "_system/epubs").exists()
    assert not (root / "escape").exists()


# ---- verse sections ----

NUMBERED = ("<h3>The Letters (2:1-20)</h3>"
            + "".join(f"<p><b>{v}</b> Comment on {v}.</p>" for v in range(1, 8)) + "<p><b>25</b> Stray.</p>")


def test_import_writes_the_section_index(tmp_path):
    root, vault, epub = _setup(tmp_path, spine=[("c1.xhtml", NUMBERED)], toc=[("Two", "c1.xhtml")])
    rep = import_book(vault, root, epub, None, None)
    data = _sys(vault, "sections.json")
    assert (data["book_id"], data["style"]) == (BOOK_ID, "numbered")
    assert [s["label"] for s in data["sections"]][:2] == ["2:1", "2:2"]
    assert data["verses"]["Revelation 2:2"] == [1]
    assert set(data["sections"][0]) == {"label", "book", "start", "parts"}
    assert "Comment" not in json.dumps(data)  # locations only
    assert _sys(vault, "profile.json")["section_style"] == "numbered"
    assert (rep.section_style, rep.sections) == ("numbered", 7)
    assert [s["label"] for s in rep.skipped_sections] == ["25"]
    assert rep.chapters_without_sections == ["Revelation 1", "Revelation 3", "Revelation 22"]


def test_old_profile_gains_a_style_and_keeps_its_values(tmp_path):
    root, vault, epub = _setup(tmp_path, spine=[("c1.xhtml", NUMBERED)], toc=[("Two", "c1.xhtml")])
    out = vault / "_system" / "books" / BOOK_ID
    out.mkdir(parents=True)
    old = {"default_book": "Revelation", "period_is_nonbiblical": True, "chapter_hints": {"x": 4}}
    (out / "profile.json").write_text(json.dumps(old))
    import_book(vault, root, epub, None, None)
    assert _sys(vault, "profile.json") == old | {"section_style": "numbered"}


def test_edited_style_is_respected(tmp_path):
    root, vault, epub = _setup(tmp_path, spine=[("c1.xhtml", NUMBERED)], toc=[("Two", "c1.xhtml")])
    out = vault / "_system" / "books" / BOOK_ID
    out.mkdir(parents=True)
    prof = {"default_book": "Revelation", "period_is_nonbiblical": True, "chapter_hints": {}, "section_style": "none"}
    (out / "profile.json").write_text(json.dumps(prof))
    rep = import_book(vault, root, epub, None, None)
    assert _sys(vault, "sections.json")["sections"] == [] and rep.sections == 0
    prof["section_style"] = "bogus"
    (out / "profile.json").write_text(json.dumps(prof))
    with pytest.raises(ValueError, match="section style"):
        import_book(vault, root, epub, None, None)
