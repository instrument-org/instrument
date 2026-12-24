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

import { trashChat } from "./chat-actions";
import { type Chat, type Project } from "./chats";
import { type ProjectMarkSpec } from "./project-mark";
import { toastWithUndo } from "./undo-offers";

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

/** A chat going with its project, by the title a trouble with it names. */
type ChatToDelete = Pick<Chat, "id" | "title">;

/** What goes with a project, as its Delete Project… sheet was answered. */
export interface ProjectDeleteChoice {
  /** The chats to delete, each as deleting it from the sidebar does. */
  chats: readonly ChatToDelete[];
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
 * with it.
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
        mutations.restore({ projectId: project.id }).catch((error: unknown) => {
          couldNot("Couldn’t put the project back", error);
        });
        void putBackFromTrash(folder, choice.folderName, chats);
      },
    },
    {
      description: trashedLine(folder !== undefined, chats.length),
      lead: createElement(ProjectLead, { project }),
    },
  );
}

/** A chat that went to the Trash, with the journal entries that put it back. */
type TrashedChat = ChatToDelete & { putBack: string[] };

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
        line: fileLine({ isFolder: true, path: choice.folderName }),
      });
    }
  }
  const chats: TrashedChat[] = [];
  const failed: string[] = [];
  for (const { id, title } of choice.chats) {
    try {
      const { putBack } = await trashChat(queryClient, id);
      chats.push({ id, putBack: putBack ?? [], title });
    } catch {
      failed.push(title);
    }
  }
  if (failed.length > 0) {
    toast.error(
      failed.length === 1
        ? "Couldn’t delete a chat"
        : `Couldn’t delete ${failed.length.toLocaleString(displayLocale)} chats`,
      {
        description:
          "Close anything using their folders, like an editor, a terminal or a server, and try again.",
        line: firstAndMore(failed),
      },
    );
  }
  return { chats, folder };
}

/** Puts the folder and the chats back from the Trash, saying what could not come back. */
async function putBackFromTrash(
  folder: null | string | undefined,
  folderName: string | undefined,
  chats: readonly TrashedChat[],
) {
  if (typeof folder === "string") {
    try {
      await rpcClient.files.undo.call({ journalId: folder });
    } catch (error) {
      toast.error("Couldn’t put the folder back", {
        cause: error,
        description: spokenMessage(error, ["CANNOT_UNDO", "NOTHING_TO_UNDO"]),
        line:
          folderName === undefined
            ? undefined
            : fileLine({ isFolder: true, path: folderName }),
      });
    }
  }
  const failed: { error: unknown; title: string }[] = [];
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
      failed.push({ error, title: chat.title });
    }
  }
  if (failed.length > 0) {
    toast.error(
      failed.length === 1
        ? "Couldn’t put the chat back"
        : `Couldn’t put ${failed.length.toLocaleString(displayLocale)} chats back`,
      {
        cause: failed[0]?.error,
        line: firstAndMore(failed.map(({ title }) => title)),
      },
    );
  }
}

/** What the toast says went to the Trash with the project; nothing when only the project went. */
function trashedLine(folderWent: boolean, chats: number) {
  if (!folderWent && chats === 0) {
    return undefined;
  }
  const chatWords =
    chats === 1 ? "1 chat" : `${chats.toLocaleString(displayLocale)} chats`;
  const { trash } = osConventions();
  if (chats === 0) {
    return `Its folder is in the ${trash}.`;
  }
  return folderWent
    ? `Its folder and ${chatWords} are in the ${trash}.`
    : `${chats === 1 ? "Its chat is" : `Its ${chatWords} are`} in the ${trash}.`;
}
