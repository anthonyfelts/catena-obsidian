"""Build a clean EPUB of the Berean Standard Bible from the publisher's USFM files.

The BSB text is dedicated to the public domain. The publisher's own EPUB is awkward to read
(verse numbers touch the text, Genesis 1 comes last), so Catena builds this one. The same
source always gives the same bytes. An unknown USFM marker is an error, never dropped text.
"""
from __future__ import annotations

import hashlib
import re
import uuid
import zipfile
from dataclasses import dataclass, field
from html import escape
from pathlib import Path

from .canon import BOOKS, note_name, resolve_book

SOURCE_URL = "https://bereanbible.com/bsb_usfm.zip"

_IGNORED = {"id", "toc1", "toc2", "toc3", "mt1"}
_PARAGRAPHS = {"p": "p", "lf": "p", "q1": "q1", "q2": "q2", "qr": "qr", "pc": "pc",
               "li1": "li1", "li2": "li2"}
_LINE = re.compile(r"\\([a-z]+\d*)(?:[ \t]+|$)(.*)", re.S)
_TOKEN = re.compile(r"\\\+?([a-z]+\d*)(\*| |(?=\\)|$)")
_REF_TARGET = re.compile(r"([1-3A-Z][A-Z]{2}) (\d+)(?::(\d+))?")
# Inside every page: Obsidian blocks stylesheets a book loads from its own files.
_CSS = """body { line-height: 1.5; margin: 0 1em; }
h1 { font-size: 1.5em; } h2 { font-size: 1.1em; margin: 1.4em 0 .3em; }
h3 { font-size: 1em; font-style: italic; font-weight: normal; margin: 1em 0 .2em; }
p { margin: 0 0 .6em; } .gap { margin-top: .8em; }
.q1, .q2, .qr { margin-bottom: 0; } .q1 { padding-left: 2em; text-indent: -1em; }
.q2 { padding-left: 3em; text-indent: -1em; } .qr { text-align: right; font-style: italic; }
.li1 { margin-bottom: .2em; padding-left: 1em; } .li2 { margin-bottom: .2em; padding-left: 2em; }
.pc, .division { text-align: center; } .parallel { font-size: .85em; }
.psalm-title, .acrostic { font-style: italic; }
sup { font-size: .7em; line-height: 0; } sup.v { font-weight: bold; }
aside { font-size: .85em; } aside p { margin-bottom: .3em; }
"""


@dataclass
class _Chapter:
    number: int
    blocks: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


@dataclass
class _Book:
    code: str
    name: str
    lines: list[tuple[str, str]]


def _clean(text: str) -> str:
    """Remove slips in the USFM that the publisher's plain-text edition doesn't have: a doubled
    closing quote ending a chapter-long speech, "..." placeholders, and missing spaces."""
    text = text.replace("evenif", "even if")
    text = re.sub(r"’’(?=(?:\\wj\*)?\s*$)", "", text)
    text = re.sub(r"\s*(?:\\add )?\. \. \.(?:\\add\*)?", "", text)
    text = re.sub(r"\\f\*(?=(?:\\(?:add|wj) )?[\w“‘])", r"\\f* ", text)
    text = re.sub(r"([,:])(?=(?:\\(?:add|wj) )?[A-Za-z“‘])", r"\1 ", text)
    return re.sub(r"(?<=\w)\\add (?=\w)", r" \\add ", text)


def _dashes(text: str) -> str:
    """The USFM pads em dashes with spaces that the printed text doesn't have."""
    return re.sub(r"[ \t]*—[ \t]*", "—", text)


def _read_book(name: str, text: str) -> _Book:
    lines: list[tuple[str, str]] = []
    for raw in text.replace("\r\n", "\n").split("\n"):
        if not raw.strip():
            continue
        m = _LINE.fullmatch(raw.strip())
        if m:
            lines.append((m[1], _clean(m[2])))
        elif lines and not raw.startswith("\\"):
            lines[-1] = (lines[-1][0], f"{lines[-1][1]} {raw.strip()}")
        else:
            raise ValueError(f"{name}: cannot read line {raw[:60]!r}")
    code = next((c.split()[0] for t, c in lines if t == "id"), "")
    book = resolve_book(next((c.strip() for t, c in lines if t == "h"), ""))
    if not code or book is None:
        raise ValueError(f"{name}: no known book name")
    return _Book(code, book, lines)


def _vid(book: str, chapter: int, verse: int) -> str:
    return f"v{BOOKS.index(book) + 1:02d}{chapter:03d}{verse:03d}"


def _file(code: str, chapter: int) -> str:
    return f"{code}-{chapter:03d}.xhtml"


class _Inline:
    """Turns the inline markup of one chapter's paragraphs into XHTML."""

    def __init__(self, book: _Book, chapter: _Chapter, names: dict[str, str], ids: set[str]):
        self.book, self.chapter, self.names, self.ids = book, chapter, names, ids

    def _bad(self, tag: str):
        return ValueError(f"{self.book.code} {self.chapter.number}: unexpected marker \\{tag}")

    def verse(self, n: int) -> str:
        return f'<sup class="v" id="{_vid(self.book.name, self.chapter.number, n)}">{n}</sup>\u00a0'

    def ref(self, body: str) -> str:
        label, _, target = body.partition("|")
        m = _REF_TARGET.match(target.strip())
        name = self.names.get(m[1]) if m else None
        if name is None:
            return escape(label)
        href = _file(m[1], int(m[2]))
        if m[3] and _vid(name, int(m[2]), int(m[3])) in self.ids:
            href += f"#{_vid(name, int(m[2]), int(m[3]))}"
        return f'<a href="{href}">{escape(label)}</a>'

    def _until(self, text: str, pos: int, tag: str) -> tuple[str, int]:
        end = text.find(f"\\{tag}*", pos)
        if end < 0:
            raise ValueError(f"{self.book.code} {self.chapter.number}: \\{tag} is never closed")
        return text[pos:end], end + len(tag) + 2

    def note(self, body: str) -> str:
        n = len(self.chapter.notes) + 1
        where, out, pos, italic = "", [], 0, False
        body = re.sub(r"^\s*\+\s*", "", body)
        while pos < len(body):
            m = _TOKEN.search(body, pos)
            chunk = body[pos:m.start() if m else len(body)]
            if chunk:
                out.append(f"<i>{escape(chunk)}</i>" if italic else escape(chunk))
            if not m:
                break
            tag, pos = m[1], m.end()
            if tag == "fr":
                where, pos = (r := re.compile(r"\s*([\d:–-]+)\s*").match(body, pos))[1], r.end()
            elif tag in ("ft", "fqa"):
                italic = tag == "fqa"
            elif tag == "fv":
                num, pos = self._until(body, pos, "fv")
                out.append(f"<sup>{escape(num.strip())}</sup>\u00a0")
            elif tag == "ref":
                label, pos = self._until(body, pos, "ref")
                out.append(self.ref(label))
            elif tag not in ("add", "wj"):
                raise self._bad(tag)
        text = re.sub(r"<i>(\s*)(.*?)(\s*)</i>", r"\1<i>\2</i>\3", _dashes("".join(out))).strip()
        self.chapter.notes.append(
            f'<aside epub:type="footnote" id="fn{n}"><p><a href="#r{n}">{escape(where)}</a> {text}</p></aside>')
        return f'<a class="note" id="r{n}" epub:type="noteref" href="#fn{n}"><sup>{_letters(n)}</sup></a>'

    def render(self, text: str) -> str:
        out, pos = [], 0
        while pos < len(text):
            m = _TOKEN.search(text, pos)
            out.append(escape(text[pos:m.start() if m else len(text)]))
            if not m:
                break
            tag, pos = m[1], m.end()
            if tag == "v":
                num = re.compile(r"(\d+)\s*").match(text, pos)
                if not num:
                    raise self._bad(tag)
                out.append(self.verse(int(num[1])))
                pos = num.end()
            elif tag == "f":
                body, pos = self._until(text, pos, "f")
                out.append(self.note(body))
            elif tag == "ref":
                body, pos = self._until(text, pos, "ref")
                out.append(self.ref(body))
            elif tag not in ("add", "wj"):
                raise self._bad(tag)
        return _dashes("".join(out)).strip()


def _letters(n: int) -> str:
    s = ""
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(97 + r) + s
    return s


def _verse_ids(book: _Book) -> set[str]:
    out, ch = set(), 0
    for tag, body in book.lines:
        if tag == "c":
            ch = int(body)
        out |= {_vid(book.name, ch, int(n)) for n in re.findall(r"\\v (\d+)", body)}
    return out


def _chapters(book: _Book, names: dict[str, str], ids: set[str]) -> list[_Chapter]:
    out: list[_Chapter] = []
    gap, after_ms, held = False, False, ""  # held: verse number waiting for the text after a psalm title
    for tag, body in book.lines:
        if tag in _IGNORED or tag == "h":
            continue
        if tag == "c":
            out.append(_Chapter(int(body)))
            gap = after_ms = False
            continue
        if not out:
            raise ValueError(f"{book.code}: text before the first chapter")
        if tag == "b":
            gap = True
            continue
        ch = out[-1]
        ink = _Inline(book, ch, names, ids)
        if tag in ("s1", "s2"):
            html = f'<h2 class="section">{ink.render(body)}</h2>' if tag == "s1" else f"<h3>{ink.render(body)}</h3>"
        elif tag == "r":
            html = f'<p class="parallel">{ink.render(body)}</p>'
        elif tag == "ms" or (tag == "d" and after_ms):
            html = f'<p class="division">{ink.render(body)}</p>'
        elif tag == "qa":
            html = f'<p class="acrostic">{ink.render(body)}</p>'
        elif tag == "d" and (book.name == "Psalms" or "\\v " not in body):
            m = re.match(r"\\v (\d+)\s+", body)
            if m:  # the title is numbered with verse 1, but verse 1's text comes after it
                held, body = ink.verse(int(m[1])), body[m.end():]
            html = f'<p class="psalm-title">{ink.render(body)}</p>'
        elif tag in _PARAGRAPHS or tag == "d":
            cls = _PARAGRAPHS.get(tag, "p") + (" gap" if gap else "")
            html = f'<p class="{cls}">{held}{ink.render(body)}</p>'
            held = ""
        else:
            raise ValueError(f"{book.code} {ch.number}: unexpected marker \\{tag}")
        ch.blocks.append(html)
        gap, after_ms = False, tag == "ms"
    return out


def _page(title: str, body: str) -> str:
    return ('<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
            '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" '
            f'lang="en" xml:lang="en"><head><title>{escape(title)}</title>'
            f'<style>{_CSS}</style></head>\n'
            f"<body>\n{body}\n</body></html>\n")


def build_bsb(usfm_zip: Path, out: Path) -> dict[str, int]:
    """Write the EPUB; returns counts of books, chapters and verses."""
    usfm_zip, out = Path(usfm_zip), Path(out)
    with zipfile.ZipFile(usfm_zip) as z:
        infos = [i for i in z.infolist() if i.filename.lower().endswith((".usfm", ".sfm"))]
        books = [_read_book(i.filename, z.read(i).decode("utf-8-sig")) for i in infos]
        if not books:
            raise ValueError(f"no USFM files in {usfm_zip}")
        date = "{:04d}-{:02d}-{:02d}".format(*max(i.date_time for i in infos)[:3])
    books.sort(key=lambda b: BOOKS.index(b.name))
    names = {b.code: b.name for b in books}
    ids = set().union(*(_verse_ids(b) for b in books))

    files: list[tuple[str, str]] = [("title.xhtml", _page("Berean Standard Bible", (
        "<h1>Berean Standard Bible</h1>\n"
        "<p>The text of the Berean Standard Bible has been dedicated to the public domain by its "
        'publisher (<a href="https://berean.bible">berean.bible</a>).</p>\n'
        f"<p>Catena made this EPUB from the publisher's files dated {date}. "
        "It is not endorsed by the publisher.</p>")))]
    points, play = [], 0
    nav = []
    for b in books:
        chapters = _chapters(b, names, ids)
        inner, links = [], []
        for ch in chapters:
            title, name = note_name(b.name, ch.number), _file(b.code, ch.number)
            files.append((name, _page(title, f"<h1>{title}</h1>\n" + "\n".join(ch.blocks + ch.notes))))
            inner.append((title, name))
        play += 1
        sub = []
        first = play
        for title, name in inner:
            play += 1
            sub.append(f'<navPoint id="n{play}" playOrder="{play}"><navLabel><text>{title}</text></navLabel>'
                       f'<content src="{name}"/></navPoint>')
            links.append(f'<li><a href="{name}">{title}</a></li>')
        points.append(f'<navPoint id="n{first}" playOrder="{first}"><navLabel><text>{b.name}</text></navLabel>'
                      f'<content src="{inner[0][1]}"/>{"".join(sub)}</navPoint>')
        nav.append(f'<li><a href="{inner[0][1]}">{b.name}</a><ol>{"".join(links)}</ol></li>')

    uid = f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, SOURCE_URL + hashlib.sha256(usfm_zip.read_bytes()).hexdigest())}"
    items = "".join(f'<item id="f{i}" href="{n}" media-type="application/xhtml+xml"/>'
                    for i, (n, _) in enumerate(files))
    refs = "".join(f'<itemref idref="f{i}"/>' for i in range(len(files)))
    opf = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           f'<dc:identifier id="id">{uid}</dc:identifier><dc:title>Berean Standard Bible</dc:title>'
           f"<dc:language>en</dc:language><dc:source>{SOURCE_URL}</dc:source><dc:date>{date}</dc:date>"
           "<dc:rights>Public domain</dc:rights>"
           f'<meta property="dcterms:modified">{date}T00:00:00Z</meta></metadata><manifest>'
           '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
           '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
           f'{items}</manifest>'
           f'<spine toc="ncx">{refs}</spine></package>')
    ncx = ('<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" '
           f'version="2005-1"><head><meta name="dtb:uid" content="{uid}"/></head>'
           f'<docTitle><text>Berean Standard Bible</text></docTitle><navMap>{"".join(points)}</navMap></ncx>')
    members = [("mimetype", "application/epub+zip"),
               ("META-INF/container.xml",
                '<?xml version="1.0"?><container version="1.0" '
                'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile '
                'full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
                "</rootfiles></container>"),
               ("OEBPS/content.opf", opf), ("OEBPS/toc.ncx", ncx),
               ("OEBPS/nav.xhtml", _page("Contents", f'<nav epub:type="toc"><ol>{"".join(nav)}</ol></nav>'))]
    members += [(f"OEBPS/{n}", t) for n, t in files]
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w") as z:
        for n, t in members:
            info = zipfile.ZipInfo(n, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED if n == "mimetype" else zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, t)
    return {"books": len(books), "chapters": len(files) - 1, "verses": len(ids)}
