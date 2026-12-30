"""Read-only EPUB access: spine, TOC, metadata, fingerprints, safe copy."""
from __future__ import annotations

import hashlib
import os
import posixpath
import shutil
import zipfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote

from lxml import etree

from .fsutil import link_or_copy

NS = {
    "c": "urn:oasis:names:tc:opendocument:xmlns:container",
    "o": "http://www.idpf.org/2007/opf",
    "dc": "http://purl.org/dc/elements/1.1/",
    "n": "http://www.daisy.org/z3986/2005/ncx/",
    "x": "http://www.w3.org/1999/xhtml",
    "ep": "http://www.idpf.org/2007/ops",
}


class CopyConflict(Exception):
    """Destination exists with different content."""


@dataclass(frozen=True)
class CopyResult:
    source_sha256: str
    copy_sha256: str


@dataclass(frozen=True)
class SpineItem:
    index: int
    href: str
    media_type: str


@dataclass(frozen=True)
class TocEntry:
    title: str
    href: str


def _text(el) -> str:
    return " ".join("".join(el.itertext()).split())


class ProtectedBook(ValueError):
    pass


class Epub:
    def __init__(self, path: Path):
        self.path = Path(path)
        try:
            self._zip = zipfile.ZipFile(self.path)
            container = etree.fromstring(self._zip.read("META-INF/container.xml"))
        except (zipfile.BadZipFile, KeyError, etree.XMLSyntaxError) as e:
            raise ValueError("this is not a readable EPUB file") from e
        self._opf_path = container.find(".//c:rootfile", NS).get("full-path")
        self._opf_dir = posixpath.dirname(self._opf_path)
        self._opf = etree.fromstring(self._zip.read(self._opf_path))
        self._manifest = {}
        for item in self._opf.iterfind(".//o:manifest/o:item", NS):
            self._manifest[item.get("id")] = item
        self.spine = self._build_spine()
        self._refuse_protected()

    def _refuse_protected(self) -> None:
        """Many books encrypt only their fonts, which is harmless; encrypted text can't be read."""
        try:
            root = etree.fromstring(self._zip.read("META-INF/encryption.xml"))
        except (KeyError, etree.XMLSyntaxError):
            return
        hidden = {posixpath.normpath(unquote(el.get("URI", "")))
                  for el in root.iter("{http://www.w3.org/2001/04/xmlenc#}CipherReference")}
        if hidden & {item.href for item in self.spine}:
            raise ProtectedBook("this book has copy protection, so it can't be read")

    def _resolve(self, href: str, base_dir: str | None = None) -> str:
        base = self._opf_dir if base_dir is None else base_dir
        return posixpath.normpath(posixpath.join(base, unquote(href)))

    def _build_spine(self) -> list[SpineItem]:
        out = []
        for ref in self._opf.iterfind(".//o:spine/o:itemref", NS):
            item = self._manifest.get(ref.get("idref"))
            if item is None:
                continue
            out.append(SpineItem(len(out), self._resolve(item.get("href")),
                                 item.get("media-type", "")))
        return out

    def read(self, href: str) -> bytes:
        return self._zip.read(href)

    def _dc(self, tag: str) -> str | None:
        el = self._opf.find(f".//dc:{tag}", NS)
        if el is None:
            return None
        return _text(el) or None

    @property
    def title(self) -> str:
        return self._dc("title") or ""

    @property
    def creator(self) -> str | None:
        return self._dc("creator")

    def toc(self) -> list[TocEntry]:
        for item in self._manifest.values():
            if item.get("media-type") == "application/x-dtbncx+xml":
                return self._toc_ncx(self._resolve(item.get("href")))
        for item in self._manifest.values():
            if "nav" in (item.get("properties") or "").split():
                return self._toc_nav(self._resolve(item.get("href")))
        return []

    def _toc_ncx(self, path: str) -> list[TocEntry]:
        root = etree.fromstring(self._zip.read(path))
        base = posixpath.dirname(path)
        out = []
        for pt in root.iter(f"{{{NS['n']}}}navPoint"):
            label = pt.find("n:navLabel/n:text", NS)
            content = pt.find("n:content", NS)
            if label is None or content is None:
                continue
            src = content.get("src").split("#")[0]
            out.append(TocEntry(_text(label), self._resolve(src, base)))
        return out

    def _toc_nav(self, path: str) -> list[TocEntry]:
        root = etree.fromstring(self._zip.read(path))
        base = posixpath.dirname(path)
        out = []
        for nav in root.iter(f"{{{NS['x']}}}nav"):
            if nav.get(f"{{{NS['ep']}}}type") != "toc":
                continue
            for a in nav.iter(f"{{{NS['x']}}}a"):
                src = (a.get("href") or "").split("#")[0]
                out.append(TocEntry(_text(a), self._resolve(src, base)))
        return out

    def close(self) -> None:
        self._zip.close()

    def __enter__(self) -> "Epub":
        return self

    def __exit__(self, *exc) -> None:
        self.close()


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def content_fingerprint(epub: Epub) -> str:
    """sha256 over spine items (href, bytes) in order; excludes the OPF."""
    h = hashlib.sha256()
    for s in epub.spine:
        h.update(s.href.encode() + b"\0" + epub.read(s.href) + b"\0")
    return h.hexdigest()


def _fingerprint_of(path: Path) -> str | None:
    try:
        with Epub(path) as e:
            return content_fingerprint(e)
    except Exception:  # unreadable archive: cannot prove the content is the same
        return None


def copy_readonly(src: Path, dst: Path) -> CopyResult:
    """Copy `src` to `dst` (read-only) unless `dst` exists. An existing copy is never
    overwritten: it is kept when its spine content matches `src` (e.g. Calibre only touched
    metadata), otherwise CopyConflict is raised."""
    src, dst = Path(src), Path(dst)
    digest = file_sha256(src)
    if not dst.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(f".{dst.name}.{os.getpid()}.tmp")
        try:
            shutil.copyfile(src, tmp)
            os.chmod(tmp, 0o444)
            link_or_copy(tmp, dst)  # atomic, and never replaces a file that appeared meanwhile
            return CopyResult(digest, digest)
        except FileExistsError:
            pass
        finally:
            tmp.unlink(missing_ok=True)
    existing = file_sha256(dst)
    if existing == digest:
        return CopyResult(digest, existing)
    fp = _fingerprint_of(src)
    if fp is not None and fp == _fingerprint_of(dst):
        return CopyResult(digest, existing)
    raise CopyConflict(
        f"{dst} already exists and its content differs from {src} (not just metadata). "
        "The vault copy is never overwritten; if this is a new edition, delete that copy "
        "and re-run the import.")
