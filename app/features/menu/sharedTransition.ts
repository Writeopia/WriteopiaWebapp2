import { useContext } from "react";
import { UNSAFE_ViewTransitionContext, useLocation } from "react-router";

/**
 * The card that grows into the screen it opens, as the shared bounds of the Compose app do.
 * It is a view transition of the browser: the card of a folder or a document on the menu and
 * the screen that it opens carry the same view-transition-name, so the browser morphs one into
 * the other. Going back runs it the other way, and the screen shrinks into its card.
 */

/** The name of the card on the menu and of the screen it opens: the browser morphs them. */
export const SHARED_SCREEN = "wr-shared-screen";
/** The title of a folder: it flies from the card into the breadcrumb of the folder. */
export const SHARED_TITLE = "wr-shared-title";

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
