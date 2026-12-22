import { expect, test } from "@playwright/test";

import { FakeBackend, titleStep, WORKSPACE_ID } from "./backend";

const DECK = "/shared/presentation/deck";

test("sharing a presentation from its card", async ({ page }) => {
  const backend = new FakeBackend("doc-1", [titleStep("Groceries")]);
  await backend.install(page);
  const people: { id: string; email: string; createdAt: number }[] = [];
  const access = () => ({
    visibility: "workspace",
    link: `https://app.writeopia.io${DECK}`,
    people,
  });
  await page.route(`**/api/docs/workspace/${WORKSPACE_ID}/web-presentations`, (route) =>
    route.fulfill({
      json: {
        presentations: [
          { id: "deck", documentId: "doc-1", title: "Trip", url: "", createdAt: 1, updatedAt: 1 },
        ],
      },
    }),
  );
  await page.route("**/web-presentation/deck/access", (route) => {
    if (route.request().method() === "POST") {
      const { email } = route.request().postDataJSON() as { email: string };
      people.push({ id: email, email, createdAt: 1 });
    }
    return route.fulfill({ json: access() });
  });

  await page.goto("/app");
  await page
    .getByRole("main")
    .getByRole("link", { name: /Trip/ })
    .first()
    .click({ button: "right", timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Share" }).click();
  const dialog = page.getByRole("dialog", { name: "Share “Trip”" });
  await dialog.getByLabel("People outside the workspace").first().fill("bob@example.com");
  await dialog.getByRole("button", { name: "Invite" }).click();

  await expect(dialog.getByText("bob@example.com")).toBeVisible();
});

test("a guest signs in from an invitation and lands on the presentation", async ({ page }) => {
  let signedIn = false;
  const guest = { id: "guest", email: "bob@example.com", name: "Bob", tier: "FREE" };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/login/web") {
        signedIn = true;
        return route.fulfill({ json: { writeopiaUser: guest, enabled: true } });
      }
      if (!signedIn) return route.fulfill({ status: 401, body: "Unauthorized" });
      if (path === "/api/auth/user/current") return route.fulfill({ json: guest });
      if (path === "/api/auth/subscription") return route.fulfill({ json: { premium: false } });
      if (path === "/api/docs/shared/presentation/deck") {
        return route.fulfill({
          json: { id: "deck", title: "Trip", sharedBy: "Ana", url: "https://slides.test/deck" },
        });
      }
      return route.fulfill({ status: 404, body: path });
    },
  );
  await page.route("https://slides.test/deck", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>The deck</h1>" }),
  );

  await page.goto(DECK);
  await expect(page).toHaveURL(/\/auth\/login$/, { timeout: 30_000 });
  await page.getByLabel("Email or username").fill("bob@example.com");
  await page.getByLabel("Password", { exact: true }).fill("a password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  // Not the paywall, nor the choice of a workspace: a guest has neither.
  await expect(page.getByRole("heading", { name: "The deck" })).toBeVisible();
});
