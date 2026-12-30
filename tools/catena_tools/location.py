"""Locations matching KOReader/CREngine XPointer conventions."""
from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Location:
    spine: int
    href: str
    path: str  # below <body>, e.g. /div/p[23]/span[2]
    text_index: int  # 1-based among the element's direct text nodes
    offset: int  # Unicode code points

    def to_json(self) -> dict:
        return {"spine": self.spine, "href": self.href, "path": self.path,
                "text": self.text_index, "offset": self.offset}

    @classmethod
    def from_json(cls, d: dict) -> "Location":
        return cls(d["spine"], d["href"], d["path"], d["text"], d["offset"])


_XP = re.compile(
    r"^/body/DocFragment\[(\d+)\]/body((?:/[^/\[\]()]+(?:\[\d+\])?)*)"
    r"/text\(\)(?:\[(\d+)\])?\.(\d+)$"
)


def to_xpointer(loc: Location) -> str:
    ti = "" if loc.text_index == 1 else f"[{loc.text_index}]"
    return f"/body/DocFragment[{loc.spine + 1}]/body{loc.path}/text(){ti}.{loc.offset}"


def from_xpointer(xp: str, spine_hrefs: list[str]) -> Location:
    m = _XP.match(xp)
    if not m:
        raise ValueError(f"unsupported xpointer: {xp!r}")
    spine = int(m.group(1)) - 1
    if not 0 <= spine < len(spine_hrefs):
        raise ValueError(f"DocFragment out of range in {xp!r}")
    return Location(spine, spine_hrefs[spine], m.group(2), int(m.group(3) or 1), int(m.group(4)))
