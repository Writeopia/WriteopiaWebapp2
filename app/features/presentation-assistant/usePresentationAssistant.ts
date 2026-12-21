import { useCallback, useEffect, useRef, useState } from "react";

import { t } from "~/core/i18n";
import { type InterviewQuestion, useInterview } from "~/core/interview";
import { queryClient } from "~/core/query/queryClient";
import { type AiFailure, aiFailure } from "~/features/ai/api";
import { menuKeys } from "~/features/menu/queries";
import {
  type FollowOptions,
  generatePresentationFromBrief,
  PresentationError,
  stageText,
  type WebPresentation,
} from "~/features/presentations/api";

import { isValidBrief, nextPresentationInterviewStep, type PresentationBrief } from "./api";

/** What the presentation assistant shows. */
export type PresentationAssistantView =
  /** A question waiting for an answer; the first is the screen's own. */
  | { kind: "asking"; question: InterviewQuestion; number: number }
  | { kind: "thinking" }
  /** The AI could not answer: try again. */
  | { kind: "failed"; reason: AiFailure }
  /** The presentation the AI understood, to change and create. */
  | { kind: "ready"; brief: PresentationBrief }
  /** The cloud AI is making it; [stage] says what it is doing. */
  | { kind: "generating"; brief: PresentationBrief; stage: string }
  | { kind: "generationFailed"; brief: PresentationBrief; message: string }
  | { kind: "done"; presentation: WebPresentation };

type Generation =
  | { kind: "none" }
  | { kind: "generating"; brief: PresentationBrief; stage: string }
  | { kind: "failed"; brief: PresentationBrief; message: string }
  | { kind: "done"; presentation: WebPresentation };

type Options = {
  workspaceId: string;
  /** Where the presentation goes: the folder open when "+" was pressed. */
  folderId: string;
  firstQuestion: InterviewQuestion;
  languages?: () => readonly string[];
  /** For the tests: how the job is followed. */
  follow?: Omit<FollowOptions, "signal" | "onStage">;
};

function browserLanguages(): readonly string[] {
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

/**
 * The presentation assistant: the person explains the presentation they want, the AI asks what
 * it still needs with the same question logic as the workspace assistant ([useInterview]), then
 * sums it up as a title and a brief, which the cloud AI turns into a published presentation.
 * Kept in memory only: leaving the screen forgets it.
 */
export function usePresentationAssistant({
  workspaceId,
  folderId,
  firstQuestion,
  languages = browserLanguages,
  follow,
}: Options) {
  const next = useCallback(
    (answers: Parameters<typeof nextPresentationInterviewStep>[0], signal: AbortSignal) =>
      nextPresentationInterviewStep(answers, languages(), signal),
    [languages],
  );
  const interview = useInterview<PresentationBrief>({
    next,
    initial: { answers: [], pendingQuestion: firstQuestion, result: null },
  });
  const [generation, setGeneration] = useState<Generation>({ kind: "none" });
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const { step } = interview;
  const view: PresentationAssistantView = (() => {
    if (generation.kind !== "none") {
      switch (generation.kind) {
        case "generating":
          return generation;
        case "failed":
          return { kind: "generationFailed", brief: generation.brief, message: generation.message };
        case "done":
          return generation;
      }
    }
    switch (step.kind) {
      case "idle":
        return { kind: "asking", question: firstQuestion, number: 1 };
      case "asking":
      case "thinking":
        return step;
      case "failed":
        return { kind: "failed", reason: aiFailure(step.error) };
      case "concluded":
        return { kind: "ready", brief: step.result };
    }
  })();

  /** "Create presentation" with the title and brief as the person left them. */
  const create = useCallback(
    (edited: PresentationBrief) => {
      const brief = { title: edited.title.trim(), brief: edited.brief.trim() };
      if (!isValidBrief(brief) || generation.kind === "generating") return;
      if (step.kind === "concluded") interview.updateResult(brief);

      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      setGeneration({ kind: "generating", brief, stage: stageText("") });

      generatePresentationFromBrief(
        workspaceId,
        { ...brief, folderId },
        {
          ...follow,
          signal: current.signal,
          onStage: (status) => {
            if (!current.signal.aborted) {
              setGeneration({ kind: "generating", brief, stage: stageText(status) });
            }
          },
        },
      )
        .then((presentation) => {
          if (!current.signal.aborted) setGeneration({ kind: "done", presentation });
        })
        .catch((error: unknown) => {
          if (current.signal.aborted) return;
          const message =
            error instanceof PresentationError ? error.message : t("presentationFailed");
          setGeneration({ kind: "failed", brief, message });
        })
        .finally(() => {
          // Even a job followed no further may publish: the menu asks again.
          void queryClient.invalidateQueries({ queryKey: menuKeys.presentations(workspaceId) });
        });
    },
    [workspaceId, folderId, follow, generation.kind, step.kind, interview],
  );

  /** Back to the first question, everything forgotten. */
  const startOver = useCallback(() => {
    controller.current?.abort();
    setGeneration({ kind: "none" });
    interview.reset();
    interview.start(firstQuestion);
  }, [interview, firstQuestion]);

  return {
    view,
    answer: interview.answer,
    retry: interview.retry,
    create,
    startOver,
  };
}
