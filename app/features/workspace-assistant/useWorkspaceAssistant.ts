import { useCallback, useEffect, useRef, useState } from "react";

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
  type InterviewQuestion,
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

/** Where a saved interview resumes; null when the AI must be asked for the next step. */
function viewOf(interview: InterviewState): AssistantView | null {
  if (interview.pendingQuestion) {
    return {
      kind: "asking",
      question: interview.pendingQuestion,
      number: interview.answers.length + 1,
    };
  }
  if (interview.structure) return proposalOf(interview, interview.structure);
  if (interview.answers.length > 0) return null;
  return { kind: "welcome" };
}

function proposalOf(interview: InterviewState, structure: WorkspaceStructure): AssistantView {
  return {
    kind: "proposal",
    structure,
    suggestedName: interview.workspaceName ?? "",
    creating: false,
    createFailed: false,
  };
}

/**
 * The workspace interview. The first question is the app's own (no wait); every answer is saved,
 * then the cloud AI asks the next question or sums up. Everything is kept in this browser after
 * each change, so an interview left half way resumes where it was. The AI ends with the
 * workspace it proposes; [create] makes it with that structure.
 */
export function useWorkspaceAssistant({
  userId,
  languages = browserLanguages,
  now = Date.now,
  onExit,
}: Options) {
  const [opened] = useState((): { interview: InterviewState; view: AssistantView } => {
    const saved = loadInterview(userId);
    if (saved?.status !== "IN_PROGRESS")
      return { interview: EMPTY_INTERVIEW, view: { kind: "welcome" } };
    return { interview: saved, view: viewOf(saved) ?? { kind: "thinking" } };
  });
  const interview = useRef<InterviewState>(opened.interview);
  const [view, setView] = useState<AssistantView>(opened.view);

  const askController = useRef<AbortController | null>(null);
  const exited = useRef(false);
  /** False once the screen is gone: what finishes later must not act on it anymore. */
  const active = useRef(true);
  const onExitRef = useRef(onExit);
  useEffect(() => {
    onExitRef.current = onExit;
  });

  const update = useCallback(
    (state: InterviewState) => {
      interview.current = { ...state, updatedAt: now() };
      saveInterview(userId, interview.current);
    },
    [userId, now],
  );

  const exit = useCallback((value: AssistantExit) => {
    if (exited.current) return;
    exited.current = true;
    onExitRef.current(value);
  }, []);

  /** Asks the AI what comes next; the view must already show that it is thinking. */
  const askNext = useCallback(() => {
    askController.current?.abort();
    const controller = new AbortController();
    askController.current = controller;

    nextInterviewStep(interview.current.answers, languages(), controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response.structure) {
          update({
            ...interview.current,
            structure: response.structure,
            workspaceName: response.workspaceName ?? null,
          });
          setView(proposalOf(interview.current, response.structure));
        } else if (response.question) {
          const question = { text: response.question, options: response.options };
          update({ ...interview.current, pendingQuestion: question });
          setView({ kind: "asking", question, number: interview.current.answers.length + 1 });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setView({ kind: "failed", reason: aiFailure(error) });
      });
  }, [languages, update]);

  // An interview saved after an answer but before the AI's reply asks again on open.
  useEffect(() => {
    active.current = true;
    if (view.kind === "thinking") askNext();
    return () => {
      active.current = false;
      askController.current?.abort();
    };
    // Only on open: later asks are started by the actions below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** "Create": the interview begins with [firstQuestion]. */
  const start = useCallback(
    (firstQuestion: InterviewQuestion) => {
      if (view.kind !== "welcome") return;
      update({ ...EMPTY_INTERVIEW, pendingQuestion: firstQuestion });
      setView({ kind: "asking", question: firstQuestion, number: 1 });
    },
    [view.kind, update],
  );

  /** "Skip": no interview; the person names the workspace themselves. */
  const skip = useCallback(() => {
    askController.current?.abort();
    update({ ...EMPTY_INTERVIEW, status: "SKIPPED" });
    exit({ kind: "skipped" });
  }, [update, exit]);

  /** "Start over" from the proposal: the interview begins again. */
  const startOver = useCallback(() => {
    askController.current?.abort();
    update(EMPTY_INTERVIEW);
    setView({ kind: "welcome" });
  }, [update]);

  /** An option, or the text the person wrote in the free-text option. */
  const answer = useCallback(
    (text: string) => {
      const question = interview.current.pendingQuestion;
      const trimmed = text.trim();
      if (!question || trimmed === "" || view.kind !== "asking") return;

      update({
        ...interview.current,
        answers: [...interview.current.answers, { question: question.text, answer: trimmed }],
        pendingQuestion: null,
      });
      setView({ kind: "thinking" });
      askNext();
    },
    [view.kind, update, askNext],
  );

  const retry = useCallback(() => {
    if (view.kind !== "failed") return;
    setView({ kind: "thinking" });
    askNext();
  }, [view.kind, askNext]);

  const editProposal = useCallback(
    (edit: (structure: WorkspaceStructure) => WorkspaceStructure) => {
      if (view.kind !== "proposal" || view.creating) return;
      const structure = edit(view.structure);
      if (structure === view.structure) return;

      update({ ...interview.current, structure });
      setView({ ...view, structure });
    },
    [view, update],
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
      if (view.kind !== "proposal" || view.creating) return;
      update({ ...interview.current, workspaceName: name });
    },
    [view, update],
  );

  /**
   * Creates the workspace named [name] (3 to 30 characters, checked by the screen). The person
   * may leave while it is made: the interview is then marked done only if it is still the one
   * saved (not started over since), and only a screen still open leaves the assistant.
   */
  const create = useCallback(
    (name: string) => {
      if (view.kind !== "proposal" || view.creating) return;
      const proposal = view;
      const trimmed = name.trim();
      update({ ...interview.current, workspaceName: trimmed });
      const draft = interview.current;
      setView({ ...proposal, creating: true, createFailed: false });

      createWorkspaceFromInterview(trimmed, proposal.structure)
        .then((workspaceId) => {
          if (loadInterview(userId)?.updatedAt === draft.updatedAt) {
            update({ ...draft, status: "COMPLETED" });
          }
          if (active.current) {
            exit({ kind: "created", workspaceId });
          } else {
            void queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
          }
        })
        .catch(() => {
          if (active.current) setView({ ...proposal, creating: false, createFailed: true });
        });
    },
    [view, update, exit, userId],
  );

  return {
    view,
    start,
    skip,
    startOver,
    answer,
    retry,
    removeFolder,
    removeDocument,
    rename,
    create,
  };
}
