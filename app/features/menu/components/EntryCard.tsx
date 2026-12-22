import { Check, EllipsisVertical, Heart } from "lucide-react";
import type { CSSProperties, DragEvent, MouseEvent, ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { relativeTime, t } from "~/core/i18n";
import { type Document, isStoryType } from "~/core/models";
import { cn, Menu, type MenuItem } from "~/core/ui";
import { isDarkColor } from "~/features/document-options/header";
import { useWorkspace } from "~/features/workspaces/WorkspaceContext";

import { useDragStore, useFolderDrop } from "../dnd";
import { ItemIcon } from "../icons";
import {
  type Arrangement,
  entryIcon,
  entryIsFavorite,
  entryUpdatedAt,
  type MenuEntry,
} from "../model";
import { appPaths, presentationHref } from "../paths";
import { displayTitle, type MoveTarget } from "../queries";
import {
  linkScreens,
  SHARED_CARD_CONTENT,
  SHARED_HEADER,
  SHARED_SCREEN,
  SHARED_TITLE,
  type SharedDocument,
  sharedDocumentState,
  useIsSharedCard,
} from "../sharedTransition";
import { documentHeader, DocumentPreview, previewSnippet, previewSteps } from "./DocumentPreview";

type EntryCardProps = {
  entry: MenuEntry;
  arrangement: Arrangement;
  selected: boolean;
  /** Something is selected: a plain click then selects instead of opening. */
  selecting: boolean;
  actions: MenuItem[];
  onToggle: () => void;
  onContextMenu: (event: MouseEvent) => void;
  /** The entries that travel when this card is dragged: itself, or the whole selection. */
  dragEntries: () => MenuEntry[];
  onDropEntries: (entries: MenuEntry[], target: MoveTarget) => void;
};

/** Lines of a document shown on a card of the grid; the staggered grid shows all it has. */
const GRID_PREVIEW_STEPS = 4;
const STAGGERED_PREVIEW_STEPS = 7;

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** A folder or a document of the menu, as a card or as a row of the list. */
export function EntryCard({
  entry,
  arrangement,
  selected,
  selecting,
  actions,
  onToggle,
  onContextMenu,
  dragEntries,
  onDropEntries,
}: EntryCardProps) {
  const title = displayTitle(entry);
  const isList = arrangement === "list";
  const { isOver, dropProps } = useFolderDrop({ id: entry.id, title }, onDropEntries);
  // While it opens its screen (or that screen closes into it), the card is the shared element.
  const { workspace } = useWorkspace();
  const shared = useIsSharedCard(entryHref(workspace.id, entry));

  const onClick = (event: MouseEvent) => {
    if (!selecting && !event.metaKey && !event.ctrlKey && !event.shiftKey) return;
    event.preventDefault();
    onToggle();
  };

  const onDragStart = (event: DragEvent) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", title);
    useDragStore.getState().start(dragEntries());
  };

  return (
    <article
      data-entry-id={entry.id}
      draggable
      onDragStart={onDragStart}
      onDragEnd={() => useDragStore.getState().end()}
      onContextMenu={onContextMenu}
      style={shared ? { viewTransitionName: SHARED_SCREEN } : undefined}
      {...(entry.kind === "folder" ? dropProps : {})}
      className={cn(
        "group relative border bg-card-bg transition-colors",
        isList
          ? "flex items-center border-x-0 border-t-0 border-divider"
          : "rounded-lg border-card-border",
        arrangement === "grid" && "h-56",
        arrangement === "staggered_grid" && "mb-4 break-inside-avoid",
        selected && "bg-highlight",
        isOver && "ring-2 ring-accent",
      )}
    >
      <EntryLink
        entry={entry}
        onClick={onClick}
        style={shared ? { viewTransitionName: SHARED_CARD_CONTENT } : undefined}
        className={cn(
          "min-w-0 flex-1 overflow-hidden",
          isList ? "flex items-center gap-3 py-3 pr-10 pl-10" : "flex h-full flex-col rounded-lg",
        )}
      >
        {isList ? (
          <ListRow entry={entry} title={title} shared={shared} />
        ) : (
          <CardBody entry={entry} title={title} arrangement={arrangement} shared={shared} />
        )}
      </EntryLink>

      <span
        className={cn(
          "absolute left-3 flex size-4",
          isList ? "top-1/2 -translate-y-1/2" : "top-3",
          // The surface of the card moves alone; its controls would move with it.
          shared && "invisible",
          !selected &&
            !selecting &&
            "opacity-0 group-hover:opacity-100 has-focus-visible:opacity-100",
        )}
      >
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={t("selectItem", { title })}
          className="peer size-4 cursor-pointer appearance-none rounded-sm border-2 border-accent bg-card-bg checked:bg-accent"
        />
        <Check
          size={12}
          strokeWidth={3}
          aria-hidden
          className="pointer-events-none absolute inset-0 m-auto hidden text-on-accent peer-checked:block"
        />
      </span>

      <div
        className={cn(
          "absolute right-1",
          isList ? "top-1/2 -translate-y-1/2" : "top-1",
          shared && "invisible",
        )}
      >
        <Menu
          label={t("actionsFor", { title })}
          align="end"
          items={actions}
          trigger={<EllipsisVertical size={16} aria-hidden />}
          triggerClassName={cn(
            "flex size-8 items-center justify-center rounded-md text-text-lighter",
            "hover:bg-options-selector aria-expanded:bg-options-selector",
            "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100",
          )}
        />
      </div>
    </article>
  );
}

type EntryLinkProps = {
  entry: MenuEntry;
  onClick: (event: MouseEvent) => void;
  className: string;
  style?: CSSProperties;
  children: ReactNode;
};

/** The screen a folder or a document opens; a presentation opens outside the app. */
function entryHref(workspaceId: string, entry: MenuEntry): string {
  if (entry.kind === "presentation") return presentationHref(workspaceId, entry.presentation);
  return entry.kind === "folder" ? appPaths.folder(entry.id) : appPaths.document(entry.id);
}

/**
 * Where a card goes: a folder or a document opens in the app, growing into its screen, and a
 * presentation opens its page in a new tab of the browser.
 */
function EntryLink({ entry, onClick, className, style, children }: EntryLinkProps) {
  const pathname = useLocation().pathname;
  const { workspace } = useWorkspace();
  const href = entryHref(workspace.id, entry);

  if (entry.kind === "presentation") {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        onClick={onClick}
        className={className}
        style={style}
      >
        {children}
      </a>
    );
  }

  return (
    <Link
      to={href}
      viewTransition
      state={
        entry.kind === "document"
          ? sharedDocumentState(sharedDocument(entry.document, displayTitle(entry)))
          : undefined
      }
      draggable={false}
      onClick={(event) => {
        onClick(event);
        // A click that selects the card does not open it.
        if (!event.defaultPrevented) linkScreens(href, pathname);
      }}
      className={className}
      style={style}
    >
      {children}
    </Link>
  );
}

/**
 * The title and the header of a document as its card shows them, for its screen to draw them
 * while the document loads (DocumentTitleFrame draws the same).
 */
function sharedDocument(document: Document, title: string): SharedDocument {
  const header = documentHeader(document);
  if (!header || "imageUrl" in header) return { title, header };

  const titleStep = document.content.find((step) => isStoryType(step.type, "TITLE"));
  const dark = isDarkColor(titleStep?.decoration.backgroundColor ?? 0xffffffff);
  return { title, header: { ...header, textColor: dark ? "#ffffff" : "#111111" } };
}

/** The title flies into the breadcrumb of a folder or into the title of a document. */
function titleStyle(shared: boolean) {
  return shared ? { viewTransitionName: SHARED_TITLE } : undefined;
}

type BodyProps = { entry: MenuEntry; title: string; shared: boolean };

function ListRow({ entry, title, shared }: BodyProps) {
  const updatedAt = entryUpdatedAt(entry);

  return (
    <>
      <ItemIcon icon={entryIcon(entry)} kind={entry.kind} className="shrink-0" />
      <h3 className="max-w-[40%] shrink-0 truncate font-medium" style={titleStyle(shared)}>
        {title}
      </h3>
      {entryIsFavorite(entry) && <FavoriteMark />}
      <span className="min-w-0 flex-1 truncate text-sm text-text-lighter">
        {entry.kind === "document" && previewSnippet(entry.document)}
        {entry.kind === "presentation" && t("presentation")}
      </span>
      <time
        dateTime={new Date(updatedAt).toISOString()}
        className="hidden shrink-0 text-sm text-text-lighter sm:block"
      >
        {dateFormat.format(updatedAt)}
      </time>
    </>
  );
}

function CardBody({ entry, title, arrangement, shared }: BodyProps & { arrangement: Arrangement }) {
  const header = entry.kind === "document" ? documentHeader(entry.document) : null;
  // The header grows into the header of the document.
  const headerStyle = shared ? { viewTransitionName: SHARED_HEADER } : {};

  return (
    <>
      {header &&
        ("imageUrl" in header ? (
          <img
            src={header.imageUrl}
            alt=""
            loading="lazy"
            className="h-12 w-full object-cover"
            style={headerStyle}
          />
        ) : (
          <div
            className="h-8 w-full shrink-0"
            style={{ backgroundColor: header.color, ...headerStyle }}
          />
        ))}
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <div className="flex items-center gap-2 pr-6 pl-6">
          <ItemIcon icon={entryIcon(entry)} kind={entry.kind} className="shrink-0" />
          <h3 className="min-w-0 flex-1 truncate font-medium" style={titleStyle(shared)}>
            {title}
          </h3>
          {entryIsFavorite(entry) && <FavoriteMark />}
        </div>
        {entry.kind === "folder" ? (
          // When the folder was last changed, as the Swift app shows it.
          <time
            dateTime={new Date(entry.folder.lastUpdatedAt).toISOString()}
            className="text-sm text-text-lighter"
          >
            {relativeTime(entry.folder.lastUpdatedAt)}
          </time>
        ) : entry.kind === "presentation" ? (
          <p className="text-sm text-text-lighter">
            {t("presentation")} ·{" "}
            <time dateTime={new Date(entry.presentation.updatedAt).toISOString()}>
              {relativeTime(entry.presentation.updatedAt)}
            </time>
          </p>
        ) : (
          <div className="min-h-0 flex-1 overflow-hidden">
            <DocumentPreview
              steps={previewSteps(
                entry.document,
                arrangement === "grid" ? GRID_PREVIEW_STEPS : STAGGERED_PREVIEW_STEPS,
              )}
            />
          </div>
        )}
      </div>
    </>
  );
}

function FavoriteMark() {
  return (
    <Heart
      size={14}
      role="img"
      aria-label={t("favorite")}
      className="shrink-0 fill-accent text-accent"
    />
  );
}
