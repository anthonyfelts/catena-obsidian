import json
from pathlib import Path

import pytest

from catena_tools.__main__ import main
from catena_tools.import_greek_nt import import_greek_nt

VERSEMAP = {"books": {"Matthew": {"5": {"1": {}, "2": {}, "3": {}}, "6": {"1": {}}}}}


def row(ref, surface, translit, gloss, strongs, morph, lemma, lgloss, ed="NA28+TR"):
    return f"{ref}\t{surface} ({translit})\t{gloss}\t{strongs}={morph}\t{lemma}={lgloss}\t{ed}\t…"


def _setup(tmp_path, lines=None):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    vp = vault / "_system" / "bibles" / "nasb2020" / "versemap.json"
    vp.parent.mkdir(parents=True)
    vp.write_text(json.dumps(VERSEMAP), encoding="utf-8")
    if lines is None:
        lines = [
            "# header",
            row("Mat.5.1#01=NKO", "Ἰδὼν", "Idōn", "Seeing", "G1492", "V-APA-NSM", "ὁράω", "see"),
            row("Mat.5.1#02=NKO", "ὁ", "ho", "the", "G3588", "T-NSM", "ὁ", "the"),
            row("Mat.5.1#03=K", "ἐκεῖνος", "ekeinos", "that", "G1565", "D-NSM", "ἐκεῖνος", "that", "TR"),
            row("Mat.5.3#01=NKO", "ὁ", "ho", "the", "G3588", "T-NSM", "ὁ", "the"),
            row("Mat.6.1#01=NKO", "Ἰδὼν", "Idōn", "Seeing", "G1492", "V-APA-NSM", "ὁράω", "see"),
        ]
    f = root / "src" / "t.txt"
    f.parent.mkdir(parents=True)
    f.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return root, vault, f


def _j(p):
    return json.loads(p.read_text(encoding="utf-8"))


def test_writes_chapter_and_lemma_files(tmp_path):
    root, vault, f = _setup(tmp_path)
    rep = import_greek_nt(vault, root, [f])
    assert (rep.words, rep.verses, rep.lemmas) == (4, 3, 2)
    base = vault / "_system" / "greek" / "tagnt"
    ch = _j(base / "chapters" / "Matthew" / "5.json")
    assert ch["1"][0] == {"surface": "Ἰδὼν", "translit": "Idōn", "clean": "ἰδών", "lemma": "ὁράω",
                          "strongs": "G1492", "morph": "V-APA-NSM", "gloss": "Seeing"}
    assert set(ch) == {"1", "2", "3"}
    lem = _j(base / "lemmas" / "omicron.json")
    assert lem["ὁράω"] == {"lemma": "ὁράω", "gloss": "see", "strongs": ["G1492"], "count": 2,
                          "occ": [["Matthew 5:1", 0], ["Matthew 6:1", 0]]}
    man = _j(base / "manifest.json")
    assert man["sources"] == [{"path": "src/t.txt", "sha256": man["sources"][0]["sha256"]}]
    assert man["edition"] == "NA28" and man["words"] == 4


def test_non_na28_words_dropped(tmp_path):
    root, vault, f = _setup(tmp_path)
    import_greek_nt(vault, root, [f])
    base = vault / "_system" / "greek" / "tagnt"
    assert len(_j(base / "chapters" / "Matthew" / "5.json")["1"]) == 2
    assert not (base / "lemmas" / "epsilon.json").exists()


def test_empty_verse_listed(tmp_path):
    root, vault, f = _setup(tmp_path)
    import_greek_nt(vault, root, [f])
    base = vault / "_system" / "greek" / "tagnt"
    assert _j(base / "chapters" / "Matthew" / "5.json")["2"] == []
    assert _j(base / "manifest.json")["empty"] == ["Matthew 5:2"]


def test_orphan_raises_and_writes_nothing(tmp_path):
    root, vault, f = _setup(tmp_path, [
        row("Mat.9.9#01=NKO", "ὁ", "ho", "the", "G3588", "T-NSM", "ὁ", "the")])
    with pytest.raises(ValueError):
        import_greek_nt(vault, root, [f])
    assert not (vault / "_system" / "greek").exists()


def test_reimport_replaces(tmp_path):
    root, vault, f = _setup(tmp_path)
    import_greek_nt(vault, root, [f])
    base = vault / "_system" / "greek" / "tagnt"
    assert (base / "chapters" / "Matthew" / "6.json").exists()
    (vault / "_system" / "bibles" / "nasb2020" / "versemap.json").write_text(
        json.dumps({"books": {"Matthew": {"5": {"1": {}, "2": {}, "3": {}}}}}), encoding="utf-8")
    f.write_text("\n".join(
        [row("Mat.5.1#01=NKO", "ὁ", "ho", "the", "G3588", "T-NSM", "ὁ", "the")]) + "\n", encoding="utf-8")
    import_greek_nt(vault, root, [f])
    assert not (base / "chapters" / "Matthew" / "6.json").exists()
    assert not (base / "lemmas" / "omicron.json").read_text().count("ὁράω")


def test_cli_exit_codes(tmp_path, capsys):
    root, vault, f = _setup(tmp_path)
    assert main(["import-greek-nt", str(f), "--vault", str(vault)]) == 0
    out = capsys.readouterr().out
    assert "words: 4" in out and "not in NA28: 1\n  Matthew 5:2" in out
    bad = tmp_path / "bad.txt"
    bad.write_text(row("Mat.9.9#01=NKO", "ὁ", "ho", "the", "G3588", "T-NSM", "ὁ", "the") + "\n",
                   encoding="utf-8")
    assert main(["import-greek-nt", str(bad), "--vault", str(vault)]) == 1
    assert "error:" in capsys.readouterr().err
