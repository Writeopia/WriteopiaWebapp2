import { ArrowLeft, ChevronRight, FileText, Folder, Pencil, Sparkles, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { t } from "~/core/i18n";
import { Button, cn, TextField } from "~/core/ui";
import { FormError } from "~/features/auth/components/AuthCard";

import {
  type InterviewQuestion,
  isValidWorkspaceName,
  previewRows,
  TUTORIALS_FOLDER,
  type WorkspaceStructure,
} from "../model";
import {
  type AssistantExit,
  type AssistantView,
  useWorkspaceAssistant,
} from "../useWorkspaceAssistant";

const TYPING_MS_PER_CHARACTER = 18;

type WorkspaceAssistantProps = {
  userId: string;
  /** Leaves and keeps the interview for later. */
  onClose: () => void;
  /** Called once the person skipped or created the workspace. */
  onExit: (exit: AssistantExit) => void;
};

/**
 * The workspace assistant: an AI that writes to the person, one line at a time, to understand
 * how the new workspace will be used, then proposes its folders and documents. A card in the
 * middle of the window on a large screen, the whole width on a phone.
 */
export function WorkspaceAssistant({ userId, onClose, onExit }: WorkspaceAssistantProps) {
  const assistant = useWorkspaceAssistant({ userId, onExit });
  const { view } = assistant;

  const firstQuestion: InterviewQuestion = {
    text: t("waFirstQuestion"),
    options: [t("waOptionWork"), t("waOptionPersonal"), t("waOptionDiary")],
  };

  return (
    <main className="relative flex min-h-full items-start justify-center p-4 sm:items-center sm:p-6">
      <button
        type="button"
        onClick={onClose}
        className="absolute top-3 left-3 flex items-center gap-1 rounded-md px-2 py-1 text-sm text-on-bg hover:bg-options-selector"
      >
        <ArrowLeft size={16} aria-hidden />
        {t("back")}
      </button>

      <section
        aria-label={t("waEyebrow")}
        className="mt-10 flex w-full max-w-[560px] flex-col gap-6 rounded-lg border border-card-border bg-card-bg p-6 sm:my-12 sm:p-8"
      >
        <AssistantHeader />
        <AssistantBody
          view={view}
          onStart={() => assistant.start(firstQuestion)}
          assistant={assistant}
        />
      </section>
    </main>
  );
}

function AssistantBody({
  view,
  onStart,
  assistant,
}: {
  view: AssistantView;
  onStart: () => void;
  assistant: ReturnType<typeof useWorkspaceAssistant>;
}) {
  switch (view.kind) {
    case "welcome":
      return <Welcome onCreate={onStart} onSkip={assistant.skip} />;
    case "asking":
      return <Asking key={view.question.text} view={view} onAnswer={assistant.answer} />;
    case "thinking":
      return <ThinkingDots />;
    case "failed":
      return <Failed reason={view.reason} onRetry={assistant.retry} onSkip={assistant.skip} />;
    case "proposal":
      return (
        <Proposal
          view={view}
          onCreate={assistant.create}
          onRemoveFolder={assistant.removeFolder}
          onRemoveDocument={assistant.removeDocument}
          onRename={assistant.rename}
          onStartOver={assistant.startOver}
        />
      );
  }
}

function AssistantHeader() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-9 items-center justify-center rounded-full bg-selected-bg text-accent">
        <Sparkles size={18} aria-hidden />
      </span>
      <span className="text-xs font-semibold tracking-wider text-accent uppercase">
        {t("waEyebrow")}
      </span>
    </div>
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * [text] written out a character at a time, like someone typing; [onDone] once it is all there.
 * Screen readers get the whole text at once, and so does anyone who asked for less motion.
 */
function TypedText({
  text,
  className,
  onDone,
}: {
  text: string;
  className?: string;
  onDone?: () => void;
}) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? text.length : 0));
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (shown >= text.length) {
      onDoneRef.current?.();
      return;
    }
    const timer = window.setTimeout(() => setShown((count) => count + 1), TYPING_MS_PER_CHARACTER);
    return () => window.clearTimeout(timer);
  }, [shown, text.length]);

  return (
    <h2 className={cn("relative", className)}>
      <span className="sr-only">{text}</span>
      {/* The whole text, invisible, holds the final height so nothing below jumps. */}
      <span aria-hidden className="invisible">
        {text}
      </span>
      <span aria-hidden className="absolute inset-0">
        {text.slice(0, shown)}
      </span>
    </h2>
  );
}

/** Shown once the line above it is typed, fading in. */
function Revealed({ visible, children }: { visible: boolean; children: ReactNode }) {
  if (!visible) return null;
  return <div className="wr-reveal flex flex-col gap-3">{children}</div>;
}

function Welcome({ onCreate, onSkip }: { onCreate: () => void; onSkip: () => void }) {
  const [typed, setTyped] = useState(false);

  return (
    <>
      <div className="flex flex-col gap-3">
        <TypedText
          text={t("waGreeting")}
          className="text-2xl font-bold"
          onDone={() => setTyped(true)}
        />
        <Revealed visible={typed}>
          <p className="text-text-light">{t("waGreetingDesc")}</p>
        </Revealed>
      </div>
      <Revealed visible={typed}>
        <Button onClick={onCreate}>{t("waCreate")}</Button>
        <Button variant="ghost" onClick={onSkip}>
          {t("waSkip")}
        </Button>
      </Revealed>
    </>
  );
}

function Asking({
  view,
  onAnswer,
}: {
  view: Extract<AssistantView, { kind: "asking" }>;
  onAnswer: (text: string) => void;
}) {
  const [typed, setTyped] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [description, setDescription] = useState("");

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (description.trim() !== "") onAnswer(description);
  };

  return (
    <>
      <TypedText
        text={view.question.text}
        className="text-xl font-semibold"
        onDone={() => setTyped(true)}
      />
      <Revealed visible={typed}>
        {view.question.options.map((option) => (
          <AnswerOption key={option} text={option} onClick={() => onAnswer(option)} />
        ))}
        <AnswerOption
          text={t("waOptionDescribe")}
          icon={<Pencil size={16} aria-hidden className="text-text-lighter" />}
          selected={describing}
          onClick={() => setDescribing(true)}
        />
        {describing && (
          <form onSubmit={send} className="flex flex-col gap-3">
            <textarea
              // Opened by the person just now: the text goes there.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              rows={3}
              aria-label={t("waDescribePlaceholder")}
              placeholder={t("waDescribePlaceholder")}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className="field-sizing-content min-h-24 w-full resize-none rounded-lg border border-card-border bg-card-bg p-3 text-on-bg placeholder:text-text-lighter focus:border-accent focus:outline-none"
            />
            <Button type="submit" disabled={description.trim() === ""}>
              {t("waSend")}
            </Button>
          </form>
        )}
      </Revealed>
    </>
  );
}

/** One answer to pick: a bordered row, the accent when chosen. */
function AnswerOption({
  text,
  onClick,
  icon,
  selected = false,
}: {
  text: string;
  onClick: () => void;
  icon?: ReactNode;
  selected?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected || undefined}
      className={cn(
        "flex min-h-11 w-full items-center gap-3 rounded-lg border px-4 py-3 text-left text-sm font-medium transition",
        selected
          ? "border-accent bg-selected-bg"
          : "border-card-border hover:border-text-lighter hover:bg-options-selector",
      )}
    >
      {icon}
      <span className="flex-1">{text}</span>
      <ChevronRight size={16} aria-hidden className="text-text-lighter" />
    </button>
  );
}

/** Three dots rising in turn while the AI decides what comes next. */
function ThinkingDots() {
  return (
    <div role="status" className="flex items-center gap-2">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          aria-hidden
          className="wr-thinking-dot size-2 rounded-full bg-accent"
          style={{ animationDelay: `${index * 160}ms` }}
        />
      ))}
      <span className="ml-1 text-sm text-text-lighter">{t("waThinking")}</span>
    </div>
  );
}

function Failed({
  reason,
  onRetry,
  onSkip,
}: {
  reason: Extract<AssistantView, { kind: "failed" }>["reason"];
  onRetry: () => void;
  onSkip: () => void;
}) {
  const message =
    reason === "quota"
      ? t("aiQuotaExceeded")
      : reason === "premium"
        ? t("aiPremiumOnly")
        : t("waError");

  return (
    <>
      <FormError message={message} />
      <div className="flex flex-col gap-2">
        <Button onClick={onRetry}>{t("waTryAgain")}</Button>
        <Button variant="ghost" onClick={onSkip}>
          {t("waSkip")}
        </Button>
      </div>
    </>
  );
}

function Proposal({
  view,
  onCreate,
  onRemoveFolder,
  onRemoveDocument,
  onRename,
  onStartOver,
}: {
  view: Extract<AssistantView, { kind: "proposal" }>;
  onCreate: (name: string) => void;
  onRemoveFolder: (path: number[]) => void;
  onRemoveDocument: (folderPath: number[], index: number) => void;
  onRename: (name: string) => void;
  onStartOver: () => void;
}) {
  const [typed, setTyped] = useState(false);
  const [name, setName] = useState(view.suggestedName);
  const [invalidName, setInvalidName] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isValidWorkspaceName(name)) {
      setInvalidName(false);
      onCreate(name);
    } else {
      setInvalidName(true);
    }
  };

  return (
    <>
      <TypedText
        text={t("waProposalTitle")}
        className="text-2xl font-bold"
        onDone={() => setTyped(true)}
      />
      <Revealed visible={typed}>
        <p className="text-text-light">{t("waProposalHint")}</p>
        <StructurePreview
          structure={view.structure}
          onRemoveFolder={view.creating ? undefined : onRemoveFolder}
          onRemoveDocument={view.creating ? undefined : onRemoveDocument}
        />
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <TextField
            label={t("workspaceName")}
            value={name}
            error={invalidName ? t("waNameRules") : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setInvalidName(false);
              onRename(event.target.value);
            }}
          />
          <FormError message={view.createFailed ? t("createWorkspaceFailed") : null} />
          <Button type="submit" loading={view.creating}>
            {t("waCreateWorkspace")}
          </Button>
        </form>
        <button
          type="button"
          onClick={onStartOver}
          disabled={view.creating}
          className="self-center text-sm text-link underline disabled:opacity-50"
        >
          {t("waStartOver")}
        </button>
      </Revealed>
    </>
  );
}

/**
 * The workspace about to be made, as it will look in the side menu: the folders the AI
 * proposed, the templates inside them, and the Tutorials folder the backend adds.
 */
function StructurePreview({
  structure,
  onRemoveFolder,
  onRemoveDocument,
}: {
  structure: WorkspaceStructure;
  onRemoveFolder?: (path: number[]) => void;
  onRemoveDocument?: (folderPath: number[], index: number) => void;
}) {
  const rows = useMemo(() => previewRows(structure), [structure]);

  return (
    <ul aria-label={t("waProposalTitle")} className="flex flex-col rounded-lg bg-light-bg p-2">
      {rows.map((row) => {
        const document = row.document;
        const isFolder = document === null;
        let onRemove: (() => void) | undefined;
        if (document === null) {
          if (onRemoveFolder) onRemove = () => onRemoveFolder(row.path);
        } else if (onRemoveDocument) {
          onRemove = () => onRemoveDocument(row.path, document);
        }

        return (
          <PreviewRow
            key={`${row.path.join(".")}:${row.document ?? "f"}:${row.title}`}
            title={row.title}
            depth={row.depth}
            isFolder={isFolder}
            onRemove={onRemove}
            removeLabel={t(isFolder ? "waRemoveFolder" : "waRemoveDocument", { name: row.title })}
          />
        );
      })}
      {/* Always made by the backend, so it can't be removed here. */}
      <PreviewRow title={TUTORIALS_FOLDER} depth={0} isFolder detail={t("waTutorialsDesc")} />
    </ul>
  );
}

function PreviewRow({
  title,
  depth,
  isFolder,
  detail,
  onRemove,
  removeLabel,
}: {
  title: string;
  depth: number;
  isFolder: boolean;
  detail?: string;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const Icon = isFolder ? Folder : FileText;

  return (
    <li
      className={cn(
        "group flex min-h-8 items-center gap-2 rounded-md pr-1",
        onRemove && "hover:bg-options-selector",
      )}
      style={{ paddingLeft: `${8 + depth * 24}px` }}
    >
      <Icon size={16} aria-hidden className="shrink-0 text-text-lighter" />
      <span className="truncate text-sm font-medium">{title}</span>
      {detail && <span className="truncate text-xs text-text-lighter">{detail}</span>}
      <span className="flex-1" />
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel}
          title={removeLabel}
          // Shown on hover or focus; touch screens, with no hover, always show it.
          className="rounded-sm p-1 text-text-lighter opacity-0 group-hover:opacity-100 hover:text-on-bg focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Trash2 size={16} aria-hidden />
        </button>
      )}
    </li>
  );
}
