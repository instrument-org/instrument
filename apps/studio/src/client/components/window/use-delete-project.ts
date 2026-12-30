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
  /** The scheduled chats to pause, of the ones staying. */
  pauses: readonly ChatToDelete[];
}

/**
 * Deletes a project as its sheet was answered: its scheduled chats are
 * paused, it is retired, its folder goes to the Trash, and the chats picked
 * are deleted. The toast after it offers one Undo, which puts the project
 * back in the menus, the folder back where it was and the chats back in the
 * lists, and resumes the schedules the delete paused.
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
 * with it. The schedules are paused before anything is deleted, and one that
 * can't be stops the delete there, so none is left running in a project that
 * is gone. The chats' rows and tabs go with the toast, at the press, and the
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
  const pausing = await pauseSchedules(choice.pauses);
  const { paused } = pausing;
  if (pausing.failed.length > 0) {
    await resumeSchedules(paused);
    toast.error("Couldn’t delete the project", {
      cause: pausing.error,
      description:
        pausing.failed.length === 1
          ? `“${pausing.failed[0]?.title ?? ""}” couldn’t be paused.`
          : `${pausing.failed.length.toLocaleString(displayLocale)} scheduled chats couldn’t be paused.`,
      line: project.name,
    });
    return;
  }
  deletedHere.add(project.id);
  try {
    await mutations.retire({ projectId: project.id });
  } catch (error) {
    deletedHere.delete(project.id);
    await resumeSchedules(paused);
    couldNot("Couldn’t delete the project", error);
    return;
  }
  const deleting = deleteChats(queryClient, choice.chats);
  // A chat that stayed is paused too, so it doesn't run in a project that is
  // gone.
  const pausingLeft = deleting.answered.then(({ failed }) =>
    pauseSchedules(failed),
  );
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
        void mutations.restore({ projectId: project.id }).then(
          async () => {
            const left = await pausingLeft;
            await resumeSchedules([...paused, ...left.paused]);
          },
          (error: unknown) => {
            couldNot("Couldn’t restore the project", error);
          },
        );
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

/**
 * Pauses the chats' schedules, as Pause in each chat does: the setting is
 * synced, so one that another computer runs stops there once the change
 * reaches it. Answers which this paused, none of them one with no schedule or
 * one paused before, and which couldn't be.
 */
async function pauseSchedules(chats: readonly ChatToDelete[]) {
  const answers = await Promise.allSettled(
    chats.map(({ id }) =>
      rpcClient.workspace.chats.changeSchedule.call({
        change: { kind: "pause" },
        id,
      }),
    ),
  );
  const paused = chats.filter((_, index) => {
    const answer = answers[index];
    return (
      answer?.status === "fulfilled" && answer.value.before?.paused === false
    );
  });
  const failed = chats.filter(
    (_, index) => answers[index]?.status === "rejected",
  );
  const refused = answers.find((answer) => answer.status === "rejected");
  const error: unknown = refused?.reason;
  return { error, failed, paused };
}

/** Resumes the schedules a delete paused, saying which could not be. */
async function resumeSchedules(chats: readonly ChatToDelete[]) {
  const answers = await Promise.allSettled(
    chats.map(({ id }) =>
      rpcClient.workspace.chats.changeSchedule.call({
        change: { kind: "resume" },
        id,
      }),
    ),
  );
  const failed = chats.filter(
    (_, index) => answers[index]?.status === "rejected",
  );
  if (failed.length > 0) {
    toast.error(
      failed.length === 1
        ? "Couldn’t resume a scheduled chat"
        : `Couldn’t resume ${failed.length.toLocaleString(displayLocale)} scheduled chats`,
      { line: firstAndMore(failed.map(({ title }) => title)) },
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
