"""Exports of Python-side data that the Obsidian plugin mirrors."""
from __future__ import annotations

import json
from pathlib import Path

from . import canon


def canon_data() -> dict:
    return {
        "books": list(canon.BOOKS),
        "aliases": dict(sorted(canon._LOOKUP.items())),
        "noteNames": {b: canon.note_name(b, 0).rsplit(" ", 1)[0] for b in canon.BOOKS},
        "folders": {b: canon.book_folder(b) for b in canon.BOOKS},
    }


def export_canon(out: Path) -> None:
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(canon_data(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


_NS = 'xmlns="http://www.w3.org/1999/xhtml"'


def _doc(body: str, ns: str = _NS) -> str:
    return f'<?xml version="1.0" encoding="utf-8"?>\n<html {ns}><head><title>t</title></head><body>{body}</body></html>'


# Synthetic XHTML only (no licensed text). Each case is kept small because every
# character offset of every block is emitted.
LOCATION_CASES: list[tuple[str, str]] = [
    ("nested-inline", _doc("<p>ab<span>c<b>de</b>f</span>g<i>h</i></p>")),
    ("repeated-siblings", _doc("<div><p>a</p><p>b<i>x</i><i>y</i>c</p><p>d</p></div>")),
    ("whitespace-tails", _doc("\n  <div>\n    <p>a</p>\n    <p><b>x</b> <i>y</i></p>\n  </div>\n")),
    ("astral", _doc("<p>\U0001d50a<em>a\U0001d50ab</em>c</p>")),
    ("nbsp-bom", _doc("<p>a b﻿c<span> </span></p>")),
    ("comment", _doc("<p>a<!-- note -->b<!--x--><b>c</b></p><p><!--lead-->d</p>")),
    ("namespaced", _doc(
        '<p epub:type="x">a<m:math xmlns:m="http://www.w3.org/1998/Math/MathML">'
        "<m:mi>x</m:mi><m:mi>y</m:mi></m:math>b</p>",
        _NS + ' xmlns:epub="http://www.idpf.org/2007/ops"')),
    ("no-namespace", _doc("<p>a<span>b</span></p>", "")),
    ("first-child-element", _doc("<p><b>x</b>y<b>z</b></p>")),
    ("same-tag-different-depths", _doc("<div><p>a</p><div><p>b</p></div><p>c</p></div>")),
    ("br", _doc("<p>ab<br/>cd<br/><br/>e</p>")),
    ("entity-ref", _doc("<p>x&#160;y&#x1D50A;z&amp;w</p>")),
    ("div-text-and-p", _doc("<div>lead<p>in<i>n</i></p>tail</div><p>z</p>")),
    ("list-and-table", _doc("<ul><li>a</li><li>b<span>c</span></li></ul>"
                            "<table><tr><td>d</td><td>e</td></tr></table>")),
]


def location_fixture_data() -> dict:
    from .dom import block_location, iter_blocks, parse_xhtml
    from .location import to_xpointer

    cases = []
    for name, xhtml in LOCATION_CASES:
        points = []
        for block in iter_blocks(parse_xhtml(xhtml.encode("utf-8"))):
            if not block.text:
                continue
            for off in range(len(block.text) + 1):
                loc = block_location(block, 0, "x.xhtml", off)
                points.append({"block_path": block.path, "char_offset": off,
                               "location": loc.to_json(), "xpointer": to_xpointer(loc)})
        cases.append({"name": name, "xhtml": xhtml, "points": points})
    return {"cases": cases}


def export_location_fixtures(out: Path) -> None:
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(location_fixture_data(), indent=1, ensure_ascii=False) + "\n",
                   encoding="utf-8")


# ---- synthetic EPUB for the plugin's content fingerprint (no licensed text) ----------------

_FP_CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/pkg/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

# Prefixed OPF namespace, nested OPF dir, '..' hrefs, URL-encoded (incl. UTF-8) hrefs, an
# entity in an href, an itemref missing from the manifest, a manifest item not in the spine.
_FP_OPF = """<?xml version="1.0" encoding="UTF-8"?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"
  version="3.0" unique-identifier="id">
  <opf:metadata><dc:title>Synthetic</dc:title><dc:identifier id="id">x</dc:identifier></opf:metadata>
  <opf:manifest>
    <opf:item id="c1" href="../Text/chapter%20one.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="c2" href="../Text/caf%C3%A9.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="c3" href="../Text/./a&amp;b.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="c4" href="local.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="unused" href="../Text/unused.xhtml" media-type="application/xhtml+xml"/>
  </opf:manifest>
  <opf:spine>
    <opf:itemref idref="c2"/>
    <opf:itemref idref="missing-item"/>
    <opf:itemref idref="c1"/>
    <opf:itemref idref="c4" linear="no"/>
    <opf:itemref idref="c3"/>
  </opf:spine>
</opf:package>
"""


def _fp_xhtml(body: str) -> str:
    return _doc(body)


_FP_FILES: list[tuple[str, str, int]] = [
    ("mimetype", "application/epub+zip", 0),
    ("META-INF/container.xml", _FP_CONTAINER, 8),
    ("OEBPS/pkg/content.opf", _FP_OPF, 8),
    ("OEBPS/Text/chapter one.xhtml", _fp_xhtml("<p>First été chapter.</p>" * 20), 8),
    ("OEBPS/Text/café.xhtml", _fp_xhtml("<p>Second <b>\U0001d50a</b> part.</p>"), 0),
    ("OEBPS/Text/a&b.xhtml", _fp_xhtml("<div><p>Third</p></div>"), 8),
    ("OEBPS/pkg/local.xhtml", _fp_xhtml("<p>Fourth, next to the OPF.</p>"), 8),
    ("OEBPS/Text/unused.xhtml", _fp_xhtml("<p>Not in the spine.</p>"), 8),
]


def export_fingerprint_fixture(out_dir: Path) -> None:
    """Write `synthetic.epub` and `expected.json` ({content_fingerprint, spine, skipped_idrefs})."""
    import zipfile

    from .epub import Epub, content_fingerprint

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    epub_path = out_dir / "synthetic.epub"
    tmp = out_dir / "synthetic.epub.tmp"
    with zipfile.ZipFile(tmp, "w") as z:
        for name, text, method in _FP_FILES:
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED if method == 0 else zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, text.encode("utf-8"))
    tmp.replace(epub_path)
    with Epub(epub_path) as e:
        data = {
            "content_fingerprint": content_fingerprint(e),
            "spine": [s.href for s in e.spine],
            "skipped_idrefs": ["missing-item"],
        }
    (out_dir / "expected.json").write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n",
                                           encoding="utf-8")
