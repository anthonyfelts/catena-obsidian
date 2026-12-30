"""Study pages: one Markdown note per Bible chapter, regenerated without touching owner text.

Only two things are ever rewritten in an existing page: the text strictly between the
start and end markers, and the value of the top-level `text:` frontmatter key.
"""
from __future__ import annotations

import re
from pathlib import Path

from .bible import Chapter
from .canon import book_folder, note_name
from .regions import END, START, Status, WriteResult, write_region

__all__ = ["END", "START", "Status", "WriteResult", "new_page", "render_region", "write_study_page"]


def render_region(chapter: Chapter) -> str:
    out: list[str] = []
    last = None
    for v in chapter.verses:
        if v.heading is not None and v.heading != last:
            out.append(f"### {v.heading}\n\n")
            last = v.heading
        out.append(f"**{v.number}** {v.text} ^v{v.number}\n\n")
    return "".join(out)


def _between(chapter: Chapter) -> str:
    """The exact text between the markers, with LF endings."""
    return "\n" + render_region(chapter)


def new_page(chapter: Chapter, label: str) -> str:
    return (
        f"---\ntype: study-page\nbook: {chapter.book}\nchapter: {chapter.chapter}\ntext: {label}\n---\n"
        f"# {note_name(chapter.book, chapter.chapter)}\n\n"
        f"{START}{_between(chapter)}{END}\n\n## Notes\n\n"
    )


_TEXT_LINE = re.compile(
    r"^(text:[ \t]+)([^\s>|\"'#][^\r\n]*?)([ \t]+#[^\r\n]*|[ \t]*)(?=\r?$)", re.M)


def _set_text(fm: str, label: str) -> str:
    """Replace the plain single-line scalar after `text:`; otherwise leave `fm` as is."""
    m = _TEXT_LINE.search(fm)
    if not m:
        return fm
    nxt = re.match(r"\r?\n([ \t]+\S)", fm[m.end():])
    if nxt:  # indented continuation line: not a single-line scalar
        return fm
    return fm[:m.start(2)] + label + fm[m.end(2):]


def write_study_page(vault: Path, chapter: Chapter, label: str) -> WriteResult:
    path = vault / "Bible" / book_folder(chapter.book) / f"{note_name(chapter.book, chapter.chapter)}.md"
    return write_region(path, _between(chapter), lambda: new_page(chapter, label),
                        lambda fm: _set_text(fm, label))
