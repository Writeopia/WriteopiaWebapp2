import { z } from "zod";

import { AI_TIMEOUT_MS, api } from "~/core/api";
import type { InterviewAnswer, InterviewTurn } from "~/core/interview";

/**
 * The presentation interview with the cloud AI (PresentationInterviewRouting.kt): the questions
 * and answers so far go in, the next question or the brief of the presentation comes out. Gated
 * like the other AI routes: FREE users get a 403, and 429 when the monthly quota is spent.
 */

export const presentationInterviewResponseSchema = z.object({
  question: z.string().nullish(),
  options: z.array(z.string()).default([]),
  title: z.string().nullish(),
  brief: z.string().nullish(),
  error: z.string().nullish(),
});

export type PresentationInterviewResponse = z.infer<typeof presentationInterviewResponseSchema>;

/** What the presentation will be: what the AI concluded, which the person may still change. */
export type PresentationBrief = { title: string; brief: string };

export const MAX_TITLE_LENGTH = 80;
export const MAX_BRIEF_LENGTH = 4000;

/** The backend's rule for the title and brief of a presentation made from the assistant. */
export function isValidBrief({ title, brief }: PresentationBrief): boolean {
  const titleLength = title.trim().length;
  const briefLength = brief.trim().length;
  return (
    titleLength >= 1 &&
    titleLength <= MAX_TITLE_LENGTH &&
    briefLength >= 1 &&
    briefLength <= MAX_BRIEF_LENGTH
  );
}

export async function nextPresentationInterviewStep(
  answers: InterviewAnswer[],
  languages: readonly string[],
  signal?: AbortSignal,
): Promise<InterviewTurn<PresentationBrief>> {
  const response = await api.post(
    "/ai/presentation-interview/next",
    { answers, languages },
    presentationInterviewResponseSchema,
    { signal, timeoutMs: AI_TIMEOUT_MS },
  );
  if (response.title && response.brief) {
    return { kind: "conclusion", result: { title: response.title, brief: response.brief } };
  }
  if (response.question) {
    return { kind: "question", question: { text: response.question, options: response.options } };
  }
  throw new Error(response.error ?? "The presentation interview answered nothing");
}
