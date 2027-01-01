import { shownName } from "@instrument-org/shared";
import { displayLocale } from "@/client/lib/display-locale";
import { deleteProjectModalAtom } from "@/client/atoms/delete-project-modal";
import { FolderTrail } from "@/client/components/folder-trail";
import { moreWords, ProjectLead } from "@/client/components/toast-leads";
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
import { draftsAtom } from "@/client/drafts/store";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { isTurnRunning } from "@/client/components/window/delete-chat";
import { projectReadAs } from "@/client/components/window/project-wells";
import {
  type ProjectToDelete,
  useDeleteProjectNow,
} from "@/client/components/window/use-delete-project";
import { windowTabsAtom } from "@/client/components/window/window-tabs";
import { holdsSomething, isUntouched } from "@/shared/drafts";
import { draftOfTab } from "@/shared/window/tab-model";
import { hasRunLeft, listed } from "@/client/lib/schedule-times";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { type ReactNode, useId, useState } from "react";

/**
 * The Delete Project… sheet: deleting the project alone, as the menus did
 * before it asked, or with its folder, its chats and its drafts as well, each
 * offered only where it can go. Chats that stay and run on a schedule are
 * paused unless the person clears their box.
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

/** What the sheet says under its chats box of the ones at work. */
function workingLine(working: number, chats: number) {
  if (chats === 1) {
    return "It’s still working.";
  }
  return working === 1
    ? "1 is still working."
    : `${working.toString()} are still working.`;
}

/** The chats box's words, counting the archived ones, which the project's page leaves out, and the ones that stop running on a schedule. */
function alsoChatsLabel(chats: number, archived: number, scheduled: number) {
  if (chats === 1) {
    return archived === 1
      ? "Also delete its archived chat"
      : scheduled === 1
        ? "Also delete its scheduled chat"
        : "Also delete its chat";
  }
  const count = chats.toLocaleString(displayLocale);
  if (archived === chats) {
    return `Also delete its ${count} archived chats`;
  }
  if (scheduled === chats) {
    return `Also delete its ${count} scheduled chats`;
  }
  const including = listed([
    ...(scheduled > 0
      ? [`${scheduled.toLocaleString(displayLocale)} scheduled`]
      : []),
    ...(archived > 0
      ? [`${archived.toLocaleString(displayLocale)} archived`]
      : []),
  ]);
  return including === ""
    ? `Also delete its ${count} chats`
    : `Also delete its ${count} chats, including ${including}`;
}

function alsoDraftsLabel(drafts: number) {
  return drafts === 1
    ? "Also delete its draft"
    : `Also delete its ${drafts.toLocaleString(displayLocale)} drafts`;
}

function alsoPauseLabel(scheduled: number) {
  return scheduled === 1
    ? "Also pause its scheduled chat"
    : `Also pause its ${scheduled.toLocaleString(displayLocale)} scheduled chats`;
}

/** The scheduled chats under their box, by title: all of up to three, or two and how many more. */
function scheduledTitlesLine(titles: readonly string[]) {
  return titles.length <= 3
    ? listed(titles)
    : `${titles.slice(0, 2).join(", ")} ${moreWords(titles.length - 2)}`;
}

function DeleteProjectSheet({
  onClose,
  project,
}: {
  onClose: () => void;
  project: ProjectToDelete;
}) {
  const deleteNow = useDeleteProjectNow();
  const [isFolderChecked, setFolderChecked] = useState(false);
  const [isChatsChecked, setChatsChecked] = useState(false);
  const [isDraftsChecked, setDraftsChecked] = useState(false);
  const [isPauseChecked, setPauseChecked] = useState(true);
  const [openedAt] = useState(() => Date.now());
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
      chat.project !== undefined &&
      projectReadAs(chat.project, projects ?? []) === project.id,
  );
  // Its chats not yet started, as the person sees them: not one emptied, or
  // one only of the app's words whose tab is closed, which shows nowhere. One
  // a phone asked this computer to send is about to be a chat, and a reply
  // stays for its words to be sent elsewhere.
  const inTabs = new Set(useAtomValue(windowTabsAtom).tabs.map(draftOfTab));
  const drafts = useAtomValue(draftsAtom).filter(
    (draft) =>
      draft.chatId === undefined &&
      draft.send === undefined &&
      holdsSomething(draft) &&
      (!isUntouched(draft) || inTabs.has(draft.id)) &&
      draft.projectId !== undefined &&
      projectReadAs(draft.projectId, projects ?? []) === project.id,
  );
  // At work as `useDeleteChat` judges it: a turn running, or a process the
  // chat left running.
  const running = useQueries({
    queries: chats.map((chat) =>
      rpcClient.workspace.chats.backgroundProcesses.list.queryOptions({
        input: { id: chat.id },
      }),
    ),
  });
  const working = chats.filter(
    (chat, index) =>
      isTurnRunning(chat) || (running[index]?.data?.length ?? 0) > 0,
  ).length;
  const archived = chats.filter((chat) => chat.archived).length;
  // The ones that run by themselves: an archived chat runs nothing.
  const scheduled = chats.filter(
    ({ archived: isArchived, schedule }) =>
      !isArchived && hasRunLeft(schedule, openedAt) && !schedule.paused,
  );
  const folderName = folder === undefined ? undefined : shownName(folder);
  const isFolderGoing = folderName !== undefined && isFolderChecked;
  const isChatsGoing = chats.length > 0 && isChatsChecked;
  const isDraftsGoing = drafts.length > 0 && isDraftsChecked;
  const isPausing = scheduled.length > 0 && !isChatsGoing && isPauseChecked;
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
        <AlertDialogHeader lead={<ProjectLead project={project} />}>
          <AlertDialogTitle>{`Delete “${project.name}”?`}</AlertDialogTitle>
        </AlertDialogHeader>
        {(folder !== undefined || chats.length > 0 || drafts.length > 0) && (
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
                detail={
                  isChatsChecked && working > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {workingLine(working, chats.length)}
                    </span>
                  ) : undefined
                }
                label={alsoChatsLabel(
                  chats.length,
                  archived,
                  isChatsChecked ? scheduled.length : 0,
                )}
                onCheckedChange={setChatsChecked}
              />
            )}
            {drafts.length > 0 && (
              <AlsoBox
                checked={isDraftsChecked}
                label={alsoDraftsLabel(drafts.length)}
                onCheckedChange={setDraftsChecked}
              />
            )}
            {scheduled.length > 0 && !isChatsGoing && (
              <AlsoBox
                checked={isPauseChecked}
                detail={
                  <span className="text-xs text-muted-foreground">
                    {isFolderGoing && !isPauseChecked
                      ? scheduled.length === 1
                        ? "It’ll keep running without the project’s folder."
                        : "They’ll keep running without the project’s folder."
                      : scheduledTitlesLine(
                          scheduled.map(({ title }) => title),
                        )}
                  </span>
                }
                label={alsoPauseLabel(scheduled.length)}
                onCheckedChange={setPauseChecked}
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
                chats: isChatsGoing
                  ? chats.map(({ id, title }) => ({ id, title }))
                  : [],
                drafts: isDraftsGoing ? drafts.map(({ id }) => id) : [],
                folderName: isFolderGoing ? folderName : undefined,
                pauses: isPausing
                  ? scheduled.map(({ id, title }) => ({ id, title }))
                  : [],
              });
            }}
            variant={
              isFolderGoing || isChatsGoing || isDraftsGoing
                ? "destructive"
                : "default"
            }
          >
            {/* What goes along is in the checked boxes just above. */}
            {isChatsGoing && working > 0
              ? "Stop and Delete Project"
              : "Delete Project"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** One more thing to do with the project's delete, with what it is about under it. */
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
    <label className="flex cursor-default items-start gap-3 py-1.5">
      <Checkbox
        aria-labelledby={`${id}-label`}
        checked={checked}
        className="mt-0.5"
        onCheckedChange={(value) => {
          onCheckedChange(value === true);
        }}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm" id={`${id}-label`}>
          {label}
        </span>
        {detail}
      </span>
    </label>
  );
}
