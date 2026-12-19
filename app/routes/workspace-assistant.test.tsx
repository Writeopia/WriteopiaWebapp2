import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "~/core/query/queryClient";
import { paths, setSessionUser } from "~/features/auth/session";
import { saveInterview } from "~/features/workspace-assistant/api";

import { aUser } from "../../test/fixtures";
import { apiUrl } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderRoute } from "../../test/render";
import WorkspaceAssistantRoute from "./workspace-assistant";

const NEXT = apiUrl("/ai/workspace-interview/next");
const CREATE = apiUrl("/ai/workspace-interview/workspace");
const STORAGE_KEY = "writeopia.workspaceInterview.user-1";

const structure = {
  folders: [
    {
      name: "Projects",
      folders: [],
      documents: [{ title: "Roadmap", blocks: [{ type: "heading", text: "Goals" }] }],
    },
    { name: "Meetings", folders: [], documents: [] },
  ],
  documents: [],
};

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
  setSessionUser(aUser());
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
});

function render() {
  return renderRoute(WorkspaceAssistantRoute, {
    path: paths.workspaceAssistant,
    destinations: [paths.workspaces],
  });
}

function storedInterview() {
  return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as {
    status: string;
  } | null;
}

describe("WorkspaceAssistant", () => {
  it("interviews the person, lets them trim the proposal and creates the workspace", async () => {
    const asked: { answers: { question: string; answer: string }[] }[] = [];
    const created: unknown[] = [];
    server.use(
      http.post(NEXT, async ({ request }) => {
        const body = (await request.json()) as (typeof asked)[number];
        asked.push(body);
        return HttpResponse.json(
          body.answers.length === 1
            ? { question: "What do you write about?", options: ["Projects", "Notes"] }
            : { structure, workspaceName: "My Work" },
        );
      }),
      http.post(CREATE, async ({ request }) => {
        created.push(await request.json());
        return HttpResponse.json({ workspaceId: "w9" }, { status: 201 });
      }),
    );
    render();

    expect(screen.getByRole("heading", { name: "Hi, let's create your workspace" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(
      screen.getByRole("heading", { name: "What are you using Writeopia for?" }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Diary" }));

    await screen.findByRole("heading", { name: "What do you write about?" });
    expect(asked[0]!.answers).toEqual([
      { question: "What are you using Writeopia for?", answer: "Diary" },
    ]);

    await userEvent.click(screen.getByRole("button", { name: "I would like to describe it" }));
    await userEvent.type(screen.getByLabelText("Tell me in your own words"), "Client work");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    const preview = await screen.findByRole("list", { name: "Here's the workspace I'd create" });
    expect(asked[1]!.answers[1]).toEqual({
      question: "What do you write about?",
      answer: "Client work",
    });
    expect(within(preview).getByText("Roadmap")).toBeInTheDocument();
    expect(within(preview).getByText("Tutorials")).toBeInTheDocument();
    expect(screen.getByLabelText("Workspace name")).toHaveValue("My Work");

    await userEvent.click(screen.getByRole("button", { name: "Remove folder Meetings" }));
    expect(within(preview).queryByText("Meetings")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Create workspace" }));

    expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
    expect(created).toEqual([
      { name: "My Work", structure: { ...structure, folders: [structure.folders[0]] } },
    ]);
    expect(storedInterview()?.status).toBe("COMPLETED");
  });

  it("goes back to the list asking for the name dialog when skipped", async () => {
    render();

    await userEvent.click(screen.getByRole("button", { name: "Skip" }));

    expect(
      await screen.findByText(`at ${paths.workspaces} {"createWorkspace":true}`),
    ).toBeInTheDocument();
    expect(storedInterview()?.status).toBe("SKIPPED");
  });

  it("resumes an interview left half way", () => {
    saveInterview("user-1", {
      status: "IN_PROGRESS",
      answers: [{ question: "What are you using Writeopia for?", answer: "Work" }],
      pendingQuestion: { text: "How big is your team?", options: ["Just me"] },
      updatedAt: 1,
    });
    render();

    expect(screen.getByRole("heading", { name: "How big is your team?" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Just me" })).toBeVisible();
  });

  it("asks the AI again on open when it had not answered yet", async () => {
    saveInterview("user-1", {
      status: "IN_PROGRESS",
      answers: [{ question: "What are you using Writeopia for?", answer: "Work" }],
      updatedAt: 1,
    });
    server.use(http.post(NEXT, () => HttpResponse.json({ question: "Which team?", options: [] })));
    render();

    expect(screen.getByRole("status")).toHaveTextContent("Thinking…");
    expect(await screen.findByRole("heading", { name: "Which team?" })).toBeVisible();
  });

  it("offers to try again when the AI fails", async () => {
    let fail = true;
    server.use(
      http.post(NEXT, () =>
        fail
          ? HttpResponse.json({ error: "down" }, { status: 503 })
          : HttpResponse.json({ question: "Next?", options: [] }),
      ),
    );
    render();

    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await userEvent.click(screen.getByRole("button", { name: "Work. For my company" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The assistant couldn't answer");

    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Next?" })).toBeVisible();
  });

  it("checks the name and says so when the workspace cannot be created", async () => {
    saveInterview("user-1", {
      status: "IN_PROGRESS",
      answers: [{ question: "Q", answer: "A" }],
      structure,
      workspaceName: "",
      updatedAt: 1,
    });
    server.use(http.post(CREATE, () => new HttpResponse("nope", { status: 500 })));
    render();

    await userEvent.click(screen.getByRole("button", { name: "Create workspace" }));
    expect(screen.getByText("Use 3 to 30 characters.")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Workspace name"), "Team");
    await userEvent.click(screen.getByRole("button", { name: "Create workspace" }));

    expect(await screen.findByText("Failed to create workspace")).toBeInTheDocument();
  });

  it("starts over from the proposal", async () => {
    saveInterview("user-1", {
      status: "IN_PROGRESS",
      answers: [{ question: "Q", answer: "A" }],
      structure,
      updatedAt: 1,
    });
    render();

    await userEvent.click(screen.getByRole("button", { name: "Start over" }));

    expect(screen.getByRole("heading", { name: "Hi, let's create your workspace" })).toBeVisible();
    expect(storedInterview()).toMatchObject({ status: "IN_PROGRESS", answers: [] });
  });

  it("keeps the name typed for the workspace when the person leaves and comes back", async () => {
    saveInterview("user-1", {
      status: "IN_PROGRESS",
      answers: [{ question: "Q", answer: "A" }],
      structure,
      workspaceName: "My Work",
      updatedAt: 1,
    });
    const { unmount } = render();

    await userEvent.clear(screen.getByLabelText("Workspace name"));
    await userEvent.type(screen.getByLabelText("Workspace name"), "Studio");
    unmount();
    render();

    expect(screen.getByLabelText("Workspace name")).toHaveValue("Studio");
  });

  describe("leaving while the workspace is being created", () => {
    function createWhenReleased() {
      let release = () => undefined as void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.post(CREATE, async () => {
          await released;
          return HttpResponse.json({ workspaceId: "w9" }, { status: 201 });
        }),
      );
      return () => release();
    }

    async function createThenLeave() {
      saveInterview("user-1", {
        status: "IN_PROGRESS",
        answers: [{ question: "Q", answer: "A" }],
        structure,
        workspaceName: "Team",
        updatedAt: 1,
      });
      render();
      await userEvent.click(screen.getByRole("button", { name: "Create workspace" }));
      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByText(`at ${paths.workspaces}`)).toBeInTheDocument();
    }

    it("marks the interview done and refreshes the list", async () => {
      const release = createWhenReleased();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      await createThenLeave();

      release();

      await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["workspaces"] }));
      expect(storedInterview()?.status).toBe("COMPLETED");
    });

    it("leaves alone an interview started over since", async () => {
      const release = createWhenReleased();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      await createThenLeave();
      const newer = { status: "IN_PROGRESS" as const, answers: [], updatedAt: Date.now() + 1000 };
      saveInterview("user-1", newer);

      release();

      await vi.waitFor(() => expect(invalidate).toHaveBeenCalled());
      expect(storedInterview()).toEqual(newer);
    });
  });
});
