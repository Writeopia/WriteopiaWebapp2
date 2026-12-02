import { z } from "zod";

import { api } from "~/core/api";
import { documentSchema, type Icon } from "~/core/models";

/**
 * The search of a workspace (SearchApi.kt). A document found by its words comes with the step it was found in as its only
 * content. PREMIUM only: a FREE user gets a 403.
 */

const searchResponseSchema = z.object({
  documents: z.array(documentSchema).default([]),
});

/** At most this many documents are shown, like SearchRepository.kt. */
export const SEARCH_RESULTS_LIMIT = 12;

export type SearchResult = {
  kind: "document";
  id: string;
  title: string;
  icon: Icon | null;
  /** The text the query was found in, when it was found by its words. */
  snippet: string | null;
};

export async function searchWorkspace(
  workspaceId: string,
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const response = await api.get(
    `/docs/workspace/${encodeURIComponent(workspaceId)}/document/search`,
    searchResponseSchema,
    { query: { q: query }, signal },
  );

  return response.documents
    .filter((document) => !document.deleted)
    .slice(0, SEARCH_RESULTS_LIMIT)
    .map((document): SearchResult => {
      const snippet = document.content[0]?.text?.trim();
      return {
        kind: "document",
        id: document.id,
        title: document.title,
        icon: document.icon,
        // A blank step is no snippet: the document was found by its title.
        snippet: snippet === "" ? null : (snippet ?? null),
      };
    });
}
