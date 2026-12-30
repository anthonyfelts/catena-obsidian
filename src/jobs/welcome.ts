/** The note a new vault opens with. Obsidian fills it with a text of its own; setup replaces that with Catena's. */

export const WELCOME_PATH = "Welcome.md";

/** Obsidian's own text in English. */
export const STOCK_WELCOME = `This is your new *vault*.

Make a note of something, [[create a link]], or try [the Importer](obsidian://show-plugin?id=obsidian-importer)!

When you're ready, delete this note and make the vault your own.`;

/** A note that says anything else, or is in another language, belongs to the user. */
export const isStockWelcome = (note: string): boolean =>
  note.replace(/\r\n/g, "\n").trim().replace("you are ready", "you're ready") === STOCK_WELCOME; // British English

export const WELCOME = `This vault has a study page for every chapter of the Bible, connected to your books, highlights and notes.

**Start here:** [[John 1]] · [[Genesis 1]] · [[Psalm 1]] · [[Romans 1]]

## Why "Catena"?

*Catena* is Latin for "chain". From about the 500s through the Middle Ages, many commentaries were catenas: short passages from earlier writers, such as Augustine and John Chrysostom, linked together verse by verse. The best known is the *Catena Aurea*, or "Golden Chain", which Thomas Aquinas compiled on the four Gospels in the 1260s.

Catena does the same with your own library. Choose a verse, and what your commentaries and other books say about it is gathered in one place, next to your highlights and notes.

## Read

Open the command palette (Cmd+P, or Ctrl+P on Windows and Linux) and type *Catena*:

- **Go to verse…** opens the Bible at any passage.
- **Open book…** opens a Bible, commentary or other book.
- **Open verse panel** shows what you have on the current verse, next to what you're reading.

## Study a verse

Under each verse on a study page, and in the verse panel:

- **Highlights**: what you marked
- **Cited in**: where your books mention the verse
- **Study notes** and **Cross-references**: from Bibles that have them
- **Compare**: the verse in your other translations, and in Greek if you added the Greek New Testament. Click a Greek word to read its lexicon entry.

The verse panel also has **Commentary**: what your commentaries say about the verse.

## Highlight

Select text in a book, right-click and choose a colour, or *Highlight + note* to add your thoughts. In a Bible, click a verse for its menu. Each highlight is its own note, in the *Highlights* folder.

## Write

Write under **Notes** at the bottom of a study page. The Bible text above it is managed by Catena, so changes there can be lost.

To connect any other note to a verse, link to it, like this: [[John 3#^v16|John 3:16]]. The note then appears under **Your notes** in the verse panel. The command **Insert verse…** adds a passage to the note you're writing.

## Add more

**Add a book** imports a commentary or other book from an EPUB. Bibles, books, a free Bible dictionary and reading options are in Settings → Catena.
`;
