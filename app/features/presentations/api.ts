import { z } from "zod";

import { api, ApiError, NetworkError } from "~/core/api";
import { ROOT_FOLDER_ID } from "~/core/models";
import { type ItemAccess, itemAccessSchema } from "~/features/sharing/api";

/**
 * The presentations of a workspace, written as web pages by the cloud AI (or by Claude Code in
 * the desktop apps), private to its members unless published: WebPresentationsApi.kt of the
 * Compose app.
 * Premium, like the rest of the documents API.
 */

export const webPresentationSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  /** The folder whose documents menu shows it, "root" for the top level. */
  folderId: z.string().default(ROOT_FOLDER_ID),
  title: z.string(),
  /** The public link; empty while it is private ([getPresentationLink] opens it then). */
  url: z.string(),
  /** Whether anyone with the link can open it. */
  published: z.boolean().default(false),
  sizeBytes: z.number().default(0),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** Whether the signed-in user marked it as a favorite (favorites are per person). */
  favorite: z.boolean().default(false),
});

export type WebPresentation = z.infer<typeof webPresentationSchema>;

const presentationsResponseSchema = z.object({
  presentations: z.array(webPresentationSchema).default([]),
});

const linkResponseSchema = z.object({ url: z.string() });

const presentationResponseSchema = z.object({
  presentation: webPresentationSchema.nullish(),
  error: z.string().nullish(),
});

/** The stages of a job, in order; done and failed are final. */
export const JobStatus = {
  QUEUED: "queued",
  PLANNING: "planning",
  WRITING: "writing",
  CHECKING: "checking",
  FIXING: "fixing",
  PUBLISHING: "publishing",
  DONE: "done",
  FAILED: "failed",
} as const;

const jobSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  status: z.string(),
  presentation: webPresentationSchema.nullish(),
  error: z.string().nullish(),
});

export type PresentationJob = z.infer<typeof jobSchema>;

const fieldSchema = z.object({ key: z.string(), text: z.string() });

/** One slide of a presentation the cloud AI made: its id (`s1`) and its texts, in order. */
const slideSchema = z.object({ id: z.string(), fields: z.array(fieldSchema).default([]) });

export type SlideField = z.infer<typeof fieldSchema>;
export type Slide = z.infer<typeof slideSchema>;

const contentResponseSchema = z.object({
  editable: z.boolean().default(false),
  content: z.object({ slides: z.array(slideSchema).default([]) }).nullish(),
  presentation: webPresentationSchema.nullish(),
  error: z.string().nullish(),
});

/**
 * A slide as "Update" sends it when slides were added or removed: a kept one by its id with all
 * its texts, a new one with no id and how it should look.
 */
export type EditedSlide =
  | { id: string; fields: SlideField[]; instruction?: undefined }
  | { id?: undefined; fields?: undefined; instruction: string };

function workspacePath(workspaceId: string): string {
  return `/docs/workspace/${encodeURIComponent(workspaceId)}`;
}

function presentationPath(workspaceId: string, presentationId: string): string {
  return `${workspacePath(workspaceId)}/web-presentation/${encodeURIComponent(presentationId)}`;
}

/** Every presentation of the workspace, for the documents menu. */
export async function getPresentations(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<WebPresentation[]> {
  const response = await api.get(
    `${workspacePath(workspaceId)}/web-presentations`,
    presentationsResponseSchema,
    { signal },
  );
  return response.presentations;
}

/**
 * Where a member of the workspace opens the presentation now: its public link, or a temporary one
 * while it is private, which stops working within the hour (so it is never kept).
 */
export async function getPresentationLink(
  workspaceId: string,
  presentationId: string,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const response = await api.get(
      `${presentationPath(workspaceId, presentationId)}/link`,
      linkResponseSchema,
      { signal },
    );
    return response.url;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw requestError(error, FAILED_OPEN);
  }
}

/**
 * Moves the presentation to [folderId], sets the user's [favorite] and/or makes it public or
 * private ([published]), without its page. Answers it as it is now.
 */
export async function updatePresentation(
  workspaceId: string,
  presentationId: string,
  changes: { folderId?: string; favorite?: boolean; published?: boolean },
): Promise<WebPresentation | null> {
  const response = await api.put(
    presentationPath(workspaceId, presentationId),
    changes,
    presentationResponseSchema,
  );
  return response.presentation ?? null;
}

/** Who may open the presentation. */
export function getPresentationAccess(
  workspaceId: string,
  presentationId: string,
  signal?: AbortSignal,
): Promise<ItemAccess> {
  return accessRequest(
    api.get(`${presentationPath(workspaceId, presentationId)}/access`, itemAccessSchema, {
      signal,
    }),
  );
}

/** Lets the person of [email], outside the workspace, open the presentation, and invites them. */
export function sharePresentation(
  workspaceId: string,
  presentationId: string,
  email: string,
): Promise<ItemAccess> {
  return accessRequest(
    api.post(
      `${presentationPath(workspaceId, presentationId)}/access`,
      { email },
      itemAccessSchema,
    ),
  );
}

/** Takes the presentation away from a person it was shared with. */
export function unsharePresentation(
  workspaceId: string,
  presentationId: string,
  accessId: string,
): Promise<ItemAccess> {
  return accessRequest(
    api.delete(
      `${presentationPath(workspaceId, presentationId)}/access/${encodeURIComponent(accessId)}`,
      itemAccessSchema,
    ),
  );
}

async function accessRequest(request: Promise<ItemAccess>): Promise<ItemAccess> {
  try {
    return await request;
  } catch (error) {
    throw requestError(error, FAILED_SHARE);
  }
}

/** Deletes the presentation: a public link stops working. Already gone is as good as deleted. */
export async function deletePresentation(
  workspaceId: string,
  presentationId: string,
): Promise<void> {
  try {
    await api.send("DELETE", presentationPath(workspaceId, presentationId));
  } catch (error) {
    if (error instanceof ApiError && error.isNotFound) return;
    throw error;
  }
}

export const NOT_FOUND = "The presentation was not found. It may have been deleted.";
const FAILED_SHARE = "The presentation could not be shared. Please try again.";
const FAILED_OPEN = "The presentation could not be opened. Please try again.";
const FAILED_LOAD = "The texts of the presentation could not be read. Please try again.";
const FAILED_UPDATE = "The presentation could not be updated. Please try again.";

/**
 * The texts of a presentation, slide by slide; null when its page has none to edit (written by
 * Claude Code, or made before editing existed).
 */
export async function getPresentationContent(
  workspaceId: string,
  presentationId: string,
  signal?: AbortSignal,
): Promise<Slide[] | null> {
  try {
    const response = await api.get(
      `${presentationPath(workspaceId, presentationId)}/content`,
      contentResponseSchema,
      { signal },
    );
    return response.editable && response.content ? response.content.slides : null;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw requestError(error, FAILED_LOAD);
  }
}

/**
 * Puts the texts in the page and republishes it at the same link. Only the texts may differ from
 * what [getPresentationContent] read: the backend refuses any other change.
 */
export async function updatePresentationContent(
  workspaceId: string,
  presentationId: string,
  slides: Slide[],
): Promise<WebPresentation> {
  let response: z.infer<typeof contentResponseSchema>;
  try {
    response = await api.put(
      `${presentationPath(workspaceId, presentationId)}/content`,
      { content: { slides } },
      contentResponseSchema,
    );
  } catch (error) {
    throw requestError(error, FAILED_UPDATE);
  }
  if (!response.presentation) throw new PresentationError(FAILED_UPDATE);
  return response.presentation;
}

/**
 * Every change of the edit screen with slides added or removed: [slides] is the presentation as
 * it should end up. The cloud AI changes the page in the background and the backend republishes
 * it at the same link once it checked the page has exactly these slides; this starts it and
 * follows it like [generatePresentation].
 */
export async function editPresentationSlides(
  workspaceId: string,
  presentationId: string,
  slides: EditedSlide[],
  options: FollowOptions = {},
): Promise<WebPresentation> {
  let job: PresentationJob;
  try {
    job = await api.post(
      `${presentationPath(workspaceId, presentationId)}/slides`,
      { slides },
      jobSchema,
      { signal: options.signal },
    );
  } catch (error) {
    throw requestError(error, FAILED_UPDATE);
  }
  return followJob(workspaceId, job, options);
}

/** What the dialog says while a job is at [status]: the same table as the Compose and Mac apps. */
export function stageText(status: string): string {
  switch (status) {
    case JobStatus.QUEUED:
      return "Starting…";
    case JobStatus.PLANNING:
      return "Planning the presentation…";
    case JobStatus.WRITING:
      return "Writing the page…";
    case JobStatus.CHECKING:
      return "Checking how it looks…";
    case JobStatus.FIXING:
      return "Fixing what didn't look right…";
    case JobStatus.PUBLISHING:
      return "Saving…";
    default:
      return "Working…";
  }
}

/** Why a presentation could not be made, in the words the other apps use. */
export class PresentationError extends Error {
  override readonly name = "PresentationError";

  constructor(
    message: string,
    /** The account is not premium: the app shows its premium notice instead. */
    readonly premiumRequired = false,
  ) {
    super(message);
  }
}

const SOMETHING_WRONG = "Something went wrong. Please try again.";

export type FollowOptions = {
  onStage?: (status: string) => void;
  signal?: AbortSignal;
  pollIntervalMs?: number;
  pollLimitMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
};

export type GenerateOptions = FollowOptions & {
  folderId?: string;
  /** Told the job's id once the backend took it, so it can be stopped ([cancelPresentationJob]). */
  onStarted?: (jobId: string) => void;
};

const POLL_INTERVAL_MS = 2_000;
const POLL_LIMIT_MS = 6 * 60 * 1000;
const MAX_POLL_FAILURES = 3;

/**
 * The cloud AI makes a presentation of the document as a web page and the backend keeps it, private,
 * in the folder of the document unless [folderId] says otherwise. The document must be saved on
 * the backend. The making runs in the background there: this starts it and follows it, telling
 * each stage to [onStage], until the page is there. Aborting [signal] only stops following:
 * to stop the job itself, pass its id from [onStarted] to [cancelPresentationJob].
 */
export async function generatePresentation(
  workspaceId: string,
  documentId: string,
  { folderId, onStarted, ...options }: GenerateOptions = {},
): Promise<WebPresentation> {
  let job: PresentationJob;
  try {
    // Not aborted with [signal]: a job the backend takes is then known, and a cancel meanwhile
    // can stop it there ([onStarted]).
    job = await api.post(
      `${workspacePath(workspaceId)}/document/${encodeURIComponent(documentId)}/web-presentations/generate`,
      { folderId: folderId ?? null },
      jobSchema,
    );
  } catch (error) {
    throw startError(error);
  }
  onStarted?.(job.id);
  options.signal?.throwIfAborted();
  return followJob(workspaceId, job, options);
}

/**
 * Asks the backend to stop the job: it ends failed and leaves nothing, unless it was
 * saving the page already (then its page stands and shows in the documents menu). Answers the job as
 * it is after the request.
 */
export async function cancelPresentationJob(
  workspaceId: string,
  jobId: string,
): Promise<PresentationJob> {
  return api.post(
    `${workspacePath(workspaceId)}/web-presentation-job/${encodeURIComponent(jobId)}/cancel`,
    {},
    jobSchema,
  );
}

/**
 * The cloud AI makes a presentation from [brief], what the presentation assistant concluded,
 * with no document behind it, and the backend keeps it, private, in [folderId] (the top level when
 * absent). Followed like [generatePresentation]; it counts in the same daily limit.
 */
export async function generatePresentationFromBrief(
  workspaceId: string,
  { title, brief, folderId }: { title: string; brief: string; folderId?: string },
  options: FollowOptions = {},
): Promise<WebPresentation> {
  let job: PresentationJob;
  try {
    job = await api.post(
      `${workspacePath(workspaceId)}/web-presentations/generate`,
      { title, brief, folderId: folderId ?? null },
      jobSchema,
      { signal: options.signal },
    );
  } catch (error) {
    throw startError(error);
  }
  return followJob(workspaceId, job, options);
}

/** Reads the job every [pollIntervalMs] until it ends, for at most [pollLimitMs]. */
async function followJob(
  workspaceId: string,
  started: PresentationJob,
  {
    onStage = () => undefined,
    signal,
    pollIntervalMs = POLL_INTERVAL_MS,
    pollLimitMs = POLL_LIMIT_MS,
    sleep = wait,
    now = Date.now,
  }: FollowOptions,
): Promise<WebPresentation> {
  let job = started;
  let lastStage: string | null = null;
  let failures = 0;
  const deadline = now() + pollLimitMs;

  for (;;) {
    if (job.status !== lastStage) {
      lastStage = job.status;
      onStage(job.status);
    }
    if (job.status === JobStatus.DONE) {
      if (!job.presentation) throw new PresentationError(SOMETHING_WRONG);
      return job.presentation;
    }
    if (job.status === JobStatus.FAILED) {
      throw new PresentationError(
        job.error ?? "The AI could not make the presentation. Please try again.",
      );
    }
    if (now() >= deadline) {
      throw new PresentationError(
        "The presentation is taking too long. It will show in the documents menu if it finishes.",
      );
    }

    await sleep(pollIntervalMs, signal);

    const read = await readJob(workspaceId, job.id, signal);
    if (read === null) {
      failures++;
      if (failures >= MAX_POLL_FAILURES) {
        throw new PresentationError("The connection was lost. Please try again.");
      }
    } else {
      failures = 0;
      job = read;
    }
  }
}

/** The job as the backend has it now; null when asking again may work (offline, a 5xx). */
async function readJob(
  workspaceId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<PresentationJob | null> {
  try {
    return await api.get(
      `${workspacePath(workspaceId)}/web-presentation-job/${encodeURIComponent(jobId)}`,
      jobSchema,
      { signal },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof ApiError) {
      if (error.isNotFound) {
        throw new PresentationError("The presentation could not be found. Please try again.");
      }
      if (error.isForbidden) throw premiumError();
      // Like the other apps: a 4xx won't get better by asking again, a 5xx may.
      if (error.status < 500) throw new PresentationError(error.message || SOMETHING_WRONG);
      return null;
    }
    if (error instanceof NetworkError) return null;
    return null;
  }
}

function startError(error: unknown): unknown {
  if (!(error instanceof ApiError)) {
    if (error instanceof NetworkError) {
      return new PresentationError("The connection was lost. Please try again.");
    }
    return error;
  }
  if (error.isForbidden) return premiumError();
  if (error.status === 503) {
    return new PresentationError(errorField(error) ?? "The cloud AI is not available right now.");
  }
  if (error.isNotFound) {
    return new PresentationError(
      errorField(error) ?? "The document is not saved yet. Please try again in a moment.",
    );
  }
  return new PresentationError(errorField(error) ?? SOMETHING_WRONG);
}

/** The error of a request about one presentation: its content, its slides. */
function requestError(error: unknown, fallback: string): unknown {
  if (error instanceof ApiError) {
    if (error.isNotFound) return new PresentationError(NOT_FOUND);
    if (error.isForbidden) return premiumError();
    if (error.status === 503) {
      return new PresentationError(errorField(error) ?? "The cloud AI is not available right now.");
    }
    return new PresentationError(errorField(error) ?? fallback);
  }
  if (error instanceof NetworkError) {
    return new PresentationError("The connection was lost. Please try again.");
  }
  return error;
}

function premiumError(): PresentationError {
  return new PresentationError(
    "Presentations need a premium account in an online workspace.",
    true,
  );
}

/** The `error` the backend wrote in the body, when it wrote one. */
function errorField(error: ApiError): string | null {
  try {
    const body = JSON.parse(error.body) as { error?: unknown };
    return typeof body.error === "string" && body.error.trim() !== "" ? body.error : null;
  } catch {
    return null;
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
