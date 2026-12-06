import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ApiError } from "~/core/api";

import { apiUrl, aSubscription } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { getSubscription } from "./api";
import { formatMonthlyPrice } from "./paywall";

describe("getSubscription", () => {
  it("asks the backend whether the user has a subscription", async () => {
    server.use(
      http.get(apiUrl("/auth/subscription"), () => HttpResponse.json(aSubscription(false))),
    );

    expect(await getSubscription()).toEqual({
      premium: false,
      tier: "FREE",
    });
  });

  it("answers a subscription", async () => {
    server.use(
      http.get(apiUrl("/auth/subscription"), () => HttpResponse.json(aSubscription(true))),
    );

    expect((await getSubscription()).premium).toBe(true);
  });

  it("fails without a session", async () => {
    await expect(getSubscription()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("formatMonthlyPrice", () => {
  it("writes the Stripe price in its currency, from the minor unit", () => {
    expect(formatMonthlyPrice({ monthlyAmountCents: 499, currency: "USD" }, "en-US")).toBe("$4.99");
    expect(formatMonthlyPrice({ monthlyAmountCents: 1000, currency: "EUR" }, "de-DE")).toBe(
      "10,00\u00a0€",
    );
    expect(formatMonthlyPrice({ monthlyAmountCents: 2490, currency: "BRL" }, "pt-BR")).toBe(
      "R$\u00a024,90",
    );
  });

  it("divides by the decimals of the currency", () => {
    expect(formatMonthlyPrice({ monthlyAmountCents: 500, currency: "JPY" }, "en-US")).toBe("¥500");
    expect(formatMonthlyPrice({ monthlyAmountCents: 1500, currency: "KWD" }, "en-US")).toBe(
      "KWD\u00a01.500",
    );
  });

  it("has no price without one, or for a currency it does not know", () => {
    expect(formatMonthlyPrice(undefined)).toBeNull();
    expect(formatMonthlyPrice({ monthlyAmountCents: 499, currency: "not a code" })).toBeNull();
  });
});
