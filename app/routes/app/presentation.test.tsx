import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WORKSPACE_ID } from "../../../test/fixtures";
import { apiUrl } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { renderRoute } from "../../../test/render";
import PresentationRoute from "./presentation";

const LINK = apiUrl("/docs/workspace/:ws/web-presentation/:id/link");
const replace = vi.fn();

beforeEach(() => {
  replace.mockReset();
  vi.stubGlobal("location", { ...window.location, href: window.location.href, replace });
});
afterEach(() => vi.unstubAllGlobals());

const render = () =>
  renderRoute(PresentationRoute, {
    path: "/app/presentation/deck",
    route: "/app/presentation/:presentationId",
    search: `?workspaceId=${WORKSPACE_ID}`,
  });

describe("the page that opens a private presentation", () => {
  it("goes to the temporary link of the backend", async () => {
    let asked: unknown = null;
    server.use(
      http.get(LINK, ({ params }) => {
        asked = params;
        return HttpResponse.json({ url: "https://signed.test/deck?key=1" });
      }),
    );
    render();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("https://signed.test/deck?key=1"));
    expect(asked).toEqual({ ws: WORKSPACE_ID, id: "deck" });
  });

  it("says when the presentation is gone, and tries again", async () => {
    server.use(http.get(LINK, () => HttpResponse.json({ error: "Not found" }, { status: 404 })));
    render();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The presentation was not found. It may have been deleted.",
    );
    expect(replace).not.toHaveBeenCalled();

    server.use(http.get(LINK, () => HttpResponse.json({ url: "https://signed.test/deck" })));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("https://signed.test/deck"));
  });
});
