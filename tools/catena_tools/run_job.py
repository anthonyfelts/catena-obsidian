"""Run one plugin job as a program of its own: *Import method: Python on this computer*.

The job folder holds `vault/`, `input/` and `commands.json`. Progress and the result go to standard
output, one JSON object per line. The plugin keeps standard input open: when it closes, Obsidian has
stopped the job or quit, so the job folder (copies of the user's books) is deleted and the program ends.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import threading
import time
from pathlib import Path

from . import job

_PROGRESS_S = 0.05
MARKER = "commands.json"


def _stop_with_obsidian(root: Path) -> None:
    while os.read(0, 4096):
        pass
    os.chdir(root.anchor)  # Windows can't delete the current folder
    shutil.rmtree(root, ignore_errors=True)
    os._exit(1)


def main(root: Path) -> None:
    root = Path(root).resolve()
    commands = json.loads((root / MARKER).read_text("utf-8"))  # also proves this is a job folder
    threading.Thread(target=_stop_with_obsidian, args=(root,), daemon=True).start()
    out, last = sys.stdout, 0.0  # job.run redirects sys.stdout while a command runs

    def send(message: dict) -> None:
        print(json.dumps(message), file=out, flush=True)

    def report(step: str, done: int, total: int) -> None:
        nonlocal last
        now = time.monotonic()
        if done < total and now - last < _PROGRESS_S:
            return
        last = now
        send({"type": "progress", "step": step, "done": done, "total": total})

    send({"type": "done", "result": job.run(root, commands, report)})
