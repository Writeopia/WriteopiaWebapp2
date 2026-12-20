import { useCallback, useEffect, useRef, useState } from "react";

import {
  emptyProgress,
  type InterviewAnswer,
  type InterviewProgress,
  type InterviewQuestion,
  type InterviewStep,
  type InterviewTurn,
  MAX_ANSWER_LENGTH,
  stepOf,
} from "./model";

type Options<R> = {
  /** Asks the AI what comes after [answers]; aborted when the screen goes or asks again. */
  next: (answers: InterviewAnswer[], signal: AbortSignal) => Promise<InterviewTurn<R>>;
  /** Where to resume; an interview saved after an answer asks the AI again on open. */
  initial?: InterviewProgress<R>;
  /** Called after every change, to keep the interview. */
  onProgress?: (progress: InterviewProgress<R>) => void;
};

/**
 * The question logic of the AI interviews (InterviewFlow.kt of the Compose app): the first
 * question is the screen's own, every answer goes to the AI with the ones before it, and the AI
 * asks the next question or concludes. The workspace and presentation assistants add what they
 * do with the conclusion.
 */
export function useInterview<R>({ next, initial, onProgress }: Options<R>) {
  const [opened] = useState(() => initial ?? emptyProgress<R>());
  const progress = useRef<InterviewProgress<R>>(opened);
  const [step, setStepState] = useState<InterviewStep<R>>(() => stepOf(opened));
  const stepRef = useRef(step);
  const controller = useRef<AbortController | null>(null);

  const nextRef = useRef(next);
  const onProgressRef = useRef(onProgress);
  useEffect(() => {
    nextRef.current = next;
    onProgressRef.current = onProgress;
  });

  const setStep = useCallback((value: InterviewStep<R>) => {
    stepRef.current = value;
    setStepState(value);
  }, []);

  const save = useCallback((value: InterviewProgress<R>) => {
    progress.current = value;
    onProgressRef.current?.(value);
  }, []);

  /** Asks the AI what comes next; the step must already be thinking. */
  const askNext = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;

    nextRef
      .current(progress.current.answers, current.signal)
      .then((turn) => {
        if (current.signal.aborted) return;
        if (turn.kind === "conclusion") {
          save({ ...progress.current, pendingQuestion: null, result: turn.result });
          setStep({ kind: "concluded", result: turn.result });
        } else {
          save({ ...progress.current, pendingQuestion: turn.question });
          setStep({
            kind: "asking",
            question: turn.question,
            number: progress.current.answers.length + 1,
          });
        }
      })
      .catch((error: unknown) => {
        if (current.signal.aborted) return;
        setStep({ kind: "failed", error });
      });
  }, [save, setStep]);

  // An interview saved after an answer but before the AI's reply asks again on open.
  useEffect(() => {
    if (stepRef.current.kind === "thinking") askNext();
    return () => controller.current?.abort();
  }, [askNext]);

  /** Begins with [firstQuestion], the screen's own: no wait. */
  const start = useCallback(
    (firstQuestion: InterviewQuestion) => {
      if (stepRef.current.kind !== "idle") return;
      save({ ...emptyProgress<R>(), pendingQuestion: firstQuestion });
      setStep({ kind: "asking", question: firstQuestion, number: 1 });
    },
    [save, setStep],
  );

  /** An option, or the text the person wrote; empty or too long is ignored. */
  const answer = useCallback(
    (text: string) => {
      const question = progress.current.pendingQuestion;
      const trimmed = text.trim();
      if (!question || stepRef.current.kind !== "asking") return;
      if (trimmed === "" || trimmed.length > MAX_ANSWER_LENGTH) return;

      save({
        ...progress.current,
        answers: [...progress.current.answers, { question: question.text, answer: trimmed }],
        pendingQuestion: null,
      });
      setStep({ kind: "thinking" });
      askNext();
    },
    [save, setStep, askNext],
  );

  const retry = useCallback(() => {
    if (stepRef.current.kind !== "failed") return;
    setStep({ kind: "thinking" });
    askNext();
  }, [setStep, askNext]);

  /** Changes what the AI concluded with (the person edited it). */
  const updateResult = useCallback(
    (result: R) => {
      if (stepRef.current.kind !== "concluded") return;
      save({ ...progress.current, result });
      setStep({ kind: "concluded", result });
    },
    [save, setStep],
  );

  /** Forgets everything: the interview can start again. */
  const reset = useCallback(() => {
    controller.current?.abort();
    save(emptyProgress<R>());
    setStep({ kind: "idle" });
  }, [save, setStep]);

  /** Stops waiting for the AI, keeping the interview as it is. */
  const cancel = useCallback(() => controller.current?.abort(), []);

  return { step, progress, start, answer, retry, updateResult, reset, cancel };
}

export type Interview<R> = ReturnType<typeof useInterview<R>>;
