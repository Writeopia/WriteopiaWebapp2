import { create } from "zustand";

import { t } from "~/core/i18n";
import { queryClient } from "~/core/query/queryClient";
import { showToast } from "~/core/ui";
import { useMenuDialogs } from "~/features/menu/dialogs";
import { presentationHref } from "~/features/menu/paths";
import { menuKeys } from "~/features/menu/queries";

import {
  cancelPresentationJob,
  editPresentationSlides,
  type FollowOptions,
  generatePresentation,
  PresentationError,
  stageText,
  type WebPresentation,
} from "./api";
import { type EditState, toEdited } from "./edit";

/** The texts of a presentation, read by its edit screen; refreshed only by its own changes. */
export function presentationContentKey(workspaceId: string, presentationId: string) {
  return ["presentationContent", workspaceId, presentationId] as const;
}

/**
 * What the cloud AI is doing with presentations: making one of a document, or changing the
 * slides of one. They live outside the screens that started them: closing a dialog leaves the
 * work going, and a toast says when it is done.
 */
export type PresentationJobState =
  | { kind: "running"; stage: string }
  | { kind: "done"; presentation: WebPresentation }
  | { kind: "failed"; message: string; premiumRequired: boolean };

type StartOptions = {
  workspaceId: string;
  documentId: string;
  /**
   * Sends the edits not saved yet, so the AI reads the document as it is on screen; false when
   * they could not be saved, which stops the job before it starts.
   */
  saveFirst: () => Promise<boolean>;
};

type SlideChangeOptions = {
  workspaceId: string;
  presentation: WebPresentation;
  /** The edit screen as "Update" sent it: kept as a draft when the change fails. */
  draft: EditState;
};

/** A change of the slides that failed: what was sent, to edit and send again, and why. */
export type SlideDraft = { state: EditState; error: string };

type PresentationJobsState = {
  /** By document id for a generation, by [slideChangeKey] for a change of slides. */
  jobs: Record<string, PresentationJobState>;
  /** The documents whose dialog is open: they show the result themselves. */
  watched: ReadonlySet<string>;
  /** By presentation id: the changes of the slides that failed, for the next edit screen. */
  drafts: Record<string, SlideDraft>;
  /** The edit screen took the draft of [presentationId] (or it is no longer wanted). */
  takeDraft: (presentationId: string) => SlideDraft | null;
  start: (options: StartOptions) => void;
  /** "Update" with slides added or removed: the AI changes the page, the person goes on. */
  startSlideChange: (options: SlideChangeOptions) => void;
  /**
   * Stops the making, on the backend too (once it took the job, as soon as it answers). A deck
   * it was already saving still ends made, and the menu shows it.
   */
  cancel: (documentId: string) => void;
  /** Forgets a finished job, so the dialog offers to make another. */
  clear: (documentId: string) => void;
  watch: (documentId: string, watching: boolean) => void;
};

/** Where the change of the slides of a presentation is kept in [PresentationJobsState.jobs]. */
export function slideChangeKey(presentationId: string): string {
  return `slides:${presentationId}`;
}

const controllers = new Map<string, AbortController>();

/** The backend's job of each generation, once it took it, so a cancel stops it there. */
const startedJobs = new Map<
  string,
  { controller: AbortController; workspaceId: string; jobId: string }
>();

function stopOnBackend(workspaceId: string, jobId: string) {
  // Best effort: a job not stopped shows in the menu once made.
  void cancelPresentationJob(workspaceId, jobId).catch(() => undefined);
}

const TOAST_MS = 10_000;

function openPage(workspaceId: string, presentation: WebPresentation) {
  return {
    label: t("open"),
    onClick: () =>
      void window.open(
        presentationHref(workspaceId, presentation),
        "_blank",
        "noopener,noreferrer",
      ),
  };
}

export const usePresentationJobs = create<PresentationJobsState>((set, get) => {
  const update = (key: string, job: PresentationJobState | null) =>
    set((state) => {
      const jobs = { ...state.jobs };
      if (job) jobs[key] = job;
      else delete jobs[key];
      return { jobs };
    });

  type Run = (
    options: FollowOptions & { onStarted: (jobId: string) => void },
  ) => Promise<WebPresentation>;

  /** Runs [run] as the job [key], following its stages; answers what it ended with. */
  const runJob = (key: string, workspaceId: string, run: Run) => {
    const controller = new AbortController();
    controllers.set(key, controller);
    update(key, { kind: "running", stage: stageText("") });

    return run({
      signal: controller.signal,
      onStarted: (jobId) => {
        // Cancelled while the start request was on its way: the job it took stops at once.
        if (controller.signal.aborted) stopOnBackend(workspaceId, jobId);
        else startedJobs.set(key, { controller, workspaceId, jobId });
      },
      onStage: (status) => {
        if (!controller.signal.aborted) update(key, { kind: "running", stage: stageText(status) });
      },
    })
      .then((presentation): PresentationJobState | null => {
        if (controller.signal.aborted) return null;
        const done = { kind: "done", presentation } as const;
        update(key, done);
        return done;
      })
      .catch((error: unknown): PresentationJobState | null => {
        if (controller.signal.aborted) return null;
        const known = error instanceof PresentationError;
        const failed = {
          kind: "failed",
          message: known ? error.message : t("presentationFailed"),
          premiumRequired: known && error.premiumRequired,
        } as const;
        update(key, failed);
        return failed;
      })
      .finally(() => {
        if (controllers.get(key) === controller) controllers.delete(key);
        if (startedJobs.get(key)?.controller === controller) startedJobs.delete(key);
        // Even a job that failed here may have made it (a timeout): the menu asks again.
        void queryClient.invalidateQueries({ queryKey: menuKeys.presentations(workspaceId) });
      });
  };

  return {
    jobs: {},
    watched: new Set(),
    drafts: {},

    takeDraft: (presentationId) => {
      const draft = get().drafts[presentationId] ?? null;
      if (draft) {
        set((state) => {
          const drafts = { ...state.drafts };
          delete drafts[presentationId];
          return { drafts };
        });
      }
      return draft;
    },

    start: ({ workspaceId, documentId, saveFirst }) => {
      if (get().jobs[documentId]?.kind === "running") return;

      void runJob(documentId, workspaceId, async (options) => {
        if (!(await saveFirst())) throw new PresentationError(t("presentationSaveFailed"));
        return generatePresentation(workspaceId, documentId, options);
      }).then((result) => {
        if (!result || get().watched.has(documentId)) return;
        if (result.kind === "done") {
          showToast(t("presentationReady", { title: result.presentation.title }), {
            kind: "success",
            duration: TOAST_MS,
            action: openPage(workspaceId, result.presentation),
          });
        } else if (result.kind === "failed") {
          showToast(result.message, { kind: "error" });
        }
      });
    },

    startSlideChange: ({ workspaceId, presentation, draft }) => {
      const presentationId = presentation.id;
      const key = slideChangeKey(presentationId);
      if (get().jobs[key]?.kind === "running") return;
      const name = presentation.title.trim() || t("untitled");
      get().takeDraft(presentationId);

      showToast(t("presentationSlidesChanging", { title: name }));
      void runJob(key, workspaceId, (options) =>
        editPresentationSlides(workspaceId, presentationId, toEdited(draft.slides), options),
      ).then((result) => {
        update(key, null);
        // Only this presentation's texts are read again: an edit screen of another one keeps
        // its changes.
        void queryClient.invalidateQueries({
          queryKey: presentationContentKey(workspaceId, presentationId),
        });
        if (result?.kind === "done") {
          showToast(t("presentationSlidesChanged", { title: name }), {
            kind: "success",
            duration: TOAST_MS,
            action: openPage(workspaceId, result.presentation),
          });
        } else if (result?.kind === "failed") {
          // What was sent waits for the next edit screen of this presentation.
          set((state) => ({
            drafts: { ...state.drafts, [presentationId]: { state: draft, error: result.message } },
          }));
          showToast(t("presentationSlidesFailed", { title: name, reason: result.message }), {
            kind: "error",
            duration: TOAST_MS,
            action: {
              label: t("presentationEdit"),
              onClick: () =>
                useMenuDialogs.getState().open({ type: "editPresentation", presentation }),
            },
          });
        }
      });
    },

    cancel: (documentId) => {
      const started = startedJobs.get(documentId);
      startedJobs.delete(documentId);
      controllers.get(documentId)?.abort();
      controllers.delete(documentId);
      update(documentId, null);
      if (started) stopOnBackend(started.workspaceId, started.jobId);
    },

    clear: (documentId) => {
      if (get().jobs[documentId]?.kind !== "running") update(documentId, null);
    },

    watch: (documentId, watching) =>
      set((state) => {
        const watched = new Set(state.watched);
        if (watching) watched.add(documentId);
        else watched.delete(documentId);
        return { watched };
      }),
  };
});
