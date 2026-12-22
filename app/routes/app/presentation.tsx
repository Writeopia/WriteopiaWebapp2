import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useParams, useSearchParams } from "react-router";

import { t } from "~/core/i18n";
import { Button, Spinner } from "~/core/ui";
import { requireSignedIn } from "~/features/auth/session";
import { getPresentationLink, PresentationError } from "~/features/presentations/api";

export const clientLoader = async () => {
  await requireSignedIn();
  return null;
};

/**
 * Opens a private presentation: asks for the temporary link the backend gives the members of the
 * workspace, and goes there in place of this page, so "back" does not come here again.
 */
export default function PresentationRoute() {
  const { presentationId = "" } = useParams();
  const [params] = useSearchParams();
  const workspaceId = params.get("workspaceId") ?? "";
  const link = useQuery({
    queryKey: ["presentationLink", workspaceId, presentationId],
    queryFn: ({ signal }) => getPresentationLink(workspaceId, presentationId, signal),
    // The link expires: it is asked for each time, and kept nowhere.
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useEffect(() => {
    if (link.data) window.location.replace(link.data);
  }, [link.data]);

  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      {link.isError ? (
        <>
          <p role="alert">
            {link.error instanceof PresentationError
              ? link.error.message
              : t("presentationOpenFailed")}
          </p>
          <Button onClick={() => void link.refetch()}>{t("retry")}</Button>
        </>
      ) : (
        <Spinner label={t("presentationOpening")} />
      )}
    </main>
  );
}
