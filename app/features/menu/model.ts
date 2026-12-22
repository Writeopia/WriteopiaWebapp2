import type { Document, Folder, FolderContents, Icon } from "~/core/models";
import type { WebPresentation } from "~/features/presentations/api";

/**
 * One thing the document menu lists: a folder, a document, or a presentation published as a web
 * page, which behaves like a document (selected, dragged, favorited, moved) but opens its link.
 */
export type MenuEntry =
  | { kind: "folder"; id: string; folder: Folder }
  | { kind: "document"; id: string; document: Document }
  | { kind: "presentation"; id: string; presentation: WebPresentation };

/** The order the user can sort the menu by (OrderBy of the Compose app). */
export const ORDER_BY = ["last_updated_at", "created_at", "title"] as const;
export type OrderBy = (typeof ORDER_BY)[number];

/** How the cards are laid out (NotesArrangement of the Compose app). */
export const ARRANGEMENTS = ["grid", "staggered_grid", "list"] as const;
export type Arrangement = (typeof ARRANGEMENTS)[number];

export const EMPTY_CONTENTS: FolderContents = { folders: [], documents: [], tags: [] };

export function folderEntry(folder: Folder): MenuEntry {
  return { kind: "folder", id: folder.id, folder };
}

export function documentEntry(document: Document): MenuEntry {
  return { kind: "document", id: document.id, document };
}

export function presentationEntry(presentation: WebPresentation): MenuEntry {
  return { kind: "presentation", id: presentation.id, presentation };
}

export function entriesOf(
  contents: FolderContents,
  presentations: readonly WebPresentation[] = [],
): MenuEntry[] {
  return [
    ...contents.folders.map(folderEntry),
    ...contents.documents.map(documentEntry),
    ...presentations.map(presentationEntry),
  ];
}

export function entryTitle(entry: MenuEntry): string {
  switch (entry.kind) {
    case "folder":
      return entry.folder.title;
    case "document":
      return entry.document.title;
    case "presentation":
      return entry.presentation.title;
  }
}

/** A presentation has no icon of its own: it is drawn with the presentation one. */
export function entryIcon(entry: MenuEntry): Icon | null {
  switch (entry.kind) {
    case "folder":
      return entry.folder.icon;
    case "document":
      return entry.document.icon;
    case "presentation":
      return null;
  }
}

export function entryIsFavorite(entry: MenuEntry): boolean {
  switch (entry.kind) {
    case "folder":
      return entry.folder.favorite;
    case "document":
      return entry.document.isFavorite;
    case "presentation":
      return entry.presentation.favorite;
  }
}

/** The folder the entry is in. */
export function entryParentId(entry: MenuEntry): string | null {
  switch (entry.kind) {
    case "folder":
      return entry.folder.parentId;
    case "document":
      return entry.document.parentId;
    case "presentation":
      return entry.presentation.folderId;
  }
}

export function entryCreatedAt(entry: MenuEntry): number {
  switch (entry.kind) {
    case "folder":
      return entry.folder.createdAt;
    case "document":
      return entry.document.createdAt;
    case "presentation":
      return entry.presentation.createdAt;
  }
}

export function entryUpdatedAt(entry: MenuEntry): number {
  switch (entry.kind) {
    case "folder":
      return entry.folder.lastUpdatedAt;
    case "document":
      return entry.document.lastUpdatedAt;
    case "presentation":
      return entry.presentation.updatedAt;
  }
}

/** The entry with its folder changed to [parentId]. */
export function reparentEntry(entry: MenuEntry, parentId: string): MenuEntry {
  switch (entry.kind) {
    case "folder":
      return { ...entry, folder: { ...entry.folder, parentId } };
    case "document":
      return { ...entry, document: { ...entry.document, parentId } };
    case "presentation":
      return { ...entry, presentation: { ...entry.presentation, folderId: parentId } };
  }
}

/** One group of the list arrangement: the entries of a kind, in the order they came. */
export type MenuSection = { kind: MenuEntry["kind"]; entries: MenuEntry[] };

const SECTION_ORDER = ["folder", "document", "presentation"] as const;

/** The entries split by kind, as the list shows them in every app. Empty sections are left out. */
export function sectionsOf(entries: readonly MenuEntry[]): MenuSection[] {
  return SECTION_ORDER.map((kind) => ({
    kind,
    entries: entries.filter((entry) => entry.kind === kind),
  })).filter((section) => section.entries.length > 0);
}
