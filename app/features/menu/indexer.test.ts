import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { type Document, StoryTypes, Tags } from "~/core/models";
import { rankAt } from "~/core/rank/rank";

import { aDocument, aStep, WORKSPACE_ID } from "../../../test/fixtures";
import { apiUrl } from "../../../test/msw/handlers";
import { menuBackend } from "../../../test/msw/menuBackend";
import { server } from "../../../test/msw/server";
import { excerptLength, indexDocuments, indexPrompt, parsePlan } from "./indexer";

function document(id: string, title: string, text = ""): Document {
  return aDocument({
    id,
    title,
    parentId: "folder",
    content: [
      aStep({ id: `${id}-title`, type: StoryTypes.TITLE, text: title, position: rankAt(0) }),
      aStep({ id: `${id}-text`, type: StoryTypes.TEXT, text, position: rankAt(1) }),
    ],
  });
}

function sse(answer: string) {
  const body = `data: ${JSON.stringify({ response: answer, done: true })}\n\n`;
  return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
}

/** The AI answers [answer], or fails with [status]; the prompts it gets are kept. */
function ai(answer: string, status = 200) {
  const prompts: string[] = [];
  server.use(
    http.post(apiUrl("/ai/generate"), async ({ request }) => {
      prompts.push(((await request.json()) as { prompt: string }).prompt);
      return status === 200 ? sse(answer) : new HttpResponse("No", { status });
    }),
  );
  return prompts;
}

function savedIndex(backend: ReturnType<typeof menuBackend>): Document {
  const call = backend.calls.findLast((c) => c.path === "/api/docs/workspace/document");
  return (call?.body as { documents: Document[] }).documents[0]!;
}

describe("indexDocuments", () => {
  it("lets the AI group the documents and gives every document one card", async () => {
    const backend = menuBackend({
      documents: [document("a", "Pasta"), document("b", "Cake"), document("c", "Soup")],
    });
    const prompts = ai(
      [
        "```json",
        '{"title": "Recipes index", "intro": "Dishes.",',
        ' "sections": [',
        '   {"heading": "Mains", "documents": [',
        '     {"number": 1, "description": "Fresh pasta with tomato."},',
        '     {"number": "3", "description": "A winter soup."}]},',
        '   {"heading": "Desserts", "documents": [2]}]}',
        "```",
      ].join("\n"),
    );

    const result = await indexDocuments(WORKSPACE_ID, ["a", "b", "c"], "folder");

    expect(result.kind).toBe("created");
    expect(prompts[0]).toContain("1. Pasta");
    const index = savedIndex(backend);
    expect(index.parentId).toBe("folder");
    expect(index.title).toBe("Recipes index");

    const steps = index.content;
    expect(steps[0]!.type).toEqual(StoryTypes.TITLE);
    expect(steps.map((step) => step.text)).toEqual([
      "Recipes index",
      "Dishes.",
      "Mains",
      "Pasta",
      "Fresh pasta with tomato.",
      "Soup",
      "A winter soup.",
      "Desserts",
      "Cake",
    ]);
    expect(steps[2]!.tags).toEqual([{ tag: Tags.H2, position: 0 }]);
    const cards = steps.filter((step) => step.documentLink !== null);
    expect(cards.map((step) => step.documentLink?.id)).toEqual(["a", "c", "b"]);
    expect(cards.every((step) => step.type.number === StoryTypes.DOCUMENT_CARD.number)).toBe(true);
    // In order, so the editor shows them as they were written.
    expect(steps.map((step) => step.position)).toEqual(steps.map((_, i) => rankAt(i)));
  });

  it.each([
    ["an unreadable answer", "Sure! Here it is.", 200],
    ["a failing AI", "", 429],
  ])("writes the plain index by title after %s", async (_, answer, status) => {
    const backend = menuBackend({ documents: [document("b", "beta"), document("a", "Alpha")] });
    ai(answer, status);

    const result = await indexDocuments(WORKSPACE_ID, ["b", "a"], "target");

    expect(result.kind).toBe("created");
    const index = savedIndex(backend);
    expect(index.title).toBe("Index");
    expect(index.parentId).toBe("target");
    expect(index.content.slice(1).map((step) => step.documentLink?.id)).toEqual(["a", "b"]);
  });

  it("counts the documents that could not be read", async () => {
    const backend = menuBackend({ documents: [document("a", "Alpha")] });
    ai("Not JSON");

    const result = await indexDocuments(WORKSPACE_ID, ["a", "gone"], "target");

    expect(result).toMatchObject({ kind: "created", missing: 1 });
    expect(savedIndex(backend).content.flatMap((step) => step.documentLink?.id ?? [])).toEqual([
      "a",
    ]);
  });

  it("writes nothing when none of the documents can be read", async () => {
    const backend = menuBackend({ documents: [] });
    ai("{}");

    expect(await indexDocuments(WORKSPACE_ID, ["gone"], "target")).toEqual({ kind: "empty" });
    expect(backend.calls.some((c) => c.path === "/api/docs/workspace/document")).toBe(false);
  });
});

describe("parsePlan", () => {
  it("drops unknown and repeated numbers and keeps the forgotten documents", () => {
    const plan = parsePlan(
      '{"sections": [{"heading": "One", "documents": [1, 1, 9]}, {"heading": "Empty", "documents": []}]}',
      3,
    );

    expect(plan?.sections).toEqual([
      { heading: "One", documents: [0] },
      { heading: "Other documents", documents: [1, 2] },
    ]);
    expect(plan?.title).toBeNull();
  });

  it("refuses an answer without sections", () => {
    expect(parsePlan('{"title": "x", "sections": []}', 2)).toBeNull();
    expect(parsePlan("no json here", 2)).toBeNull();
  });

  it("keeps the texts on one line and without heading marks", () => {
    const plan = parsePlan('{"title": "## Big\\n index", "sections": [{"documents": [1]}]}', 1);
    expect(plan?.title).toBe("Big index");
    expect(plan?.sections[0]?.heading).toBeNull();
  });
});

describe("the prompt", () => {
  it("numbers the documents from 1 with their excerpts", () => {
    const prompt = indexPrompt([
      { id: "a", title: "Pasta", excerpt: "Tomato" },
      { id: "b", title: "Cake", excerpt: "" },
    ]);
    expect(prompt).toContain("index of 2 documents.");
    expect(prompt).toContain("1. Pasta\n   Tomato\n2. Cake\n");
  });

  it("reads less of each document when there are many", () => {
    expect(excerptLength(1)).toBe(1_200);
    expect(excerptLength(100)).toBe(400);
    expect(excerptLength(1_000)).toBe(200);
  });
});
