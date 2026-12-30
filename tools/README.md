# catena-tools

Importer for Bible/book EPUBs. Run everything from this `tools/` directory.

## Setup

On a new computer, clone this repo, then run:

```bash
./setup.sh <path to your vault>     # the folder is created if it doesn't exist
```

It creates `.venv`, installs the importer, then builds the Obsidian plugin and links it into the vault. The vault's path
is saved in `.catena-vault`, so later runs and commands don't need it. It needs Python 3.12+ and Node 24.15+, and is
safe to run again.

Books live in `library/`, a folder beside the vault. Paths like `<library>/...` below mean that folder.

To set up for development instead, with the test tools and freshly pinned requirements:

```bash
/opt/homebrew/bin/python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt && .venv/bin/pip install --no-deps -r requirements-dev.txt
# to update the pins:
.venv/bin/pip-compile --generate-hashes -o requirements.txt pyproject.toml
.venv/bin/pip-compile --generate-hashes -o requirements-dev.txt requirements-dev.in
```

## Commands

Run as `.venv/bin/python -m catena_tools <command>`; `<command> --help` lists the options. The import commands,
`verify` and `export-koreader` take `--vault <path>` (default: `$CATENA_VAULT`, then the saved path).

| Command | What it does |
|---|---|
| `import-bible <epub> --profile <id> [--default]` | Import a Bible EPUB. Profiles: `bsb`, `esv2007`, `nasb2020`, `nkjv`, or `auto` to detect which one fits (it refuses other editions and partial Bibles). `--allow-skipped` switches the default even if some study pages must be left alone. `--default` makes it the default Bible. |
| `set-default <id>` | Make an imported Bible the default: study pages get its verse text, everything outside the markers stays. Lists verses it has no text for. Run `import-greek-nt` again afterwards. |
| `build-bsb <usfm.zip> <out.epub>` | Build the clean Berean Standard Bible EPUB (see below). |
| `import-book <epub> --id <id> --title <title> [--bible-book <book>] [--kind commentary\|other]` | Import a commentary or other book EPUB (see *Naming books*). `--bible-book` says which Bible book a commentary covers (`none` for any other book) and replaces the saved answer; without it, the library folder decides. `--kind` says whether it is a commentary; `other` finds no verse sections. A Bible or a copy-protected EPUB is refused. |
| `import-greek-nt <TAGNT files>... [--translation <id>]` | Import the TAGNT files as NA28 chapter and lemma data, following the verse numbers of the default Bible or the one given. |
| `import-lexicon <file> [--lexicon bdag\|abbott-smith]` | Import the BDAG HTML file (default), or Abbott-Smith from STEPBible's TBESG file. Run `import-greek-nt` first: its lemmas are used for matching. |
| `import-dictionary <pdf> --id <id> --title <title>` | Import the Anchor Bible Dictionary (see below). |
| `import-tyndale-dictionary <zip>` | Import the Tyndale Open Bible Dictionary from the zip file on https://tyndaleopenresources.com. |
| `verify` | Check that sources, EPUB copies and generated text are unmodified. |
| `export-koreader <out-dir> [--translation nasb2020]` | Export the Bible text, canon, books and refs as Lua for the KOReader plugin. |
| `export-canon <out-file>` | Export the book canon for the Obsidian plugin. |
| `export-location-fixtures <out-file>` | Export synthetic DOM location fixtures for the Obsidian plugin's tests. |
| `export-fingerprint-fixture <out-dir>` | Write a synthetic EPUB and its fingerprint for the Obsidian plugin's tests. |

`import-bible`, `import-book` and `import-greek-nt` take `--no-original` when the EPUB is only temporary: `verify` then checks just the
vault's copy. `--progress` before any command prints progress lines.

Examples:

```bash
.venv/bin/python -m catena_tools import-bible "<library>/bibles/<file>.epub" --profile nasb2020 --default
.venv/bin/python -m catena_tools import-greek-nt <library>/interlinear/greek/TAGNT*.txt
.venv/bin/python -m catena_tools import-lexicon "<library>/lexicon/<BDAG file>.html"
.venv/bin/python -m catena_tools export-koreader ~/repos/catena-koreader/catena.koplugin/data
.venv/bin/python -m catena_tools export-canon ../src/generated/canon.json
```

After `export-koreader`, run `make dist` in `~/repos/catena-koreader` and copy the plugin to the Kindle again.

## Berean Standard Bible

The BSB text is dedicated to the public domain. Its publisher's EPUB is awkward to read, so Catena builds its own from
the publisher's USFM files:

```bash
curl -fLO https://bereanbible.com/bsb_usfm.zip
.venv/bin/python -m catena_tools build-bsb bsb_usfm.zip bsb.epub
.venv/bin/python -m catena_tools import-bible bsb.epub --profile auto
```

The same source always gives the same file. An unknown USFM marker stops the build, so text is never dropped silently.

## Bible dictionary

```bash
.venv/bin/python -m catena_tools import-dictionary "<library>/dictionaries/The Anchor Bible Dictionary (David Noel Freedman).pdf" --id abd --title "Anchor Bible Dictionary"
```

Writes articles, a lookup index and per-book verse cites (`cites/<Book>.json`) under `_system/dictionaries/<id>/`; `verify` checks the PDF. The plugin reads the ids `abd` and `tyndale`.

## Tests

```bash
.venv/bin/pytest
```

Tests marked `library` use your own books and are skipped without them. Tests never touch your vault.

## Naming books (owner's convention)

Always pass `--id` and `--title` to `import-book`:

- Commentaries in a series: title `<Series> <Bible book> - <Author last name>`, e.g. `NIGTC Revelation - Beale`, `NICNT Matthew - France`.
- Other books: title `<Short name> - <Author last name>`, e.g. `Supernatural - Heiser`.
- The id is the same text in lowercase with hyphens: `nigtc-revelation-beale`, `supernatural-heiser`.

```
.venv/bin/python -m catena_tools import-book "<library>/commentaries/matthew/<file>.epub" \
  --id nicnt-matthew-france --title "NICNT Matthew - France"
```

### Verse sections

`import-book` also writes `sections.json`: which part of the book comments on which verse, for the verse
panel's *Commentary*. The heading style is guessed once and kept in the book's `profile.json` as
`section_style`: `numbered` (paragraphs opening with a bold verse number), `verse-headings` ("1:23" alone),
`passage-headings` ("... REVELATION 6:5-6") or `none`. If the import reports no sections, or chapters without
any, for a verse-by-verse commentary, set the style by hand and import again.

Put single-book commentaries in `library/commentaries/<bible book>/` so bare references default to that book.
