import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import { FolderTrail } from "@/client/components/folder-trail";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Checkbox } from "@/client/components/ui/checkbox";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Project } from "@/client/components/window/chats";
import { projectReadAs } from "@/client/components/window/project-wells";
import { useDeleteProjectNow } from "@/client/components/window/use-delete-project";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { type ReactNode, useId, useState } from "react";

/**
 * The Delete Project… sheet: deleting the project alone, as the menus did
 * before it asked, or with its folder and its chats as well, each offered
 * only where it can go.
 */
export function DeleteProjectModal() {
  const [asking, setAsking] = useAtom(deleteProjectModalAtom);
  if (!asking) {
    return null;
  }
  return (
    <DeleteProjectSheet
      key={asking.project.id}
      onClose={() => {
        setAsking(null);
      }}
      project={asking.project}
    />
  );
}

/** The confirm button's words for what goes along with the project. */
function deleteProjectLabel(folder: boolean, chats: boolean) {
  if (folder && chats) {
    return "Delete Project, Folder and Chats";
  }
  if (folder) {
    return "Delete Project and Folder";
  }
  return chats ? "Delete Project and Chats" : "Delete Project";
}

/** A folder's own name, the last in its path. */
function folderNameOf(folder: string) {
  return folder.split(/[\\/]/).findLast((name) => name !== "") ?? folder;
}

function DeleteProjectSheet({
  onClose,
  project,
}: {
  onClose: () => void;
  project: Pick<Project, "id" | "name">;
}) {
  const deleteNow = useDeleteProjectNow();
  const [isFolderChecked, setFolderChecked] = useState(false);
  const [isChatsChecked, setChatsChecked] = useState(false);
  const folder = useQuery(
    rpcClient.files.projectFolderToTrash.queryOptions({
      input: { projectId: project.id },
    }),
  ).data?.folder;
  const projects = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  ).data;
  const chats = (useQuery(chatListOptions()).data ?? []).filter(
    (chat) =>
      !chat.archived &&
      chat.project !== undefined &&
      projectReadAs(chat.project, projects ?? []) === project.id,
  );
  const folderName = folder === undefined ? undefined : folderNameOf(folder);
  const isFolderGoing = folderName !== undefined && isFolderChecked;
  const isChatsGoing = chats.length > 0 && isChatsChecked;
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <AlertDialogContent aria-describedby={undefined} maxWidth="28rem">
        <AlertDialogHeader>
          <AlertDialogTitle>{`Delete “${project.name}”?`}</AlertDialogTitle>
        </AlertDialogHeader>
        {(folder !== undefined || chats.length > 0) && (
          <div className="flex flex-col gap-1">
            {folder !== undefined && folderName !== undefined && (
              <AlsoBox
                checked={isFolderChecked}
                detail={
                  <FolderTrail
                    className="text-xs text-muted-foreground"
                    lastHasMenu={false}
                    muteParents
                    path={folder}
                  />
                }
                label={`Also move “${folderName}” to the ${osConventions().trash}`}
                onCheckedChange={setFolderChecked}
              />
            )}
            {chats.length > 0 && (
              <AlsoBox
                checked={isChatsChecked}
                label={
                  chats.length === 1
                    ? "Also delete its chat"
                    : `Also delete its ${chats.length.toString()} chats`
                }
                onCheckedChange={setChatsChecked}
              />
            )}
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onClose();
              deleteNow(project, {
                chats: isChatsGoing ? chats.map((chat) => chat.id) : [],
                folderName: isFolderGoing ? folderName : undefined,
              });
            }}
            variant={isFolderGoing || isChatsGoing ? "destructive" : "default"}
          >
            {deleteProjectLabel(isFolderGoing, isChatsGoing)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** One more thing to delete with the project, with where it is under it. */
function AlsoBox({
  checked,
  detail,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  detail?: ReactNode;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3 rounded-lg px-1 py-1.5">
      <Checkbox
        aria-labelledby={`${id}-label`}
        checked={checked}
        className="mt-0.5"
        id={id}
        onCheckedChange={(value) => {
          onCheckedChange(value === true);
        }}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label
          className="cursor-default text-sm"
          htmlFor={id}
          id={`${id}-label`}
        >
          {label}
        </label>
        {detail}
      </div>
    </div>
  );
}
