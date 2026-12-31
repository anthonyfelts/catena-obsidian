# Manual checks

## Task 1
- Open Obsidian on the vault, Settings > Community plugins, enable "Catena" (one-time). Confirm it loads with no error in the developer console.
- Open Settings > Catena: verse link target, font size and flow controls appear, and values persist after reload.

## Task 4
- Enable Catena; open command palette → Catena: Open book…
- Open "Beale NIGTC" via command; TOC jumps to "1:1–20: PROLOGUE"; scroll; close and reopen → same position.
- Click a TOC link in `Books/Beale NIGTC.md` → reader opens at that section.
- Open NASB 2020; paginated toggle works; dark theme legible.
- Beale footnote reference opens a pop-up.
- NKJV Study Bible (92 MB) opens in < 5 s.
- Search "Antipas" in Beale lists results; clicking one jumps there.

## Task 5
- Command "Catena: Go to verse…": type "Rom 8:28" with the default translation → NASB opens at the verse; "Ps 119:176" works; pick ESV in the dropdown with the same reference → ESV opens at the same verse.
- "Jude 3", "1 Cor 13:4-7", "Ps 23" typed references resolve (verse 1 for "Ps 23").
- In a Bible reader, click (without selecting) a verse → menu with Open study page, Study notes, Highlight, Highlight + note, Copy reference at the click position. Open study page opens e.g. "Romans 8" at ^v28; Copy reference puts "Romans 8:28" on the clipboard; Study notes/Highlight items are disabled ("coming soon") until Tasks 8/10.
- `obsidian://catena?book=<translation id>&verse=Romans 8:28` opens the reader at the verse.

## Task 6
- In Beale 1:1–20, "Dan. 2:28–30" is a solid link, "22:7" dotted (guessed); hover shows verse; *Change verse…* on one guessed ref persists across reader reopen and appears in `overrides.json`; Bauckham opens with links and no console errors; Beale section with ~1,000 refs decorates in < 1 s.
- Also: click a ref with the setting "Reader" (the default) opens the default Bible at the verse; with "Study page" it opens the study page at `^v<N>`, or shows a Notice when that page does not exist (no note is created). Right-click a ref: *Change verse…* (prefilled), *Not a Bible reference* (link disappears), and *Undo correction* appears on a retargeted ref.
- Rework (overlay annotations, no DOM mutation): refs are drawn on foliate's overlay: certain = solid underline, guessed = dotted, removed-by-override = faint strike-through. Verify underlines stay aligned after resize, scrolling and paginated page turns, hover popover follows the ref under the pointer (multi-line refs too), click opens the target, right-click menu works on all three kinds, and *Undo correction* is offered on a struck-through (removed) ref and brings it back.

## Task 8
- highlight a phrase in Beale → note appears under `Highlights/Beale NIGTC/`, overlay shows; *+ note* opens split with cursor under `## Notes`; highlight across two paragraphs renders; Bible highlight across Rom 8:28–29 has `verses` with both; edit the note's `## Notes`, change color in frontmatter → overlay color updates; Beale EPUB copy's sha unchanged (`verify` CLI).
- ESV 2007: highlight a phrase that follows a non-breaking space (e.g. in a verse with a footnote marker) — the overlay covers exactly the selected words
- Highlight a phrase that overlaps a Scripture reference link in Beale — clicking it opens the highlight note, not the verse
- Also (implementation-specific): right-click a selection → *Highlight (colour)*, colour submenu, *Highlight + note*; commands *Catena: Highlight selection* / *Highlight selection + note* use the last colour; in a Bible reader click a verse → *Highlight* / *Highlight + note* highlight the whole verse; hovering a highlight shows the note's page preview; right-click a highlight → *Open highlight note*, *Add note*, *Colour: …* (overlay recolours); edit a note's `quote`/`start` so it no longer matches → on reopen it re-anchors (start/end rewritten) or gets `status: orphaned` and is listed by *Catena: Orphaned highlights*; no console errors on closing the reader or switching books.
- Fix round 1 (click behaviour): in Beale, clicking a highlight opens its note; clicking a link or footnote marker *inside* a highlight still follows the link / opens the footnote pop-up; two highlights over the same words are both drawn (one overlay) and clicking shows a small menu listing both ("Open highlight note: <colour> — “<quote start>…”").
- Fix round 1: in a Bible reader, clicking a highlighted verse opens the usual verse menu with an extra "Open highlight note: …" item per highlight at that point (no note opens directly); footnote markers inside a highlight still open their pop-up.
- Fix round 1: *+ note* puts the cursor on the line after `## Notes` (or at the end of the heading when it is the last line) without changing the note's text.
- Fix round 1: highlight the second of two identical phrases in a section where the context contains a non-breaking space or line break; after an EPUB change that shifts it (or by editing `start` in frontmatter), re-anchoring picks the same (second) occurrence.

## Task 9
- open `Bible/Revelation/Revelation 1.md` in Reading view -> each verse has a collapsed row (Highlights · Cited in · Study notes · Cross-references · Compare); Rev 1:1 Cited in shows Beale/Bauckham entries; Gen 1:1 Study notes shows the NKJV note; Compare on Matt 17:21 shows "not in ESV 2007"; page stays unmodified (`verify` CLI -> All sources verified).
- Also (implementation-specific): "Expand all / Collapse all" appears once at the top of the page (not duplicated after switching Reading/Editing view); guessed citations are italic with a dotted underline and "?"; "Show more" appears after 20 citations per book; clicking a citation opens the reader at that spot; "Open in study Bible" opens the NKJV reader at the note; cross-reference labels show Obsidian's page-preview on hover and clicking a missing study page shows a Notice without creating a note; non-study-page notes get no rows; Live Preview/Editing view is unaffected.

## Task 10
- panel follows the reader while reading Revelation 4 in NASB; shows Beale citations for 4:8; clicking one opens Beale at the spot; a scratch note linking `[[Revelation 4#^v8]]` appears under Your notes.
- Also (implementation-specific): command *Catena: Open verse panel* opens it in the right sidebar; the verse menu's *Study notes* reveals it at that verse; in a study page's editor, moving the cursor within a verse paragraph (or onto its `^vN` line) switches the panel to that verse; in Reading view, clicking a verse paragraph does; in a non-Bible book the panel says "Select text to see its references" until text is selected, then lists the refs inside the selection (click a label to show its verse, "study page" opens it only if it exists); Cited in shows 20 per book with "Show more"; highlight notes do not appear under Your notes but do under Your highlights; creating/editing/renaming a note that links to the verse updates Your notes; studying pages' rows behave as in Task 9.

## Task 11
- Settings → *Import from Kindle* is off in a new vault, and the command is not listed. Turn it on → the command, *Kindle root* and *Deleted Kindle highlights* appear.
- plug in Kindle, run *Import from Kindle* → highlights appear under `Highlights/Beale NIGTC/`, overlays show in the reader at the right spots; second run → `created: 0`.
- Real-fixture test (Step 5): copy Beale's `.sdr` folder (with test highlights: one with a note, one spanning two paragraphs) to `$CATENA_LIBRARY/koreader-fixtures/` (outside both repos; copying the Kindle's Beale `.epub` next to it also checks the fingerprint match against the Kindle copy), then run `npm test -- koreader` → the real-fixture test runs and logs how many annotations need quote fallback.
- Unplug the Kindle and run Import from Kindle → Notice, no changes
- Also (implementation-specific): the command *Catena: Import from Kindle* is listed only in the desktop app; the result modal lists sidecars / matched / created / updated / marked deleted / placed by quote, unmatched books and errors (no "Kindle file changed during import" error); the Kindle note of a highlight appears under `## Kindle note`; edit the note's `## Notes`, change the highlight's colour or note on the Kindle, re-import → `## Notes` unchanged, colour and `## Kindle note` updated; delete a highlight on the Kindle, re-import → its note gets `status: deleted_on_kindle` (note kept).

## Task 12
- in a scratch note insert "Rom 8:28-29" (NASB 2020) and "John 1:1" (ESV 2007); hover the link shows the study page verse.
- Also (implementation-specific): the callout starts on its own line and ends with a newline (mid-line cursor gets a leading blank line); a selection is replaced; an unknown reference or a verse absent from the chosen translation shows a Notice and inserts nothing; running *Catena: Insert verse* in a study page, a book note or a `_system/` file shows a Notice and does not edit it.

## Task 13
- run *Catena: Verify sources* on the real vault -> modal matches the CLI output (7 sources, 7 copies, 1189 regions; ESV source-metadata note; All sources verified); *Copy report* puts the text on the clipboard; `Highlights/All highlights.base` shows the highlights made in Tasks 8/11.
- Also (implementation-specific): in a vault without a `Highlights` folder no `.base` is created at start-up; creating the first highlight (or restarting once the folder exists) creates it, and an existing/edited `.base` is never overwritten; Settings shows 5 colour pickers, a font-size box that flags values outside 50-300 and does not save them, and values persist after restart; on mobile Verify skips sources with a note.

## Final
- Open a study page, then check Obsidian's memory use (Activity Monitor) — about 60 MB of index data loads once
- Also (final review fixes): insert a verse twice in a row → two separate callouts with a blank line between; in a Bible reader, verse menu → *Open study page* for a chapter with no study page shows a Notice and creates no note; a Bible highlight's source label names the book once ("NASB 2020, Romans 8:28–29"); move a highlight note out of `Highlights/`, then change its colour in the reader or re-import from Kindle → "Highlight note moved outside Highlights/ — not updated: <path>" and the note is unchanged.

## Study-page rows in Live Preview
- Open `Bible/Matthew/Matthew 5.md` in Live Preview → the Expand all / Collapse all toolbar appears under the region-start line and a collapsed row under every verse; no rows in `## Notes` and none in non-study-page notes.
- Cited in on 5:3 lists France / Beale / Gregg; clicking an entry opens the reader there.
- Typing in `## Notes` doesn't collapse open rows; typing in `Bible/Psalms/Psalm 119.md` doesn't lag.
- Clicking a chip (or anything inside a row) doesn't move the cursor.
- Expand all, then scroll far down → rows that come into view are open too; Collapse all closes them.
- Source mode (Cmd+/ toggle, or the "Source mode" view option) → no rows; back to Live Preview → rows return.
- Settings → Catena → turn *Show verse rows while editing* off → rows vanish without reopening the note; on → they return.
- Reading view unchanged (rows and toolbar exactly as before).
- The file is unchanged afterwards (`verify` → All sources verified; no unsaved/modified indicator from just viewing).

## Highlight colours and blending
- The reader's colour menu lists Yellow, Orange, Green, Blue, Pink, Purple, Grey; a Grey highlight shows a neutral grey tint and is saved as `color: grey`.
- Light theme: black text under every colour stays fully black (no washed-out letters); only the page behind it tints.
- Dark theme: light text under a highlight stays bright; the dark page behind it tints.
- Reference-link underlines still show in both themes.

## Deleting highlights
- In a book, right-click a highlight with no writing → *Delete highlight* → the colour disappears at once, the note is in the trash, and its study-page row count and verse panel entry are gone.
- Same with text under `## Notes` → asks first; Cancel (or Esc) keeps both; Delete moves both to the trash, including text typed just before.
- In a Bible, click a highlighted verse → the menu has *Delete highlight: …* for each highlight there. Overlapping highlights in a book: right-click lists open and delete items for each.
- Put a deleted note back from the trash → the highlight reappears.
- Kindle: delete an imported highlight in Obsidian, re-import → not created again, report shows "Skipped (deleted in Obsidian)"; Settings → Catena → Deleted Kindle highlights → Reset, re-import → it returns.

## Greek
- Matthew 5:3 shows an NA28 line in Reading view, in Live Preview study-page rows, and in the verse panel when opened from the NASB reader.
- Click πτωχοὶ → the Word panel opens in the right sidebar showing πτωχός with its parsing, BDAG entry and about 34 other uses (the first book expanded, each verse with the clicked word emphasised).
- Click a verse key in the list → the study page opens at that verse; click another word in the panel's Greek line → the back arrow appears and returns to the previous word.
- An OT chapter (e.g. Genesis 1) has no NA28 line.
- Click καί → the "Common word — expand a book to list its verses." note shows and every book is collapsed.
- A word with no exact BDAG entry lists candidate headwords; clicking one shows that entry in place.
- With *English under each word* on (the default) → Matthew 5:3's NA28 line shows a gloss under each word ("Blessed", "the", "poor" …), wrapping cleanly in the narrow verse panel; words still open the Word panel. Turn it off → the plain line returns on next render.
- Before import, the panel says "Greek data not imported — run import-greek-nt" / "BDAG not imported — run import-lexicon".

## Bible dictionary
- Without a dictionary, *Open Bible dictionary* offers the free Tyndale dictionary; the button adds it and the panel is ready.
- Settings → *Add Anchor* → a wrong PDF is refused within seconds and nothing changes; the right one is added (several minutes) and Tyndale is unchanged.
- With both, look up "Aaron" → Anchor's article, with *Also in Tyndale Open Bible Dictionary*; that link opens Tyndale's. A verse's *Cited in* has a group for each.
- Select "Apollos" in an Acts 18 reader passage → *Look up in Bible dictionary* opens the APOLLOS article (title, category, authors, outline, collapsed Bibliography, footer).
- Write "Day of Atonement" in a note, select it, run *Look up selection in Bible dictionary* → the article opens.
- Look up "Mary" → a candidates list (title, category, number, first 120 characters); clicking a row opens it; the back arrow returns to the list. A term with no match shows "No article for '…'" with suggestions.
- Click a verse reference in an article → the verse panel opens on that verse. Click an outline line → scrolls to that heading.
- Click a "See …" link → the target article opens; back returns to the previous article.
- Look up "Jericho" → the outline lists A–E, sections A–D read in order with text under each heading, "Table 1. JERICHO CHRONOLOGICAL CHART" is a folded caption that opens to a table, and the Bibliography is folded at the end. "Chronology" shows its tables (e.g. "Table 1. The Age of Creation (Gen 5:1–32)") the same way.
- Open Romans 3:21 in the verse panel → *Cited in* lists the ABD article; click it → the panel opens, scrolls to the citing passage and the reference flashes for about 2 s.

## Collapsing Cited in sources

- In *Cited in*, each source's header shows its count, e.g. "Anchor Bible Dictionary (22)". Click it (or Tab to it and press Enter/Space) → the group folds; click again → it opens, keeping any "Show more" pages.
- Fold the ABD, move to another verse and open a study page row → the ABD stays folded everywhere; reload Obsidian → still folded. Unfolding it anywhere unfolds it everywhere on the next render.

## Commentary in the verse panel

- Matthew 12:43, 12:44 and 12:45 → *Commentary* is the first section, and *NICNT Matthew - France* shows the whole 12:43-45 write-up (three paragraphs), stopping before verse 46.
- Revelation 6:5 → Beale and Gregg; Matthew 1:23 → France and Beale & Carson; Genesis 1:1 → no *Commentary* section.
- A long section is shortened with *Show all*; *Open in book* opens the reader at the section's heading.
- Click a footnote number → the note pops up; click elsewhere → it closes. Click a verse reference → the panel moves to that verse.
- Fold a book, move to another verse and reload Obsidian → it stays folded.
- In the reader itself, footnote numbers still open the same popup.

## Bible tabs

- Open the NASB at Matthew 12 → the tab reads "Matthew 12 NASB 2020"; scroll or jump to chapter 13 → it changes. Commentary tabs keep the book's name.
- Click *Open another tab here* at the top of a reader → a second tab opens at the same place; each tab moves on its own.
- *Go to verse…* → *New tab* (or Cmd/Ctrl+Enter) opens the verse in a new tab; *Go* uses the tab last used.
- Restart Obsidian → both tabs return at their own places.

## Set up Catena

- Open a new, empty vault with the plugin → the setup screen opens by itself. *Set up* with the BSB and Greek → progress, then *Open John 1* opens the reader; *Verify sources* finds no problems.
- Choose a commentary as *My own Bible EPUB* → "not a Bible layout Catena knows", and the vault stays empty. A supported Bible works.
- *Cancel* while it runs → no files in the vault.
- A vault made with *Create new vault* → after setup, `Welcome.md` is the guide to Catena. With one word of it changed before setup → it is left alone.
- The same new vault after setup with Greek → the right sidebar shows the verse panel, then the Word panel, then Obsidian's own tabs, also after a restart. A vault with a note of your own → the verse panel is added after the other tabs. Close the verse panel and restart → it stays closed.
- Settings → *Default Bible* → another Bible → the question names the number of pages and the missing verses; *Cancel* changes nothing.
- Type in a study page's Notes while the default Bible changes → nothing typed is lost.
- Force quit Obsidian during "Writing to the vault" → the next start offers *Finish now*, and *Verify sources* then finds no problems.

## Add, edit and remove books

- *Add a book* → nothing is preselected, and *Add* stays off until a file, a title and a kind (with its Bible book) are chosen. Afterwards the counts of references and commentary sections are shown.
- Choose a Bible → *Add translation*; the default Bible stays the same. Choose a file that is already imported → its name is shown and *Add* stays off.
- Settings → *Manage* → *Edit* a commentary, give it the wrong Bible book, then the right one → its commentary is back on the right verses, and highlights and notes are unchanged.
- *Remove* a book that is open in the reader → its tab closes, and it disappears from *Commentary* and *Cited in* at once. Its files are in the trash, and its highlights stay.
- *Remove* a book whose note has your own words → the note is kept and the message says so.
- Add a removed book with the same title → its highlights show in the reader again.
- The default Bible is not in the list under *Other Bibles*, so it can't be removed.

## Import method

- Settings → *Import method* → *Python on this computer* → the version and place of uv are shown. Restart Obsidian → the choice is kept.
- Add a book with each method → the same counts.
- Enter a wrong uv path, then *Edit* a book → the error offers *Use built in instead*, which finishes the import.
- *Cancel* or quit Obsidian while an import runs → no `catena-…` folder stays in the system's temporary folder.

## Settings

- A new vault shows only *Set up Catena* above *Reading*. After setup: *Bibles*, *Books*, *Reading*, *Greek*, *Study pages*, *Advanced*.
- *Manage* unfolds the books, each with its kind. *Remove* one → the list stays open at the same place.
- Turn *Show the Greek line* off → *English under each word* disappears; on → it returns with its old value.

## Lexicons

- New vault, set up with Greek → clicking a Greek word shows its Abbott-Smith entry, open, with STEPBible's credit at the bottom. A verse in it opens the default Bible in the reader, in the same tab each time, and in a new tab with Command-click (also for references in a book, *Cited in* and *Open in book*). Several Command-clicks in quick succession → each tab opens at its own verse; with *Verse links open in* set to *Study page*, the study page.
- Settings → *Add BDAG* → a wrong HTML file is refused and nothing changes; the right one is added. Then BDAG comes first and Abbott-Smith is folded below it.
- A vault with BDAG only → *Add Abbott-Smith* → BDAG is unchanged.
- In a BDAG entry, click "Mt 3:17" and a reference without a book ("cp. 12:6") → the right verses open. "1 Cl 5:7" and "Ps 21:2" are not links.
- *Show first* next to the second lexicon or dictionary → an open panel changes at once. *Remove* → it goes to the trash, the other one stays, and *Add* is offered again.
