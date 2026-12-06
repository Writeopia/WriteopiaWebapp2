import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ApiError } from "~/core/api";

import { apiUrl, billingPrices } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { chosenCurrency, getBillingPrices, lockedCurrency } from "./billing";

describe("chosenCurrency", () => {
  it("is the one picked, else the suggested one, among those with a price", () => {
    expect(chosenCurrency(billingPrices("BRL"), null)).toBe("BRL");
    expect(chosenCurrency(billingPrices("BRL"), "EUR")).toBe("EUR");
    expect(chosenCurrency(billingPrices("BRL"), "JPY")).toBe("BRL");
  });

  it("never a suggestion without a price", () => {
    expect(chosenCurrency(billingPrices("JPY"), null)).toBe("USD");
    const noDefault = { ...billingPrices("JPY"), defaultCurrency: "GBP" };
    expect(chosenCurrency(noDefault, null)).toBe("BRL");
  });

  it("keeps the one picked without prices, so a locked currency is not lost", () => {
    expect(chosenCurrency(undefined, "EUR")).toBe("EUR");
    expect(chosenCurrency(undefined, null)).toBeUndefined();
  });
});

describe("getBillingPrices", () => {
  it("sends the browser languages, and reads the currency the backend suggests", async () => {
    let languages: string | null = null;
    server.use(
      http.get(apiUrl("/billing/prices"), ({ request }) => {
        languages = new URL(request.url).searchParams.get("languages");
        return HttpResponse.json(billingPrices("BRL"));
      }),
    );

    const prices = await getBillingPrices(["pt-BR", "en"]);

    expect(languages).toBe("pt-BR,en");
    expect(prices.suggestedCurrency).toBe("BRL");
  });

  it("sends no languages when there are none", async () => {
    let url = "";
    server.use(
      http.get(apiUrl("/billing/prices"), ({ request }) => {
        url = request.url;
        return HttpResponse.json(billingPrices());
      }),
    );

    await getBillingPrices([]);

    expect(new URL(url).searchParams.has("languages")).toBe(false);
  });
});

describe("lockedCurrency", () => {
  it("reads the currency of a 422 from checkout, and nothing else", () => {
    expect(lockedCurrency(new ApiError(422, "", '{"currency":"BRL"}'))).toBe("BRL");
    expect(lockedCurrency(new ApiError(422, "", "not json"))).toBeNull();
    expect(lockedCurrency(new ApiError(409, "", '{"currency":"BRL"}'))).toBeNull();
    expect(lockedCurrency(new Error("offline"))).toBeNull();
    expect(lockedCurrency(null)).toBeNull();
  });
});
