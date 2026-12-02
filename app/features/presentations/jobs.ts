import { create } from "zustand";

import { t } from "~/core/i18n";
import { queryClient } from "~/core/query/queryClient";
import { showToast } from "~/core/ui";
import { menuKeys } from "~/features/menu/queries";

import {
  type EditedSlide,
  editPresentationSlides,
  type FollowOptions,
  generatePresentation,
  PresentationError,
  stageText,
  type WebPresentation,
} from "./api";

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
  /** Sends the edits not saved yet, so the AI reads the document as it is on screen. */
  saveFirst: () => Promise<void>;
};

type SlideChangeOptions = {
  workspaceId: string;
  presentationId: string;
  title: string;
  slides: EditedSlide[];
};

type PresentationJobsState = {
  /** By document id for a generation, by [slideChangeKey] for a change of slides. */
  jobs: Record<string, PresentationJobState>;
  /** The documents whose dialog is open: they show the result themselves. */
  watched: ReadonlySet<string>;
  start: (options: StartOptions) => void;
  /** "Update" with slides added or removed: the AI changes the page, the person goes on. */
  startSlideChange: (options: SlideChangeOptions) => void;
  /** Stops following the making; the backend goes on and the menu shows the result. */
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

const TOAST_MS = 10_000;

function openPage(presentation: WebPresentation) {
  return {
    label: t("open"),
    onClick: () => void window.open(presentation.url, "_blank", "noopener,noreferrer"),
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

  type Run = (options: FollowOptions) => Promise<WebPresentation>;

  /** Runs [run] as the job [key], following its stages; answers what it ended with. */
  const runJob = (key: string, workspaceId: string, run: Run) => {
    const controller = new AbortController();
    controllers.set(key, controller);
    update(key, { kind: "running", stage: stageText("") });

    return run({
      signal: controller.signal,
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
        // Even a job that failed here may have published (a timeout): the menu asks again,
        // and the texts of a presentation are read again.
        void queryClient.invalidateQueries({ queryKey: menuKeys.all(workspaceId) });
      });
  };

  return {
    jobs: {},
    watched: new Set(),

    start: ({ workspaceId, documentId, saveFirst }) => {
      if (get().jobs[documentId]?.kind === "running") return;

      void runJob(documentId, workspaceId, async (options) => {
        await saveFirst();
        return generatePresentation(workspaceId, documentId, options);
      }).then((result) => {
        if (!result || get().watched.has(documentId)) return;
        if (result.kind === "done") {
          showToast(t("presentationPublished", { title: result.presentation.title }), {
            kind: "success",
            duration: TOAST_MS,
            action: openPage(result.presentation),
          });
        } else if (result.kind === "failed") {
          showToast(result.message, { kind: "error" });
        }
      });
    },

    startSlideChange: ({ workspaceId, presentationId, title, slides }) => {
      const key = slideChangeKey(presentationId);
      if (get().jobs[key]?.kind === "running") return;
      const name = title.trim() || t("untitled");

      showToast(t("presentationSlidesChanging", { title: name }));
      void runJob(key, workspaceId, (options) =>
        editPresentationSlides(workspaceId, presentationId, slides, options),
      ).then((result) => {
        // The edit screen reads the texts again; the store keeps nothing once it is told.
        update(key, null);
        if (result?.kind === "done") {
          showToast(t("presentationSlidesChanged", { title: name }), {
            kind: "success",
            duration: TOAST_MS,
            action: openPage(result.presentation),
          });
        } else if (result?.kind === "failed") {
          showToast(t("presentationSlidesFailed", { title: name, reason: result.message }), {
            kind: "error",
            duration: TOAST_MS,
          });
        }
      });
    },

    cancel: (documentId) => {
      controllers.get(documentId)?.abort();
      controllers.delete(documentId);
      update(documentId, null);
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
