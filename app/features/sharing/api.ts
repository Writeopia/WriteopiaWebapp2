import { z } from "zod";

import { api } from "~/core/api";

/**
 * Who may open an item (a presentation, later a document): ItemAccessResponses.kt of the backend.
 */
export const itemAccessSchema = z.object({
  /** "public" (anyone with the link) or "workspace". */
  visibility: z.string(),
  /** What "Copy link" copies: opens the item for whoever may open it. */
  link: z.string(),
  /** The people outside the workspace it is shared with. They can only view it. */
  people: z
    .array(z.object({ id: z.string(), email: z.string(), createdAt: z.number().default(0) }))
    .default([]),
});

export type ItemAccess = z.infer<typeof itemAccessSchema>;

const sharedPresentationSchema = z.object({
  id: z.string(),
  title: z.string(),
  sharedBy: z.string().nullish(),
  /** The public link, or a temporary one: never kept. */
  url: z.string(),
});

export type SharedPresentation = z.infer<typeof sharedPresentationSchema>;

/**
 * A presentation for the signed-in user, who may be of another workspace and have no subscription.
 * Answers 404 when it isn't shared with the email of the account, like when it doesn't exist.
 */
export async function getSharedPresentation(
  presentationId: string,
  signal?: AbortSignal,
): Promise<SharedPresentation> {
  return api.get(
    `/docs/shared/presentation/${encodeURIComponent(presentationId)}`,
    sharedPresentationSchema,
    { signal },
  );
}
