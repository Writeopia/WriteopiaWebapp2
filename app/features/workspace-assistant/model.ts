import { z } from "zod";

/**
 * The workspace interview (WorkspaceInterview.kt of common/endpoints): the AI asks how the new
 * workspace will be used, one question at a time, then proposes its folders and template
 * documents. The edits and the preview are ports of StructureEdits.kt and
 * WorkspaceAssistantScreen.kt of the workspace_assistant feature.
 */

export const interviewAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
});

export const templateBlockSchema = z.object({
  /** heading, text, bullet or check. */
  type: z.string().default("text"),
  text: z.string().default(""),
});

export const documentTemplateSchema = z.object({
  title: z.string(),
  blocks: z.array(templateBlockSchema).default([]),
});

export type DocumentTemplate = z.infer<typeof documentTemplateSchema>;

export type FolderTemplate = {
  name: string;
  folders: FolderTemplate[];
  documents: DocumentTemplate[];
};

export const folderTemplateSchema: z.ZodType<FolderTemplate> = z.lazy(() =>
  z.object({
    name: z.string(),
    folders: z.array(folderTemplateSchema).default([]),
    documents: z.array(documentTemplateSchema).default([]),
  }),
);

export const workspaceStructureSchema = z.object({
  folders: z.array(folderTemplateSchema).default([]),
  documents: z.array(documentTemplateSchema).default([]),
});

/** What the AI does next: one more question with its options, or the workspace it proposes. */
export const interviewResponseSchema = z.object({
  question: z.string().nullish(),
  options: z.array(z.string()).default([]),
  structure: workspaceStructureSchema.nullish(),
  workspaceName: z.string().nullish(),
  error: z.string().nullish(),
});

export const createFromInterviewResponseSchema = z.object({
  workspaceId: z.string().nullish(),
  error: z.string().nullish(),
});

export type InterviewAnswer = z.infer<typeof interviewAnswerSchema>;
export type WorkspaceStructure = z.infer<typeof workspaceStructureSchema>;
export type InterviewResponse = z.infer<typeof interviewResponseSchema>;

/** A question and its options; the free-text option is the screen's own. */
export const interviewQuestionSchema = z.object({
  text: z.string(),
  options: z.array(z.string()),
});

export type InterviewQuestion = z.infer<typeof interviewQuestionSchema>;

/**
 * The interview as this browser keeps it: the questions answered so far, the one waiting for an
 * answer, and once the AI concluded, the structure it proposed and the name it suggested.
 */
export const interviewStateSchema = z.object({
  status: z.enum(["IN_PROGRESS", "SKIPPED", "COMPLETED"]).default("IN_PROGRESS"),
  answers: z.array(interviewAnswerSchema).default([]),
  pendingQuestion: interviewQuestionSchema.nullish(),
  structure: workspaceStructureSchema.nullish(),
  workspaceName: z.string().nullish(),
  updatedAt: z.number().default(0),
});

export type InterviewState = z.infer<typeof interviewStateSchema>;

export const EMPTY_INTERVIEW: InterviewState = { status: "IN_PROGRESS", answers: [], updatedAt: 0 };

export const MIN_NAME_LENGTH = 3;
export const MAX_NAME_LENGTH = 30;

/** The backend's rule for the name of a workspace made from the interview. */
export function isValidWorkspaceName(name: string): boolean {
  const length = name.trim().length;
  return length >= MIN_NAME_LENGTH && length <= MAX_NAME_LENGTH;
}

/** The name the backend gives the folder of tutorials it always adds (WorkspaceStructureRules). */
export const TUTORIALS_FOLDER = "Tutorials";

// ---------------------------------------------------------------------------------------------
// Edits of the proposal

/**
 * The structure without the folder at [path] (its index among the top-level folders, then among
 * the folders of each parent), its subfolders and documents with it. A path that leads nowhere
 * leaves the structure as it is.
 */
export function withoutFolder(structure: WorkspaceStructure, path: number[]): WorkspaceStructure {
  if (path.length === 0) return structure;
  const folders = foldersWithout(structure.folders, path);
  return folders === structure.folders ? structure : { ...structure, folders };
}

/**
 * The structure without the document at [index] in the folder at [folderPath] (empty: the
 * documents outside any folder). A place that leads nowhere leaves the structure as it is.
 */
export function withoutDocument(
  structure: WorkspaceStructure,
  folderPath: number[],
  index: number,
): WorkspaceStructure {
  if (folderPath.length === 0) {
    if (!inRange(structure.documents, index)) return structure;
    return { ...structure, documents: structure.documents.filter((_, i) => i !== index) };
  }
  const folders = foldersWithoutDocument(structure.folders, folderPath, index);
  return folders === structure.folders ? structure : { ...structure, folders };
}

function inRange(list: unknown[], index: number): boolean {
  return index >= 0 && index < list.length;
}

function foldersWithout(folders: FolderTemplate[], path: number[]): FolderTemplate[] {
  const [at, ...rest] = path;
  if (at === undefined || !inRange(folders, at)) return folders;
  if (rest.length === 0) return folders.filter((_, i) => i !== at);

  const folder = folders[at]!;
  const children = foldersWithout(folder.folders, rest);
  if (children === folder.folders) return folders;
  return folders.map((current, i) => (i === at ? { ...current, folders: children } : current));
}

function foldersWithoutDocument(
  folders: FolderTemplate[],
  path: number[],
  index: number,
): FolderTemplate[] {
  const [at, ...rest] = path;
  if (at === undefined || !inRange(folders, at)) return folders;

  const folder = folders[at]!;
  let changed: FolderTemplate = folder;
  if (rest.length > 0) {
    const children = foldersWithoutDocument(folder.folders, rest, index);
    if (children !== folder.folders) changed = { ...folder, folders: children };
  } else if (inRange(folder.documents, index)) {
    changed = { ...folder, documents: folder.documents.filter((_, i) => i !== index) };
  }

  if (changed === folder) return folders;
  return folders.map((current, i) => (i === at ? changed : current));
}

// ---------------------------------------------------------------------------------------------
// The preview

/**
 * A line of the preview. [path] locates its folder, or for a document the folder holding it
 * (empty outside any folder), [document] being then its index there; null for a folder.
 */
export type PreviewRow = {
  title: string;
  depth: number;
  path: number[];
  document: number | null;
};

/** The tree flattened in the order of the side menu: each folder, its folders, its documents. */
export function previewRows(structure: WorkspaceStructure): PreviewRow[] {
  const rows: PreviewRow[] = [];

  const add = (folder: FolderTemplate, path: number[]) => {
    const depth = path.length - 1;
    rows.push({ title: folder.name, depth, path, document: null });
    folder.folders.forEach((child, i) => add(child, [...path, i]));
    folder.documents.forEach((doc, i) =>
      rows.push({ title: doc.title, depth: depth + 1, path, document: i }),
    );
  };

  structure.folders.forEach((folder, i) => add(folder, [i]));
  structure.documents.forEach((doc, i) =>
    rows.push({ title: doc.title, depth: 0, path: [], document: i }),
  );
  return rows;
}
