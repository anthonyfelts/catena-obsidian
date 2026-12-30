"""Jobs: what the Obsidian plugin runs. A job works in its own folder and reports what changed."""
import json

import pytest

from catena_tools import job
from catena_tools.import_bible import check_edition
from catena_tools.import_greek_nt import import_greek_nt
from catena_tools.manifest import read_json
from catena_tools.verify import verify
from conftest import make_epub
from test_stage1 import NASB_CH


@pytest.fixture
def root(tmp_path):
    (tmp_path / "vault").mkdir()
    make_epub(tmp_path / "input", [("c1.xhtml", NASB_CH)]).rename(tmp_path / "input/a.epub")
    return tmp_path


IMPORT = {"argv": ["import-bible", "input/a.epub", "--profile", "nasb2020", "--default", "--no-original"]}


def test_reports_new_files_and_progress(root):
    seen = []
    r = job.run(root, [IMPORT], lambda *a: seen.append(a))
    assert r["ok"] and r["steps"][0]["code"] == 0 and "created: 1" in r["steps"][0]["output"]
    assert "_system/settings.json" in r["written"] and "Bible/Genesis/Genesis 1.md" in r["written"]
    assert r["deleted"] == [] and ("Writing study pages", 1, 1) in seen
    assert verify(root / "vault", root) == []


def test_reports_only_what_changed(root):
    job.run(root, [IMPORT])
    (root / "vault/_system/old.json").write_text("{}")
    r = job.run(root, [{"argv": ["set-default", "nasb2020"]}])
    assert r["written"] == [] or r["written"] == ["_system/bibles/nasb2020/manifest.json"]  # timestamp
    assert r["deleted"] == []


def test_a_failed_step_stops_the_job(root):
    r = job.run(root, [{"argv": ["set-default", "bsb"]}, IMPORT])
    assert not r["ok"] and len(r["steps"]) == 1
    assert r["error"] == "'bsb' is not imported in this vault" and r["written"] == []


def test_an_optional_step_may_fail(root):
    r = job.run(root, [IMPORT, {"argv": ["import-greek-nt", "input/none.txt"], "optional": True}])
    assert r["ok"] and r["steps"][1]["code"] != 0 and r["steps"][1]["error"]


def test_a_crash_is_reported_not_raised(root, monkeypatch):
    monkeypatch.setattr("catena_tools.import_bible.parse_bible", lambda *a: 1 / 0)
    r = job.run(root, [IMPORT])
    assert not r["ok"] and "division by zero" in r["error"] and "Traceback" in r["steps"][0]["output"]


def test_skipped_pages_are_recorded_relative_to_the_vault(root):
    p = root / "vault/Bible/Genesis/Genesis 1.md"
    p.parent.mkdir(parents=True)
    p.write_text("mine")
    job.run(root, [IMPORT])
    m = read_json(root / "vault/_system/bibles/nasb2020/manifest.json", {})
    assert m["skipped"] == ["Bible/Genesis/Genesis 1.md"]


def _greek(root, monkeypatch, **kw):
    from catena_tools import import_greek_nt as g
    monkeypatch.setattr(g, "assign_verses", lambda w, m: type("A", (), dict(
        orphans=[], omitted=[], verses={}, empty=[], kjv_chapters=[]))())
    f = root / "input/t.txt"
    f.write_text("")
    import_greek_nt(root / "vault", root, [f], **kw)
    return read_json(root / "vault/_system/greek/tagnt/manifest.json", {})["sources"]


def test_greek_without_an_original(root, monkeypatch):
    job.run(root, [IMPORT])
    s = _greek(root, monkeypatch, no_original=True)
    assert [set(x) for x in s] == [{"name", "sha256"}] and s[0]["name"] == "t.txt"
    (root / "input/t.txt").unlink()
    assert verify(root / "vault", root) == []


def test_greek_keeps_the_original_already_on_record(root, monkeypatch):
    job.run(root, [IMPORT])
    before = _greek(root, monkeypatch)
    assert before[0]["path"] == "input/t.txt"
    assert _greek(root, monkeypatch, no_original=True) == before


class _V:
    def __init__(self, n, text):
        self.number, self.text = n, text


class _C:
    def __init__(self, book, chapter, verses):
        self.book, self.chapter, self.verses = book, chapter, verses


@pytest.mark.parametrize("pid,book,ch,v,right,wrong", [
    ("nasb2020", "Romans", 1, 13, "unaware, brothers and sisters, that", "unaware, brethren, that"),
    ("esv2007", "1 Corinthians", 7, 21, "Were you a slave when", "Were you a bondservant when"),
])
def test_another_edition_is_refused(pid, book, ch, v, right, wrong):
    from catena_tools.profile import BIBLE_PROFILES
    check_edition([_C(book, ch, [_V(v, right)])], BIBLE_PROFILES[pid])
    with pytest.raises(ValueError, match="different edition"):
        check_edition([_C(book, ch, [_V(v, wrong)])], BIBLE_PROFILES[pid])


def test_records_the_importer_version(root):
    from catena_tools import __version__
    make_epub(root / "b", [("c1.xhtml", "<p>See John 3:16.</p>")]).rename(root / "input/b.epub")
    assert job.run(root, [IMPORT, {"argv": ["import-book", "input/b.epub", "--id", "b", "--title", "B", "--no-original"]}])["ok"]
    for p in ("bibles/nasb2020", "books/b"):
        m = read_json(root / "vault/_system" / p / "manifest.json", {})
        assert m["importer"] == __version__ and m["imported_at"]
