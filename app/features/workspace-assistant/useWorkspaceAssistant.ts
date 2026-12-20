import { useCallback, useEffect, useRef, useState } from "react";

import {
  type InterviewProgress,
  type InterviewQuestion,
  type InterviewTurn,
  useInterview,
} from "~/core/interview";
import { queryClient } from "~/core/query/queryClient";
import { type AiFailure, aiFailure } from "~/features/ai/api";
import { workspacesQuery } from "~/features/workspaces/api";

import {
  createWorkspaceFromInterview,
  loadInterview,
  nextInterviewStep,
  saveInterview,
} from "./api";
import {
  EMPTY_INTERVIEW,
  type InterviewState,
  withoutDocument,
  withoutFolder,
  type WorkspaceStructure,
} from "./model";

/** What the assistant shows. */
export type AssistantView =
  /** "Hi, let's create your workspace": Create or Skip. */
  | { kind: "welcome" }
  /** A question waiting for an answer; [number] counts from 1. */
  | { kind: "asking"; question: InterviewQuestion; number: number }
  /** The AI is deciding what comes next. */
  | { kind: "thinking" }
  /** The AI could not answer: try again or skip. */
  | { kind: "failed"; reason: AiFailure }
  /** The workspace the AI proposes (its folders and templates), to name and create. */
  | {
      kind: "proposal";
      structure: WorkspaceStructure;
      suggestedName: string;
      creating: boolean;
      createFailed: boolean;
    };

/** How the person left the assistant. */
export type AssistantExit = { kind: "skipped" } | { kind: "created"; workspaceId: string };

/** What the interview concludes with: the folders and templates, and the name the AI suggests. */
type WorkspaceProposal = { structure: WorkspaceStructure; workspaceName: string | null };

type Options = {
  userId: string;
  /** The person's languages, preferred first, so the AI asks in them. */
  languages?: () => readonly string[];
  now?: () => number;
  /** Called once, when the person skipped or created the workspace. */
  onExit: (exit: AssistantExit) => void;
};

function browserLanguages(): readonly string[] {
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

function progressOf(saved: InterviewState): InterviewProgress<WorkspaceProposal> {
  return {
    answers: saved.answers,
    pendingQuestion: saved.pendingQuestion ?? null,
    result: saved.structure
      ? { structure: saved.structure, workspaceName: saved.workspaceName ?? null }
      : null,
  };
}

/**
 * The workspace interview, over the shared question logic ([useInterview]). The first question
 * is the app's own (no wait); every answer is saved, then the cloud AI asks the next question or
 * sums up. Everything is kept in this browser after each change, so an interview left half way
 * resumes where it was. The AI ends with the workspace it proposes; [create] makes it with that
 * structure.
 */
export function useWorkspaceAssistant({
  userId,
  languages = browserLanguages,
  now = Date.now,
  onExit,
}: Options) {
  const [opened] = useState((): InterviewState => {
    const saved = loadInterview(userId);
    return saved?.status === "IN_PROGRESS" ? saved : EMPTY_INTERVIEW;
  });
  /** The interview as last saved in this browser. */
  const saved = useRef<InterviewState>(opened);
  const [creating, setCreating] = useState({ creating: false, createFailed: false });

  const exited = useRef(false);
  /** False once the screen is gone: what finishes later must not act on it anymore. */
  const active = useRef(true);
  const onExitRef = useRef(onExit);
  useEffect(() => {
    onExitRef.current = onExit;
  });
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const store = useCallback(
    (state: InterviewState) => {
      saved.current = { ...state, updatedAt: now() };
      saveInterview(userId, saved.current);
    },
    [userId, now],
  );

  const next = useCallback(
    async (
      answers: InterviewState["answers"],
      signal: AbortSignal,
    ): Promise<InterviewTurn<WorkspaceProposal>> => {
      const response = await nextInterviewStep(answers, languages(), signal);
      if (response.structure) {
        return {
          kind: "conclusion",
          result: { structure: response.structure, workspaceName: response.workspaceName ?? null },
        };
      }
      return {
        kind: "question",
        question: { text: response.question!, options: response.options },
      };
    },
    [languages],
  );

  const interview = useInterview<WorkspaceProposal>({
    next,
    initial: progressOf(opened),
    onProgress: (progress) =>
      store({
        ...saved.current,
        status: "IN_PROGRESS",
        answers: progress.answers,
        pendingQuestion: progress.pendingQuestion,
        structure: progress.result?.structure ?? null,
        workspaceName: progress.result?.workspaceName ?? null,
      }),
  });
  const { step } = interview;

  const view: AssistantView = (() => {
    switch (step.kind) {
      case "idle":
        return { kind: "welcome" };
      case "asking":
        return step;
      case "thinking":
        return step;
      case "failed":
        return { kind: "failed", reason: aiFailure(step.error) };
      case "concluded":
        return {
          kind: "proposal",
          structure: step.result.structure,
          suggestedName: step.result.workspaceName ?? "",
          ...creating,
        };
    }
  })();

  const exit = useCallback((value: AssistantExit) => {
    if (exited.current) return;
    exited.current = true;
    onExitRef.current(value);
  }, []);

  /** "Create": the interview begins with [firstQuestion]. */
  const start = interview.start;

  /** "Skip": no interview; the person names the workspace themselves. */
  const skip = useCallback(() => {
    interview.cancel();
    store({ ...EMPTY_INTERVIEW, status: "SKIPPED" });
    exit({ kind: "skipped" });
  }, [interview, store, exit]);

  /** "Start over" from the proposal: the interview begins again. */
  const startOver = useCallback(() => {
    setCreating({ creating: false, createFailed: false });
    interview.reset();
  }, [interview]);

  const editProposal = useCallback(
    (edit: (structure: WorkspaceStructure) => WorkspaceStructure) => {
      if (step.kind !== "concluded" || creating.creating) return;
      const structure = edit(step.result.structure);
      if (structure === step.result.structure) return;
      interview.updateResult({ ...step.result, structure });
    },
    [step, creating.creating, interview],
  );

  /** Takes the folder at [path] out of the proposal, with what it holds. */
  const removeFolder = useCallback(
    (path: number[]) => editProposal((structure) => withoutFolder(structure, path)),
    [editProposal],
  );

  /** Takes the document at [index] of the folder at [folderPath] out of the proposal. */
  const removeDocument = useCallback(
    (folderPath: number[], index: number) =>
      editProposal((structure) => withoutDocument(structure, folderPath, index)),
    [editProposal],
  );

  /** The name typed for the workspace, kept with the proposal so it is there on return. */
  const rename = useCallback(
    (name: string) => {
      if (step.kind !== "concluded" || creating.creating) return;
      // Kept, not shown: the field holds what is typed.
      store({ ...saved.current, workspaceName: name });
    },
    [step.kind, creating.creating, store],
  );

  /**
   * Creates the workspace named [name] (3 to 30 characters, checked by the screen). The person
   * may leave while it is made: the interview is then marked done only if it is still the one
   * saved (not started over since), and only a screen still open leaves the assistant.
   */
  const create = useCallback(
    (name: string) => {
      if (step.kind !== "concluded" || creating.creating) return;
      const structure = step.result.structure;
      const trimmed = name.trim();
      interview.updateResult({ structure, workspaceName: trimmed });
      const draft = saved.current;
      setCreating({ creating: true, createFailed: false });

      createWorkspaceFromInterview(trimmed, structure)
        .then((workspaceId) => {
          if (loadInterview(userId)?.updatedAt === draft.updatedAt) {
            store({ ...draft, status: "COMPLETED" });
          }
          if (active.current) {
            exit({ kind: "created", workspaceId });
          } else {
            void queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
          }
        })
        .catch(() => {
          if (active.current) setCreating({ creating: false, createFailed: true });
        });
    },
    [step, creating.creating, interview, store, exit, userId],
  );

  return {
    view,
    start,
    skip,
    startOver,
    answer: interview.answer,
    retry: interview.retry,
    removeFolder,
    removeDocument,
    rename,
    create,
  };
}
