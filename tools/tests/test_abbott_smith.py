import json

import pytest

from catena_tools.__main__ import main
from catena_tools.abbott_smith import convert
from catena_tools.greek import normalize

A = '<a class="catena-lex-ref" data-key="{}">{}</a>'


def test_references():
    assert convert("<ref='Rom.4.4, 16; 5.2'>Rom.4:4, 16 5:2;</ref> x") == (
        A.format("Romans 4:4", "Romans 4:4") + ", " + A.format("Romans 4:16", "16") + "; "
        + A.format("Romans 5:2", "5:2") + "; x")
    assert convert("<ref='Jude.4'>Ju 4</ref>") == A.format("Jude 1:4", "Jude 1:4")
    assert convert("<ref='Mat.1.2-3'>Mat.1:2-3</ref>") == A.format("Matthew 1:2", "Matthew 1:2-3")


def test_unclear_references_stay_text():
    assert convert("<ref='Sir.21.16'>Sir.21:16</ref>") == "Sir 21:16"
    assert convert("<ref='1Ki.28.3'>1Ki.28:3</ref>") == "1Ki 28:3"  # the Septuagint's 1 Kings is 1 Samuel
    assert convert("<ref='1Jo.1.5, 3:11 ('>1Jo.1:5, 3:11 (</ref>") == "1Jo 1:5, 3:11 ("


def test_senses_headword_and_source():
    out = convert(" <b>λόγος <note>n</note></b>, -ου, ὁ <BR /> accusative <BR /> __1. <b>a word</b> <BR />__(with) <i>x <BR />"
                  " <re><i>SYN.</i>: y</re> <note>added</note> (AS)")
    assert out == ('<span class="catena-bdag-hw">λόγος</span>, -ου, ὁ accusative <br><span class="catena-bdag-sense">1.'
                   '</span> <b>a word</b> <br><span class="catena-bdag-sense">(c)</span> <i>x <br><i>SYN.</i>: y</i>')
    assert convert("<b>silly</b> <br>2. more (ML)") == (
        '<b>silly</b> <br><span class="catena-bdag-sense">2.</span> more '
        '<span class="catena-bdag-pp">(from Middle Liddell)</span>')


def test_text_is_escaped():
    assert convert('a &gt; b <script>x</script> <a href="javascript:void(0)" title="t">Hom.</a>') == "a &gt; b x Hom."


def _row(code, word, text, base=None):
    return "\t".join([base or code, f"{code} =", code, word, "", "", "", text])


def _vault(tmp_path):
    vault = tmp_path / "vault"
    d = vault / "_system" / "greek" / "tagnt" / "lemmas"
    d.mkdir(parents=True)
    d.joinpath("a.json").write_text(json.dumps({normalize(w): {"lemma": w, "strongs": s, "count": n} for w, s, n in [
        ("λόγος", ["G3056"], 5), ("Ἰούδας", ["G2455G", "G2455H"], 3), ("ξξξ", ["G9999"], 1)]}), "utf-8")
    return vault


def test_import(tmp_path, capsys):
    vault, src = _vault(tmp_path), tmp_path / "t.txt"
    src.write_text("\ufeffTBESG - Translators\n\n" + "\n".join([
        _row("G3056", "λόγος", "<b>λόγος</b> word (AS)"), _row("G2455G", "Ἰούδας", "same", "G2455"),
        _row("G2455H", "Ἰούδας", "same", "G2455"), _row("G0001", "ἄλφα", "unused")]), "utf-8")
    assert main(["import-lexicon", str(src), "--lexicon", "abbott-smith", "--no-original", "--vault", str(vault)]) == 0
    assert "matched: 8/9" in capsys.readouterr().out
    base = vault / "_system" / "lexicons" / "abbott-smith"
    iota = json.loads((base / "entries" / "iota.json").read_text("utf-8"))
    assert iota == {normalize("Ἰούδας"): [{"headword": "Ἰούδας", "html": "same"}]}
    assert not (base / "entries" / "alpha.json").exists()
    m = json.loads((base / "manifest.json").read_text("utf-8"))
    assert m["sources"][0].keys() == {"name", "sha256"} and "CC BY 4.0" in m["attribution"]


@pytest.mark.parametrize("lexicon, message", [("abbott-smith", "TBESG"), ("bdag", "BDAG HTML")])
@pytest.mark.parametrize("content", [b"", b"<html><p>other</p></html>", b"%PDF-1.7 \xff\xfe"])
def test_wrong_file(tmp_path, capsys, lexicon, message, content):
    vault, src = _vault(tmp_path), tmp_path / "x"
    src.write_bytes(content)
    assert main(["import-lexicon", str(src), "--lexicon", lexicon, "--vault", str(vault)]) == 1
    assert message in capsys.readouterr().err
    assert not (vault / "_system" / "lexicons").exists()
