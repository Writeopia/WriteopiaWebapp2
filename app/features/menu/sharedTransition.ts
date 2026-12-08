import { useContext } from "react";
import { UNSAFE_ViewTransitionContext, useLocation } from "react-router";

import { appPaths } from "./paths";

/**
 * The card that grows into the screen it opens, as the shared bounds of the Compose app do.
 * It is a view transition of the browser: the card of a folder or a document on the menu and
 * the screen that it opens carry the same view-transition-name, so the browser morphs one into
 * the other. Going back runs it the other way, and the screen shrinks into its card.
 */

/**
 * The surface of the card on the menu and of the screen it opens: the browser morphs one into
 * the other. Only the surface moves: what is on the card and on the screen stays where it is
 * and fades (SHARED_CARD_CONTENT, SHARED_SCREEN_CONTENT), but for the header and the title.
 */
export const SHARED_SCREEN = "wr-shared-screen";
/** What is on the card, out of its surface: it fades where it is. */
export const SHARED_CARD_CONTENT = "wr-shared-card-content";
/** What is on the screen, out of its surface: it fades where it is. */
export const SHARED_SCREEN_CONTENT = "wr-shared-screen-content";
/** The title: it flies from the card into the breadcrumb of a folder or the title of a document. */
export const SHARED_TITLE = "wr-shared-title";
/** The header of a document, a picture or a band of color: it grows from the card. */
export const SHARED_HEADER = "wr-shared-header";

/** A picture, or a band of color with the color of the title written over it. */
export type SharedHeader = { imageUrl: string } | { color: string; textColor: string };

/**
 * What a card shows of a document, handed to the document with the navigation. The document is
 * read only once its screen is open; until then its screen draws this title and header where
 * the editor will, so the card has somewhere to grow into.
 */
export type SharedDocument = { title: string; header: SharedHeader | null };

export function sharedDocumentState(document: SharedDocument) {
  return { sharedDocument: document };
}

/** What the card handed in the state of the navigation, if the document was opened by one. */
export function sharedDocumentOf(state: unknown): SharedDocument | null {
  if (typeof state !== "object" || state === null || !("sharedDocument" in state)) return null;
  const shared = state.sharedDocument;
  if (typeof shared !== "object" || shared === null) return null;
  if (!("title" in shared) || typeof shared.title !== "string") return null;
  return { title: shared.title, header: "header" in shared ? headerOf(shared.header) : null };
}

function headerOf(header: unknown): SharedHeader | null {
  if (typeof header !== "object" || header === null) return null;
  if ("imageUrl" in header && typeof header.imageUrl === "string") {
    return { imageUrl: header.imageUrl };
  }
  if (
    "color" in header &&
    typeof header.color === "string" &&
    "textColor" in header &&
    typeof header.textColor === "string"
  ) {
    return { color: header.color, textColor: header.textColor };
  }
  return null;
}

type Pair = { deep: string; shallow: string };

/**
 * The pairs of screens linked by a card: `deep` is the screen a card opens, `shallow` the menu
 * where that card is. They are kept so that the back button of the browser, which repeats the
 * transition backwards, finds its card again.
 */
const pairs = new Set<string>();
const pairKey = (deep: string, shallow: string) => `${deep}\n${shallow}`;

/** Called before the navigation that opens `deep` from its card on `shallow`, or goes back. */
export function linkScreens(deep: string, shallow: string) {
  pairs.add(pairKey(deep, shallow));
}

/** The pair of screens of the transition running now, if it is between a card and its screen. */
function useActivePair(): Pair | null {
  const context = useContext(UNSAFE_ViewTransitionContext);
  if (!context.isTransitioning) return null;

  const current = context.currentLocation.pathname;
  const next = context.nextLocation.pathname;
  if (pairs.has(pairKey(next, current))) return { deep: next, shallow: current };
  if (pairs.has(pairKey(current, next))) return { deep: current, shallow: next };
  return null;
}

/**
 * Whether the transition running now opens a document or a folder from its card, or closes a
 * screen back into its card: each moves at its own pace (app.css), told apart by
 * `data-wr-shared` on <html>. A document opens slower than a folder: it grows to a larger page.
 */
export function useSharedDirection(): "open-document" | "open-folder" | "close" | null {
  const context = useContext(UNSAFE_ViewTransitionContext);
  const pair = useActivePair();
  if (!pair || !context.isTransitioning) return null;
  if (context.nextLocation.pathname !== pair.deep) return "close";
  return pair.deep.startsWith(appPaths.folder("")) ? "open-folder" : "open-document";
}

/** True on the screen that a card opens (or that shrinks back into it) while it transitions. */
export function useIsSharedScreen(): boolean {
  const pathname = useLocation().pathname;
  return useActivePair()?.deep === pathname;
}

/** True on the card that opens `href` while it grows into its screen (or the screen into it). */
export function useIsSharedCard(href: string): boolean {
  const pathname = useLocation().pathname;
  const pair = useActivePair();
  return pair?.deep === href && pair.shallow === pathname;
}
