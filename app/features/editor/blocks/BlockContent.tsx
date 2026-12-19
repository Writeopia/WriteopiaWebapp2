import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText, ImageOff, VideoOff } from "lucide-react";
import { useContext } from "react";

import { t } from "~/core/i18n";
import { storyTypeKey } from "~/core/models";
import { cn, Spinner } from "~/core/ui";
import { DrawingBlock } from "~/features/drawing/components/DrawingBlock";
import { getDocument } from "~/features/menu/api";
import { documentHeader } from "~/features/menu/components/DocumentPreview";
import { useOptionalWorkspace } from "~/features/workspaces/WorkspaceContext";

import { TitleFrameContext, useEditorActions } from "../components/editorContext";
import type { Decoration } from "../dom/spansToDom";
import { headingLevel, textOf } from "../state/blocks";
import { useEditor } from "../state/store";
import type { Block } from "../state/types";
import { EditableText } from "./EditableText";

type BlockContentProps = {
  block: Block;
  readOnly: boolean;
  decorations?: Decoration[];
};

const HEADING_CLASSES: Record<number, string> = {
  1: "text-3xl font-bold leading-tight",
  2: "text-2xl font-bold leading-snug",
  3: "text-xl font-semibold",
  4: "text-lg font-semibold",
};

/** What a block shows, by its type (the drawers of the SDK, drawer/content/*Drawer.kt). */
export function BlockContent({ block, readOnly, decorations }: BlockContentProps) {
  const dispatch = useEditor((store) => store.dispatch);
  const frame = useContext(TitleFrameContext);
  const key = storyTypeKey(block.type);

  switch (key) {
    case "TITLE": {
      const title = (
        <EditableText
          block={block}
          readOnly={readOnly}
          decorations={decorations}
          ariaLabel={t("editorTitleLabel")}
          placeholder={t("editorTitlePlaceholder")}
          className="wr-placeholder-always py-1 text-4xl leading-tight font-bold"
        />
      );
      return frame ? frame({ block, readOnly, children: title }) : title;
    }

    case "TEXT":
    case "TEXT_BOX": {
      const level = headingLevel(block);
      return (
        <EditableText
          block={block}
          readOnly={readOnly}
          decorations={decorations}
          ariaLabel={level ? t("editorHeadingLabel", { level }) : t("editorParagraphLabel")}
          placeholder={level ? t("editorHeadingPlaceholder", { level }) : t("editorPlaceholder")}
          className={cn(
            "leading-relaxed",
            level !== null ? `${HEADING_CLASSES[level]} pt-5 pb-1` : "py-2",
          )}
        />
      );
    }

    case "CHECK_ITEM":
      return (
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-2 size-4 shrink-0 accent-accent"
            checked={block.checked ?? false}
            disabled={readOnly}
            aria-label={t("editorCheckLabel", { text: textOf(block) || t("editorEmptyLine") })}
            onChange={(event) =>
              dispatch({ type: "check", id: block.id, checked: event.target.checked })
            }
          />
          <EditableText
            block={block}
            readOnly={readOnly}
            decorations={decorations}
            ariaLabel={t("editorCheckItemLabel")}
            placeholder={t("editorListPlaceholder")}
            className={cn(
              "py-1 leading-relaxed",
              block.checked && "text-text-lighter line-through",
            )}
          />
        </div>
      );

    case "UNORDERED_LIST_ITEM":
      return (
        <div className="flex items-start gap-2">
          <span aria-hidden className="mt-[0.825rem] size-1.5 shrink-0 rounded-full bg-on-bg" />
          <EditableText
            block={block}
            readOnly={readOnly}
            decorations={decorations}
            ariaLabel={t("editorListItemLabel")}
            placeholder={t("editorListPlaceholder")}
            className="py-1 leading-relaxed"
          />
        </div>
      );

    case "CODE_BLOCK":
      return (
        <EditableText
          block={block}
          readOnly={readOnly}
          decorations={decorations}
          ariaLabel={t("editorCodeLabel")}
          placeholder={t("editorCodePlaceholder")}
          className="rounded-md bg-light-bg px-3 py-2 font-mono text-sm leading-relaxed"
        />
      );

    case "DIVIDER":
      return (
        <div className="py-3" role="separator">
          <hr className="border-divider" />
        </div>
      );

    case "IMAGE":
      return <ImageBlock block={block} />;

    case "VIDEO":
      return <VideoBlock block={block} />;

    case "DOCUMENT_LINK":
      return <DocumentLinkBlock block={block} />;

    case "DOCUMENT_CARD":
      return <DocumentCardBlock block={block} />;

    case "LINK_CARD":
      return <LinkCardBlock block={block} />;

    case "AI_ANSWER":
      return (
        <EditableText
          block={block}
          readOnly={readOnly}
          decorations={decorations}
          ariaLabel={t("editorAiAnswerLabel")}
          placeholder={t("editorPlaceholder")}
          className="py-2 leading-relaxed"
        />
      );

    case "SKELETON":
      return (
        <div
          role="status"
          aria-label={t("editorSkeletonLabel")}
          className="flex flex-col gap-2 py-2"
        >
          <span className="h-3 w-11/12 animate-pulse rounded bg-options-selector" />
          <span className="h-3 w-3/4 animate-pulse rounded bg-options-selector" />
        </div>
      );

    case "EQUATION":
      return block.url ? (
        <img src={block.url} alt={textOf(block)} className="max-w-full py-2" />
      ) : (
        <Placeholder>{textOf(block) || t("editorUnsupportedBlock")}</Placeholder>
      );

    case "DRAWING":
      return <DrawingBlock block={block} readOnly={readOnly} />;

    default:
      // Spreadsheets and types this app does not know are kept as they are.
      return <Placeholder>{t("editorUnsupportedBlock")}</Placeholder>;
  }
}

function Placeholder({ children }: { children: string }) {
  return (
    <div className="my-1 rounded-md border border-dashed border-card-border px-3 py-2 text-sm text-text-lighter">
      {children}
    </div>
  );
}

function ImageBlock({ block }: { block: Block }) {
  const preview = useEditor((store) => store.uploading.get(block.id));
  const source = preview ?? block.url;

  if (!source) {
    return (
      <div className="my-1 flex items-center gap-2 rounded-md bg-light-bg px-3 py-6 text-sm text-text-lighter">
        <ImageOff size={16} aria-hidden />
        {t("editorImageMissing")}
      </div>
    );
  }
  return (
    <figure className="relative my-1">
      <img
        src={source}
        alt={textOf(block)}
        draggable={false}
        className={cn("max-h-[32rem] max-w-full rounded-md", preview && "opacity-60")}
      />
      {preview && (
        <div className="absolute inset-0 flex items-center justify-center" role="status">
          <Spinner label={t("editorImageUploading")} />
        </div>
      )}
    </figure>
  );
}

function VideoBlock({ block }: { block: Block }) {
  const preview = useEditor((store) => store.uploading.get(block.id));
  const source = preview ?? block.url;

  if (!source) {
    return (
      <div className="my-1 flex items-center gap-2 rounded-md bg-light-bg px-3 py-6 text-sm text-text-lighter">
        <VideoOff size={16} aria-hidden />
        {t("editorVideoMissing")}
      </div>
    );
  }
  return (
    <figure className="relative my-1">
      {/* An uploaded video comes without captions to add. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        src={source}
        controls={!preview}
        preload="metadata"
        draggable={false}
        aria-label={textOf(block) || t("editorVideo")}
        className={cn("max-h-[32rem] max-w-full rounded-md", preview && "opacity-60")}
      />
      {preview && (
        <div className="absolute inset-0 flex items-center justify-center" role="status">
          <Spinner label={t("editorVideoUploading")} />
        </div>
      )}
    </figure>
  );
}

function DocumentLinkBlock({ block }: { block: Block }) {
  const { openDocument } = useEditorActions();
  const link = block.documentLink;
  const title =
    [link?.title, block.text].map((value) => value?.trim()).find(Boolean) ?? t("untitled");

  return (
    <button
      type="button"
      disabled={!link}
      onClick={() => link && openDocument(link.id)}
      className="my-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-options-selector"
    >
      <FileText size={18} aria-hidden className="shrink-0 text-text-lighter" />
      <span className="truncate underline decoration-card-border underline-offset-4">{title}</span>
    </button>
  );
}

/** How many lines of the linked document a card shows. */
const CARD_PREVIEW_LINES = 2;

/**
 * A link drawn as a wide card, like the cards of the documents menu: the header of the
 * document (its picture, or its color) on top, then the title and its first lines.
 */
function DocumentCardBlock({ block }: { block: Block }) {
  const { openDocument } = useEditorActions();
  // Outside the app (a public site) there is no workspace to read the linked document from.
  const workspaceId = useOptionalWorkspace()?.workspace.id;
  const link = block.documentLink;

  const preview = useQuery({
    queryKey: ["documentCard", workspaceId, link?.id],
    queryFn: ({ signal }) => getDocument(workspaceId!, link!.id, signal),
    enabled: !!link && !!workspaceId,
    staleTime: CARD_STALE_MS,
    retry: false,
  });

  const document = preview.data;
  const title =
    [document?.title, link?.title, block.text].map((value) => value?.trim()).find(Boolean) ??
    t("untitled");
  const header = document ? documentHeader(document) : null;
  // Only lines with text: media and dividers would take a slot and show nothing.
  const lines = (document?.content ?? [])
    .filter((step) => storyTypeKey(step.type) !== "TITLE")
    .map((step) => ({ id: step.id, text: (step.documentLink?.title ?? step.text ?? "").trim() }))
    .filter((line) => line.text !== "")
    .slice(0, CARD_PREVIEW_LINES);

  return (
    <button
      type="button"
      disabled={!link}
      onClick={() => link && openDocument(link.id)}
      className="my-1 flex h-33 w-70 max-w-full flex-col overflow-hidden rounded-xl border border-card-border bg-card-bg text-left hover:border-accent"
    >
      <span
        aria-hidden
        className="flex h-12 w-full shrink-0 items-center justify-center bg-options-selector bg-cover bg-center"
        style={
          header
            ? "imageUrl" in header
              ? { backgroundImage: `url(${JSON.stringify(header.imageUrl)})` }
              : { backgroundColor: header.color }
            : undefined
        }
      >
        {!header && <FileText size={22} className="text-text-lighter" />}
      </span>
      <span className="flex min-h-0 flex-col gap-0.5 px-3 py-2">
        <span className="truncate font-medium">{title}</span>
        {lines.map((line) => (
          <span key={line.id} className="truncate text-sm text-text-light">
            {line.text}
          </span>
        ))}
      </span>
    </button>
  );
}

/** The linked documents of the cards are read again after this long. */
const CARD_STALE_MS = 60_000;

function LinkCardBlock({ block }: { block: Block }) {
  const describing = useEditor((store) => store.describing.has(block.id));
  const url = block.url ?? "";
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // Shown as written.
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="my-1 flex flex-col gap-1 rounded-lg border border-card-border bg-card-bg px-4 py-3 hover:border-accent"
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <ExternalLink size={14} aria-hidden />
        {host}
      </span>
      {describing ? (
        <span className="text-sm text-text-lighter">{t("editorLinkDescribing")}</span>
      ) : (
        textOf(block) && <span className="text-sm text-text-light">{textOf(block)}</span>
      )}
      <span className="truncate text-xs text-text-lighter">{url}</span>
    </a>
  );
}
