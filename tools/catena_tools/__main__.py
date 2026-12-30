import argparse
import os
import sys
from pathlib import Path

VAULT_FILE = Path(__file__).resolve().parent.parent.parent / ".catena-vault"


def _roots(args) -> tuple[Path, Path]:
    """(vault, project folder). The vault is --vault, else $CATENA_VAULT, else the path saved in
    .catena-vault. The project folder is the one holding the vault and, beside it, library/."""
    raw = args.vault or os.environ.get("CATENA_VAULT")
    if not raw and VAULT_FILE.is_file():
        raw = VAULT_FILE.read_text(encoding="utf-8").strip()
    if not raw:
        raise SystemExit("error: which vault? Pass --vault <path>, set CATENA_VAULT, or run "
                         "tools/setup.sh once to save it.")
    vault = Path(os.path.abspath(Path(raw).expanduser()))
    if not vault.is_dir():
        raise SystemExit(f"error: vault folder not found: {vault}")
    return vault, vault.parent


def _import_bible(args) -> int:
    from .epub import CopyConflict
    from .import_bible import import_bible
    from .profile import BIBLE_PROFILES

    vault, root = _roots(args)
    try:
        profile = (_detect_bible(Path(args.epub)) if args.profile == "auto"
                   else BIBLE_PROFILES[args.profile])
        rep = import_bible(vault, root, Path(args.epub), profile, args.default,
                           no_original=args.no_original, allow_skipped=args.allow_skipped)
    except (CopyConflict, ValueError) as e:  # ValueError covers corrupt JSON
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"created: {rep.created}")
    print(f"updated: {rep.updated}")
    print(f"unchanged: {rep.unchanged}")
    print(f"skipped: {len(rep.skipped)}")
    for p in rep.skipped:
        print(f"  skipped: {p}")
    return 1 if rep.skipped else 0


def _detect_bible(path: Path):
    from .bible import parse_bible
    from .epub import Epub
    from .import_bible import check_complete, check_edition
    from .profile import detect_bible_profile

    with Epub(path) as epub:
        profile = detect_bible_profile(epub)
        if profile is None:
            raise ValueError("this is not a Bible layout Catena knows")
        chapters = parse_bible(epub, profile)
        check_complete(chapters, profile.label)
        check_edition(chapters, profile)
    print(f"layout: {profile.label}")
    return profile


def _set_default(args) -> int:
    from .import_bible import set_default
    from .profile import BIBLE_PROFILES

    vault, root = _roots(args)
    try:
        rep = set_default(vault, root, args.translation)
    except (OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    label = BIBLE_PROFILES[args.translation].label
    print(f"default Bible: {label}")
    print(f"study pages changed: {rep.updated + rep.created}")
    for p in rep.skipped:
        print(f"  left alone (its markers are missing or damaged): {p}")
    if rep.missing:
        print(f"no text in {label}: " + ", ".join(rep.missing))
    if (vault / "_system" / "greek").is_dir():
        print("next: run import-greek-nt again, so the Greek follows this Bible's verse numbers")
    return 0


def _import_book(args) -> int:
    from .epub import CopyConflict
    from .import_book import import_book

    vault, root = _roots(args)
    try:
        rep = import_book(vault, root, Path(args.epub), args.id, args.title,
                          bible_book=args.bible_book, no_original=args.no_original,
                          kind=args.kind)
    except (CopyConflict, ValueError) as e:  # ValueError covers corrupt JSON, missing verse map
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"refs: {rep.refs}")
    for conf, n in rep.by_confidence.items():
        print(f"  {conf}: {n}")
    print(f"skipped invalid: {rep.skipped_invalid}")
    print(f"skipped index items: {rep.skipped_index}")
    print(f"verse sections: {rep.sections} (style: {rep.section_style})")
    for s in rep.skipped_sections:
        print(f"  skipped section {s['label']} in {s['href']}: {s['why']}")
    if rep.chapters_without_sections:
        print("  chapters without sections: " + ", ".join(rep.chapters_without_sections))
    return 0


def _default_bible(vault: Path) -> str:
    from .manifest import read_json

    return read_json(vault / "_system" / "settings.json", {}).get("default_translation") or "nasb2020"


def _import_greek_nt(args) -> int:
    from .import_greek_nt import import_greek_nt

    vault, root = _roots(args)
    try:
        rep = import_greek_nt(vault, root, [Path(f) for f in args.files],
                              args.translation or _default_bible(vault),
                              no_original=args.no_original)
    except (OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"words: {rep.words}")
    print(f"verses: {rep.verses}")
    print(f"lemmas: {rep.lemmas}")
    print("kjv chapters: " + ", ".join(f"{b} {c}" for b, c in rep.kjv_chapters))
    print(f"not in NA28: {len(rep.empty)}")
    for k in rep.empty:
        print(f"  {k}")
    return 0


def _import_lexicon(args) -> int:
    from .abbott_smith import import_abbott_smith
    from .bdag import import_lexicon

    vault, root = _roots(args)
    if not (vault / "_system" / "greek" / "tagnt" / "lemmas").is_dir():
        print("warning: run import-greek-nt first for lemma matching")
    try:
        run = import_abbott_smith if args.lexicon == "abbott-smith" else import_lexicon
        rep = run(vault, root, Path(args.file), no_original=args.no_original)
    except (OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    pct = 100 * rep.matched_occ / rep.total_occ if rep.total_occ else 0.0
    print(f"entries: {rep.entries}")
    print(f"skipped (no headword): {rep.skipped}")
    print(f"matched: {rep.matched_occ}/{rep.total_occ} ({pct:.1f}%)")
    print("top unmatched:")
    for lemma, n in rep.unmatched[:30]:
        print(f"  {lemma}\t{n}")
    return 0


def _import_tyndale(args) -> int:
    from .tyndale import import_tyndale

    vault, root = _roots(args)
    try:
        rep = import_tyndale(vault, root, Path(args.zip), args.no_original)
    except (OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"articles: {rep.articles}")
    print(f"links: {rep.links}")
    print(f"cites: {rep.cites}")
    print(f"invalid: {rep.invalid}")
    return 0


def _import_dictionary(args) -> int:
    from .import_dictionary import import_dictionary

    vault, root = _roots(args)
    try:
        rep = import_dictionary(vault, root, Path(args.pdf), args.id, args.title, no_original=args.no_original)
    except (OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    pct = 100 * rep.matched / rep.indexed if rep.indexed else 0.0
    print(f"articles: {rep.matched}/{rep.indexed} ({pct:.1f}%)")
    print(f"stubs: {len(rep.stubs)}")
    for t in rep.stubs[:50]:
        print(f"  {t}")
    print(f"orphans: {rep.orphans}")
    print(f"redirects: {rep.redirects}")
    print(f"unresolved redirects: {len(rep.unresolved)}")
    for t in rep.unresolved[:20]:
        print(f"  {t}")
    print(f"cites: {rep.cites}")
    print(f"skipped invalid: {rep.invalid}")
    if pct < 97:
        print("warning: under 97% of indexed articles matched")
    return 0


def _build_bsb(args) -> int:
    from .build_bsb import build_bsb

    try:
        counts = build_bsb(Path(args.usfm), Path(args.out))
    except (OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    for k, v in counts.items():
        print(f"{k}: {v}")
    return 0


def _verify(args) -> int:
    from .verify import Counts, verify

    vault, root = _roots(args)
    counts = Counts()
    try:
        bad = verify(vault, root, counts)
    except (ValueError, KeyError) as e:  # corrupt manifest
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"checked {counts.sources} sources, {counts.copies} copies, {counts.regions} regions")
    fail = [m for m in bad if m.kind != "source-metadata"]
    for m in bad:
        line = f"{m.kind}\t{m.path}\texpected {m.expected}\tactual {m.actual or 'none'}"
        print(line if m.kind != "source-metadata" else f"note\t{line}")
    if fail:
        return 1
    print("All sources verified")
    return 0


def _export_canon(args) -> int:
    from .export import export_canon

    export_canon(Path(args.out))
    return 0


def _export_koreader(args) -> int:
    from .koreader_export import export_koreader

    vault, root = _roots(args)
    try:
        counts = export_koreader(vault, Path(args.out), args.translation)
    except (OSError, ValueError, KeyError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    for k, v in counts.items():
        print(f"{k}: {v}")
    return 0


def _export_location_fixtures(args) -> int:
    from .export import export_location_fixtures

    export_location_fixtures(Path(args.out))
    return 0


def _export_fingerprint_fixture(args) -> int:
    from .export import export_fingerprint_fixture

    export_fingerprint_fixture(Path(args.out_dir))
    return 0


def main(argv=None) -> int:
    from .profile import BIBLE_PROFILES

    parser = argparse.ArgumentParser(prog="catena_tools")
    parser.add_argument("--progress", action="store_true", help="print progress lines")
    sub = parser.add_subparsers(dest="command", required=True)
    ib = sub.add_parser("import-bible", help="import a Bible EPUB")
    ib.add_argument("epub")
    ib.add_argument("--profile", required=True, choices=["auto", *sorted(BIBLE_PROFILES)])
    ib.add_argument("--default", action="store_true")
    ib.add_argument("--allow-skipped", action="store_true",
                    help="with --default: switch even if some study pages have to be left alone")
    ib.add_argument("--no-original", action="store_true",
                    help="the EPUB is temporary: keep no record of it, only of the vault's copy")
    ib.add_argument("--vault")
    sd = sub.add_parser("set-default", help="make an imported Bible the default")
    sd.add_argument("translation")
    sd.add_argument("--vault")
    bk = sub.add_parser("import-book", help="import a commentary or other book EPUB")
    bk.add_argument("epub")
    bk.add_argument("--id", help="book id (default: slug of author surname and title)")
    bk.add_argument("--title", help="short title for the book note (default: EPUB title before ':')")
    bk.add_argument("--kind", choices=["commentary", "other"],
                    help="other: never look for commentary sections")
    bk.add_argument("--bible-book", help="the Bible book a commentary covers, or none "
                                         "(default: the saved answer, else the library folder)")
    bk.add_argument("--no-original", action="store_true",
                    help="the EPUB is temporary: keep no record of it, only of the vault's copy")
    bk.add_argument("--vault")
    gk = sub.add_parser("import-greek-nt", help="import TAGNT files as NA28 chapter and lemma data")
    gk.add_argument("files", nargs="+")
    gk.add_argument("--no-original", action="store_true",
                    help="the files are temporary: record only their names and hashes")
    gk.add_argument("--translation", help="whose verse numbers to follow (default: the default Bible)")
    gk.add_argument("--vault")
    lx = sub.add_parser("import-lexicon", help="import a Greek lexicon: BDAG or Abbott-Smith")
    lx.add_argument("file", help="your BDAG HTML file, or STEPBible's TBESG text file")
    lx.add_argument("--lexicon", choices=["bdag", "abbott-smith"], default="bdag")
    lx.add_argument("--no-original", action="store_true",
                    help="the file is temporary: record only its name and hash")
    lx.add_argument("--vault")
    dc = sub.add_parser("import-dictionary", help="import the Anchor Bible Dictionary PDF")
    dc.add_argument("pdf")
    dc.add_argument("--id", required=True)
    dc.add_argument("--title", required=True)
    dc.add_argument("--vault")
    dc.add_argument("--no-original", action="store_true", help="the file is temporary: don't record where it is")
    td = sub.add_parser("import-tyndale-dictionary", help="import the Tyndale Open Bible Dictionary (its zip file)")
    td.add_argument("zip")
    td.add_argument("--vault")
    td.add_argument("--no-original", action="store_true", help="the file is temporary: don't record where it is")
    vf = sub.add_parser("verify", help="verify sources, EPUB copies and generated text are unmodified")
    vf.add_argument("--vault")
    ec = sub.add_parser("export-canon", help="export the book canon for the Obsidian plugin")
    ec.add_argument("out")
    ek = sub.add_parser("export-koreader", help="export NASB, canon, books and refs as Lua for the KOReader plugin")
    ek.add_argument("out")
    ek.add_argument("--translation", default="nasb2020")
    ek.add_argument("--vault")
    el = sub.add_parser("export-location-fixtures",
                        help="export synthetic DOM location fixtures for the Obsidian plugin")
    el.add_argument("out")
    ef = sub.add_parser("export-fingerprint-fixture",
                        help="write a synthetic EPUB and its content fingerprint for the Obsidian plugin")
    ef.add_argument("out_dir")
    bb = sub.add_parser("build-bsb", help="build a clean BSB EPUB from the publisher's USFM zip")
    bb.add_argument("usfm")
    bb.add_argument("out")
    args = parser.parse_args(argv)
    if args.progress:
        from . import progress

        with progress.listen(lambda step, done, total: print(f"progress\t{done}\t{total}\t{step}", flush=True)):
            return _run(args)
    return _run(args)


def _run(args) -> int:
    if args.command == "set-default":
        return _set_default(args)
    if args.command == "import-bible":
        return _import_bible(args)
    if args.command == "import-book":
        return _import_book(args)
    if args.command == "import-greek-nt":
        return _import_greek_nt(args)
    if args.command == "import-lexicon":
        return _import_lexicon(args)
    if args.command == "import-tyndale-dictionary":
        return _import_tyndale(args)
    if args.command == "import-dictionary":
        return _import_dictionary(args)
    if args.command == "build-bsb":
        return _build_bsb(args)
    if args.command == "export-canon":
        return _export_canon(args)
    if args.command == "export-koreader":
        return _export_koreader(args)
    if args.command == "export-location-fixtures":
        return _export_location_fixtures(args)
    if args.command == "export-fingerprint-fixture":
        return _export_fingerprint_fixture(args)
    return _verify(args)


if __name__ == "__main__":
    sys.exit(main())
