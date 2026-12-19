import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

import type { User } from "~/core/models";
import { paths, requireSession, sessionUserKey } from "~/features/auth/session";
import { WorkspaceAssistant } from "~/features/workspace-assistant/components/WorkspaceAssistant";
import type { AssistantExit } from "~/features/workspace-assistant/useWorkspaceAssistant";
import { workspacesQuery } from "~/features/workspaces/api";

export const clientLoader = requireSession;

/** What the workspace list reads to open the name dialog: the person skipped the assistant. */
export type WorkspacesLocationState = { createWorkspace?: boolean } | null;

/**
 * "Create workspace": the AI interviews the person about the new workspace, then it is created
 * with the folders and documents it proposed (or they skip to the name dialog of the list).
 */
export default function WorkspaceAssistantRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Loaded by requireSession before the screen opens.
  const user = queryClient.getQueryData<User>(sessionUserKey);

  const backToList = (state: WorkspacesLocationState = null) =>
    void navigate(paths.workspaces, { replace: true, state });

  const onExit = (exit: AssistantExit) => {
    if (exit.kind === "skipped") {
      backToList({ createWorkspace: true });
      return;
    }
    // Back on the list, which shows the new workspace.
    void queryClient
      .invalidateQueries({ queryKey: workspacesQuery.queryKey })
      .finally(() => backToList());
  };

  return (
    <WorkspaceAssistant
      userId={user?.id ?? "anonymous"}
      onClose={() => backToList()}
      onExit={onExit}
    />
  );
}
