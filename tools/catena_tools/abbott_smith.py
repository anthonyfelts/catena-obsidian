"""Import Abbott-Smith's Greek lexicon, in STEPBible's edition (TBESG), as entries for the lemmas of
the imported Greek New Testament. The files have the same format as BDAG's (see bdag.py)."""
from __future__ import annotations

import re
import shutil
from html import escape, unescape
from pathlib import Path

from .bdag import LexReport
from .canon import BOOKS
from .greek import normalize, shard
from .manifest import import_stamp, source_record, write_json_atomic

ATTRIBUTION = ("Abbott-Smith, Manual Greek Lexicon of the New Testament (1922), edited by STEPBible.org at "
               "Tyndale House Cambridge, CC BY 4.0, https://STEPBible.github.io/STEPBible-Data. "
               "Layout and references adapted by Catena.")

_CODES = dict(zip((
    "Gen Exo Lev Num Deu Jos Jdg Rut 1Sa 2Sa 1Ki 2Ki 1Ch 2Ch Ezr Neh Est Job Psa Pro Ecc Sng Isa Jer Lam "
    "Ezk Dan Hos Jol Amo Oba Jon Mic Nam Hab Zep Hag Zec Mal Mat Mrk Luk Jhn Act Rom 1Co 2Co Gal Eph Php "
    "Col 1Th 2Th 1Ti 2Ti Tit Phm Heb Jas 1Pe 2Pe 1Jn 2Jn 3Jn Jud Rev").split(), BOOKS, strict=True))
_CODES |= {"Jude": "Jude", "1Jo": "1 John", "Matt": "Matthew", "Mark": "Mark", "Luke": "Luke",
           "John": "John", "Acts": "Acts", "1Cor": "1 Corinthians", "1Tim": "1 Timothy", "1Pet": "1 Peter"}
# Abbott-Smith's I and II Kings are sometimes the Septuagint's, which are 1 and 2 Samuel: not linked
del _CODES["1Ki"], _CODES["2Ki"]
_ONE_CHAPTER = {"Obadiah", "Philemon", "2 John", "3 John", "Jude"}

_BREAK = r"<(?:br|lb)\s*/?>"
# "__2." and "__(a)" start a sense; entries from Middle Liddell have "<br>2." instead
_SENSE = re.compile(rf"(?:{_BREAK}\s*)*__\s*(\([^)\s]{{1,5}}\)|[0-9A-Za-zα-ω]{{1,4}}\.|[0-9α-ω](?=\s)|)"
                    rf"|{_BREAK}\s*(\d{{1,2}}\.)(?=\s)", re.I)
_TOKEN = re.compile(r"<ref='([^']*)'>(.*?)</ref>|<(/?)(\w+)[^>]*>|([^<]+|<)", re.S)
_NOTE = re.compile(r"<note>.*?</note>", re.S)
_ITEM = re.compile(r"(?:(\d+)[.:])?(\d+)(-\d+)?")
_LINE, _OPEN, _CLOSE = "\ue000", "\ue001", "\ue002"


def _links(ref: str, shown: str) -> str:
    """"Rom.4.4, 16; 5.2" as one link per verse; as plain text when any part of it is unclear."""
    end = re.search(r"[;:,.]*$", shown.strip())[0]
    code, _, rest = ref.strip().rstrip(".;:, ").partition(".")
    book = _CODES.get(code)
    out, chapter = [], "1" if book in _ONE_CHAPTER else None
    for part in re.split(r"([;,])", rest) if book else []:
        if part in (";", ","):
            out.append(f"{part} ")
            continue
        m = _ITEM.fullmatch(part.strip())
        if not m or not (m[1] or chapter):
            out = []
            break
        new = m[1] is not None and (not out or m[1] != chapter)
        chapter = m[1] or chapter
        label = (f"{book} " if not out else "") + (f"{chapter}:" if new or not out else "") + m[2] + (m[3] or "")
        out.append(f'<a class="catena-lex-ref" data-key="{book} {chapter}:{m[2]}">{label}</a>')
    if out:
        return "".join(out) + end
    return escape(re.sub(r"^(\d?[A-Za-z]+)\.\s?(?=\d)", r"\1 ", unescape(shown.strip())), quote=False)


def convert(text: str) -> str:
    """One entry in the few tags the Word panel shows."""
    text = _NOTE.sub("", text).strip()
    liddell = text.endswith("(ML)")
    text = re.sub(r"\s*\((?:AS|ML)\)$", "", text)
    # "(c)" had been expanded like the abbreviation "c." (cum, with)
    text = _SENSE.sub(lambda m: _LINE + (_OPEN + (m[1] or m[2]).replace("(with)", "(c)") + _CLOSE
                                         if m[1] or m[2] else ""), text)
    text = re.sub(rf"(?:{_BREAK}\s*)+(?=<re>)", _LINE, text, flags=re.I)
    if not liddell:  # elsewhere Abbott-Smith's breaks only separate the forms of a word
        text = re.sub(rf"\s*{_BREAK}\s*", " ", text, flags=re.I)
    out, stack = [], []
    for ref, shown, close, tag, plain in _TOKEN.findall(text):
        tag = tag.lower()
        if plain:
            out.append(escape(unescape(plain), quote=False))
        elif not tag:
            out.append(_links(ref, re.sub(r"<[^>]*>", "", shown)))
        elif tag in ("br", "lb"):
            out.append("<br>")
        elif tag in ("b", "i"):
            if not close:
                stack.append(tag)
                out.append(f"<{tag}>")
            elif tag in stack:
                while (t := stack.pop()) != tag:
                    out.append(f"</{t}>")
                out.append(f"</{tag}>")
    out += [f"</{t}>" for t in reversed(stack)]
    html = re.sub(r"\s+", " ", "".join(out)).strip()
    html = re.sub(rf"^(?:{_LINE}\s*)+", "", html)
    html = html.replace(_LINE, "<br>").replace(_OPEN, '<span class="catena-bdag-sense">').replace(_CLOSE, "</span>")
    # the entry begins with its headword in bold
    html = re.sub(r"^<b>([\u0370-\u03ff\u1f00-\u1fff][^<]*)</b>", r'<span class="catena-bdag-hw">\1</span>', html)
    html = re.sub(r"\s+(</(?:b|i|span)>)(?=[,.;:)])", r"\1", html)
    if liddell:
        html += ' <span class="catena-bdag-pp">(from Middle Liddell)</span>'
    return html


def _rows(source: Path) -> list[list[str]]:
    try:
        text = source.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        text = ""
    rows = [r for line in text.splitlines() if re.match(r"G\d+", line) and len(r := line.split("\t")) >= 8]
    if not text.startswith("TBESG") or not rows:
        raise ValueError("this is not STEPBible's TBESG lexicon file")
    return rows


def import_abbott_smith(vault: Path, project_root: Path, source: Path, no_original: bool = False) -> LexReport:
    from .bdag import tagnt_lemmas

    vault, source = Path(vault), Path(source)
    exact: dict[str, list[str]] = {}
    number: dict[str, list[str]] = {}
    for r in _rows(source):
        exact.setdefault(r[1].split(" ")[0], r)
        number.setdefault(r[0], r)
    lemmas = tagnt_lemmas(vault)
    if not lemmas:
        raise ValueError("import the Greek New Testament first")

    shards: dict[str, dict] = {}
    unmatched, matched, total, count = [], 0, 0, 0
    for k, (lemma, n, strongs) in lemmas.items():
        total += n
        entries: list[dict] = []
        for s in strongs:
            row = exact.get(s) or number.get(s) or number.get(s.rstrip("GHIJKLMNO"))
            if row and (html := convert(row[7])) and all(e["html"] != html for e in entries):
                entries.append({"headword": row[3], "html": html})
        if not entries:
            unmatched.append((lemma, n))
            continue
        entries.sort(key=lambda e: normalize(e["headword"]) != k)  # the word itself before its other forms
        shards.setdefault(shard(k), {})[k] = entries
        matched += n
        count += len(entries)
    unmatched.sort(key=lambda t: (-t[1], t[0]))

    base = vault / "_system" / "lexicons" / "abbott-smith"
    shutil.rmtree(base / "entries", ignore_errors=True)
    for name, data in shards.items():
        write_json_atomic(base / "entries" / f"{name}.json", data)
    write_json_atomic(base / "index.json", {"bare": {}, "tagnt": {}})  # entries are filed under the Greek text's own lemmas
    write_json_atomic(base / "manifest.json", {
        "sources": [source_record(source, project_root, no_original)],
        "attribution": ATTRIBUTION, "entries": count, **import_stamp(),
    })
    return LexReport(count, matched, total, unmatched)
