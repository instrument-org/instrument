import { toast } from "@/client/lib/toast";
import { refreshProjects } from "@/client/hooks/use-refresh-projects-on-change";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { safe } from "@orpc/client";
import { PROJECT_FILE_NAME } from "@instrument-org/workspace/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { joinHostPath } from "@/shared/window/host-path";

export type ProjectDetails = NonNullable<ReturnType<typeof useProjectDetails>>;

/** The project whole, as its page shows it (`projects.get`): its folder, its instructions, whether the folder is missing. */
export function useProjectDetails(projectId: string) {
  return (
    useQuery(
      rpcClient.workspace.projects.get.queryOptions({ input: { projectId } }),
    ).data ?? undefined
  );
}

/**
 * Opens the project's instructions with `open`: the file they are in, or,
 * with none written, an empty `AGENTS.md` made in its folder.
 */
export function useEditInstructions(
  projectId: string,
  details: ProjectDetails | undefined,
  open: (href: string) => void,
) {
  const queryClient = useQueryClient();
  return async () => {
    const folder = details?.missing === true ? undefined : details?.folder;
    if (folder === undefined) {
      return;
    }
    if (details?.instructions) {
      open(
        fileHref(
          joinHostPath(folder, details.instructionsFile ?? PROJECT_FILE_NAME),
        ),
      );
      return;
    }
    const [error, made] = await safe(
      rpcClient.workspace.projects.createInstructions.call({ projectId }),
    );
    if (error) {
      toast.error("Couldn’t create the instructions", { cause: error });
      return;
    }
    void refreshProjects(queryClient);
    open(fileHref(made.path));
  };
}

/**
 * A project's menu rows for its folder, Show in Files and Edit
 * Instructions, each opening with `open`; neither while the folder is
 * missing or not yet read.
 */
export function useProjectFolderActions(
  projectId: string,
  open: (href: string) => void,
) {
  const details = useProjectDetails(projectId);
  const editInstructions = useEditInstructions(projectId, details, open);
  const folder = details?.missing === true ? undefined : details?.folder;
  if (folder === undefined) {
    return { onEditInstructions: undefined, onShowInFiles: undefined };
  }
  return {
    onEditInstructions: () => {
      void editInstructions();
    },
    onShowInFiles: () => {
      open(folderHref(folder));
    },
  };
}
