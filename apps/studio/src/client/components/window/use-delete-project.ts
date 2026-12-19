import { displayLocale } from "@/client/lib/display-locale";
import { refreshProjects } from "@/client/hooks/use-refresh-projects-on-change";
import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import { spokenMessage, toast } from "@/client/lib/toast";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useSetAtom } from "jotai";

import { trashChat } from "./chat-actions";
import { type Project } from "./chats";
import { toastWithUndo } from "./undo-offers";

/**
 * The projects this window deleted, by id: one deleted anywhere else (another
 * window, another computer) is what a project's page says went.
 */
export const deletedHere = new Set<string>();

/** Opens the Delete Project… sheet (`DeleteProjectModal`) for a project. */
export function useDeleteProject(): (
  project: Pick<Project, "id" | "name">,
) => void {
  const ask = useSetAtom(deleteProjectModalAtom);
  return (project) => {
    ask({ project });
  };
}

/** What goes with a project, as its Delete Project… sheet was answered. */
export interface ProjectDeleteChoice {
  /** The chats to delete, each as deleting it from the sidebar does. */
  chats: readonly ChatId[];
  /** Its primary folder's name, to move it to the Trash; nothing to leave it. */
  folderName?: string | undefined;
}

/**
 * Deletes a project as its sheet was answered: it is retired, and its
 * folder and the chats picked go to the Trash. The toast after it offers
 * one Undo, which puts the project back in the menus and whatever went to
 * the Trash back where it was.
 */
export function useDeleteProjectNow(): (
  project: Pick<Project, "id" | "name">,
  choice: ProjectDeleteChoice,
) => void {
  const queryClient = useQueryClient();
  const afterProjectChange = {
    onError: (error: Error) => {
      toast.error("Couldn’t change the project", {
        cause: error,
        description: spokenMessage(error, ["BAD_REQUEST"]),
      });
    },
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
 * with it.
 */
async function deleteProject(
  queryClient: QueryClient,
  project: Pick<Project, "id" | "name">,
  choice: ProjectDeleteChoice,
  mutations: {
    restore: (input: { projectId: string }) => Promise<unknown>;
    retire: (input: { projectId: string }) => Promise<unknown>;
  },
) {
  deletedHere.add(project.id);
  try {
    await mutations.retire({ projectId: project.id });
  } catch {
    deletedHere.delete(project.id);
    return;
  }
  const { chats, folder } = await trashTheRest(queryClient, project, choice);
  toastWithUndo(
    `Deleted “${project.name}”`,
    {
      journalIds: [
        ...(typeof folder === "string" ? [folder] : []),
        ...chats.flatMap((each) => each.putBack),
      ],
      undo: () => {
        deletedHere.delete(project.id);
        mutations.restore({ projectId: project.id }).catch(() => undefined);
        void putBackFromTrash(folder, chats);
      },
    },
    {
      description: trashedLine(
        folder === undefined ? undefined : choice.folderName,
        chats.length,
      ),
    },
  );
}

/**
 * Moves the folder and the chats to the Trash, each failure said on its
 * own: the folder's journal entry (null where the Trash took it but it
 * can't be found there, undefined where it did not go), and each chat that
 * went with its own.
 */
async function trashTheRest(
  queryClient: QueryClient,
  project: Pick<Project, "id">,
  choice: ProjectDeleteChoice,
) {
  let folder: null | string | undefined;
  if (choice.folderName !== undefined) {
    try {
      ({ journalId: folder } = await rpcClient.files.trashProjectFolder.call({
        projectId: project.id,
      }));
    } catch (error) {
      toast.error(`Couldn’t move the folder to the ${osConventions().trash}`, {
        cause: error,
        description: spokenMessage(error, ["PROTECTED"]),
      });
    }
  }
  const chats: { id: ChatId; putBack: string[] }[] = [];
  let failed = 0;
  for (const id of choice.chats) {
    try {
      const { putBack } = await trashChat(queryClient, id);
      chats.push({ id, putBack: putBack ?? [] });
    } catch {
      failed += 1;
    }
  }
  if (failed > 0) {
    toast.error(
      failed === 1
        ? "Couldn’t delete a chat"
        : `Couldn’t delete ${failed.toLocaleString(displayLocale)} chats`,
      {
        description:
          "Close anything using their folders, like an editor, a terminal or a server, and try again.",
      },
    );
  }
  return { chats, folder };
}

/** Puts the folder and the chats back from the Trash, saying what could not come back. */
async function putBackFromTrash(
  folder: null | string | undefined,
  chats: readonly { id: ChatId; putBack: string[] }[],
) {
  if (typeof folder === "string") {
    try {
      await rpcClient.files.undo.call({ journalId: folder });
    } catch (error) {
      toast.error("Couldn’t put the folder back", {
        cause: error,
        description: spokenMessage(error, ["CANNOT_UNDO", "NOTHING_TO_UNDO"]),
      });
    }
  }
  for (const chat of chats) {
    if (chat.putBack.length === 0) {
      continue;
    }
    try {
      await rpcClient.workspace.chats.putBack.call({
        id: chat.id,
        putBack: chat.putBack,
      });
    } catch (error) {
      toast.error("Couldn’t put the chat back", { cause: error });
    }
  }
}

/** What the toast says went to the Trash with the project; nothing when only the project went. */
function trashedLine(folderName: string | undefined, chats: number) {
  const chatWords =
    chats === 1 ? "1 chat" : `${chats.toLocaleString(displayLocale)} chats`;
  const what =
    folderName === undefined
      ? chats === 0
        ? undefined
        : chatWords
      : chats === 0
        ? `“${folderName}”`
        : `“${folderName}” and ${chatWords}`;
  return what === undefined
    ? undefined
    : `Moved ${what} to the ${osConventions().trash}.`;
}
