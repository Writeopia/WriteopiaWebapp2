import { ApiError } from "~/core/api";
import { generateId } from "~/core/id";
import { type Document, isStoryType, type StoryStep, StoryTypes, Tags } from "~/core/models";
import { rankAt } from "~/core/rank/rank";
import { askAi } from "~/features/ai/api";

import * as menuApi from "./api";

/**
 * Writes an index of some documents: a new document with one card per document (a
 * DOCUMENT_CARD step, which opens it when clicked). A port of DocumentsIndexer.kt of the
 * Compose app.
 *
 * The AI groups the documents into sections, writes a short introduction and a short paragraph
 * about each document, shown under its card; the cards are made here, so a document can't be
 * left out nor linked twice. When the AI does not answer, or its answer can't be read, the index
 * is still written: one card per document, by title.
 */

/** A document to index: what the AI reads of it, and what its card shows. */
export type IndexEntry = { id: string; title: string; excerpt: string };

const MAX_EXCERPT = 1_200;
const MIN_EXCERPT = 200;
/** All the excerpts together stay near this size, so a big selection still fits a prompt. */
const PROMPT_BUDGET = 40_000;

/** How much of each of [count] documents the AI reads to describe it. */
export function excerptLength(count: number): number {
  const length = Math.floor(PROMPT_BUDGET / Math.max(count, 1));
  return Math.min(Math.max(length, MIN_EXCERPT), MAX_EXCERPT);
}

export function indexEntryOf(document: Document, length: number = MAX_EXCERPT): IndexEntry {
  const text = document.content
    .filter((step) => !isStoryType(step.type, "TITLE"))
    .map((step) => step.text?.trim() ?? "")
    .filter((text) => text !== "")
    .join(" ");

  return {
    id: document.id,
    title: document.title.trim() || "Untitled",
    excerpt: text.slice(0, length),
  };
}

/** How the index is laid out: its title, an introduction, and the documents of each section. */
export type IndexPlan = {
  title: string | null;
  intro: string | null;
  /** The sections in order; a section without heading shows its cards alone. */
  sections: IndexSection[];
  /** What the AI wrote about each document, shown under its card, by index into the entries. */
  descriptions: Map<number, string>;
};

/** [documents] are indexes into the list of entries. */
export type IndexSection = { heading: string | null; documents: number[] };

const MAX_TITLE = 80;
const MAX_HEADING = 80;
const MAX_INTRO = 600;
const MAX_DESCRIPTION = 400;
const OTHERS_HEADING = "Other documents";

/** One section with every document, by title: the index written without the AI. */
export function plainPlan(entries: IndexEntry[]): IndexPlan {
  const documents = entries
    .map((_, i) => i)
    .sort((a, b) => titleKey(entries, a).localeCompare(titleKey(entries, b)));

  return {
    title: null,
    intro: null,
    sections: [{ heading: null, documents }],
    descriptions: new Map(),
  };
}

function titleKey(entries: IndexEntry[], i: number): string {
  return entries[i]?.title.toLowerCase() ?? "";
}

/**
 * Reads the AI's answer for [count] documents, numbered from 1 in the prompt. Unknown numbers
 * and repeats are dropped, and the documents the AI forgot go to a last section, so every
 * document gets exactly one card. Null when the answer holds no usable JSON.
 */
export function parsePlan(answer: string, count: number): IndexPlan | null {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let root: unknown;
  try {
    root = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isObject(root)) return null;

  const placed = new Set<number>();
  const descriptions = new Map<number, string>();
  const sections: IndexSection[] = [];

  for (const element of Array.isArray(root.sections) ? root.sections : []) {
    if (!isObject(element)) continue;

    const documents: number[] = [];
    for (const document of Array.isArray(element.documents) ? element.documents : []) {
      // A document comes as {"number": 1, "description": "..."}, or as its number alone.
      const described = isObject(document) ? document : null;
      const number = asNumber(described ? described.number : document);
      if (number === null) continue;

      const i = number - 1;
      if (i < 0 || i >= count || placed.has(i)) continue;
      placed.add(i);

      const description = described ? textOf(described, "description", MAX_DESCRIPTION) : null;
      if (description) descriptions.set(i, description);
      documents.push(i);
    }

    if (documents.length > 0) {
      sections.push({ heading: textOf(element, "heading", MAX_HEADING), documents });
    }
  }

  if (sections.length === 0) return null;

  const forgotten = Array.from({ length: count }, (_, i) => i).filter((i) => !placed.has(i));
  if (forgotten.length > 0) sections.push({ heading: OTHERS_HEADING, documents: forgotten });

  return {
    title: textOf(root, "title", MAX_TITLE),
    intro: textOf(root, "intro", MAX_INTRO),
    sections,
    descriptions,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A string of [object], on one line, without a leading Markdown heading mark. */
function textOf(object: Record<string, unknown>, key: string, max: number): string | null {
  const value = object[key];
  if (typeof value !== "string") return null;

  const text = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .join(" ")
    .trim()
    .replace(/^[#\s]+/, "")
    .slice(0, max);
  return text === "" ? null : text;
}

/** Models write the numbers as numbers or as strings ("3"); both are taken. */
function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  if (typeof value === "string" && /^\s*-?\d+\s*$/.test(value)) return Number.parseInt(value, 10);
  return null;
}

/** The request to the AI: the documents numbered from 1, and the JSON it must answer. */
export function indexPrompt(entries: IndexEntry[], folderTitle: string | null = null): string {
  const lines: string[] = [];
  lines.push(
    `You are organizing an index of ${entries.length} documents` +
      (folderTitle !== null ? ` from the folder "${folderTitle}"` : "") +
      ".",
  );
  lines.push(
    "Group the documents into sections by topic, at most 8 sections, in a sensible " +
      "reading order. Every document must appear in exactly one section. Give each " +
      "section a short heading. For every document, write a description of one or two " +
      "sentences saying what it is about and what the reader finds in it, taken from " +
      "its content and not only its title. Write a title for the index and an " +
      "introduction of one or two sentences describing what the documents cover " +
      "together. Detect the language of the documents and write the title, the " +
      "headings, the descriptions and the introduction in it.",
  );
  lines.push(
    "Answer only with JSON, no other text, in this form: " +
      '{"title": "...", "intro": "...", "sections": [{"heading": "...", ' +
      '"documents": [{"number": 1, "description": "..."}, ' +
      '{"number": 3, "description": "..."}]}]}. ' +
      "The documents are referred to by their numbers.",
  );
  lines.push("");
  lines.push("Documents:");
  entries.forEach((entry, i) => {
    lines.push(`${i + 1}. ${entry.title}`);
    if (entry.excerpt !== "") lines.push(`   ${entry.excerpt}`);
  });
  return lines.join("\n") + "\n";
}

/** Turns an [IndexPlan] into the index document. */
export function buildIndexDocument(options: {
  plan: IndexPlan;
  entries: IndexEntry[];
  fallbackTitle: string;
  parentId: string;
  workspaceId: string;
  now: number;
}): Document {
  const { plan, entries, now } = options;
  const title = plan.title ?? options.fallbackTitle;

  const steps: (Partial<StoryStep> & Pick<StoryStep, "type">)[] = [];
  steps.push({ type: StoryTypes.TITLE, text: title });
  if (plan.intro) steps.push({ type: StoryTypes.TEXT, text: plan.intro });

  for (const section of plan.sections) {
    if (section.heading) {
      steps.push({
        type: StoryTypes.TEXT,
        text: section.heading,
        tags: [{ tag: Tags.H2, position: 0 }],
      });
    }

    for (const i of section.documents) {
      const entry = entries[i];
      if (!entry) continue;
      steps.push({
        type: StoryTypes.DOCUMENT_CARD,
        text: entry.title,
        documentLink: { id: entry.id, title: entry.title },
      });

      const description = plan.descriptions.get(i);
      if (description) steps.push({ type: StoryTypes.TEXT, text: description });
    }
  }

  return {
    id: generateId(),
    title,
    workspaceId: options.workspaceId,
    content: steps.map((step, i): StoryStep => ({
      id: generateId(),
      parentId: null,
      url: null,
      path: null,
      text: null,
      checked: false,
      steps: [],
      tags: [],
      spans: [],
      decoration: { backgroundColor: null },
      documentLink: null,
      lastUpdatedAt: now,
      ...step,
      position: rankAt(i),
    })),
    createdAt: now,
    lastUpdatedAt: now,
    lastSyncedAt: null,
    isFavorite: false,
    parentId: options.parentId,
    isLocked: false,
    icon: null,
    deleted: false,
    published: false,
    commentConversations: [],
    tagIds: [],
  };
}

export type IndexResult =
  /** [missing]: selected documents that could not be read, so have no card. */
  | { kind: "created"; document: Document; missing: number }
  /** None of the documents could be read. */
  | { kind: "empty" }
  | { kind: "premiumRequired" };

/** The AI's grouping of [entries], or null when it answered nothing readable. */
async function askForPlan(entries: IndexEntry[]): Promise<IndexPlan | null> {
  try {
    return parsePlan(await askAi(indexPrompt(entries)), entries.length);
  } catch {
    return null;
  }
}

/** Indexes the documents of [documentIds], writing the index in [targetFolderId]. */
export async function indexDocuments(
  workspaceId: string,
  documentIds: string[],
  targetFolderId: string,
): Promise<IndexResult> {
  try {
    // The cards of the menu hold the first steps only: the whole documents are read here.
    const loaded = await Promise.allSettled(
      documentIds.map((id) => menuApi.getDocument(workspaceId, id)),
    );
    const forbidden = loaded.some(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof ApiError &&
        result.reason.isForbidden,
    );
    if (forbidden) return { kind: "premiumRequired" };

    const missing = loaded.filter((result) => result.status === "rejected").length;
    const documents = loaded.flatMap((result) =>
      result.status === "fulfilled" && !result.value.deleted ? [result.value] : [],
    );
    if (documents.length === 0) return { kind: "empty" };

    const length = excerptLength(documents.length);
    const entries = documents.map((document) => indexEntryOf(document, length));

    const plan = (await askForPlan(entries)) ?? plainPlan(entries);
    const document = buildIndexDocument({
      plan,
      entries,
      fallbackTitle: "Index",
      parentId: targetFolderId,
      workspaceId,
      now: Date.now(),
    });

    await menuApi.saveDocuments(workspaceId, [document]);
    return { kind: "created", document, missing };
  } catch (error) {
    if (error instanceof ApiError && error.isForbidden) return { kind: "premiumRequired" };
    throw error;
  }
}
