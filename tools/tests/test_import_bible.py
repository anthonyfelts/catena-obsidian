import dataclasses
import hashlib
import json
import os
import re
from pathlib import Path

from catena_tools.__main__ import main
from catena_tools.epub import file_sha256
from catena_tools.import_bible import import_bible
from catena_tools.profile import ESV2007, NASB2020
from catena_tools.studypages import END, START
from conftest import make_epub

CH = ('<p class="head">GENESIS 1 <a href="x"><span>[Books]</span></a></p><p class="head2"><i>The Creation</i></p>'
      '<p class="aleft"><span class="small1"><b class="calibre9">1</b></span> Invented verse 1. '
      '<small class="small1"><sup class="calibre14">2</sup></small>Then a made-up line was filler.</p>')


def _setup(tmp_path):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    vault.mkdir(parents=True)
    lib = root / "library" / "bibles"
    epub = make_epub(lib, [("c1.xhtml", CH)])
    return root, vault, epub


def _region(text):
    s = text.index(START) + len(START)
    return text[s:text.index(END)]


def test_first_import(tmp_path):
    root, vault, epub = _setup(tmp_path)
    before = file_sha256(epub)
    rep = import_bible(vault, root, epub, NASB2020, make_default=False)
    assert (rep.created, rep.updated, rep.unchanged, rep.skipped) == (1, 0, 0, [])
    page = vault / "Bible/Genesis/Genesis 1.md"
    assert page.exists()
    settings = json.loads((vault / "_system/settings.json").read_text())
    assert settings == {"default_translation": "nasb2020", "translations": {"nasb2020": "NASB 2020"}}
    d = vault / "_system/bibles/nasb2020"
    assert (d / "versemap.json").exists() and (d / "profile.json").exists()
    m = json.loads((d / "manifest.json").read_text())
    assert set(m) == {"source", "source_sha256", "copy", "copy_sha256", "content_fingerprint",
                      "imported_at", "importer", "regions"}
    assert m["source"] == "library/bibles/book.epub"
    assert m["copy"] == "_system/epubs/nasb2020.epub"
    assert m["source_sha256"] == m["copy_sha256"] == before
    assert file_sha256(epub) == before
    assert (vault / m["copy"]).exists()
    text = page.read_text()
    assert m["regions"] == {"Bible/Genesis/Genesis 1.md":
                            hashlib.sha256(_region(text).encode()).hexdigest()}
    assert not (d / "studynotes.json").exists()


def test_second_translation_leaves_pages(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    page = vault / "Bible/Genesis/Genesis 1.md"
    before = page.read_bytes()
    rep = import_bible(vault, root, epub, ESV2007, make_default=False)
    assert (rep.created, rep.updated, rep.unchanged, rep.skipped) == (0, 0, 0, [])
    assert page.read_bytes() == before
    settings = json.loads((vault / "_system/settings.json").read_text())
    assert settings["default_translation"] == "nasb2020"
    assert settings["translations"] == {"nasb2020": "NASB 2020", "esv2007": "ESV 2007"}
    d = vault / "_system/bibles/esv2007"
    assert (d / "versemap.json").exists()
    assert "regions" not in json.loads((d / "manifest.json").read_text())


def test_default_rewrites_regions_keeps_owner_text(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    page = vault / "Bible/Genesis/Genesis 1.md"
    page.write_text(page.read_text() + "\nMy own note.\n")
    alt = dataclasses.replace(NASB2020, id="alt2001", label="ALT 2001")
    epub2 = make_epub(tmp_path / "alt", [("c1.xhtml", CH.replace("filler", "void"))])
    rep = import_bible(vault, root, epub2, alt, make_default=True)
    assert (rep.updated, rep.skipped) == (1, [])
    assert "My own note." in page.read_text() and "void." in page.read_text()
    settings = json.loads((vault / "_system/settings.json").read_text())
    assert settings["default_translation"] == "alt2001"
    m = json.loads((vault / "_system/bibles/alt2001/manifest.json").read_text())
    assert m["regions"]["Bible/Genesis/Genesis 1.md"] == \
        hashlib.sha256(_region(page.read_text()).encode()).hexdigest()
    old = json.loads((vault / "_system/bibles/nasb2020/manifest.json").read_text())
    assert "regions" not in old


def test_idempotent_rerun_keeps_regions(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    mp = vault / "_system/bibles/nasb2020/manifest.json"
    first = json.loads(mp.read_text())
    copy = vault / "_system/epubs/nasb2020.epub"
    mtime = copy.stat().st_mtime_ns
    rep = import_bible(vault, root, epub, NASB2020, make_default=False)
    assert (rep.created, rep.updated, rep.unchanged, rep.skipped) == (0, 0, 1, [])
    second = json.loads(mp.read_text())
    assert "regions" in second
    first.pop("imported_at"), second.pop("imported_at")
    assert first == second
    assert copy.stat().st_mtime_ns == mtime


def test_skipped_default_import_keeps_old_default(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    page = vault / "Bible/Genesis/Genesis 1.md"
    page.write_text("no markers here")
    alt = dataclasses.replace(NASB2020, id="alt2001", label="ALT 2001")
    epub2 = make_epub(tmp_path / "alt", [("c1.xhtml", CH.replace("filler", "void"))])
    rep = import_bible(vault, root, epub2, alt, make_default=True)
    assert rep.skipped == [str(page)]
    settings = json.loads((vault / "_system/settings.json").read_text())
    assert settings["default_translation"] == "nasb2020"
    m = json.loads((vault / "_system/bibles/alt2001/manifest.json").read_text())
    assert m["skipped"] == ["Bible/Genesis/Genesis 1.md"]


def test_cli_copy_conflict_and_bad_settings(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    assert main(["import-bible", str(epub), "--profile", "nasb2020", "--vault", str(vault)]) == 0
    epub2 = make_epub(tmp_path / "alt", [("c1.xhtml", CH.replace("filler", "void"))])
    capsys.readouterr()
    assert main(["import-bible", str(epub2), "--profile", "nasb2020", "--vault", str(vault)]) == 1
    assert capsys.readouterr().err.startswith("error:")
    (vault / "_system/settings.json").write_text("{not json")
    assert main(["import-bible", str(epub), "--profile", "nasb2020", "--vault", str(vault)]) == 1
    assert capsys.readouterr().err.startswith("error:")


def test_skipped_reported_and_cli_exit(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    page = vault / "Bible/Genesis/Genesis 1.md"
    page.write_text("no markers here")
    rep = import_bible(vault, root, epub, NASB2020, make_default=True)
    assert rep.skipped == [str(page)]
    rc = main(["import-bible", str(epub), "--profile", "nasb2020", "--default",
               "--vault", str(vault)])
    assert rc == 1
    assert "Genesis 1.md" in capsys.readouterr().out


def test_cli_success(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    rc = main(["import-bible", str(epub), "--profile", "nasb2020", "--vault", str(vault)])
    assert rc == 0
    assert "created: 1" in capsys.readouterr().out


def test_study_bible_writes_notes(tmp_path):
    root, vault, _ = _setup(tmp_path)
    epub = make_epub(tmp_path / "sb", [("c1.xhtml", CH), ("n.xhtml", '<p class="com">x</p>')])
    import_bible(vault, root, epub, NASB2020, make_default=False)
    d = vault / "_system/bibles/nasb2020"
    assert (d / "studynotes.json").exists() and (d / "xrefs.json").exists()


def test_reimport_after_metadata_only_source_change(tmp_path):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    copy = vault / "_system/epubs/nasb2020.epub"
    old = file_sha256(copy)
    page = vault / "Bible/Genesis/Genesis 1.md"
    page_before = page.read_bytes()
    epub = make_epub(root / "library" / "bibles", [("c1.xhtml", CH)],
                     opf_extra="<meta name='calibre:x' content='1'/>")  # Calibre touched the OPF
    new = file_sha256(epub)
    assert new != old
    rep = import_bible(vault, root, epub, NASB2020, make_default=False)
    assert rep.skipped == []
    assert file_sha256(copy) == old and page.read_bytes() == page_before
    m = json.loads((vault / "_system/bibles/nasb2020/manifest.json").read_text())
    assert (m["source_sha256"], m["copy_sha256"]) == (new, old)


def test_reimport_after_content_change_is_a_conflict(tmp_path, capsys):
    root, vault, epub = _setup(tmp_path)
    import_bible(vault, root, epub, NASB2020, make_default=False)
    epub = make_epub(root / "library" / "bibles", [("c1.xhtml", CH.replace("filler", "changed"))])
    code = main(["import-bible", str(epub), "--vault", str(vault), "--profile", "nasb2020"])
    assert code == 1 and "content differs" in capsys.readouterr().err


def test_settings_without_translations_key(tmp_path):
    from catena_tools.manifest import update_settings
    (tmp_path / "_system").mkdir()
    (tmp_path / "_system/settings.json").write_text(json.dumps({"default_translation": None}))
    update_settings(tmp_path, "nasb2020", "NASB 2020", make_default=True)
    s = json.loads((tmp_path / "_system/settings.json").read_text())
    assert s == {"default_translation": "nasb2020", "translations": {"nasb2020": "NASB 2020"}}
