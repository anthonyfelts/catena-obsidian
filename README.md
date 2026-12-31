# Catena (Obsidian plugin)

Bible and library study in Obsidian: an EPUB reader for Bibles and books, one-note-per-highlight highlighting, Scripture reference links, study-page sections (highlights, citations, study notes, cross-references, Compare), a verse panel with commentary, and one-way KOReader highlight import.

Data comes from the Catena importer (`catena_tools`), which writes study pages and `_system/` JSON into the vault. The importer lives in `tools/` ([its README](tools/README.md)).

## Install

Catena needs Obsidian 1.9 or newer. Importing Bibles and books needs a computer; it has been tested on a Mac only so far.

**With BRAT** (while Catena is not in Obsidian's plugin list):

1. In Obsidian, open Settings > Community plugins, turn on community plugins, then install and enable **BRAT**.
2. In BRAT, choose *Add beta plugin* and enter `https://github.com/anthonyfelts/catena-obsidian`.
3. Enable **Catena** in Settings > Community plugins. In a new vault, *Set up Catena* opens by itself.

BRAT also updates Catena: use its command to check for updates, or let it check when Obsidian starts.

**By hand:** download `main.js`, `manifest.json` and `styles.css` from the newest plugin version under [Releases](https://github.com/anthonyfelts/catena-obsidian/releases) (not `berean-bible`, which is only the Bible file). Put them in `.obsidian/plugins/catena/` in your vault, restart Obsidian and enable Catena. Do the same to update.

Updating changes only the plugin. Your notes, highlights and imported books stay as they are.

## Set up Catena

In a new vault, *Set up Catena* opens by itself (also a command, and in Settings; computers only). Choose the free Berean Standard Bible or your own EPUB (NASB 2020, ESV 2007 or NKJV Study Bible, without copy protection), and whether to add the Greek New Testament with the Abbott-Smith lexicon. It creates a study page for every chapter, and replaces Obsidian's own `Welcome.md` with a short guide to Catena if you haven't changed it. The verse panel opens in the right sidebar; in a brand-new vault it and the Word panel come before Obsidian's own tabs. No Python or terminal is needed: the importer runs inside Obsidian.

*Default Bible* in Settings changes the text on the study pages and the Bible that opens for verse links. It first says how many pages will change and which verses the new Bible lacks. Everything outside the generated text, and every highlight, stays as it is. If Obsidian closes while pages are being written, the next start offers to finish.

The first import downloads what it needs (Python runtime, BSB, Greek) into the plugin's `downloads/` folder and checks it against built-in checksums; after that it works offline. Your books are never uploaded.

*Import method* (on the setup screen and in Settings) says where the importer runs:

- *Built in* needs nothing installed.
- *Python on this computer* is faster. It needs [uv](https://docs.astral.sh/uv/getting-started/installation/), which downloads its own Python the first time. Catena looks for uv in the usual places; otherwise enter its path in Settings. If uv fails, the error offers *Use built in instead*.

Both give the same files. The choice is saved for this computer, not in the vault.

### Greek lexicons

Clicking a Greek word opens its lexicon entry in the Word panel. With the Greek New Testament in the vault, Settings > *Lexicons* offers what is missing:

- *Add Abbott-Smith*: G. Abbott-Smith's *Manual Greek Lexicon of the New Testament* (1922) as edited by [STEPBible](https://STEPBible.github.io/STEPBible-Data) (CC BY 4.0), downloaded from there. Setup adds it with the Greek.
- *Add BDAG*: from your own licensed copy as one HTML file in the layout Catena knows; PDF and EPUB files can't be read. It is never uploaded.

With both, BDAG is shown first and Abbott-Smith is folded below it; *Show first* in Settings changes that. *Remove* moves a lexicon to the trash. Verse links in the Word panel open your default Bible in the reader, or the study page if *Verse links open in* says so. Command-click (Ctrl-click on Windows and Linux) opens a link in a new tab.

BDAG's file has no links, so Catena finds the Bible references in its text when it shows an entry and links them. The stored text is not changed. References to other ancient works stay plain text, and so do Old Testament chapters that BDAG numbers differently from English Bibles, such as most Psalms.

### Bible dictionaries

Settings > *Bible dictionary* offers what is missing:

- *Add Tyndale*: the *Tyndale Open Bible Dictionary*, 6,010 articles by Tyndale House Publishers (CC BY-SA 4.0), downloaded from [their site](https://tyndaleopenresources.com) (24 MB). Maps and pictures are not included.
- *Add Anchor*: the *Anchor Bible Dictionary* from your own licensed copy, as one PDF with the article index at the front. It is never uploaded. Reading its 9,900 pages takes several minutes.

With both, Anchor's article is shown first, with a link to Tyndale's on the same subject; *Show first* in Settings changes that. *Remove* moves a dictionary to the trash.

### Add, edit and remove books

*Add a book* (a command, and in Settings; computers only) imports a commentary or other book from an EPUB without copy protection. Choose what it is: a commentary on one Bible book, a commentary on several, or another book. Catena doesn't guess. The EPUB is copied into the vault. If the file is a Bible, Catena offers to add it as another translation.

In Settings, *Manage* opens the list of books, or of Bibles other than the default. It has:

- *Edit*: corrects the kind or Bible book and imports the book again from the vault's copy. The title, highlights, notes and `overrides.json` stay.
- *Remove*: moves the EPUB copy, the book's data and its note in `Books/` to the trash. A note you wrote in is kept, and highlights are kept unless you tick *Also remove highlights*. Kept highlights work again when the book is added with the same title. The default Bible can't be removed.

### How it works

`src/jobs/` copies the vault files a job needs to a background worker, which runs `tools/catena_tools` in [Pyodide](https://pyodide.org) without access to the vault or network. `importWriter.ts` is the only code that writes the result: it allows only the paths an import owns, reads each study page again just before changing it, replaces only the text between the markers, and writes `settings.json` last. The importer's Python files and Pyodide's JavaScript are built into `main.js` (`scripts/bundled.mjs`), so after changing the importer, run `npm run build`. With *Python on this computer*, `localPython.ts` runs the same files through `uv run` with the pinned `tools/requirements.txt`, on the same copies in a private temporary folder. The folder is deleted afterwards, also when Obsidian quits (`run_job.py`).

To build without replacing the installed plugin, set `CATENA_OUT=<file>`.

The BSB is expected at the `berean-bible` release of this repository, made with `build-bsb` ([importer README](tools/README.md)). A new edition needs a new release, address, size and checksum in `src/jobs/downloads.ts`; leave the old release, because older versions download it. Its name must not contain a number: BRAT would read it as a plugin version and show an error.

## Developer setup

This folder is symlinked into the vault as `.obsidian/plugins/catena`. Build with `npm run build` (writes `main.js` here), then reload Obsidian.

1. `tools/setup.sh <path to your vault>` sets up the importer, builds the plugin and links it into the vault. It saves the path in `.catena-vault`, which is not committed.
2. After code changes, `npm run build` is enough. `npm run link` makes just the link; it is idempotent and refuses to replace a real folder or a link elsewhere.
3. One time, in Obsidian: Settings > Community plugins > enable "Catena".

`npm test` runs the unit tests. `src/generated/canon.json` is generated by the importer: `cd tools && .venv/bin/python -m catena_tools export-canon ../src/generated/canon.json`.

`test/fixtures/fingerprint/` (synthetic EPUB + expected content fingerprint) is generated by the importer: `cd tools && .venv/bin/python -m catena_tools export-fingerprint-fixture ../test/fixtures/fingerprint`.

## Releases

The plugin and importer share one version number; every import records it as `importer` in the book's `manifest.json`.

1. `node scripts/version.mjs 0.2.0` sets the number everywhere. Merge it into `main` with a pull request.
2. Run all tests on a computer with the library: GitHub skips the ones that need it.
3. `git tag -a 0.2.0`, with the release notes as its message, then push the tag. `.github/workflows/release.yml` tests, builds and creates a **draft** release.
4. Check the draft on GitHub and publish it.

`main` is protected: changes go in by pull request, and only when the tests (`test.yml`) pass. The `berean-bible` release holds only the Bible file; mark it as a pre-release, so it is never taken for the newest plugin.

## Reader tabs

A Bible's tab shows the chapter being read, e.g. "Matthew 12 NASB 2020"; other books show their name. One book can be open in several tabs, each at its own place: click *Open another tab here* at the top of a reader, or choose *New tab* (Cmd/Ctrl+Enter) in *Catena: Go to verse…*. Verse links and *Go* reuse the tab of that book you used last.

## Commentary in the verse panel

*Commentary*, first in the verse panel, shows what each commentary says on the current verse: the whole section covering it, so Matthew 12:44 shows a comment on 12:43-45. It is hidden when no commentary covers the verse. Long sections start shortened (*Show all*), and *Open in book* opens the reader at the section. Footnote numbers open the note, and verse references move the panel to that verse. Click a book's header to fold it; Catena remembers it. Images are left out.

The text is read from the book's EPUB when needed. The importer stores only where each section starts and ends, in `_system/books/<id>/sections.json`, so a commentary must be imported with `import-book`; one imported before this feature needs importing again. It recognises three layouts: paragraphs that start with a bold verse number, headings that are verse references, and passage headings that end in one. `import-book` prints how many sections it found; a book in any other layout still works in the reader and *Cited in*, but not here.

## Import from Kindle (KOReader)

Off by default: turn on *Import from Kindle* in Settings (computers only). The command *Catena: Import from Kindle* then reads KOReader sidecars (`documents/**/<book>.sdr/metadata.epub.lua`, and `koreader/docsettings/` when present) from the Kindle root set in Settings (default `/Volumes/Kindle`). It only reads the Kindle (Node `fs` readdir/stat/readFile) and reports an error if any sidecar changed during the import. Each sidecar's EPUB is matched to an imported book by content fingerprint; unmatched books are listed, never guessed. Each highlight becomes a note under `Highlights/<book>/kr-….md` (`origin: koreader`); re-imports update only `color` (only when the Kindle colour changed since the last import, recorded as `koreader.color`, so a colour picked in Obsidian is kept), `koreader`, `status`, unresolved anchors and `## Kindle note`, never `## Notes`; a highlight present in several sidecars (e.g. a stale `docsettings` copy) is taken from the newest edit, then the book's `.sdr`; highlights removed on the Kindle get `status: deleted_on_kindle`. Kindle highlights whose notes were deleted in Obsidian are skipped (the report counts them) until the note is restored from the trash or the list is reset in Settings.

## Greek

Import the NA28 Greek text (lemmas, morphology) with `cd tools && .venv/bin/python -m catena_tools import-greek-nt <TAGNT files>…` (flags: `--translation nasb2020`, `--vault`; `--vault` defaults to the saved one). Then add BDAG with `cd tools && .venv/bin/python -m catena_tools import-lexicon <bdag.html>` (from your own licensed copy; never bundled), or Abbott-Smith with `import-lexicon <TBESG file> --lexicon abbott-smith`. Run import-greek-nt first: import-lexicon uses its lemmas for matching. Clicking a word in the NA28 line (Compare, verse panel) opens the Word panel: parsing, lexicon entries and other New Testament uses. The command *Catena: Open Word panel* opens it directly. A short English gloss (TAGNT, in Greek word order) is stacked under every word of the NA28 line; *English under each word* in Settings turns it off.

Greek data: STEP Bible (stepbible.org), CC BY 4.0.

## Deleting highlights

A highlight is its note, so deleting either deletes both. *Delete highlight* (right-click a highlight, or click a highlighted verse in a Bible) moves the note to the trash, asking first when it holds your own writing. It only ever touches `type: highlight` notes inside `Highlights/`, and never deletes permanently, whatever Obsidian's "Deleted files" setting says.

KOReader colour -> Catena colour: yellow, gray -> yellow; orange -> orange; green, olive -> green; cyan, blue -> blue; red -> pink; purple -> purple; anything else -> yellow.

`vendor/foliate-js` is vendored (MIT, see its LICENSE; commit in `vendor/foliate-js/VERSION`). The build stubs foliate's PDF backend (top-level await); EPUB paths bundle fine.

## Bible dictionary

Add one in Settings (above), or import the Anchor Bible Dictionary from your own licensed PDF with `cd tools && .venv/bin/python -m catena_tools import-dictionary "<library>/dictionaries/<file>.pdf" --id abd --title "Anchor Bible Dictionary"` (never bundled) and the Tyndale Open Bible Dictionary with `import-tyndale-dictionary <zip>`. Look things up with the command *Catena: Open Bible dictionary* (type a term, Enter), by selecting text in the reader or a note and choosing *Look up in Bible dictionary* (or the command *Look up selection in Bible dictionary*), and from a verse's *Cited in* list. Verse references in articles open the verse panel; "See …" cross-references open the target article; the back arrow returns to the previous view.

Tables in articles (e.g. Chronology, Jericho) start folded under their caption; click the caption to open them. Re-run import-dictionary after updating the tools to pick up table and outline fixes.

Click a source's header in *Cited in* to fold it; Catena remembers it, so that source stays folded on every verse (verse panel and study pages) until you unfold it.

The Anchor Bible Dictionary, ed. David Noel Freedman (Doubleday, 1992). The Tyndale Open Bible Dictionary, © 2023 Tyndale House Publishers, CC BY-SA 4.0.

## License

Catena is under the [MIT License](LICENSE). Code and texts by others are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The build puts the licenses of the included code at the top of `main.js`. Bibles, books, lexicons and dictionaries you import keep their own copyright and are not part of Catena.
