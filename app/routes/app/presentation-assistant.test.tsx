import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { aPresentation } from "../../../test/fixtures";
import { apiUrl } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { renderAppRoute } from "../../../test/render";
import PresentationAssistantRoute from "./presentation-assistant";

const NEXT = apiUrl("/ai/presentation-interview/next");
const GENERATE = apiUrl("/docs/workspace/:ws/web-presentations/generate");

type Asked = { answers: { question: string; answer: string }[]; languages: string[] };

// The assistant types its lines out; with less motion they appear at once.
const realMatchMedia = window.matchMedia.bind(window);
beforeEach(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList;
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
});

function render() {
  return renderAppRoute(PresentationAssistantRoute, {
    path: "/app/presentation-assistant",
    search: "?folderId=folder-7",
    destinations: ["/app/folder/:folderId"],
  });
}

describe("PresentationAssistant", () => {
  it("takes the explanation, asks with the AI, and makes the presentation in the folder", async () => {
    const asked: Asked[] = [];
    let generated: unknown = null;
    server.use(
      http.post(NEXT, async ({ request }) => {
        const body = (await request.json()) as Asked;
        asked.push(body);
        return HttpResponse.json(
          body.answers.length === 1
            ? { question: "Who is it for?", options: ["My team", "The board"] }
            : { title: "Q3 results", brief: "Eight slides on the Q3 results for the board." },
        );
      }),
      http.post(GENERATE, async ({ request, params }) => {
        generated = { workspace: params.ws, ...((await request.json()) as object) };
        return HttpResponse.json(
          {
            id: "job-1",
            documentId: "",
            status: "done",
            presentation: aPresentation({ title: "Q3 results", url: "https://slides.test/q3" }),
          },
          { status: 202 },
        );
      }),
    );
    const user = userEvent.setup();
    render();

    // The first question is the app's own, answered in words: no options, no wait.
    await screen.findByRole("heading", {
      name: "How would you like your presentation? Explain it to me.",
    });
    expect(screen.queryByText("I would like to describe it")).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox"), "A talk about our Q3 results");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await user.click(await screen.findByRole("button", { name: "The board" }));

    await screen.findByRole("heading", { name: "Here is the presentation I will make" });
    // The fields show once the heading is typed out, a render later.
    const title = await screen.findByLabelText("Title");
    expect(title).toHaveValue("Q3 results");
    await user.clear(title);
    await user.type(title, "Q3 for the board");
    await user.click(screen.getByRole("button", { name: "Create presentation" }));

    await screen.findByRole("heading", { name: "Your presentation is ready" });
    expect(screen.getByRole("link", { name: "Open presentation" })).toHaveAttribute(
      "href",
      "https://slides.test/q3",
    );
    expect(asked.map((body) => body.answers.map((a) => a.answer))).toEqual([
      ["A talk about our Q3 results"],
      ["A talk about our Q3 results", "The board"],
    ]);
    expect(asked[0]!.answers[0]!.question).toBe(
      "How would you like your presentation? Explain it to me.",
    );
    expect(generated).toEqual({
      workspace: "workspace-1",
      title: "Q3 for the board",
      brief: "Eight slides on the Q3 results for the board.",
      folderId: "folder-7",
    });

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("at /app/folder/folder-7")).toBeInTheDocument();
  });

  it("says the AI is premium on a 403 and tries again", async () => {
    let calls = 0;
    server.use(
      http.post(NEXT, () => {
        calls++;
        return calls === 1
          ? new HttpResponse("Forbidden", { status: 403 })
          : HttpResponse.json({ question: "How long?", options: ["5 slides", "10 slides"] });
      }),
    );
    const user = userEvent.setup();
    render();

    await user.type(await screen.findByRole("textbox"), "A pitch");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("The AI is a premium feature.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "How long?" });
  });

  it("shows why the presentation could not be made and lets the person start over", async () => {
    server.use(
      http.post(NEXT, () => HttpResponse.json({ title: "Pitch", brief: "A short pitch." })),
      http.post(GENERATE, () =>
        HttpResponse.json(
          { error: "You reached today's limit of presentations. Try again tomorrow." },
          { status: 429 },
        ),
      ),
    );
    const user = userEvent.setup();
    render();

    await user.type(await screen.findByRole("textbox"), "A pitch");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: "Create presentation" }));

    expect(await screen.findByText(/today's limit of presentations/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start over" }));
    await screen.findByRole("heading", {
      name: "How would you like your presentation? Explain it to me.",
    });
  });
});
