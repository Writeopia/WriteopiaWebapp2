import { z } from "zod";

import { api, ApiError } from "~/core/api";

/**
 * Paying with Stripe. The backend (the billing service) creates the Stripe pages; the webapp
 * only sends the user there. Whether the user is premium is still only what
 * `/auth/subscription` says: the Stripe webhook changes it, not the return from Checkout.
 */

/** Only a Stripe page: a backend answer pointing anywhere else is not followed. */
const stripeUrlSchema = z.url({ protocol: /^https$/, hostname: /(^|\.)stripe\.com$/ });

const billingUrlSchema = z.object({ url: stripeUrlSchema });

const billingPricesSchema = z.object({
  defaultCurrency: z.string(),
  /** The currency to show first, chosen by the backend from the languages sent. */
  suggestedCurrency: z.string(),
  prices: z.array(
    z.object({
      currency: z.string(),
      monthlyAmountCents: z.number(),
      /** The price as it is shown ("R$ 24,90"), written by the backend for the languages sent. */
      formatted: z.string(),
    }),
  ),
});

/** The monthly price in each currency it can be paid in. Stripe is the only place it is kept. */
export type BillingPrices = z.infer<typeof billingPricesSchema>;

/** The monthly price in one currency. */
export type BillingPrice = BillingPrices["prices"][number];

/**
 * The currency to pay in: the one the user picked (or the one Stripe locked them in), else the
 * one the backend suggested; only a currency with a price, when the prices are known. Without
 * prices, the picked one still goes to checkout, so a locked currency (422) is not lost; with
 * none, checkout uses the default currency.
 */
export function chosenCurrency(
  prices: BillingPrices | undefined,
  picked: string | null,
): string | undefined {
  if (!prices) return picked ?? undefined;

  const listed = prices.prices.map((each) => each.currency);
  return [picked, prices.suggestedCurrency, prices.defaultCurrency, listed[0]].find(
    (each): each is string => !!each && listed.includes(each),
  );
}

/** The languages of the browser, most preferred first, such as "pt-BR". */
function browserLanguages(): readonly string[] {
  return typeof navigator === "undefined" ? [] : (navigator.languages ?? []);
}

/**
 * The prices, and the currency to show first for [languages]: the backend chooses it, so the web
 * and the apps always agree.
 */
export function getBillingPrices(
  languages: readonly string[] = browserLanguages(),
): Promise<BillingPrices> {
  const query = languages.length > 0 ? { languages: languages.join(",") } : undefined;
  return api.get("/billing/prices", billingPricesSchema, { query });
}

/** The backend keeps the Stripe price for 5 minutes too: no need to ask more often. */
export const billingPricesQuery = {
  queryKey: ["billing", "prices"],
  queryFn: () => getBillingPrices(),
  staleTime: 5 * 60_000,
} as const;

/**
 * The Stripe Checkout page where the signed-in user subscribes, paying in [currency] (ISO 4217);
 * without one, in the default currency of the price.
 *
 * 409: already premium. 422: the user paid before in another currency, see [lockedCurrency].
 */
export async function createCheckout(currency?: string): Promise<string> {
  const body = currency ? { currency } : undefined;
  return (await api.post("/billing/checkout", body, billingUrlSchema)).url;
}

/**
 * The currency a checkout must use, when it failed because the user paid before in that one:
 * Stripe keeps a customer in a single currency. Null for any other failure.
 */
export function lockedCurrency(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  try {
    return z.object({ currency: z.string() }).parse(JSON.parse(error.body)).currency;
  } catch {
    return null;
  }
}

/** Google Play's page of the subscriptions of the Google account of the browser, this one first. */
export const GOOGLE_PLAY_SUBSCRIPTIONS =
  "https://play.google.com/store/account/subscriptions?sku=writeopia_premium&package=io.writeopia";

/** Apple's page of the subscriptions of the signed-in Apple ID (bought in the iOS/macOS app). */
export const APP_STORE_SUBSCRIPTIONS = "https://apps.apple.com/account/subscriptions";

const billingSubscriptionSchema = z.object({
  /** "stripe", "google_play" or "app_store"; none when nothing pays: free, or premium given by hand. */
  source: z.string().nullish(),
  /** Whether it renews at the end of the period; false once cancelled. */
  renews: z.boolean(),
  /** The day the period paid for ends, written by the backend for the languages sent. */
  periodEndText: z.string().nullish(),
});

export type BillingSubscription = z.infer<typeof billingSubscriptionSchema>;

const billingPaymentsSchema = z.object({
  payments: z.array(z.object({ id: z.string(), amountText: z.string(), paidAtText: z.string() })),
});

/** Days and amounts written in English, like the page around them, for the browser's region. */
function dateQuery() {
  const english = browserLanguages().filter((each) => /^en\b/i.test(each));
  return {
    languages: english.length > 0 ? english.join(",") : "en-US",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** Who pays the user's subscription, and until when. Read again on coming back to the page. */
export const billingSubscriptionQuery = {
  queryKey: ["billing", "subscription"],
  queryFn: () =>
    api.get("/billing/subscription", billingSubscriptionSchema, { query: dateQuery() }),
  staleTime: 0,
} as const;

/** What the user paid with Stripe, newest first. Google Play payments are only seen there. */
export const billingPaymentsQuery = {
  queryKey: ["billing", "payments"],
  queryFn: async () =>
    (await api.get("/billing/payments", billingPaymentsSchema, { query: dateQuery() })).payments,
} as const;

/** The Stripe Customer Portal of the signed-in user. 404: no subscription paid with Stripe. */
export async function createBillingPortal(): Promise<string> {
  return (await api.post("/billing/portal", undefined, billingUrlSchema)).url;
}

/** What the user did on the Checkout page, from the address Stripe sent them back to. */
export type CheckoutReturn = "success" | "cancel" | null;

export function checkoutReturn(search: URLSearchParams): CheckoutReturn {
  const value = search.get("checkout");
  return value === "success" || value === "cancel" ? value : null;
}

/** Leaves the app for a Stripe page. An object, so that the tests can replace it. */
export const browser = {
  open(url: string): void {
    window.location.assign(url);
  },
};

/** How long the paywall waits for the webhook after a payment, and how often it asks. */
export const CONFIRM_TIMEOUT_MS = 30_000;
export const CONFIRM_INTERVAL_MS = 2_000;
