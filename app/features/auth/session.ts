import { redirect } from "react-router";

import type { User, Workspace } from "~/core/models";
import { queryClient } from "~/core/query/queryClient";
import { readPreference, removePreference, writePreference } from "~/core/storage";
import {
  clearSelectedWorkspace,
  getSelectedWorkspaceId,
  workspacesQuery,
} from "~/features/workspaces/api";

import { findSessionUser, getSessionUser, getSubscription, type Subscription } from "./api";

/**
 * Who is signed in, and the guards the routes put in their loaders. The session itself is in
 * HttpOnly cookies; what is kept here is only the user the backend answered with.
 */

export const sessionUserKey = ["session", "user"] as const;
export const subscriptionKey = ["session", "subscription"] as const;

const USER_STALE_MS = 5 * 60_000;

/**
 * The page cannot read the session cookies, so the browser keeps a note that it was signed in
 * the last time. Without the note the login opens right away, without waiting for the backend.
 */
const SESSION_HINT_KEY = "writeopia.signedIn";

/** Whether this browser was signed in the last time it was here. Not a proof of a session. */
export function hasSessionHint(): boolean {
  return readPreference(SESSION_HINT_KEY) !== null;
}

/** The signed-in user, or null. Throws when the backend cannot be reached. */
export async function loadSessionUser(): Promise<User | null> {
  const user = await queryClient.fetchQuery({
    queryKey: sessionUserKey,
    queryFn: getSessionUser,
    staleTime: USER_STALE_MS,
  });

  if (user) writePreference(SESSION_HINT_KEY, "1");
  return user;
}

/**
 * Asks who is signed in from a screen that opened without asking: a browser with no hint may
 * still have a session (storage was cleared, or it signed in before the hint existed).
 */
export async function findSessionQuietly(): Promise<User | null> {
  const user = await findSessionUser();
  if (user) setSessionUser(user);
  return user;
}

/** Records the user of a session that just started. */
export function setSessionUser(user: User): void {
  queryClient.setQueryData(sessionUserKey, user);
  // A new session asks again whether it may use the cloud.
  queryClient.removeQueries({ queryKey: subscriptionKey });
  writePreference(SESSION_HINT_KEY, "1");
}

/** Forgets everything about the session that ended: the user, the cache, the workspace. */
export function clearSession(): void {
  queryClient.clear();
  clearSelectedWorkspace();
  removePreference(SESSION_HINT_KEY);
}

/**
 * Whether the signed-in user has a subscription. Asked once per page (and again after each
 * sign-in): the answer only changes when the user subscribes, and the paywall asks again then.
 * Throws when the backend cannot be reached or answers with an error.
 */
export const subscriptionQuery = {
  queryKey: subscriptionKey,
  queryFn: getSubscription,
  staleTime: Infinity,
} as const;

export function loadSubscription(): Promise<Subscription> {
  return queryClient.fetchQuery(subscriptionQuery);
}

/**
 * Asks the backend again, past the cached answer: for "I've subscribed, check again". A premium
 * answer also makes the cached user stale: it may have been read before the payment, with the
 * free tier, and the app (settings) shows that tier.
 */
export async function recheckSubscription(): Promise<Subscription> {
  const subscription = await queryClient.fetchQuery({ ...subscriptionQuery, staleTime: 0 });
  if (subscription.premium) await queryClient.invalidateQueries({ queryKey: sessionUserKey });
  return subscription;
}

/** Whether the user may go in. A failure to ask is a no: the paywall says so and retries. */
async function hasSubscription(): Promise<boolean> {
  return loadSubscription()
    .then((subscription) => subscription.premium)
    .catch(() => false);
}

export const paths = {
  start: "/",
  login: "/auth/login",
  register: "/auth/register",
  registerCode: "/auth/register/code",
  registerDetails: "/auth/register/details",
  confirmEmail: "/auth/confirm-email",
  forgotPassword: "/auth/forgot-password",
  forgotPasswordCode: "/auth/forgot-password/code",
  forgotPasswordNew: "/auth/forgot-password/new",
  resetPassword: "/auth/reset-password",
  workspaces: "/workspaces",
  workspaceAssistant: "/workspaces/new",
  accountDeletionStarted: "/account-deletion-started",
  paywall: "/subscribe",
  backToApp: "/back-to-app",
  app: "/app",
} as const;

/**
 * Where the app goes when it opens: the login without a session, the paywall without a
 * subscription, the choice of a workspace when none is selected (or the selected one is gone),
 * the app otherwise.
 */
export function decideStart(
  user: User | null,
  premium: boolean,
  workspaces: Workspace[],
  selectedWorkspaceId: string | null,
): string {
  if (!user) return paths.login;
  if (!premium) return paths.paywall;
  if (!workspaces.some((workspace) => workspace.id === selectedWorkspaceId)) {
    return paths.workspaces;
  }
  return paths.app;
}

const RETURN_KEY = "writeopia.returnTo";

/**
 * Remembers a page to come back to after signing in, or creating an account, in this tab. Only
 * pages of shared items: they are what someone without an account or a subscription opens.
 */
export function rememberReturn(path: string): void {
  try {
    window.sessionStorage.setItem(RETURN_KEY, path);
  } catch {
    // The link of the invitation still opens it once signed in.
  }
}

/** The page to come back to, once: it is forgotten when read. */
function takeReturn(): string | null {
  try {
    const path = window.sessionStorage.getItem(RETURN_KEY);
    window.sessionStorage.removeItem(RETURN_KEY);
    return path?.startsWith("/shared/") ? path : null;
  } catch {
    return null;
  }
}

/**
 * Where the start goes once it knows the user: the subscription is only asked of a signed-in
 * user, and the workspaces only of one who has a subscription. Someone who signed in to open a
 * shared item goes to it, with neither.
 */
export async function findStart(user: User | null): Promise<string> {
  if (!user) return decideStart(null, false, [], null);
  const returnTo = takeReturn();
  if (returnTo) return returnTo;
  if (!(await hasSubscription())) return decideStart(user, false, [], null);

  const workspaces = await queryClient.fetchQuery(workspacesQuery);
  return decideStart(user, true, workspaces, getSelectedWorkspaceId());
}

/**
 * For the routes that need a session but not a subscription (the paywall, the password):
 * answers the user, or sends to the login, to come back to [returnTo] if given.
 */
export async function requireSignedIn(returnTo?: string): Promise<User> {
  const user = await loadSessionUser();
  if (!user && returnTo !== undefined) rememberReturn(returnTo);
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- how React Router redirects
  if (!user) throw redirect(paths.login);
  return user;
}

/**
 * For the routes that need a session with a subscription: answers the user, sends a guest to
 * the login and a user without a subscription (or whose subscription could not be asked) to the
 * paywall.
 */
export async function requireSession(): Promise<User> {
  const user = await requireSignedIn();
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- how React Router redirects
  if (!(await hasSubscription())) throw redirect(paths.paywall);
  return user;
}

/** For the routes of the app: answers the user and the workspace being worked in. */
export async function requireWorkspace(): Promise<{ user: User; workspace: Workspace }> {
  const user = await requireSession();
  const workspaces = await queryClient.fetchQuery(workspacesQuery);
  const selectedId = getSelectedWorkspaceId();
  const workspace = workspaces.find((candidate) => candidate.id === selectedId);

  // eslint-disable-next-line @typescript-eslint/only-throw-error -- how React Router redirects
  if (!workspace) throw redirect(paths.workspaces);
  return { user, workspace };
}

/** For the sign-in and sign-up routes: someone already signed in goes to the app. */
export async function guestOnly(): Promise<null> {
  // The screen opens at once for a browser that was not signed in; its layout asks afterwards.
  if (!hasSessionHint()) return null;

  // When the backend cannot be reached the screen still opens; its own request will say so.
  const user = await loadSessionUser().catch(() => null);

  // eslint-disable-next-line @typescript-eslint/only-throw-error -- how React Router redirects
  if (user) throw redirect(paths.start);
  return null;
}
