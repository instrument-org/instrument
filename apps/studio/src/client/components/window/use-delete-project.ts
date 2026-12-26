import { displayLocale } from "@/client/lib/display-locale";
import { refreshProjects } from "@/client/hooks/use-refresh-projects-on-change";
import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import {
  fileLine,
  firstAndMore,
  ProjectLead,
} from "@/client/components/toast-leads";
import { spokenMessage, toast } from "@/client/lib/toast";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { createElement } from "react";

import { type Project } from "./chats";
import { type ChatToDelete, deleteChats } from "./delete-chat";
import { type ProjectMarkSpec } from "./project-mark";

/** A project as deleting it takes one: which it is, its name, and the mark its toast shows. */
export type ProjectToDelete = Pick<Project, "id" | "name"> & ProjectMarkSpec;

/**
 * The projects this window deleted, by id: one deleted anywhere else (another
 * window, another computer) is what a project's page says went.
 */
export const deletedHere = new Set<string>();

/** Opens the Delete Project… sheet (`DeleteProjectModal`) for a project. */
export function useDeleteProject(): (project: ProjectToDelete) => void {
  const ask = useSetAtom(deleteProjectModalAtom);
  return (project) => {
    ask({ project });
  };
}

/** What goes with a project, as its Delete Project… sheet was answered. */
export interface ProjectDeleteChoice {
  /** The chats to delete, each as deleting it from the sidebar does. */
  chats: readonly ChatToDelete[];
  /** Its primary folder's name, to move it to the Trash; nothing to leave it. */
  folderName?: string | undefined;
}

/**
 * Deletes a project as its sheet was answered: it is retired, its folder
 * goes to the Trash, and the chats picked are deleted. The toast after it
 * offers one Undo, which puts the project back in the menus, the folder back
 * where it was and the chats back in the lists.
 */
export function useDeleteProjectNow(): (
  project: ProjectToDelete,
  choice: ProjectDeleteChoice,
) => void {
  const queryClient = useQueryClient();
  const afterProjectChange = {
    onSuccess: () => void refreshProjects(queryClient),
  };
  const retireProject = useMutation(
    rpcClient.workspace.projects.retire.mutationOptions(afterProjectChange),
  );
  const restoreProject = useMutation(
    rpcClient.workspace.projects.restore.mutationOptions(afterProjectChange),
  );
  return (project, choice) => {
    void deleteProject(queryClient, project, choice, {
      restore: (input) => restoreProject.mutateAsync(input),
      retire: (input) => retireProject.mutateAsync(input),
    });
  };
}

/**
 * The delete itself, awaited rather than given a mutation's callbacks: the
 * sheet that asks goes as the delete starts, and those callbacks would go
 * with it. The chats' rows and tabs go with the toast, at the press, and the
 * folder after them, once nothing in it is being worked on.
 */
async function deleteProject(
  queryClient: QueryClient,
  project: ProjectToDelete,
  choice: ProjectDeleteChoice,
  mutations: {
    restore: (input: { projectId: string }) => Promise<unknown>;
    retire: (input: { projectId: string }) => Promise<unknown>;
  },
) {
  const couldNot = (title: string, error: unknown) => {
    toast.error(title, {
      cause: error,
      description: spokenMessage(error, ["BAD_REQUEST"]),
      line: project.name,
    });
  };
  deletedHere.add(project.id);
  try {
    await mutations.retire({ projectId: project.id });
  } catch (error) {
    deletedHere.delete(project.id);
    couldNot("Couldn’t delete the project", error);
    return;
  }
  const deleting = deleteChats(queryClient, choice.chats);
  // The folder's journal entry, once it is in the Trash.
  let trashing: Promise<null | string> = Promise.resolve(null);
  deleting.offerUndo(
    `Deleted “${project.name}”${andChats(choice.chats.length)}`,
    {
      about: {
        description:
          choice.folderName === undefined
            ? undefined
            : `Its folder is in the ${osConventions().trash}.`,
        lead: createElement(ProjectLead, { project }),
      },
      undoToo: () => {
        deletedHere.delete(project.id);
        mutations.restore({ projectId: project.id }).catch((error: unknown) => {
          couldNot("Couldn’t restore the project", error);
        });
        void trashing.then((journalId) =>
          restoreFolder(journalId, choice.folderName),
        );
      },
    },
  );
  trashing = deleting.answered.then(() => trashFolder(project, choice));
  const { error, failed } = await deleting.answered;
  if (failed.length > 0) {
    toast.error(
      failed.length === 1
        ? "Couldn’t delete a chat"
        : `Couldn’t delete ${failed.length.toLocaleString(displayLocale)} chats`,
      {
        cause: error,
        line: firstAndMore(failed.map(({ title }) => title)),
      },
    );
  }
}

/** Moves the project's folder to the Trash where that was chosen, and answers its journal entry: none where it did not go, or can't be found there. */
async function trashFolder(
  { id }: Pick<Project, "id">,
  { folderName }: ProjectDeleteChoice,
): Promise<null | string> {
  if (folderName === undefined) {
    return null;
  }
  try {
    const { journalId } = await rpcClient.files.trashProjectFolder.call({
      projectId: id,
    });
    return journalId;
  } catch (error) {
    toast.error(`Couldn’t move the folder to the ${osConventions().trash}`, {
      cause: error,
      description: spokenMessage(error, ["PROTECTED"]),
      line: fileLine({ isFolder: true, path: folderName }),
    });
    return null;
  }
}

/** Puts the folder back from the Trash, saying why where it can't. */
async function restoreFolder(
  journalId: null | string,
  folderName: string | undefined,
) {
  if (journalId === null) {
    return;
  }
  try {
    await rpcClient.files.undo.call({ journalId });
  } catch (error) {
    toast.error("Couldn’t restore the folder", {
      cause: error,
      description: spokenMessage(error, ["CANNOT_UNDO", "NOTHING_TO_UNDO"]),
      line:
        folderName === undefined
          ? undefined
          : fileLine({ isFolder: true, path: folderName }),
    });
  }
}

/** What the toast's title says of the chats deleted with the project; nothing where none were. */
function andChats(count: number) {
  return count === 0
    ? ""
    : ` and ${count === 1 ? "1 chat" : `${count.toLocaleString(displayLocale)} chats`}`;
}
