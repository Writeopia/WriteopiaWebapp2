import type { BillingPrice } from "./billing";

/**
 * The download page of the native apps, on the landing page (WriteopiaLandingPage, route
 * /download). Their offline space is free and needs no account.
 */
export const APPS_DOWNLOAD_URL = "https://writeopia.io/download";

/**
 * The monthly price, like "$4.99" or "R$ 24,90"; null without one. The amount is in the minor unit
 * of the currency, so it is divided by as many tens as the currency has decimals (none for JPY).
 * Without a locale it is written the way the browser writes money.
 */
export function formatMonthlyPrice(
  price: Pick<BillingPrice, "monthlyAmountCents" | "currency"> | undefined,
  locale?: string,
): string | null {
  if (!price) return null;

  try {
    const format = new Intl.NumberFormat(locale, { style: "currency", currency: price.currency });
    const decimals = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(price.monthlyAmountCents / 10 ** decimals);
  } catch {
    // An unknown currency code: better no price than a wrong one.
    return null;
  }
}
