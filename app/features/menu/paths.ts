import { ROOT_FOLDER_ID } from "~/core/models";
import type { WebPresentation } from "~/features/presentations/api";

/** The addresses of the screens inside the app. */
export const appPaths = {
  home: `/app/folder/${ROOT_FOLDER_ID}`,
  folder: (folderId: string) => `/app/folder/${encodeURIComponent(folderId)}`,
  favorites: "/app/favorites",
  tag: (tagId: string) => `/app/tag/${encodeURIComponent(tagId)}`,
  document: (documentId: string) => `/app/document/${encodeURIComponent(documentId)}`,
  graph: "/app/graph",
  search: "/app/search",
  notifications: "/app/notifications",
  /** "New → Presentation": the presentation goes in [folderId]. */
  presentationAssistant: (folderId: string) =>
    `/app/presentation-assistant?folderId=${encodeURIComponent(folderId)}`,
} as const;

/**
 * Where a presentation opens, in a new tab: its public link, or while it is private a page of the
 * app that asks the backend for a temporary one. It names the workspace: the other tab could be
 * working in another one by the time it loads.
 */
export function presentationHref(
  workspaceId: string,
  { id, url }: Pick<WebPresentation, "id" | "url">,
): string {
  if (url !== "") return url;
  return `/app/presentation/${encodeURIComponent(id)}?workspaceId=${encodeURIComponent(workspaceId)}`;
}
