import { useNavigate, useSearchParams } from "react-router";

import { ROOT_FOLDER_ID } from "~/core/models";
import { appPaths } from "~/features/menu/paths";
import { PresentationAssistant } from "~/features/presentation-assistant/components/PresentationAssistant";
import { useWorkspace } from "~/features/workspaces/WorkspaceContext";

/**
 * "New → Presentation" of the documents menu: the presentation assistant, making the
 * presentation in the folder it was opened from (`?folderId=`, the top level by default).
 */
export default function PresentationAssistantRoute() {
  const { workspace } = useWorkspace();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const folderId = params.get("folderId")?.trim() ? params.get("folderId")! : ROOT_FOLDER_ID;

  return (
    <div className="h-full overflow-y-auto">
      <PresentationAssistant
        key={folderId}
        workspaceId={workspace.id}
        folderId={folderId}
        onClose={() => void navigate(appPaths.folder(folderId))}
      />
    </div>
  );
}
