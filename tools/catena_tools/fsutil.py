"""File helpers that also work where hard links don't exist (Pyodide, some drives)."""
from __future__ import annotations

import os
import shutil
from pathlib import Path


def link_or_copy(tmp: Path, dst: Path) -> None:
    """Give the finished file `tmp` the name `dst` too. Raises FileExistsError if `dst` exists;
    never overwrites it, and leaves nothing at `dst` if copying fails."""
    link = getattr(os, "link", None)
    if link is not None:
        try:
            link(tmp, dst)
            return
        except FileExistsError:
            raise
        except OSError:
            pass  # not supported here: copy instead
    with open(dst, "xb") as out:  # "x": fails if dst exists
        try:
            with open(tmp, "rb") as src:
                shutil.copyfileobj(src, out)
        except BaseException:
            out.close()
            os.unlink(dst)
            raise
    os.chmod(dst, os.stat(tmp).st_mode & 0o7777)
