import { FileText, Folder, Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";

import { t } from "~/core/i18n";
import {
  AssistantFrame,
  InterviewAsking,
  InterviewFailed,
  Revealed,
  ThinkingDots,
  TypedText,
} from "~/core/interview";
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

type WorkspaceAssistantProps = {
  userId: string;
  /** Called once the person skipped or created the workspace. */
  onExit: (exit: AssistantExit) => void;
};

/**
 * The workspace assistant: an AI that writes to the person, one line at a time, to understand
 * how the new workspace will be used, then proposes its folders and documents. A card in the
 * middle of the window on a large screen, the whole width on a phone.
 */
export function WorkspaceAssistant({ userId, onExit }: WorkspaceAssistantProps) {
  const assistant = useWorkspaceAssistant({ userId, onExit });
  const { view } = assistant;

  const firstQuestion: InterviewQuestion = {
    text: t("waFirstQuestion"),
    options: [t("waOptionWork"), t("waOptionPersonal"), t("waOptionDiary")],
  };

  return (
    // No back button: the browser's goes back to the list, and the interview is kept for later.
    <AssistantFrame label={t("waEyebrow")}>
      <AssistantBody
        view={view}
        onStart={() => assistant.start(firstQuestion)}
        assistant={assistant}
      />
    </AssistantFrame>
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
      return (
        <InterviewAsking
          key={view.question.text}
          question={view.question}
          onAnswer={assistant.answer}
          describeLabel={t("waOptionDescribe")}
          placeholder={t("waDescribePlaceholder")}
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
          secondary={{ label: t("waSkip"), onClick: assistant.skip }}
        />
      );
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
