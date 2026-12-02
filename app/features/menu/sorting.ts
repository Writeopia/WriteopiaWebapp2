import type { MenuEntry, OrderBy } from "./model";
import { entryCreatedAt as createdAt, entryTitle, entryUpdatedAt as lastUpdatedAt } from "./model";

function compare(orderBy: OrderBy): (a: MenuEntry, b: MenuEntry) => number {
  switch (orderBy) {
    case "title":
      return (a, b) =>
        entryTitle(a).localeCompare(entryTitle(b), undefined, { sensitivity: "base" });
    case "created_at":
      return (a, b) => createdAt(b) - createdAt(a);
    case "last_updated_at":
      return (a, b) => lastUpdatedAt(b) - lastUpdatedAt(a);
  }
}

/**
 * The entries in the order the menu shows them: folders first, then documents and presentations
 * together, each group by [orderBy] — names from A to Z, dates from the newest. Entries that tie
 * keep their order.
 */
export function sortEntries(entries: readonly MenuEntry[], orderBy: OrderBy): MenuEntry[] {
  const order = compare(orderBy);
  const folders = entries.filter((entry) => entry.kind === "folder").sort(order);
  const others = entries.filter((entry) => entry.kind !== "folder").sort(order);
  return [...folders, ...others];
}

export function parseOrderBy(value: string | null | undefined): OrderBy {
  return value === "title" || value === "created_at" ? value : "last_updated_at";
}
