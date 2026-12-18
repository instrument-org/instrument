import { projectDetailsModalAtom } from "@/client/atoms/project-details-modal";
import { refreshProjects } from "@/client/hooks/use-refresh-projects-on-change";
import { ProjectDialog } from "@/client/components/window/project-dialog";
import { openFileInApp } from "@/client/lib/show-in-files";
import { spokenMessage, toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useDeleteProject } from "@/client/components/window/use-delete-project";
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useAtom } from "jotai";

/** A project's details, changed or deleted from wherever it was asked for. */
export function ProjectDetailsModal() {
  const [open, setOpen] = useAtom(projectDetailsModalAtom);
  const queryClient = useQueryClient();
  const projectsQuery = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  const projects = projectsQuery.data ?? [];
  // The list leaves out folders and instructions, so the project being
  // changed is read whole, only while its details are open.
  const projectQuery = useQuery(
    rpcClient.workspace.projects.get.queryOptions({
      input: open ? { projectId: open.projectId } : skipToken,
    }),
  );
  // A project's whole read is refetched even once the details close, and
  // waited on before the sheet does: the next opening seeds its fields from
  // the cache before any refetch lands, and a field seeded stale reads as an
  // unsaved change.
  const afterProjectChange = {
    onSuccess: async () => {
      void refreshProjects(queryClient);
      await queryClient.invalidateQueries({
        queryKey: rpcClient.workspace.projects.get.key(),
        refetchType: "all",
      });
    },
  };
  // A refusal is said in the sheet, which stays open for it.
  const updateProject = useMutation(
    rpcClient.workspace.projects.update.mutationOptions(afterProjectChange),
  );
  const createInstructions = useMutation(
    rpcClient.workspace.projects.createInstructions.mutationOptions({
      ...afterProjectChange,
      onError: (error) => {
        toast.error("Couldn’t create the instructions", {
          cause: error,
          description: spokenMessage(error, ["BAD_REQUEST"]),
        });
      },
    }),
  );
  const deleteProject = useDeleteProject();
  // Read from the query on every render rather than kept, so a re-read
  // after a change does not close the dialog under the user.
  const project = projectQuery.data;
  if (!open || project?.id !== open.projectId) {
    return null;
  }
  return (
    <ProjectDialog
      mode="edit"
      onChange={async (edits) => {
        if (Object.keys(edits).length > 0) {
          await updateProject.mutateAsync({ ...edits, projectId: project.id });
        }
      }}
      onDelete={() => {
        deleteProject(project);
      }}
      onInstructions={() => {
        if (project.instructionsPath !== undefined) {
          void openFileInApp(project.instructionsPath);
          return;
        }
        createInstructions.mutate(
          { projectId: project.id },
          {
            onSuccess: ({ path }) => {
              void openFileInApp(path);
            },
          },
        );
      }}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          setOpen(null);
        }
      }}
      open
      // Only the ones in use, as the workspace checks: a retired project and
      // a record folded into this one (listed retired under its name) leave
      // their names free.
      otherNames={projects.flatMap((each) =>
        each.id === project.id || each.retired ? [] : [each.name],
      )}
      project={project}
    />
  );
}
