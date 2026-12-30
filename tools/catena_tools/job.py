"""Run importer commands in a job folder and report what changed.

The Obsidian plugin puts copies of the vault files a job needs in `<root>/vault`, runs the job, and
writes the changed files to the real vault itself. The importer never touches the real vault.
"""
from __future__ import annotations

import contextlib
import hashlib
import io
import os
import traceback
from pathlib import Path
from typing import Callable

from . import progress
from .__main__ import main


def _snapshot(vault: Path) -> dict[str, str]:
    return {p.relative_to(vault).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(vault.rglob("*")) if p.is_file()}


def _step(argv: list[str]) -> dict:
    buf = io.StringIO()
    crash = None
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        try:
            code = main(argv) or 0
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else 1
            crash = None if isinstance(e.code, int) else str(e.code)
        except Exception as e:
            code, crash = 1, f"{type(e).__name__}: {e}"
            traceback.print_exc()
    out = buf.getvalue()
    step = {"argv": argv, "code": code, "output": out}
    if code:
        errors = [ln[7:] for ln in out.splitlines() if ln.startswith("error: ")]
        step["error"] = crash or (errors[-1] if errors else f"the importer stopped with code {code}")
    return step


def run(root: Path, commands: list[dict], report: Callable[[str, int, int], None] | None = None) -> dict:
    """`commands`: [{"argv": [...], "optional": bool}]; file arguments are relative to `root`.
    A failing step ends the job unless it is optional."""
    root = Path(root).resolve()
    vault = root / "vault"
    before = _snapshot(vault)
    steps, error = [], None
    cwd = os.getcwd()
    os.chdir(root)
    try:
        with progress.listen(report or (lambda *_: None)):
            for c in commands:
                steps.append(_step([*c["argv"], "--vault", str(vault)]))
                if steps[-1]["code"] and not c.get("optional"):
                    error = steps[-1]["error"]
                    break
    finally:
        os.chdir(cwd)
    after = _snapshot(vault)
    result = {"ok": error is None, "steps": steps,
              "written": [p for p, h in after.items() if before.get(p) != h],
              "deleted": [p for p in before if p not in after]}
    if error is not None:
        result["error"] = error
    return result
