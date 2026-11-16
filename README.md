# Catena (Obsidian plugin)

Bible and library study in Obsidian: an EPUB reader for Bibles and books, one-note-per-highlight highlighting, Scripture reference links, study-page sections (highlights, citations, study notes, cross-references, Compare), a verse panel, and one-way KOReader highlight import.

Data comes from the Catena importer (`catena_tools`), which writes study pages and `_system/` JSON into the vault.

## Development

This folder is symlinked into the vault as `.obsidian/plugins/catena`. Build with `npm run build` (writes `main.js` here), then reload Obsidian.
