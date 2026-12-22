import { useMutation } from "@tanstack/react-query";
import { Copy, Globe, Presentation, WandSparkles } from "lucide-react";
import { useEffect } from "react";

import { t } from "~/core/i18n";
import { Button, Dialog, Spinner } from "~/core/ui";
import { copyLink, useMenuActions } from "~/features/menu/actions";
import { presentationHref } from "~/features/menu/paths";

import type { WebPresentation } from "../api";
import { usePresentationJobs } from "../jobs";

type PresentationDialogProps = {
  workspaceId: string;
  documentId: string;
  /** Sends the edits not saved yet before the AI reads the document; false when it failed. */
  saveFirst: () => Promise<boolean>;
  onClose: () => void;
  onPremiumRequired: () => void;
};

/**
 * The Presentation dialog of the editor (PresentationsDialog.kt, the sheet of the Mac app): the
 * cloud AI writes a slide deck of the document as a web page, private to the workspace, which then
 * lives in the documents menu. Only the deck just made is shown here, to open or publish.
 */
export function PresentationDialog({
  workspaceId,
  documentId,
  saveFirst,
  onClose,
  onPremiumRequired,
}: PresentationDialogProps) {
  const job = usePresentationJobs((state) => state.jobs[documentId]);
  const { start, cancel, clear, watch } = usePresentationJobs.getState();
  const running = job?.kind === "running";

  useEffect(() => {
    watch(documentId, true);
    return () => watch(documentId, false);
  }, [watch, documentId]);

  // A refusal for the account shows the premium notice in place of this dialog.
  useEffect(() => {
    if (job?.kind === "failed" && job.premiumRequired) {
      clear(documentId);
      onPremiumRequired();
    }
  }, [job, clear, documentId, onPremiumRequired]);

  const close = () => {
    // A finished deck stays in the menu; the dialog starts fresh next time.
    if (!running) clear(documentId);
    onClose();
  };

  return (
    <Dialog
      open
      onClose={close}
      title={t("presentationTitle")}
      actions={
        running ? (
          <>
            <div role="status" className="mr-auto flex items-center gap-2 text-sm">
              <Spinner size={16} />
              {job.stage}
            </div>
            <Button variant="secondary" onClick={() => cancel(documentId)}>
              {t("cancel")}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => start({ workspaceId, documentId, saveFirst })}
            >
              <WandSparkles size={16} aria-hidden />
              {t("presentationCreate")}
            </Button>
            <Button onClick={close}>{t("presentationDone")}</Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <p className="text-text-light">{t("presentationExplanation")}</p>
        {job?.kind === "done" && (
          <CreatedPresentation workspaceId={workspaceId} presentation={job.presentation} />
        )}
        {job?.kind === "failed" && !job.premiumRequired && (
          <p role="alert" className="text-error">
            {job.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The deck just made: it opens in a new tab, and can be published to copy its link. */
function CreatedPresentation({
  workspaceId,
  presentation: made,
}: {
  workspaceId: string;
  presentation: WebPresentation;
}) {
  const { publishPresentation } = useMenuActions();
  const publish = useMutation({
    mutationFn: () => publishPresentation.mutateAsync({ presentation: made, published: true }),
  });
  const presentation = publish.data ?? made;
  const isPublic = presentation.url !== "";

  return (
    <div className="flex items-center gap-3 rounded-lg border border-card-border px-3 py-2">
      <Presentation size={20} aria-hidden className="shrink-0" />
      <a
        href={presentationHref(workspaceId, presentation)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("presentationOpen")}
        className="flex min-w-0 flex-1 flex-col"
      >
        <span className="truncate">{presentation.title.trim() || t("untitled")}</span>
        <span className="truncate text-text-lighter">
          {isPublic ? presentation.url : t("presentationPrivateHint")}
        </span>
      </a>
      {isPublic ? (
        <Button variant="ghost" onClick={() => copyLink(presentation.url)}>
          <Copy size={14} aria-hidden />
          {t("presentationCopyLink")}
        </Button>
      ) : (
        <Button variant="ghost" disabled={publish.isPending} onClick={() => publish.mutate()}>
          <Globe size={14} aria-hidden />
          {t("publishToWeb")}
        </Button>
      )}
    </div>
  );
}
