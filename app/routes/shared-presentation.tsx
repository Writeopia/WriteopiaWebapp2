import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { type ClientLoaderFunctionArgs, useLoaderData, useParams } from "react-router";

import { ApiError } from "~/core/api";
import { t } from "~/core/i18n";
import { Button, Spinner } from "~/core/ui";
import { rememberReturn, requireSignedIn } from "~/features/auth/session";
import { useLogout } from "~/features/auth/useLogout";
import { getSharedPresentation } from "~/features/sharing/api";

/** Needs an account, and nothing else: whoever isn't signed in comes back here after the login. */
export async function clientLoader({ request }: ClientLoaderFunctionArgs) {
  return requireSignedIn(new URL(request.url).pathname);
}

/**
 * What the invitation to a presentation links to. Asks the backend whether the account may open
 * it, and goes to the page it answers in place of this one, so "back" does not come here again.
 */
export default function SharedPresentationRoute() {
  const { presentationId = "" } = useParams();
  const user = useLoaderData<typeof clientLoader>();
  const logout = useLogout();
  const shared = useQuery({
    queryKey: ["sharedPresentation", user.id, presentationId],
    queryFn: ({ signal }) => getSharedPresentation(presentationId, signal),
    // The link expires: it is asked for each time, and kept nowhere.
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const notShared = shared.error instanceof ApiError && shared.error.isNotFound;

  useEffect(() => {
    if (shared.data) window.location.replace(shared.data.url);
  }, [shared.data]);

  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      {!shared.isError && <Spinner label={t("presentationOpening")} />}
      {shared.isError && (
        <>
          <p role="alert">
            {notShared ? t("sharedNotFound", { email: user.email }) : t("presentationOpenFailed")}
          </p>
          <div className="flex gap-2">
            <Button onClick={() => void shared.refetch()}>{t("retry")}</Button>
            {notShared && (
              <Button
                variant="secondary"
                loading={logout.isPending}
                onClick={() => {
                  rememberReturn(`/shared/presentation/${encodeURIComponent(presentationId)}`);
                  logout.mutate();
                }}
              >
                {t("sharedOtherAccount")}
              </Button>
            )}
          </div>
        </>
      )}
    </main>
  );
}
