import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { createRoutesStub, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "~/core/query/queryClient";
import type * as Billing from "~/features/auth/billing";
import { browser } from "~/features/auth/billing";
import { APPS_DOWNLOAD_URL } from "~/features/auth/paywall";
import { paths } from "~/features/auth/session";

import { aUser, aWorkspace } from "../../test/fixtures";
import { apiUrl, aSubscription, billingPrices, signedIn } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import Login from "./auth/login";
import Paywall, { clientLoader as paywallLoader } from "./paywall";
import { clientLoader as startLoader } from "./start";

// The wait for the Stripe webhook after a payment, made short.
vi.mock("~/features/auth/billing", async (importOriginal) => ({
  ...(await importOriginal<typeof Billing>()),
  CONFIRM_INTERVAL_MS: 20,
  CONFIRM_TIMEOUT_MS: 150,
}));

const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/cs_test_123";
const SUBSCRIBE = "Subscribe for $4.99 per month";
const CHECK_FAILED = "Could not check your subscription. Please try again.";
/** A backend that cannot be reached is asked once more, a second later. */
const RETRIED = { timeout: 4000 };

function Destination() {
  const location = useLocation();
  return <p>at {location.pathname}</p>;
}

/** The login, the start and the paywall as the app wires them; the app and the workspaces end. */
function renderFlow(path: string) {
  const Stub = createRoutesStub([
    { path: paths.login, Component: Login },
    { path: paths.start, loader: startLoader, Component: () => null },
    { path: paths.paywall, loader: paywallLoader, Component: Paywall },
    { path: paths.app, Component: Destination },
    { path: paths.workspaces, Component: Destination },
  ]);

  return render(
    <QueryClientProvider client={queryClient}>
      <Stub initialEntries={[path]} />
    </QueryClientProvider>,
  );
}

function backend({ premium }: { premium: () => boolean }) {
  server.use(...signedIn(aUser()));
  server.use(
    http.get(apiUrl("/auth/subscription"), () => HttpResponse.json(aSubscription(premium()))),
    http.post(apiUrl("/auth/login/web"), () =>
      HttpResponse.json({ writeopiaUser: aUser(), enabled: true }),
    ),
    http.get(apiUrl("/workspace/user"), () => HttpResponse.json([aWorkspace()])),
  );
}

async function signIn() {
  await userEvent.type(screen.getByLabelText("Email or username"), "ana");
  await userEvent.type(screen.getByLabelText("Password"), "secret");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("after signing in", () => {
  it("a user with a subscription goes on as before", async () => {
    backend({ premium: () => true });
    renderFlow(paths.login);

    await signIn();

    expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
  });

  it("a user without a subscription gets the paywall", async () => {
    backend({ premium: () => false });
    renderFlow(paths.login);

    await signIn();

    expect(await screen.findByRole("heading", { name: "Subscribe to Writeopia" })).toBeVisible();
    expect(await screen.findByText("$4.99 per month")).toBeVisible();
  });
});

describe("Paywall", () => {
  it("sends a user without a session to the login", async () => {
    renderFlow(paths.paywall);

    expect(await screen.findByLabelText("Email or username")).toBeVisible();
  });

  it("lets a user who already subscribed go on", async () => {
    backend({ premium: () => true });
    renderFlow(paths.paywall);

    expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
  });

  it("recommends the apps, with their download page", async () => {
    backend({ premium: () => false });
    renderFlow(paths.paywall);

    const link = await screen.findByRole("link", { name: "Download the apps" });
    expect(link).toHaveAttribute("href", APPS_DOWNLOAD_URL);
  });

  it("asks again, and goes on once the user subscribed", async () => {
    let premium = false;
    backend({ premium: () => premium });
    renderFlow(paths.paywall);
    const checkAgain = await screen.findByRole("button", { name: "I've subscribed – check again" });

    await userEvent.click(checkAgain);
    expect(
      await screen.findByText("We couldn't find a subscription for this account yet."),
    ).toBeVisible();

    premium = true;
    await userEvent.click(checkAgain);
    expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
  });

  it("shows an error and a retry when the check fails, and keeps the user out", async () => {
    backend({ premium: () => false });
    renderFlow(paths.paywall);
    const checkAgain = await screen.findByRole("button", { name: "I've subscribed – check again" });
    server.use(http.get(apiUrl("/auth/subscription"), () => HttpResponse.error()));

    await userEvent.click(checkAgain);

    expect(await screen.findByText(CHECK_FAILED, {}, RETRIED)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByText(/^at /)).not.toBeInTheDocument();
  });

  it("hides the price when the backend cannot be reached", async () => {
    server.use(...signedIn(aUser()));
    server.use(
      http.get(apiUrl("/auth/subscription"), () => HttpResponse.error()),
      http.get(apiUrl("/billing/prices"), () => HttpResponse.error()),
    );
    renderFlow(paths.paywall);

    expect(await screen.findByText(CHECK_FAILED, {}, RETRIED)).toBeVisible();
    expect(screen.queryByText(/per month/)).not.toBeInTheDocument();
  });

  it("signs out to the login", async () => {
    backend({ premium: () => false });
    server.use(http.post(apiUrl("/auth/logout/web"), () => new HttpResponse("Logged out")));
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByLabelText("Email or username")).toBeVisible();
  });
});

describe("Paying with Stripe", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function stubBrowser() {
    return vi.spyOn(browser, "open").mockImplementation(() => undefined);
  }

  it("sends the user to the Stripe Checkout page", async () => {
    backend({ premium: () => false });
    server.use(
      http.post(apiUrl("/billing/checkout"), () => HttpResponse.json({ url: CHECKOUT_URL })),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: SUBSCRIBE }));

    await waitFor(() => expect(open).toHaveBeenCalledWith(CHECKOUT_URL));
  });

  it("starts on the currency the backend suggests, with the price as the backend wrote it", async () => {
    backend({ premium: () => false });
    const prices = billingPrices("BRL");
    prices.prices = prices.prices.map((each) =>
      each.currency === "BRL" ? { ...each, formatted: "R$ 24,90" } : each,
    );
    server.use(http.get(apiUrl("/billing/prices"), () => HttpResponse.json(prices)));
    renderFlow(paths.paywall);

    const currencies = await screen.findByRole("group", { name: "Currency" });
    expect(within(currencies).getByRole("button", { name: "BRL" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("R$ 24,90 per month")).toBeVisible();
  });

  it("shows the Stripe price in each currency and pays in the one picked", async () => {
    backend({ premium: () => false });
    let sent: unknown = null;
    server.use(
      http.post(apiUrl("/billing/checkout"), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ url: CHECKOUT_URL });
      }),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    const currencies = await screen.findByRole("group", { name: "Currency" });
    expect(within(currencies).getByRole("button", { name: "USD" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await userEvent.click(within(currencies).getByRole("button", { name: "BRL" }));
    expect(screen.getByText("R$24.90 per month")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Subscribe for R$24.90 per month" }));

    await waitFor(() => expect(open).toHaveBeenCalledWith(CHECKOUT_URL));
    expect(sent).toEqual({ currency: "BRL" });
  });

  it("switches to the currency a returning customer already pays in", async () => {
    backend({ premium: () => false });
    server.use(
      http.post(apiUrl("/billing/checkout"), () =>
        HttpResponse.json({ currency: "EUR" }, { status: 422 }),
      ),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: SUBSCRIBE }));

    expect(
      await screen.findByText(
        "Your account already pays in EUR, so the subscription is shown in EUR.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "EUR" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Subscribe for €4.99 per month" })).toBeEnabled();
    expect(screen.queryByText("Could not open the payment page. Please try again.")).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("still lets the user subscribe when the prices can't be read", async () => {
    backend({ premium: () => false });
    let sent: string | null = null;
    server.use(
      http.get(apiUrl("/billing/prices"), () => new HttpResponse(null, { status: 503 })),
      http.post(apiUrl("/billing/checkout"), async ({ request }) => {
        sent = await request.text();
        return HttpResponse.json({ url: CHECKOUT_URL });
      }),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: "Subscribe" }));

    await waitFor(() => expect(open).toHaveBeenCalledWith(CHECKOUT_URL));
    expect(sent).toBe("");
    expect(screen.queryByRole("group", { name: "Currency" })).not.toBeInTheDocument();
  });

  it("keeps the locked currency for the next try when the prices can't be read", async () => {
    backend({ premium: () => false });
    const sent: string[] = [];
    server.use(
      http.get(apiUrl("/billing/prices"), () => new HttpResponse(null, { status: 503 })),
      http.post(apiUrl("/billing/checkout"), async ({ request }) => {
        sent.push(await request.text());
        return sent.length === 1
          ? HttpResponse.json({ currency: "EUR" }, { status: 422 })
          : HttpResponse.json({ url: CHECKOUT_URL });
      }),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: "Subscribe" }));
    await screen.findByText(
      "Your account already pays in EUR, so the subscription is shown in EUR.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Subscribe" }));

    await waitFor(() => expect(open).toHaveBeenCalledWith(CHECKOUT_URL));
    expect(sent).toEqual(["", JSON.stringify({ currency: "EUR" })]);
  });

  it("says when the payment page could not be opened", async () => {
    backend({ premium: () => false });
    server.use(
      http.post(apiUrl("/billing/checkout"), () => new HttpResponse(null, { status: 500 })),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: SUBSCRIBE }));

    expect(
      await screen.findByText("Could not open the payment page. Please try again."),
    ).toBeVisible();
    expect(open).not.toHaveBeenCalled();
  });

  it("does not follow an answer that is not a Stripe page", async () => {
    backend({ premium: () => false });
    server.use(
      http.post(apiUrl("/billing/checkout"), () =>
        HttpResponse.json({ url: "https://checkout.stripe.com.evil.example/pay" }),
      ),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: SUBSCRIBE }));

    expect(
      await screen.findByText("Could not open the payment page. Please try again."),
    ).toBeVisible();
    expect(open).not.toHaveBeenCalled();
  });

  it("lets a user who is already premium go in instead of paying twice", async () => {
    let premium = false;
    backend({ premium: () => premium });
    server.use(
      http.post(apiUrl("/billing/checkout"), () => {
        premium = true;
        return new HttpResponse("The account is already premium", { status: 409 });
      }),
    );
    const open = stubBrowser();
    renderFlow(paths.paywall);

    await userEvent.click(await screen.findByRole("button", { name: SUBSCRIBE }));

    expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });

  it("back from paying, waits for the payment to be confirmed and goes in", async () => {
    let asked = 0;
    backend({ premium: () => ++asked > 2 });
    renderFlow(`${paths.paywall}?checkout=success`);

    expect(await screen.findByRole("status", { name: "Confirming your payment…" })).toBeVisible();
    expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
  });

  it("says so when the confirmation is slow, and still lets the user check again", async () => {
    backend({ premium: () => false });
    renderFlow(`${paths.paywall}?checkout=success`);

    expect(
      await screen.findByText(
        "Your payment is still being confirmed. This can take a minute: check again shortly.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "I've subscribed – check again" })).toBeEnabled();
    expect(screen.queryByText(/^at /)).not.toBeInTheDocument();
  });

  it("stops waiting on time even when the backend does not answer", async () => {
    let asked = 0;
    backend({ premium: () => false });
    server.use(
      http.get(apiUrl("/auth/subscription"), async () => {
        // The page asks once; the confirmation then hangs.
        if (++asked > 1) await delay("infinite");
        return HttpResponse.json(aSubscription(false));
      }),
    );
    renderFlow(`${paths.paywall}?checkout=success`);

    expect(
      await screen.findByText(
        "Your payment is still being confirmed. This can take a minute: check again shortly.",
      ),
    ).toBeVisible();
  });

  it("back from a cancelled payment, says so and stays", async () => {
    backend({ premium: () => false });
    renderFlow(`${paths.paywall}?checkout=cancel`);

    expect(
      await screen.findByText("The payment was cancelled. You can subscribe whenever you like."),
    ).toBeVisible();
    expect(await screen.findByRole("button", { name: SUBSCRIBE })).toBeEnabled();
  });
});
