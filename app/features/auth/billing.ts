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
  prices: z.array(z.object({ currency: z.string(), monthlyAmountCents: z.number() })),
});

/** The monthly price in each currency it can be paid in. Stripe is the only place it is kept. */
export type BillingPrices = z.infer<typeof billingPricesSchema>;

/** The monthly price in one currency. */
export type BillingPrice = BillingPrices["prices"][number];

export function getBillingPrices(): Promise<BillingPrices> {
  return api.get("/billing/prices", billingPricesSchema);
}

/** The backend keeps the Stripe price for 5 minutes too: no need to ask more often. */
export const billingPricesQuery = {
  queryKey: ["billing", "prices"],
  queryFn: getBillingPrices,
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

/** The countries that pay in euros (2026). */
const EURO_REGIONS = new Set([
  "AT",
  "BE",
  "BG",
  "CY",
  "DE",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PT",
  "SI",
  "SK",
  "AD",
  "MC",
  "SM",
  "VA",
  "ME",
  "XK",
]);

/** Languages spoken (almost) only in the euro area, for a browser language without a country. */
const EURO_LANGUAGES = new Set([
  "de",
  "fr",
  "it",
  "nl",
  "fi",
  "el",
  "sk",
  "sl",
  "et",
  "lv",
  "lt",
  "ga",
  "mt",
  "hr",
  "lb",
]);

/**
 * The currency to show first, guessed from the languages of the browser: Brazil pays in BRL,
 * the euro area in EUR, the rest in [fallback] (the default currency of the price). The first
 * language that names a country decides; one without a country counts only when it is spoken in
 * a single currency ("pt" is taken as Brazil). Only a currency in [available] is answered.
 */
export function preferredCurrency(
  available: readonly string[],
  fallback: string,
  languages: readonly string[] = typeof navigator === "undefined" ? [] : navigator.languages,
): string {
  const offered = (currency: string) => (available.includes(currency) ? currency : fallback);

  for (const tag of languages) {
    let locale: Intl.Locale;
    try {
      locale = new Intl.Locale(tag);
    } catch {
      continue;
    }

    const { language, region } = locale;
    if (region) {
      if (region === "BR") return offered("BRL");
      if (EURO_REGIONS.has(region)) return offered("EUR");
      if (region === "US") return offered("USD");
      return fallback;
    }
    if (language === "pt") return offered("BRL");
    if (EURO_LANGUAGES.has(language)) return offered("EUR");
  }

  return fallback;
}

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
