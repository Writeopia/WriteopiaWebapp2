import { ArrowLeft, ExternalLink } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";

import { t } from "~/core/i18n";
import {
  AssistantFrame,
  InterviewAsking,
  InterviewFailed,
  type InterviewQuestion,
  Revealed,
  ThinkingDots,
  TypedText,
} from "~/core/interview";
import { Button, TextField } from "~/core/ui";
import { presentationHref } from "~/features/menu/paths";

import { isValidBrief, MAX_BRIEF_LENGTH, MAX_TITLE_LENGTH, type PresentationBrief } from "../api";
import {
  type PresentationAssistantView,
  usePresentationAssistant,
} from "../usePresentationAssistant";

type Props = {
  workspaceId: string;
  folderId: string;
  /** Leaves the assistant, back to the folder it was opened from. */
  onClose: () => void;
  follow?: Parameters<typeof usePresentationAssistant>[0]["follow"];
};

/**
 * "New → Presentation": the person explains the presentation they want to the AI, which asks
 * what it still needs, sums it up and makes it. Drawn like the workspace assistant.
 */
export function PresentationAssistant({ workspaceId, folderId, onClose, follow }: Props) {
  const firstQuestion = useMemo<InterviewQuestion>(
    () => ({ text: t("paFirstQuestion"), options: [] }),
    [],
  );
  const assistant = usePresentationAssistant({ workspaceId, folderId, firstQuestion, follow });
  const { view } = assistant;

  return (
    <AssistantFrame
      label={t("paEyebrow")}
      // The brief takes the whole height, so a long one reads without scrolling the page.
      fill={view.kind === "ready"}
      top={
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-2 rounded-md px-2 py-1 text-sm font-medium hover:bg-options-selector"
        >
          <ArrowLeft size={16} aria-hidden />
          {t("back")}
        </button>
      }
    >
      <Body workspaceId={workspaceId} view={view} assistant={assistant} onClose={onClose} />
    </AssistantFrame>
  );
}

function Body({
  workspaceId,
  view,
  assistant,
  onClose,
}: {
  workspaceId: string;
  view: PresentationAssistantView;
  assistant: ReturnType<typeof usePresentationAssistant>;
  onClose: () => void;
}) {
  switch (view.kind) {
    case "asking":
      return (
        <InterviewAsking
          key={`${view.number}:${view.question.text}`}
          question={view.question}
          onAnswer={assistant.answer}
          describeLabel={t("waOptionDescribe")}
          placeholder={view.number === 1 ? t("paDescribePlaceholder") : t("waDescribePlaceholder")}
          sendLabel={t("waSend")}
        />
      );
    case "thinking":
      return <ThinkingDots label={t("waThinking")} />;
    case "failed":
      return (
        <InterviewFailed
          message={
            view.reason === "quota"
              ? t("aiQuotaExceeded")
              : view.reason === "premium"
                ? t("aiPremiumOnly")
                : t("waError")
          }
          retryLabel={t("waTryAgain")}
          onRetry={assistant.retry}
        />
      );
    case "ready":
      return (
        <Brief
          key="ready"
          brief={view.brief}
          onCreate={assistant.create}
          onStartOver={assistant.startOver}
        />
      );
    case "generating":
      return (
        <>
          <TypedText text={view.brief.title} className="text-2xl font-bold" />
          <p className="text-text-light">{t("paGenerating")}</p>
          <ThinkingDots label={view.stage} />
        </>
      );
    case "generationFailed":
      return (
        <InterviewFailed
          message={view.message}
          retryLabel={t("waTryAgain")}
          onRetry={() => assistant.create(view.brief)}
          secondary={{ label: t("paStartOver"), onClick: assistant.startOver }}
        />
      );
    case "done":
      return (
        <>
          <TypedText text={t("paDoneTitle")} className="text-2xl font-bold" />
          <p className="font-medium">{view.presentation.title}</p>
          <a
            href={presentationHref(workspaceId, view.presentation)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-10 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent hover:brightness-110"
          >
            <ExternalLink size={16} aria-hidden />
            {t("paOpen")}
          </a>
          <Button variant="ghost" onClick={onClose}>
            {t("paDone")}
          </Button>
        </>
      );
  }
}

function Brief({
  brief,
  onCreate,
  onStartOver,
}: {
  brief: PresentationBrief;
  onCreate: (brief: PresentationBrief) => void;
  onStartOver: () => void;
}) {
  const [typed, setTyped] = useState(false);
  const [title, setTitle] = useState(brief.title);
  const [text, setText] = useState(brief.brief);
  const [invalid, setInvalid] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const edited = { title, brief: text };
    if (isValidBrief(edited)) {
      setInvalid(false);
      onCreate(edited);
    } else {
      setInvalid(true);
    }
  };

  return (
    <>
      <TypedText
        text={t("paBriefTitle")}
        className="text-2xl font-bold"
        onDone={() => setTyped(true)}
      />
      <Revealed visible={typed} className="min-h-0 flex-1">
        <p className="text-text-light">{t("paBriefHint")}</p>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-3" noValidate>
          <TextField
            label={t("paTitle")}
            value={title}
            maxLength={MAX_TITLE_LENGTH}
            onChange={(event) => {
              setTitle(event.target.value);
              setInvalid(false);
            }}
          />
          <label className="flex min-h-0 flex-1 flex-col gap-1.5">
            <span className="text-sm font-medium text-text-light">{t("paBrief")}</span>
            <textarea
              maxLength={MAX_BRIEF_LENGTH}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setInvalid(false);
              }}
              // Grows to every bit of height left, scrolling inside when the brief is longer.
              className="min-h-32 w-full flex-1 resize-none rounded-lg border border-card-border bg-card-bg p-3 text-on-bg focus:border-accent focus:outline-none"
            />
          </label>
          {invalid && (
            <p role="alert" className="text-sm text-error">
              {t("paTitleRules")}
            </p>
          )}
          <Button type="submit">{t("paCreate")}</Button>
        </form>
        <button
          type="button"
          onClick={onStartOver}
          className="self-center text-sm text-link underline"
        >
          {t("paStartOver")}
        </button>
      </Revealed>
    </>
  );
}
