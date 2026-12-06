import { describe, expect, it } from "vitest";

import { ApiError } from "~/core/api";

import { lockedCurrency, preferredCurrency } from "./billing";

const ALL = ["BRL", "EUR", "USD"];

describe("preferredCurrency", () => {
  it("guesses the currency from the country of the browser language", () => {
    expect(preferredCurrency(ALL, "USD", ["pt-BR"])).toBe("BRL");
    expect(preferredCurrency(ALL, "USD", ["de-DE"])).toBe("EUR");
    expect(preferredCurrency(ALL, "USD", ["pt-PT"])).toBe("EUR");
    expect(preferredCurrency(ALL, "USD", ["en-IE"])).toBe("EUR");
    expect(preferredCurrency(ALL, "USD", ["en-US"])).toBe("USD");
  });

  it("lets the first language with a country decide, the default for other countries", () => {
    expect(preferredCurrency(ALL, "USD", ["es-MX", "es"])).toBe("USD");
    expect(preferredCurrency(ALL, "USD", ["en-GB", "pt-BR"])).toBe("USD");
    expect(preferredCurrency(ALL, "EUR", ["ja-JP"])).toBe("EUR");
  });

  it("reads a language without a country only when it is spoken in one currency", () => {
    expect(preferredCurrency(ALL, "USD", ["pt"])).toBe("BRL");
    expect(preferredCurrency(ALL, "USD", ["fr"])).toBe("EUR");
    expect(preferredCurrency(ALL, "USD", ["en", "de-AT"])).toBe("EUR");
    expect(preferredCurrency(ALL, "USD", ["en"])).toBe("USD");
    expect(preferredCurrency(ALL, "USD", [])).toBe("USD");
  });

  it("answers only a currency the price is sold in", () => {
    expect(preferredCurrency(["USD", "EUR"], "USD", ["pt-BR"])).toBe("USD");
    expect(preferredCurrency(ALL, "USD", ["not a language!", "fr-FR"])).toBe("EUR");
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
