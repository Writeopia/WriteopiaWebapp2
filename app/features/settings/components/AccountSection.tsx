import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { ApiError } from "~/core/api";
import { t } from "~/core/i18n";
import type { Workspace } from "~/core/models";
import { Button, buttonClasses, Dialog, Spinner, TextField } from "~/core/ui";
import { browser, createBillingPortal } from "~/features/auth/billing";
import { clearSession, paths } from "~/features/auth/session";
import { useLogout } from "~/features/auth/useLogout";
import { clearSelectedWorkspace, getWorkspaces, workspacesQuery } from "~/features/workspaces/api";
import { useWorkspace } from "~/features/workspaces/WorkspaceContext";

import { deleteAccount, deleteWorkspace, exportWorkspace } from "../api";
import { LoadState, OptionCards, SettingsGroup, SettingsLink } from "./parts";

/**
 * Who is signed in, the way out, the export of a workspace, and the deletion of the workspace
 * (admins only) and of the account.
 */
export function AccountSection() {
  const { user, workspace } = useWorkspace();
  const logout = useLogout();
  const [dialog, setDialog] = useState<"export" | "delete" | "deleteWorkspace" | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup title={t("accountSection")}>
        <p className="text-sm text-on-bg">{t("account", { name: user.name, tier: user.tier })}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={paths.workspaces} className={buttonClasses("secondary")}>
            {t("changeWorkspace")}
          </Link>
          <Link to={paths.resetPassword} className={buttonClasses("secondary")}>
            {t("resetPassword")}
          </Link>
          <Button variant="secondary" onClick={() => logout.mutate()}>
            {t("logout")}
          </Button>
        </div>
        {user.tier === "PREMIUM" && <ManageSubscription />}
      </SettingsGroup>

      <SettingsGroup title={t("exportSection")}>
        <SettingsLink onClick={() => setDialog("export")}>{t("exportWorkspace")}</SettingsLink>
      </SettingsGroup>

      <SettingsGroup title={t("dangerZone")}>
        <div className="flex flex-wrap items-center gap-2">
          {workspace.role === "ADMIN" && (
            <Button variant="danger" onClick={() => setDialog("deleteWorkspace")}>
              {t("deleteWorkspace")}
            </Button>
          )}
          <Button variant="danger" onClick={() => setDialog("delete")}>
            {t("deleteAccount")}
          </Button>
        </div>
      </SettingsGroup>

      {dialog === "export" && <ExportWorkspaceDialog onClose={() => setDialog(null)} />}
      {dialog === "delete" && <DeleteAccountDialog onClose={() => setDialog(null)} />}
      {dialog === "deleteWorkspace" && <DeleteWorkspaceDialog onClose={() => setDialog(null)} />}

      {logout.isPending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center gap-3 bg-black/40 text-white">
          <Spinner label={t("signingOut")} />
          <span>{t("signingOut")}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Opens the Stripe Customer Portal: cancel, change the card, see the invoices. A subscription
 * not paid with Stripe (from the apps, or given by hand) has no portal: the backend says 404.
 */
function ManageSubscription() {
  const portal = useMutation({
    mutationFn: createBillingPortal,
    onSuccess: (url) => browser.open(url),
  });
  const notHere = portal.error instanceof ApiError && portal.error.isNotFound;

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="secondary"
        loading={portal.isPending || portal.isSuccess}
        onClick={() => portal.mutate()}
      >
        {t("manageSubscription")}
      </Button>
      {portal.isError && (
        <p role="alert" className="text-sm text-error">
          {notHere ? t("manageSubscriptionNotHere") : t("manageSubscriptionFailed")}
        </p>
      )}
    </div>
  );
}

/** ExportWorkspaceDialog.kt: pick a workspace, start the export, say how it went. */
export function ExportWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useWorkspace();
  const workspaces = useQuery(workspacesQuery);
  const [selected, setSelected] = useState<string>(workspace.id);
  const exporting = useMutation({ mutationFn: exportWorkspace });

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("exportWorkspace")}
      actions={
        exporting.isSuccess ? (
          <Button onClick={onClose}>{t("ok")}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button
              loading={exporting.isPending}
              disabled={!workspaces.data}
              onClick={() => exporting.mutate(selected)}
            >
              {t("startExport")}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t("exportWorkspaceDescription")}</p>
        {exporting.isSuccess ? (
          <p role="status" className="text-sm text-on-bg">
            {t("exportStarted")}
          </p>
        ) : (
          <LoadState
            isPending={workspaces.isPending}
            isError={workspaces.isError}
            failure={t("errorLoadingTeams")}
            onRetry={() => void workspaces.refetch()}
          >
            <OptionCards
              label={t("selectWorkspaceToExport")}
              value={selected}
              onChange={(id) => {
                setSelected(id);
                exporting.reset();
              }}
              options={(workspaces.data ?? []).map((each) => ({
                value: each.id,
                label: each.name,
              }))}
            />
          </LoadState>
        )}
        {exporting.isError && (
          <p role="alert" className="text-sm text-error">
            {t("exportFailed")}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The deletion of the account. Confirm stays disabled until the user types their email, so
 * it cannot be done by a slip.
 */
export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { user } = useWorkspace();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const matches = typed.trim().toLowerCase() === user.email.trim().toLowerCase();

  const deletion = useMutation({
    mutationFn: deleteAccount,
    onSuccess: () => {
      // The account can no longer be used; nothing of it is kept here.
      clearSession();
      void navigate(paths.accountDeletionStarted, { replace: true });
    },
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("areYouSure")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={!matches}
            loading={deletion.isPending}
            onClick={() => deletion.mutate()}
          >
            {t("confirm")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (matches && !deletion.isPending) deletion.mutate();
        }}
      >
        <p className="text-sm">{t("notesWillBeDeleted")}</p>
        <TextField
          label={t("deleteAccountTypeEmail", { email: user.email })}
          type="email"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        {deletion.isError && (
          <p role="alert" className="text-sm text-error">
            {t("deleteAccountFailed")}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * Deletes the workspace being worked in, for every member (DeleteWorkspaceDialog.kt). Confirm
 * stays disabled until the user types the workspace's name. The id deleted is the one the
 * dialog opened with, whatever happens to the session meanwhile.
 */
export function DeleteWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [target] = useState(workspace);
  const [typed, setTyped] = useState("");
  const matches = typed.trim() === target.name.trim();

  const deletion = useMutation({
    mutationFn: async () => {
      try {
        await deleteWorkspace(target.id);
      } catch (error) {
        // A lost answer, or a retry refused because the workspace is already gone: the list
        // says whether it was deleted.
        const still = await getWorkspaces().catch(() => null);
        if (still && !still.some((each) => each.id === target.id)) return;
        throw error;
      }
    },
    onSuccess: async () => {
      clearSelectedWorkspace();
      // A reload of the list already under way must not bring the workspace back.
      await queryClient.cancelQueries({ queryKey: workspacesQuery.queryKey });
      queryClient.setQueryData<Workspace[]>(workspacesQuery.queryKey, (workspaces) =>
        workspaces?.filter((each) => each.id !== target.id),
      );
      void queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
      void navigate(paths.workspaces, { replace: true });
    },
  });
  const notAdmin = deletion.error instanceof ApiError && deletion.error.isForbidden;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("deleteWorkspace")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={!matches}
            loading={deletion.isPending || deletion.isSuccess}
            onClick={() => deletion.mutate()}
          >
            {t("confirm")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (matches && !deletion.isPending) deletion.mutate();
        }}
      >
        <p className="text-sm">{t("deleteWorkspaceWarning", { name: target.name })}</p>
        <TextField
          label={t("workspaceNameToConfirm")}
          placeholder={t("workspaceNamePlaceholder")}
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        {deletion.isError && (
          <p role="alert" className="text-sm text-error">
            {notAdmin ? t("deleteWorkspaceNotAdmin") : t("deleteWorkspaceFailed")}
          </p>
        )}
      </form>
    </Dialog>
  );
}
