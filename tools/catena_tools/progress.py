"""Progress messages for whoever is listening (the Obsidian plugin, or --progress)."""
from __future__ import annotations

from contextlib import contextmanager
from typing import Callable

Listener = Callable[[str, int, int], None]
_listener: Listener | None = None


@contextmanager
def listen(listener: Listener):
    global _listener
    before, _listener = _listener, listener
    try:
        yield
    finally:
        _listener = before


def report(step: str, done: int, total: int) -> None:
    if _listener is not None:
        _listener(step, done, total)
