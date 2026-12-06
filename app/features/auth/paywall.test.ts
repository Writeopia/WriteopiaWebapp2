import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ApiError } from "~/core/api";

import { apiUrl, aSubscription } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { getSubscription } from "./api";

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
