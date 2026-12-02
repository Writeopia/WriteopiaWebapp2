import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ROOT_FOLDER_ID } from "~/core/models";
import { queryClient } from "~/core/query/queryClient";
import { MenuScreen } from "~/features/menu/components/MenuScreen";
import { appPaths } from "~/features/menu/paths";
import { menuKeys } from "~/features/menu/queries";

import { aPresentation, WORKSPACE_ID } from "../../../../test/fixtures";
import { apiUrl } from "../../../../test/msw/handlers";
import { menuBackend } from "../../../../test/msw/menuBackend";
import { server } from "../../../../test/msw/server";
import { renderAppRoute } from "../../../../test/render";
import type { Slide } from "../api";
import { presentationContentKey, slideChangeKey, usePresentationJobs } from "../jobs";

const deck = aPresentation({ id: "deck", title: "Trip deck" });

const slides: Slide[] = [
  { id: "s1", fields: [{ key: "title", text: "Lisbon" }] },
  {
    id: "s2",
    fields: [
      { key: "point1", text: "Trams" },
      { key: "point2", text: "Pastéis" },
    ],
  },
];

const CONTENT = apiUrl("/docs/workspace/:ws/web-presentation/:id/content");
const SLIDES = apiUrl("/docs/workspace/:ws/web-presentation/:id/slides");

type Sent = { content: unknown[]; slides: unknown[] };

/** The menu's backend with a presentation whose texts can be read, changed and re-laid out. */
function backend({ editable = true }: { editable?: boolean } = {}): Sent {
  menuBackend({ presentations: [deck] });
  const sent: Sent = { content: [], slides: [] };
  let stored = structuredClone(slides);

  server.use(
    http.get(CONTENT, () =>
      HttpResponse.json(
        editable ? { editable: true, content: { slides: stored } } : { editable: false },
      ),
    ),
    http.put(CONTENT, async ({ request }) => {
      const body = (await request.json()) as { content: { slides: Slide[] } };
      sent.content.push(body);
      stored = body.content.slides;
      return HttpResponse.json({ editable: true, content: body.content, presentation: deck });
    }),
    http.post(SLIDES, async ({ request }) => {
      sent.slides.push(await request.json());
      return HttpResponse.json(
        { id: "job-1", documentId: deck.documentId, status: "done", presentation: deck },
        { status: 202 },
      );
    }),
  );
  return sent;
}

function FolderScreen() {
  return <MenuScreen view={{ kind: "folder", folderId: ROOT_FOLDER_ID }} />;
}

async function openEditor() {
  renderAppRoute(FolderScreen, { path: appPaths.folder(ROOT_FOLDER_ID) });
  await userEvent.click(await screen.findByRole("button", { name: "Actions for Trip deck" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  // The texts open in a dialog of their own once read: the one to look into is the last one.
  await screen.findByRole("dialog", { name: "Edit presentation" });
  await waitFor(() => expect(screen.queryByText("Loading the texts…")).not.toBeInTheDocument());
  return screen.getByRole("dialog", { name: "Edit presentation" });
}

const slide = (dialog: HTMLElement, number: number) =>
  within(dialog).getByRole("region", { name: `Slide ${number}` });

describe("editing a presentation", () => {
  it("shows a card per slide with a field per text, and sends the texts on Update", async () => {
    const sent = backend();
    const dialog = await openEditor();

    const point2 = await within(dialog).findByRole("textbox", { name: "Point 2" });
    expect(within(slide(dialog, 1)).getByRole("textbox", { name: "Title" })).toHaveValue("Lisbon");
    const update = within(dialog).getByRole("button", { name: "Update" });
    expect(update).toBeDisabled();

    await userEvent.clear(point2);
    await userEvent.type(point2, "Custard tarts");
    await userEvent.click(update);

    expect(
      await within(dialog).findByText("Updated. The page shows the changes within a minute."),
    ).toBeInTheDocument();
    expect(sent.content).toEqual([
      {
        content: {
          slides: [
            slides[0],
            {
              id: "s2",
              fields: [
                { key: "point1", text: "Trams" },
                { key: "point2", text: "Custard tarts" },
              ],
            },
          ],
        },
      },
    ]);
    expect(within(dialog).getByRole("button", { name: "Update" })).toBeDisabled();
  });

  it("says why the texts were refused", async () => {
    backend();
    server.use(
      http.put(CONTENT, () =>
        HttpResponse.json({ editable: true, error: "A text is too long." }, { status: 400 }),
      ),
    );
    const dialog = await openEditor();
    const title = await within(dialog).findByRole("textbox", { name: "Title" });

    await userEvent.type(title, "!");
    await userEvent.click(within(dialog).getByRole("button", { name: "Update" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A text is too long.");
  });

  it("adds and removes slides, then the AI changes the page in the background", async () => {
    const sent = backend();
    const dialog = await openEditor();
    await within(dialog).findByRole("textbox", { name: "Title" });

    const plus = within(dialog).getAllByRole("button", { name: "Add a slide here" });
    await userEvent.click(plus[1]!);
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "How should the slide look?" }),
      "A map of the trams",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Add slide" }));
    expect(within(dialog).getByRole("region", { name: "Slide 2" })).toHaveTextContent("new");

    await userEvent.click(within(dialog).getByRole("button", { name: "Remove slide 3" }));
    expect(
      within(dialog).getByText(/the AI changes the page in the background/),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Update" }));

    expect(screen.queryByRole("dialog", { name: "Edit presentation" })).not.toBeInTheDocument();
    expect(await screen.findByText("The slides of “Trip deck” were changed")).toBeInTheDocument();
    expect(sent.slides).toEqual([
      { slides: [{ id: "s1", fields: slides[0]!.fields }, { instruction: "A map of the trams" }] },
    ]);
    expect(sent.content).toEqual([]);
  });

  it("says when the AI could not change the slides, and keeps the changes to try again", async () => {
    backend();
    server.use(
      http.post(SLIDES, () =>
        HttpResponse.json({ error: "The presentation is already being changed." }, { status: 409 }),
      ),
    );
    const dialog = await openEditor();
    await within(dialog).findByRole("textbox", { name: "Title" });

    await userEvent.click(within(dialog).getByRole("button", { name: "Remove slide 1" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Update" }));

    expect(
      await screen.findByText(
        "The slides of “Trip deck” could not be changed: The presentation is already being changed.",
      ),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.queryByText("Loading the texts…")).not.toBeInTheDocument());
    const again = screen.getByRole("dialog", { name: "Edit presentation" });
    expect(within(again).getByRole("alert")).toHaveTextContent(
      "Your last changes could not be made: The presentation is already being changed.",
    );
    // Slide 1 is still removed, so Update sends the change again.
    expect(within(again).getByRole("textbox", { name: "Point 1" })).toHaveValue("Trams");
    expect(within(again).queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
    expect(within(again).getByRole("button", { name: "Update" })).toBeEnabled();
  });

  it("keeps the edits when the menu or another presentation is refreshed", async () => {
    backend();
    const dialog = await openEditor();
    await userEvent.type(await within(dialog).findByRole("textbox", { name: "Title" }), "!");

    // What a change in the menu and the end of another presentation's job refresh.
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: menuKeys.all(WORKSPACE_ID) });
      await queryClient.invalidateQueries({
        queryKey: presentationContentKey(WORKSPACE_ID, "other"),
      });
    });

    expect(
      within(screen.getByRole("dialog", { name: "Edit presentation" })).getByRole("textbox", {
        name: "Title",
      }),
    ).toHaveValue("Lisbon!");
  });

  it("waits while the AI is changing its slides", async () => {
    backend();
    usePresentationJobs.setState({
      jobs: { [slideChangeKey("deck")]: { kind: "running", stage: "Working…" } },
    });
    const dialog = await openEditor();

    expect(
      within(dialog).getByText(/The AI is changing the slides of this presentation/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();

    act(() => usePresentationJobs.setState({ jobs: {} }));
    // Once read, the texts open in the editor's own dialog.
    expect(await screen.findByRole("textbox", { name: "Title" })).toBeInTheDocument();
  });

  it("says when the page has no texts to edit", async () => {
    backend({ editable: false });
    const dialog = await openEditor();

    expect(await within(dialog).findByText(/can't be edited in the app/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
  });

  it("asks before dropping changes that were not sent", async () => {
    backend();
    const dialog = await openEditor();
    await userEvent.type(await within(dialog).findByRole("textbox", { name: "Title" }), "!");

    // What Escape does in a browser; jsdom's <dialog> does not.
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    const ask = await screen.findByRole("dialog", { name: "Discard your changes?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveValue("Lisbon!");

    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: "Discard your changes?" })).getByRole(
        "button",
        { name: "Discard" },
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Edit presentation" })).not.toBeInTheDocument(),
    );
  });
});
