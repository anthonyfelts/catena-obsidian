import json

import lxml.html

from catena_tools.__main__ import main
from catena_tools.bdag import clean_entry, import_lexicon, split_entries
from catena_tools.greek import normalize

HTML = """<html><body>
<p class="section"></p>
<div class="c22"><div><b class="c5"><span class="c71">λόγος, ου, ὁ</span></b> <span>(s. x)</span></div>
<div class="c25"><span class="c73">①</span> word</div></div>
<p class="section"></p>
<div class="c22"><div><b class="c5"><span class="c71">εἰμί</span></b> first</div></div>
<p class="section"></p>
<div class="c22"><div><b class="c5"><span class="c71">εἰμί</span></b> second</div></div>
<p class="section"></p>
<div class="c22"><div><b class="c5"><span class="c71">πτωχός, ή, όν</span></b> <span>(s. two</span></div>
<div class="c25"><span class="c73">①</span> <b class="c43"><span class="c24">pert.</span></b> <span class="c27">πένης</span> <span class="c72">pp</span></div></div>
<p class="section"></p>
<div class="c22"><div>no headword here</div></div>
</body></html>"""


def test_split_entries():
    es = split_entries(HTML)
    assert len(es) == 4
    assert [e.lemma for e in es] == ["λόγος", "εἰμί", "εἰμί", "πτωχός"]
    assert es[3].headword == "πτωχός, ή, όν"
    assert 'class="catena-bdag-greek"' in es[3].html
    assert 'class="catena-bdag-gloss"' in es[3].html


def test_clean_entry_whitelist():
    el = lxml.html.fragment_fromstring(
        '<div class="c22"><script>x</script><a href="http://e">link</a>'
        '<span onclick="z" class="c24">t</span><span class="c73">①</span><i>i</i></div>')
    out = clean_entry(el)
    for bad in ("script", "href", "onclick", "<a"):
        assert bad not in out
    assert "link" in out and "t" in out and "x" not in out.replace("<div", "")
    assert '<span class="catena-bdag-sense">①</span>' in out
    assert "<i>i</i>" in out


def _setup(tmp_path, tagnt=True):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    src = root / "lib" / "bdag.html"
    src.parent.mkdir(parents=True)
    src.write_text(HTML, encoding="utf-8")
    if tagnt:
        d = vault / "_system" / "greek" / "tagnt" / "lemmas"
        d.mkdir(parents=True)
        mk = lambda l, n: {normalize(l): {"lemma": l, "gloss": "", "strongs": [], "count": n, "occ": []}}
        (d / "lambda.json").write_text(json.dumps(mk("λόγος", 10)), encoding="utf-8")
        (d / "pi.json").write_text(json.dumps(mk("πτωχος", 5)), encoding="utf-8")
        (d / "mu.json").write_text(json.dumps(mk("λόγος, ἥ", 7)), encoding="utf-8")
        (d / "xi.json").write_text(json.dumps(mk("ξξξ", 3)), encoding="utf-8")
    return root, vault, src


def _j(p):
    return json.loads(p.read_text(encoding="utf-8"))


def test_homographs_grouped(tmp_path):
    root, vault, src = _setup(tmp_path)
    rep = import_lexicon(vault, root, src)
    d = _j(vault / "_system" / "lexicons" / "bdag" / "entries" / "epsilon.json")
    assert len(d[normalize("εἰμί")]) == 2
    assert rep.entries == 4
    m = _j(vault / "_system" / "lexicons" / "bdag" / "manifest.json")
    assert m["entries"] == 4 and m["sources"][0]["path"] == "lib/bdag.html"


def test_tagnt_match_tiers(tmp_path):
    root, vault, src = _setup(tmp_path)
    rep = import_lexicon(vault, root, src)
    idx = _j(vault / "_system" / "lexicons" / "bdag" / "index.json")
    assert idx["tagnt"][normalize("λόγος")] == normalize("λόγος")
    assert idx["tagnt"][normalize("πτωχος")] == normalize("πτωχός")
    assert idx["tagnt"][normalize("λόγος, ἥ")] == normalize("λόγος")  # multi-form lemma
    assert normalize("ξξξ") not in idx["tagnt"]
    assert idx["bare"]["λογοσ"] == [normalize("λόγος")]
    assert rep.unmatched == [("ξξξ", 3)]
    assert (rep.matched_occ, rep.total_occ) == (22, 25)


def test_no_tagnt_warns(tmp_path, capsys):
    root, vault, src = _setup(tmp_path, tagnt=False)
    vault.mkdir(parents=True, exist_ok=True)
    assert main(["import-lexicon", str(src), "--vault", str(vault)]) == 0
    assert "warning: run import-greek-nt first for lemma matching" in capsys.readouterr().out
    assert _j(vault / "_system" / "lexicons" / "bdag" / "index.json")["tagnt"] == {}


STUB_HTML = """<html><body>
<div class="c22"><div><b class="c5"><span class="c71">ἐρῶ</span></b> s. εἶπον.—M-M.</div></div>
<div class="c22"><div><b class="c5"><span class="c71">εἶπον</span></b> """ + ("said a long full entry " * 20) + """</div></div>
<div class="c22"><div><b class="c5"><span class="c71">φαγεῖν</span></b> s. ἐσθίω.</div></div>
<div class="c22"><div><b class="c5"><span class="c71">ἐσθίω</span></b> """ + ("to eat full " * 30) + """</div></div>
<div class="c22"><div><b class="c5"><span class="c71">ὀρφανός</span></b> s. οὐδαμῶς.</div></div>
</body></html>"""


def test_stub_handling(tmp_path):
    root = tmp_path / "proj"
    vault = root / "logos-vault"
    src = root / "lib" / "bdag.html"
    src.parent.mkdir(parents=True)
    src.write_text(STUB_HTML, encoding="utf-8")
    d = vault / "_system" / "greek" / "tagnt" / "lemmas"
    d.mkdir(parents=True)
    lemmas = {}
    for l, n in [("ἔπω, ἐρῶ, εἶπον", 5), ("φαγεῖν", 3), ("ὀρφανός", 2)]:
        lemmas[normalize(l)] = {"lemma": l, "gloss": "", "strongs": [], "count": n, "occ": []}
    (d / "a.json").write_text(json.dumps(lemmas), encoding="utf-8")
    import_lexicon(vault, root, src)
    idx = _j(vault / "_system" / "lexicons" / "bdag" / "index.json")
    assert idx["tagnt"][normalize("ἔπω, ἐρῶ, εἶπον")] == normalize("εἶπον")  # non-stub form wins
    assert idx["tagnt"][normalize("φαγεῖν")] == normalize("ἐσθίω")  # stub redirected
    assert idx["tagnt"][normalize("ὀρφανός")] == normalize("ὀρφανός")  # target not a key: keep
