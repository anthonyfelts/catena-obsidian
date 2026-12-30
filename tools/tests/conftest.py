import os
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Tests marked `library` use the developer's own books and vault, and are skipped without them.
_saved = Path(__file__).resolve().parent.parent.parent / ".catena-vault"
REAL_VAULT = Path(os.environ.get("CATENA_VAULT")
                  or (_saved.read_text(encoding="utf-8").strip() if _saved.is_file() else "/nonexistent/vault"))
LIB = Path(os.environ.get("CATENA_LIBRARY") or REAL_VAULT.parent / "library")


@pytest.fixture(autouse=True)
def _no_real_vault(monkeypatch, tmp_path):
    """A test that forgets --vault must fail, never write to the developer's own vault."""
    monkeypatch.delenv("CATENA_VAULT", raising=False)
    monkeypatch.setattr("catena_tools.__main__.VAULT_FILE", tmp_path / "no-saved-vault")


def make_epub(tmp_path, spine, title="T", toc=None, opf_extra=""):
    """Build a synthetic EPUB; spine is [(name, body_html)] stored under OEBPS/."""
    tmp_path = Path(tmp_path)
    tmp_path.mkdir(parents=True, exist_ok=True)
    p = tmp_path / "book.epub"
    manifest = "".join(
        f'<item id="i{i}" href="{n}" media-type="application/xhtml+xml"/>'
        for i, (n, _) in enumerate(spine)
    )
    itemrefs = "".join(f'<itemref idref="i{i}"/>' for i in range(len(spine)))
    itemrefs += '<itemref idref="cover"/>'  # dangling ref, must be skipped
    ncx_item = ""
    if toc is not None:
        ncx_item = '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
    opf = (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>{title}</dc:title><dc:creator>Author</dc:creator>{opf_extra}</metadata>"
        f"<manifest>{manifest}{ncx_item}</manifest>"
        f'<spine toc="ncx">{itemrefs}</spine></package>'
    )
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0"?><container version="1.0" '
            'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
            '<rootfile full-path="OEBPS/content.opf" '
            'media-type="application/oebps-package+xml"/></rootfiles></container>',
        )
        z.writestr("OEBPS/content.opf", opf)
        for n, body in spine:
            z.writestr(
                f"OEBPS/{n}",
                f'<html xmlns="http://www.w3.org/1999/xhtml"><body>{body}</body></html>',
            )
        if toc is not None:
            pts = "".join(
                f'<navPoint id="n{i}" playOrder="{i}"><navLabel><text>{t}</text></navLabel>'
                f'<content src="{s}"/></navPoint>'
                for i, (t, s) in enumerate(toc, 1)
            )
            z.writestr(
                "OEBPS/toc.ncx",
                '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" '
                f'version="2005-1"><navMap>{pts}</navMap></ncx>',
            )
    return p
