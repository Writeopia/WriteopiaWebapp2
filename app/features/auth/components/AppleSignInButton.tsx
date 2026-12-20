import { useEffect, useRef } from "react";

import { t } from "~/core/i18n";
import { cn, Spinner } from "~/core/ui";

import { paths } from "../session";

const SCRIPT_URL =
  "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";

/** The Services ID of Sign in with Apple on the web; without it there is no Apple button. */
export const appleServicesId: string | undefined = import.meta.env.VITE_APPLE_SERVICES_ID;

/**
 * Where Apple would send the answer. The popup answers the page itself, but Apple still asks for
 * one of the Return URLs registered on the Services ID, and the backend sends the same one when it
 * exchanges the code.
 */
function redirectUri(): string {
  return import.meta.env.VITE_APPLE_REDIRECT_URI ?? `${window.location.origin}${paths.login}`;
}

type AppleSignInResponse = {
  authorization: { code: string; id_token: string; state?: string };
  /** Only on the first authorization of the app. */
  user?: { email?: string; name?: { firstName?: string; lastName?: string } };
};

type AppleIDAuth = {
  auth: {
    init: (config: {
      clientId: string;
      scope: string;
      redirectURI: string;
      nonce: string;
      usePopup: boolean;
    }) => void;
    signIn: () => Promise<AppleSignInResponse>;
  };
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- extends the browser's Window
  interface Window {
    AppleID?: AppleIDAuth;
  }
}

let scriptLoading: Promise<AppleIDAuth> | null = null;

/** Apple's Sign in with Apple JS, loaded once on first use. */
function loadApple(): Promise<AppleIDAuth> {
  if (window.AppleID) return Promise.resolve(window.AppleID);

  scriptLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.AppleID ? resolve(window.AppleID) : reject(new Error("No Sign in with Apple"));
    script.onerror = () => {
      scriptLoading = null;
      reject(new Error("Sign in with Apple could not load"));
    };
    document.head.appendChild(script);
  });
  return scriptLoading;
}

/**
 * The nonce of one sign-in: its SHA-256 goes to Apple, which puts it in the identity token; the
 * raw value goes to the backend, which checks the two match, so a token can't be replayed.
 */
export type AppleSignInNonce = { raw: string; hashed: string };

/** 32 random bytes, base64url, and the lowercase hex of their SHA-256, as the backend compares. */
export async function createNonce(): Promise<AppleSignInNonce> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return { raw, hashed };
}

/** What the backend needs of Apple's answer. */
export type AppleCredential = {
  identityToken: string;
  authorizationCode: string;
  nonce: string;
  name?: string;
};

/** "Ana Silva", or nothing when Apple shared no name (every sign-in after the first). */
export function displayName(user: AppleSignInResponse["user"]): string | undefined {
  const name = [user?.name?.firstName, user?.name?.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  return name === "" ? undefined : name;
}

/** Closing Apple's popup or refusing in it: nothing to tell the user. */
function isCancelled(error: unknown): boolean {
  const code = (error as { error?: unknown } | null)?.error;
  return code === "popup_closed_by_user" || code === "user_cancelled_authorize";
}

type AppleSignInButtonProps = {
  onCredential: (credential: AppleCredential) => void;
  onError: () => void;
  /** The sign-in runs: a spinner, and no second popup. */
  loading?: boolean;
  disabled?: boolean;
};

/**
 * A "Continue with Apple" button drawn as Apple's guidelines ask (black, white in the dark theme,
 * with the Apple logo). It opens Apple's popup and hands its identity token and one-time code to
 * the caller; nothing from Apple is kept here.
 */
export function AppleSignInButton({
  onCredential,
  onError,
  loading = false,
  disabled = false,
}: AppleSignInButtonProps) {
  // Apple and the nonce are ready before the click: the popup opens only from the click itself,
  // which an await in between could lose (Safari blocks it).
  const apple = useRef<AppleIDAuth | null>(null);
  const nonce = useRef<AppleSignInNonce | null>(null);
  const opened = useRef(false);

  const prepareNonce = () => {
    nonce.current = null;
    void createNonce().then((next) => {
      nonce.current = next;
    });
  };

  useEffect(() => {
    if (!appleServicesId) return;
    let cancelled = false;
    prepareNonce();
    loadApple()
      .then((loaded) => {
        if (!cancelled) apple.current = loaded;
      })
      .catch(() => {
        if (!cancelled) onError();
      });
    return () => {
      cancelled = true;
    };
    // Once: the handlers of the first render are enough to report a script that didn't load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!appleServicesId) return null;
  const clientId = appleServicesId;

  const signIn = () => {
    const appleId = apple.current;
    const current = nonce.current;
    if (opened.current) return;
    if (!appleId || !current) {
      onError();
      return;
    }

    opened.current = true;
    // Each nonce is used once.
    prepareNonce();
    appleId.auth.init({
      clientId,
      scope: "name email",
      redirectURI: redirectUri(),
      nonce: current.hashed,
      usePopup: true,
    });
    appleId.auth
      .signIn()
      .then((response) =>
        onCredential({
          identityToken: response.authorization.id_token,
          authorizationCode: response.authorization.code,
          nonce: current.raw,
          name: displayName(response.user),
        }),
      )
      .catch((error: unknown) => {
        if (!isCancelled(error)) onError();
      })
      .finally(() => {
        opened.current = false;
      });
  };

  return (
    <button
      type="button"
      onClick={signIn}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-testid="apple-sign-in"
      className={cn(
        "inline-flex h-10 w-full items-center justify-center gap-2 rounded-full px-4",
        "bg-black text-sm font-medium text-white transition hover:brightness-125",
        "dark:bg-white dark:text-black dark:hover:brightness-90",
        "disabled:cursor-not-allowed disabled:opacity-50",
      )}
    >
      {loading ? <Spinner size={16} /> : <AppleLogo />}
      {t("continueWithApple")}
    </button>
  );
}

function AppleLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}
