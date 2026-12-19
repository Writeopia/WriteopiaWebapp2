import { AI_TIMEOUT_MS, api } from "~/core/api";
import { readPreference, writePreference } from "~/core/storage";

import {
  createFromInterviewResponseSchema,
  type InterviewAnswer,
  type InterviewResponse,
  interviewResponseSchema,
  type InterviewState,
  interviewStateSchema,
  type WorkspaceStructure,
} from "./model";

/**
 * The workspace interview with the cloud AI (WorkspaceInterviewRouting.kt): the questions and
 * answers so far go in, the next question or the proposed workspace comes out. Gated like the
 * other AI routes: FREE users get a 403, and 429 when the monthly quota is spent.
 */
export async function nextInterviewStep(
  answers: InterviewAnswer[],
  languages: readonly string[],
  signal?: AbortSignal,
): Promise<InterviewResponse> {
  const response = await api.post(
    "/ai/workspace-interview/next",
    { answers, languages },
    interviewResponseSchema,
    { signal, timeoutMs: AI_TIMEOUT_MS },
  );
  if (!response.question && !response.structure) {
    throw new Error(response.error ?? "The workspace interview answered nothing");
  }
  return response;
}

/**
 * Creates the workspace [name] with [structure]; the backend adds the Tutorials folder. No AI
 * is used, so any signed-in user may call it. Answers the id of the new workspace.
 */
export async function createWorkspaceFromInterview(
  name: string,
  structure: WorkspaceStructure,
): Promise<string> {
  const response = await api.post(
    "/ai/workspace-interview/workspace",
    { name, structure },
    createFromInterviewResponseSchema,
  );
  if (!response.workspaceId) {
    throw new Error(response.error ?? "The workspace was not created");
  }
  return response.workspaceId;
}

// ---------------------------------------------------------------------------------------------
// The interview kept in this browser, one per user, so one left half way resumes where it was.

function storageKey(userId: string): string {
  return `writeopia.workspaceInterview.${userId}`;
}

/** The interview of [userId], or null when there is none or it can't be read anymore. */
export function loadInterview(userId: string): InterviewState | null {
  const stored = readPreference(storageKey(userId));
  if (!stored) return null;

  try {
    const parsed = interviewStateSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveInterview(userId: string, state: InterviewState): void {
  writePreference(storageKey(userId), JSON.stringify(state));
}
