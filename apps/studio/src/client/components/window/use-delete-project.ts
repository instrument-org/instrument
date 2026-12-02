import { spokenMessage, toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { type Project } from "./chats";
import { toastWithUndo } from "./undo-offers";

/**
 * Deletes a project at once: it is retired, its chats keep everything else
 * they have, and the toast after it offers Undo, which puts it back in the
 * menus and the sidebar.
 */
export function useDeleteProject(): (
  project: Pick<Project, "id" | "name">,
) => void {
  const queryClient = useQueryClient();
  const afterProjectChange = {
    onError: (error: Error) => {
      toast.error("Couldn’t change the project", {
        cause: error,
        description: spokenMessage(error, ["BAD_REQUEST"]),
      });
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: rpcClient.workspace.projects.key(),
      }),
  };
  const retireProject = useMutation(
    rpcClient.workspace.projects.retire.mutationOptions(afterProjectChange),
  );
  const restoreProject = useMutation(
    rpcClient.workspace.projects.restore.mutationOptions(afterProjectChange),
  );
  return (project) => {
    retireProject.mutate(
      { projectId: project.id },
      {
        onSuccess: () => {
          toastWithUndo(`Deleted “${project.name}”`, {
            journalIds: [],
            undo: () => {
              restoreProject.mutate({ projectId: project.id });
            },
          });
        },
      },
    );
  };
}
