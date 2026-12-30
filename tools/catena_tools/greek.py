"""Greek text normalization for lookups, and the ASCII shard names for the lemma index."""
from __future__ import annotations

import unicodedata

_NAMES = (
    "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho "
    "sigma tau upsilon phi chi psi omega"
).split()
_LETTERS = "αβγδεζηθικλμνξοπρστυφχψω"
_SHARDS = dict(zip(_LETTERS, _NAMES))


def _keep(ch: str) -> bool:
    return unicodedata.category(ch).startswith("M") or unicodedata.name(ch, "").startswith("GREEK")


def normalize(s: str) -> str:
    """NFC; only Greek letters and combining marks; ς -> σ; grave -> acute; lowercase."""
    s = "".join(ch for ch in unicodedata.normalize("NFC", s) if _keep(ch))
    s = s.lower().replace("ς", "σ")  # lower() first: it turns a final Σ into ς
    s = unicodedata.normalize("NFD", s).replace("\u0300", "\u0301")
    return unicodedata.normalize("NFC", s)


def bare(s: str) -> str:
    """`normalize` with every combining mark (accent, breathing, iota subscript) dropped."""
    nfd = unicodedata.normalize("NFD", normalize(s))
    return "".join(ch for ch in nfd if not unicodedata.category(ch).startswith("M"))


def shard(key: str) -> str:
    """ASCII name of the first base letter of `bare(key)`, else "other"."""
    b = bare(key)
    return _SHARDS.get(b[0], "other") if b else "other"
