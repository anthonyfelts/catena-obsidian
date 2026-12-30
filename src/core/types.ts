export type Location = { spine: number; href: string; path: string; text: number; offset: number };
export type Target = { book: string; chapter: number; verse: number; chapter_end: number; verse_end: number };
export type Settings = { default_translation: string; translations: Record<string, string> };
export type VerseEntry = { text: string; start: Location; end: Location; heading: string | null };
export type VerseMap = {
  translation: string;
  label: string;
  books: Record<string, Record<string, Record<string, VerseEntry>>>;
};
export type Confidence = "named" | "list" | "default" | "local";
export type Ref = {
  id: string;
  start: Location;
  end: Location;
  label: string;
  target: Target;
  confidence: Confidence;
  snippet: string;
};
export type RefsFile = { book_id: string; refs: Ref[] };
/** verse key -> ref ids */
export type CitesFile = Record<string, string[]>;
export type Override = {
  ref_id: string;
  label: string;
  action: "retarget" | "remove";
  target: Target | null;
};
export type OverridesFile = { overrides: Override[] };
export type StudyNote = {
  id: string;
  label: string;
  target: Target;
  start: Location;
  end: Location;
  preview: string;
};
export type StudyNotesFile = { source: string; notes: Record<string, StudyNote[]> };
export type XrefsFile = { source: string; xrefs: Record<string, { target: Target; label: string }[]> };
export type Manifest = {
  source: string;
  source_sha256: string;
  copy: string;
  copy_sha256: string;
  content_fingerprint: string;
  imported_at: string;
  regions?: Record<string, string>;
  skipped?: string[];
  sources?: { path?: string; name?: string; sha256: string }[];
};
export type BookInfo = {
  bookId: string;
  title: string;
  /** Short display name: the book note's file name (e.g. "NIGTC Revelation - Beale"), or the translation label. */
  name?: string;
  author: string | null;
  notePath: string;
  epubPath: string;
  kind: "book" | "bible";
  translationId?: string;
};
