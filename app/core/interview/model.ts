import { z } from "zod";

/**
 * What every AI interview of the app shares (InterviewAnswer of common/endpoints): the questions
 * answered so far go to the backend, which asks the next one or concludes. The workspace
 * assistant and the presentation assistant are both built on it.
 */

export const interviewAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
});

export type InterviewAnswer = z.infer<typeof interviewAnswerSchema>;

/** A question and its options; the free-text option is the screen's own. */
export const interviewQuestionSchema = z.object({
  text: z.string(),
  options: z.array(z.string()),
});

export type InterviewQuestion = z.infer<typeof interviewQuestionSchema>;

/** The longest answer the backends take (MAX_TEXT_LENGTH of both interviews). */
export const MAX_ANSWER_LENGTH = 2000;

/** What the AI does after an answer: one more question, or the result it concluded with. */
export type InterviewTurn<R> =
  { kind: "question"; question: InterviewQuestion } | { kind: "conclusion"; result: R };

/** The interview as it stands: what to keep to resume it later. */
export type InterviewProgress<R> = {
  answers: InterviewAnswer[];
  /** The question waiting for an answer. */
  pendingQuestion: InterviewQuestion | null;
  /** What the AI concluded with, once it did. */
  result: R | null;
};

export function emptyProgress<R>(): InterviewProgress<R> {
  return { answers: [], pendingQuestion: null, result: null };
}

/** Where an interview is. */
export type InterviewStep<R> =
  /** Not started. */
  | { kind: "idle" }
  /** A question waiting for an answer; [number] counts from 1. */
  | { kind: "asking"; question: InterviewQuestion; number: number }
  /** The AI is deciding what comes next. */
  | { kind: "thinking" }
  /** The AI could not answer; [error] says why, for the screen to word it. */
  | { kind: "failed"; error: unknown }
  /** The AI concluded. */
  | { kind: "concluded"; result: R };

/** Where [progress] resumes: thinking when the AI must be asked for the next step. */
export function stepOf<R>(progress: InterviewProgress<R>): InterviewStep<R> {
  if (progress.pendingQuestion) {
    return {
      kind: "asking",
      question: progress.pendingQuestion,
      number: progress.answers.length + 1,
    };
  }
  if (progress.result !== null) return { kind: "concluded", result: progress.result };
  if (progress.answers.length > 0) return { kind: "thinking" };
  return { kind: "idle" };
}
