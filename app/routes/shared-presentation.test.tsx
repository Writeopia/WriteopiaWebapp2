import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "~/core/query/queryClient";
import { findStart, paths, setSessionUser } from "~/features/auth/session";

import { aUser } from "../../test/fixtures";
import { apiUrl } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import SharedPresentationRoute, { clientLoader } from "./shared-presentation";

const SHARED = apiUrl("/docs/shared/presentation/:id");
const PAGE = "/shared/presentation/deck";
const guest = aUser({ email: "bob@example.com", tier: "FREE" });
const replace = vi.fn();

function open() {
  const Stub = createRoutesStub([
    {
      path: "/shared/presentation/:presentationId",
      Component: SharedPresentationRoute,
      loader: clientLoader as never,
      HydrateFallback: () => null,
    },
    { path: paths.login, Component: () => <p>login</p> },
  ]);
  render(
    <QueryClientProvider client={queryClient}>
      <Stub initialEntries={[PAGE]} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  replace.mockReset();
  sessionStorage.clear();
  vi.stubGlobal("location", {
    ...window.location,
    href: window.location.href,
    origin: window.location.origin,
    replace,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the page an invitation links to", () => {
  it("opens the presentation for an account with no subscription", async () => {
    setSessionUser(guest);
    server.use(
      http.get(SHARED, ({ params }) =>
        HttpResponse.json({
          id: params.id,
          title: "Deck",
          sharedBy: "Ada",
          url: "https://s.test/1",
        }),
      ),
    );
    open();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("https://s.test/1"));
  });

  it("asks for the login, and comes back once, before the paywall", async () => {
    server.use(
      http.get(apiUrl("/auth/user/current"), () => new HttpResponse(null, { status: 401 })),
    );
    queryClient.setQueryData(["session", "user"], null);
    open();
    expect(await screen.findByText("login")).toBeInTheDocument();

    expect(await findStart(guest)).toBe(PAGE);
    server.use(http.get(apiUrl("/auth/subscription"), () => HttpResponse.json({ premium: false })));
    expect(await findStart(guest)).toBe(paths.paywall);
  });

  it("only comes back to a shared item", async () => {
    sessionStorage.setItem("writeopia.returnTo", "//evil.test");
    server.use(http.get(apiUrl("/auth/subscription"), () => HttpResponse.json({ premium: false })));
    expect(await findStart(guest)).toBe(paths.paywall);
  });

  it("says when it isn't shared with this account, and lets another one in", async () => {
    setSessionUser(guest);
    server.use(
      http.get(SHARED, () => HttpResponse.json({ error: "No" }, { status: 404 })),
      http.post(apiUrl("/auth/logout/web"), () => new HttpResponse(null, { status: 200 })),
    );
    open();

    expect(await screen.findByRole("alert")).toHaveTextContent("bob@example.com");
    expect(replace).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Use another account" }));
    expect(await screen.findByText("login")).toBeInTheDocument();
    expect(await findStart(guest)).toBe(PAGE);
  });
});
