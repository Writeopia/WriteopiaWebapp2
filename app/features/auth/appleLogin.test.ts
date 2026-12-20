import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { aUser } from "../../../test/fixtures";
import { apiUrl } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { loginWithApple } from "./api";
import { createNonce, displayName } from "./components/AppleSignInButton";

const route = apiUrl("/auth/login/apple/web");

const credential = {
  identityToken: "apple-token",
  authorizationCode: "apple-code",
  nonce: "raw-nonce",
  name: "Ana Silva",
};

describe("loginWithApple", () => {
  it("signs in with Apple's token, code, the raw nonce and the name", async () => {
    let received: unknown = null;
    server.use(
      http.post(route, async ({ request }) => {
        received = await request.json();
        return HttpResponse.json({ writeopiaUser: aUser(), enabled: true });
      }),
    );

    const result = await loginWithApple(credential);

    expect(received).toEqual(credential);
    expect(result).toEqual({ kind: "signedIn", user: aUser() });
  });

  it("asks for a sign-up when the Apple ID has no account yet", async () => {
    const signUp = {
      signUpToken: "sign-up-token",
      email: "x7@privaterelay.appleid.com",
      name: "",
      suggestedUsername: "ana_silva",
    };
    server.use(http.post(route, () => HttpResponse.json(signUp, { status: 422 })));

    expect(await loginWithApple(credential)).toEqual({ kind: "signUpRequired", signUp });
  });

  it("creates the account with the sign-up token", async () => {
    let received: unknown = null;
    server.use(
      http.post(route, async ({ request }) => {
        received = await request.json();
        return HttpResponse.json({ writeopiaUser: aUser(), enabled: true });
      }),
    );
    const account = { signUpToken: "sign-up-token", username: "ana", acceptedLegalVersion: "v" };

    expect(await loginWithApple(account)).toEqual({ kind: "signedIn", user: aUser() });
    expect(received).toEqual(account);
  });

  it("tells a taken username apart, and the other refusals", async () => {
    server.use(http.post(route, () => new HttpResponse("Username taken", { status: 409 })));
    expect(
      await loginWithApple({ signUpToken: "t", username: "ana", acceptedLegalVersion: "v" }),
    ).toEqual({ kind: "usernameTaken" });

    server.use(http.post(route, () => new HttpResponse("Invalid", { status: 401 })));
    expect(await loginWithApple(credential)).toEqual({ kind: "invalidCredentials" });

    server.use(http.post(route, () => new HttpResponse("Deleting", { status: 403 })));
    expect(await loginWithApple(credential)).toEqual({ kind: "deletionPending" });
  });
});

describe("createNonce", () => {
  it("is a new base64url value each time, with the hex SHA-256 of it", async () => {
    const first = await createNonce();
    const second = await createNonce();

    expect(first.raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.raw).not.toBe(second.raw);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(first.raw));
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(first.hashed).toBe(hex);
  });
});

describe("displayName", () => {
  it("joins the parts Apple shared, and is nothing without them", () => {
    expect(displayName({ name: { firstName: "Ana", lastName: "Silva" } })).toBe("Ana Silva");
    expect(displayName({ name: { firstName: " Ana " } })).toBe("Ana");
    expect(displayName({ name: { firstName: "", lastName: "" } })).toBeUndefined();
    expect(displayName(undefined)).toBeUndefined();
  });
});
