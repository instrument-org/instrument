import { TaskUsageSummary } from "@/client/components/task/usage-summary";
import { useTicking } from "@/client/components/transcript/time";
import { formatDuration, formatElapsed } from "@/client/lib/format-time";
import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import { ChildTranscript } from "@/client/components/window/child-tasks";
import { useChildTask } from "@/client/components/window/child-tasks-query";
import { useTabDeveloperMode } from "@/client/hooks/use-developer-mode";
import {
  separatorDayLabel,
  separatorTimeLabel,
} from "@/client/lib/chat-separators";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  type ChildTask,
  type StoreId,
} from "@instrument-org/workspace/client";
import { CheckSquareIcon } from "@phosphor-icons/react/CheckSquare";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { useDropToFit } from "../../hooks/use-drop-to-fit";
import { BrowserBesideButton } from "./browser-beside-button";
import { ChatCrumb, HEAD_DROPS } from "./chat-crumb";
import { useListedChat } from "./chat-tab-menu";
import { useWindow } from "./context";
import { DeletedFoot } from "./deleted-chat";
import { useGroupTab } from "./group-tab";
import { PANE_TOP_ROW, usePaneTop } from "./pane-top";
import { useShell } from "./shell-context";
import { useSidePanel } from "./side-panel-state";
import { useMinuteClock } from "./use-minute-clock";
import { chatHref } from "@/shared/window/window-href";
import { useWindowTabs } from "./window-tabs";

/**
 * One task's own conversation, in its chat's group: how the user looks over
 * the agent's shoulder. Headed as its chat is, with the task after the chat
 * in the trail, and opened by a line saying when it started and how long it
 * has run or took, with Stop while it works or waits on a card.
 */
export function TaskPage({
  chat,
  sessionId,
}: {
  chat: ChatId;
  sessionId: StoreId.Session;
}) {
  const task = useChildTask(chat, sessionId);
  const isListed = useListedChat(chat) !== undefined;
  const { data } = useQuery(
    rpcClient.workspace.chats.session.queryOptions({
      enabled: !isListed,
      input: { id: chat },
      staleTime: 0,
    }),
  );
  // A deleted chat's tasks can be read, as the chat can.
  const deleted = isListed ? undefined : data?.deleted;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TaskHead chatId={chat} title={task?.title} />
      <div className="min-h-0 flex-1">
        {task ? (
          <ChildTranscript
            chat={chat}
            foot={
              deleted && <DeletedFoot chatId={chat} title={deleted.title} />
            }
            isWorking={task.working}
            key={sessionId}
            lead={
              <TaskStatusLine
                chat={chat}
                isDeleted={deleted !== undefined}
                sessionId={sessionId}
                task={task}
              />
            }
            sessionId={sessionId}
            stoppedBy={task.working ? undefined : task.stoppedBy}
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Spinner className="size-5" />
          </div>
        )}
      </div>
    </div>
  );
}

/** A step of the trail that is a press: a hover fill the size of the chat's own. */
const CRUMB =
  "flex h-8 items-center rounded-lg outline-none hover:bg-foreground/8 focus-visible:outline-[3px] focus-visible:-outline-offset-3 focus-visible:outline-ring/50 focus-visible:[outline-style:solid]";

/**
 * The head over a task, a chat's head: the chat's project, the chat, whose
 * press brings up its tab, and the task, then Feedback about the chat. A
 * task never moves to another page, so it has no address, Back or Forward.
 */
function TaskHead({
  chatId,
  title,
}: {
  chatId: ChatId;
  title: string | undefined;
}) {
  const top = usePaneTop();
  const groupTab = useGroupTab();
  const shell = useShell();
  const chat = useListedChat(chatId);
  const chatTitle = chat?.title ?? shell.chatTitles.get(chatId) ?? "Chat";
  const sidePanel = useSidePanel(groupTab?.group);
  const windowTabs = useWindowTabs();
  const { openScreen } = useWindow();
  const [isPickingProject, setPickingProject] = useState(false);
  const headRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleNeedRef = useRef<HTMLSpanElement>(null);
  useDropToFit({
    content: titleNeedRef,
    dropOrder: HEAD_DROPS,
    row: headRef,
    slot: headingRef,
  });
  const project = shell.projects.find(
    (entry) => entry.id === chat?.project && !entry.retired,
  );
  return (
    <div
      className={cn(
        "@container/head flex h-10 w-full min-w-0 shrink-0 items-center gap-x-2 bg-background pr-1.5",
        top?.lead ? "pl-0" : "pl-4",
        top && PANE_TOP_ROW,
      )}
    >
      {top?.lead}
      <div
        className="@container/chathead relative flex h-8 min-w-0 flex-1 items-center text-sm"
        ref={headRef}
      >
        <ChatCrumb
          isPicking={isPickingProject}
          onNewProject={(name) => {
            shell.onNewProject(chatId, name);
          }}
          onOpenProject={shell.openProject}
          onPickingChange={setPickingProject}
          onSetProject={(next) => {
            shell.setChatProject(chatId, next);
          }}
          onShowChats={sidePanel.showChats}
          project={project}
          projects={shell.projects}
        />
        <button
          className={cn(
            CRUMB,
            "-ml-1.5 max-w-56 min-w-0 shrink px-1.5 text-muted-foreground hover:text-foreground @max-md/chathead:max-w-36 @max-xs/chathead:hidden",
          )}
          onClick={() => {
            const tab = windowTabs.chatTab(chatId);
            if (tab !== undefined && tab.group === groupTab?.group) {
              windowTabs.select(tab.id);
            } else {
              openScreen(chatHref(chatId));
            }
          }}
          title={chatTitle}
          type="button"
        >
          <span className="min-w-0 truncate">{chatTitle}</span>
        </button>
        <span
          aria-hidden
          className="w-5 shrink-0 text-center text-foreground/30 @max-xs/chathead:hidden"
        >
          /
        </span>
        <h2 className="flex min-w-0 items-center gap-1.5" ref={headingRef}>
          {/* The room the title asks for, up to a cap, its mark included. */}
          <span
            aria-hidden
            className="pointer-events-none invisible absolute right-0 w-max max-w-48 truncate pl-5 font-medium"
            ref={titleNeedRef}
          >
            {title ?? "Task"}
          </span>
          <CheckSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate font-medium">
            {title ?? "Task"}
          </span>
        </h2>
      </div>
      <div className="flex h-8 shrink-0 items-center gap-x-1">
        <BrowserBesideButton />
      </div>
      {top?.corner}
    </div>
  );
}

/**
 * The line at the top of a task's transcript, centered and faint as the
 * line over a chat's first message: when the task started, then how long it
 * took once it is done. While it works or waits on a card, Stop halts it,
 * with how long it has run while it works. In developer mode the task's
 * message and token totals follow.
 */
function TaskStatusLine({
  chat,
  isDeleted,
  sessionId,
  task,
}: {
  chat: ChatId;
  /** Its chat is deleted, which takes no Stop: deleting it stops its tasks. */
  isDeleted: boolean;
  sessionId: StoreId.Session;
  task: ChildTask;
}) {
  const stop = useMutation(rpcClient.workspace.session.stop.mutationOptions());
  const isDeveloperMode = useTabDeveloperMode();
  const now = useTicking(task.working);
  const today = useMinuteClock();
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 pt-1.5 pb-1 text-xs text-muted-foreground tabular-nums">
      <span className="flex items-center gap-1.5 opacity-50">
        <span>
          <span className="font-medium">
            {separatorDayLabel(task.createdAt, today)}
          </span>{" "}
          {separatorTimeLabel(task.createdAt)}
        </span>
        {!task.stoppable && task.status.kind === "done" && (
          <>
            <span aria-hidden="true">·</span>
            <span>
              Done in{" "}
              {formatDuration(
                task.updatedAt.getTime() - task.createdAt.getTime(),
              )}
            </span>
          </>
        )}
      </span>
      {isDeveloperMode && (
        <TaskUsageSummary sessionId={sessionId} chatId={chat} />
      )}
      {task.stoppable && !isDeleted && (
        <Button
          className="shrink-0"
          disabled={stop.isPending}
          onClick={() => {
            stop.mutate({ id: chat, sessionId });
          }}
          size="xs"
          variant="outline"
        >
          <StopIcon weight="fill" />
          Stop
          {task.working &&
            ` · ${formatElapsed(now - task.createdAt.getTime())}`}
        </Button>
      )}
    </div>
  );
}
