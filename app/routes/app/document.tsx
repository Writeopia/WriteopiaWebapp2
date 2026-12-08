import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { Link, useLocation } from "react-router";

import { ApiError } from "~/core/api";
import { t } from "~/core/i18n";
import { ROOT_FOLDER_ID } from "~/core/models";
import { Button, Spinner } from "~/core/ui";
import {
  HEADER_COLOR_CLASSES,
  HEADER_PICTURE_CLASSES,
} from "~/features/document-options/components/DocumentTitleFrame";
import { HeaderPicture } from "~/features/document-options/components/HeaderPicture";
import { DocumentEditor } from "~/features/editor/components/DocumentEditor";
import { getDocument } from "~/features/menu/api";
import { appPaths } from "~/features/menu/paths";
import {
  linkScreens,
  SHARED_HEADER,
  SHARED_TITLE,
  type SharedDocument,
  sharedDocumentOf,
  useIsSharedScreen,
} from "~/features/menu/sharedTransition";
import { TopBar } from "~/features/shell/components/TopBar";
import { useWorkspace } from "~/features/workspaces/WorkspaceContext";

import type { Route } from "./+types/document";

/**
 * An open document. It is read once when the screen opens and never again from the cache:
 * from then on the editor holds it, and the step sync keeps both sides up to date.
 */
export default function DocumentRoute({ params }: Route.ComponentProps) {
  const { workspace } = useWorkspace();
  const document = useQuery({
    queryKey: ["document", workspace.id, params.documentId],
    queryFn: ({ signal }) => getDocument(workspace.id, params.documentId, signal),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const location = useLocation();
  const pathname = location.pathname;
  const folder = appPaths.folder(document.data?.parentId ?? ROOT_FOLDER_ID);

  // Going back, the document shrinks into its card on the folder.
  const back = (
    <Link
      to={folder}
      viewTransition
      onClick={() => linkScreens(pathname, folder)}
      className="flex items-center gap-1 rounded-md px-2 py-1 text-sm text-text-lighter hover:bg-options-selector"
    >
      <ChevronLeft size={16} aria-hidden />
      {t("backToFolder")}
    </Link>
  );

  if (document.data) {
    return <DocumentEditor key={document.data.id} document={document.data} navigation={back} />;
  }

  const notFound = document.error instanceof ApiError && document.error.isNotFound;
  return (
    <div className="flex h-full flex-col">
      <TopBar>{back}</TopBar>
      {document.isPending && <LoadingTitle shared={sharedDocumentOf(location.state)} />}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        {document.isPending && <Spinner />}
        {document.isError && (
          <>
            <p role="alert" className="text-error">
              {notFound ? t("documentNotFound") : t("menuLoadError")}
            </p>
            {!notFound && (
              <Button variant="secondary" onClick={() => void document.refetch()}>
                {t("retry")}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The title and the header of the document while it loads, as the card that opened it showed
 * them and where the editor draws them (EditorCanvas, DocumentTitleFrame, BlockContent): the
 * card grows into them.
 */
function LoadingTitle({ shared: card }: { shared: SharedDocument | null }) {
  const shared = useIsSharedScreen();
  if (!card) return null;

  const { header } = card;
  const headerName = shared ? { viewTransitionName: SHARED_HEADER } : undefined;
  const title = (
    <div
      aria-hidden
      className="py-1 text-4xl leading-tight font-bold break-words"
      style={shared ? { viewTransitionName: SHARED_TITLE } : undefined}
    >
      {card.title}
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-[52rem] px-10 pt-10 sm:px-14">
      <div className="-mx-2 px-2">
        {header && "imageUrl" in header && (
          <HeaderPicture
            url={header.imageUrl}
            alt=""
            className={HEADER_PICTURE_CLASSES}
            style={headerName}
          />
        )}
        {header && "color" in header ? (
          <div
            className={HEADER_COLOR_CLASSES}
            style={{ backgroundColor: header.color, color: header.textColor, ...headerName }}
          >
            {title}
          </div>
        ) : (
          title
        )}
      </div>
    </div>
  );
}
