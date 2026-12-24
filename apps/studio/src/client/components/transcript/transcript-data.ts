import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { useGuestNavigation } from "@/client/hooks/use-guest-navigation";
import { useHostPaths } from "@/client/hooks/use-host-paths";
import { agentActivityOptions } from "@/client/hooks/use-target-agent-activity";
import { type LoadStage } from "@/client/lib/load-stage";
import { useTaskBackgroundProcesses } from "@/client/hooks/use-task-background-processes";
import { rpcClient } from "@/client/rpc/client";
import {
  browserTargetOf,
  browserTargetOrNull,
  type ChatId,
  type ChildTask,
  type VideoInTheMaking,
  type DeveloperNote,
  type DeveloperNoteBody,
  isToolPart,
  type SessionMessagePart,
  type StepPart,
  type StoreId,
  type TaskRow,
  type TranscriptMessage,
  type Turn,
  workCardOf,
} from "@instrument-org/workspace/client";
import { skipToken, useQuery } from "@tanstack/react-query";
import { createContext, use, useState } from "react";

import { useChatTasks } from "../window/child-tasks-query";
import { useGroupTab } from "../window/group-tab";
import { tabIdOfPage } from "../window/hosted-page";
import { tasksOfHref } from "../window/tab-location";
import { useWindowTabs } from "../window/window-tabs";
import { type CommandFacts, type TaskCardFacts } from "./surface";
import { drivenTabOf, isPageCardAway, pagesOf } from "./driven-tab";
import { type RunningItem, runningWorkOf } from "./running-work";
import { taskCardFacts } from "./task-card-facts";
import { transcriptFeedOptions } from "./use-transcript-feed";

/** The chat whose records a transcript in the app reads. */
export const LiveChatContext = createContext<ChatId | undefined>(undefined);

/**
 * What a transcript reads beyond the messages it is handed, as records in the
 * shapes the app reads, for a page that has no chat under it (the debug page
 * plays a script). Where they are given, they are read in place of the chat's.
 */
export interface TranscriptRecords {
  /** The commands the chat and its tasks left going, and those that have since ended. */
  commands: readonly CommandFacts[];
  developerNotes: {
    bodies: Readonly<Record<string, DeveloperNoteBody>>;
    notes: readonly DeveloperNote[];
  };
  /** Where a path a call named is on this computer. */
  hostPathOf: (path: string) => null | string;
  /** Every part of the chat's messages, which an opened step is read whole from. */
  parts: readonly SessionMessagePart.Type[];
  /** Each task's messages, by its session. */
  taskMessages: ReadonlyMap<StoreId.Session, readonly TranscriptMessage[]>;
  /** The tasks the chat started. */
  tasks: readonly ChildTask[];
  /** The videos asked for in the chat that it has not been told of. */
  videos: readonly VideoInTheMaking[];
}

export const TranscriptRecordsContext = createContext<
  TranscriptRecords | undefined
>(undefined);

/** The chat to read live, when there is one and no records stand in for it. */
function useLiveChat(): ChatId | undefined {
  const records = use(TranscriptRecordsContext);
  const chat = use(LiveChatContext);
  return records ? undefined : chat;
}

const NO_MESSAGES: readonly TranscriptMessage[] = [];
const NO_NOTES: readonly DeveloperNote[] = [];

/** An opened step's call or thought, read whole; nothing is read while it is closed. */
export function useStepPart(
  step: StepPart,
  isOpen: boolean,
): SessionMessagePart.ReasoningPart | SessionMessagePart.ToolPart | undefined {
  const records = use(TranscriptRecordsContext);
  const chat = useLiveChat();
  const whole = useQuery({
    ...rpcClient.workspace.message.live.whole.experimental_liveOptions({
      input:
        chat === undefined
          ? skipToken
          : {
              id: chat,
              messageId: step.metadata.messageId,
              sessionId: step.metadata.sessionId,
            },
    }),
    enabled: chat !== undefined && isOpen,
  });
  const part = (records?.parts ?? whole.data?.parts)?.find(
    (each) => each.metadata.id === step.metadata.id,
  );
  return part && (isToolPart(part) || part.type === "reasoning")
    ? part
    : undefined;
}

/**
 * Where the paths a call or a message named are on this computer, once that
 * is known: in the transcript's chat, or in `chatId` outside one.
 */
export function useTranscriptHostPaths(
  paths: readonly string[],
  chatId?: ChatId,
): Record<string, null | string> {
  const records = use(TranscriptRecordsContext);
  const chat = use(LiveChatContext) ?? chatId;
  const found = useHostPaths(records ? undefined : chat, paths);
  return records
    ? Object.fromEntries(paths.map((path) => [path, records.hostPathOf(path)]))
    : found;
}

/** The videos this computer asked for in the transcript's chat and has not told it of yet, once read. */
export function useVideosInTheMaking():
  | readonly VideoInTheMaking[]
  | undefined {
  const records = use(TranscriptRecordsContext);
  const chat = useLiveChat();
  const { data } = useQuery(
    rpcClient.workspace.chats.live.videosInTheMaking.experimental_liveOptions({
      input: chat === undefined ? skipToken : { id: chat },
    }),
  );
  return records ? records.videos : data;
}

/** The calls those videos were asked for by. */
export function useVideoIdsInTheMaking() {
  return useVideosInTheMaking()?.map(({ id }) => id);
}

/** What of the transcript's chat still runs: its working tasks, the videos being made and the commands still going. */
export function useRunningWork(): RunningItem[] {
  const records = use(TranscriptRecordsContext);
  const chat = useLiveChat();
  const tasks = useChatTasks(chat).data;
  const commands = useTaskBackgroundProcesses(chat);
  const videos = useVideosInTheMaking() ?? [];
  return records
    ? runningWorkOf(records.tasks, records.commands, videos)
    : runningWorkOf(tasks ?? [], commands, videos);
}

/**
 * What a task's card says: the stretch of its log from `from`, the message a
 * send put there, or from its start without one. A task the chat's list does
 * not have is gone: a branch's copy of a card whose task stayed with the chat
 * it came from.
 */
export function useTaskFacts(
  id: StoreId.Session,
  from?: StoreId.Message,
): TaskCardFacts | undefined {
  return factsAmong(useTasks(), id, from);
}

/** What a box says of each of its tasks: none for one still being started. */
export function useBoxFacts(
  rows: readonly TaskRow[],
): (TaskCardFacts | undefined)[] {
  const tasks = useTasks();
  return rows.map(
    ({ from, sessionId }) => sessionId && factsAmong(tasks, sessionId, from),
  );
}

/** The tasks the transcript's chat started, once read. */
function useTasks(): readonly ChildTask[] | undefined {
  const records = use(TranscriptRecordsContext);
  const live = useChatTasks(useLiveChat());
  return records ? records.tasks : live.data;
}

function factsAmong(
  tasks: readonly ChildTask[] | undefined,
  id: StoreId.Session,
  from: StoreId.Message | undefined,
): TaskCardFacts | undefined {
  const task = tasks?.find((each) => each.id === id);
  if (tasks && !task) {
    return { failed: false, gone: true, stoppable: false, working: false };
  }
  return task && taskCardFacts(task, from);
}

/** A task's messages, read while it works. */
export function useTaskMessages(
  id: StoreId.Session,
  isWorking: boolean,
): readonly TranscriptMessage[] {
  const records = use(TranscriptRecordsContext);
  const chat = useLiveChat();
  const feed = useQuery({
    ...transcriptFeedOptions(
      chat === undefined ? undefined : { id: chat, sessionId: id },
    ),
    enabled: isWorking,
  });
  if (!isWorking) {
    return NO_MESSAGES;
  }
  return records
    ? (records.taskMessages.get(id) ?? NO_MESSAGES)
    : (feed.data?.messages ?? NO_MESSAGES);
}

type PageTab = Extract<WindowTab, { kind: "page" }>;

/**
 * The page a session's work is on: the window's page tab that session sent
 * its latest command, a page of the chat's with no tab (kept in no group)
 * among them, read live as it works, so a session that moves to another tab
 * is pictured there. Nothing is read while `sessionId` is absent, or
 * without a live chat.
 */
export function useDrivenTab(
  sessionId: StoreId.Session | undefined,
): PageTab | undefined {
  return useDriving(sessionId).tab;
}

/** The tab a session drove last, of those open, and when. */
function useDriving(sessionId: StoreId.Session | undefined): {
  at: number;
  tab: PageTab | undefined;
} {
  const chat = useLiveChat();
  const { allTabs } = useWindowTabs();
  const isRead = sessionId !== undefined && chat !== undefined;
  // A tab whose page goes by an id no browser view has is one no session
  // drives, and is left out rather than failing the transcript.
  const pages = (isRead ? pagesOf(allTabs) : []).filter(
    (tab) => browserTargetOrNull(visitIdOf(tab)) !== null,
  );
  const { data: driven } = useQuery({
    ...agentActivityOptions(sessionId),
    enabled: pages.length > 0,
  });
  const lastAt = new Map(
    pages.map((tab) => [
      tab.id,
      driven?.[browserTargetOf(visitIdOf(tab))]?.lastAt ?? 0,
    ]),
  );
  const tab = drivenTabOf(pages, (each) => lastAt.get(each.id) ?? 0);
  return {
    at: tab ? (lastAt.get(tab.id) ?? 0) : 0,
    tab,
  };
}

/**
 * Whether a turn's card stays out of sight since the page it would picture
 * is up beside the transcript (`isPageCardAway`). Only a page card in a tab
 * of a group ever does.
 */
export function useIsCardAway(
  turn: Turn | undefined,
  sessionId: StoreId.Session,
): boolean {
  const chat = useLiveChat();
  const groupTab = useGroupTab();
  const windowTabs = useWindowTabs();
  const isPage =
    turn !== undefined &&
    groupTab !== null &&
    workCardOf(turn)?.kind === "page";
  const { at, tab } = useDriving(isPage ? sessionId : undefined);
  // Kept past the tab's close, so a tab driven before it is not taken for the
  // one the session is on.
  const [latest, setLatest] = useState({ at: 0, sessionId });
  if (latest.sessionId !== sessionId || at > latest.at) {
    setLatest({ at, sessionId });
  }
  if (!isPage || chat === undefined) {
    return false;
  }
  // The whole turn's, so the card stays up from one activity to the next.
  const first = turn.rows
    .flatMap((row) => (row.kind === "activity" ? row.steps : []))
    .find((step) => step.shows?.kind === "page");
  return isPageCardAway({
    beside: windowTabs.besideOf(groupTab.id)?.id,
    // A file tab's page is up beside it as the file tab.
    driven: tab && { at, id: tabIdOfPage(tab) },
    since: Math.max(latest.at, first?.metadata.createdAt.getTime() ?? 0),
  });
}

/**
 * Whether a task's own transcript is up beside this one, where it shows the
 * work its card would.
 */
export function useIsTaskBeside(sessionId: StoreId.Session): boolean {
  const groupTab = useGroupTab();
  const windowTabs = useWindowTabs();
  const beside = groupTab ? windowTabs.besideOf(groupTab.id) : undefined;
  return (
    beside?.kind === "screen" && tasksOfHref(beside.href)?.task === sessionId
  );
}

/**
 * What the page a session's work is on says it is, as its tab last heard, and
 * how far its load has come once its page can be read.
 */
export function useDrivenPage(sessionId: StoreId.Session | undefined):
  | {
      favicon?: string;
      loadStage?: LoadStage;
      /** The tab its picture is kept under. */
      pictureOf: string;
      /** The tab it is drawn in, which showing it brings up. */
      tabId: string;
      title?: string;
      url?: string;
    }
  | undefined {
  const tab = useDrivenTab(sessionId);
  const nav = useGuestNavigation(tab ? browserTargetOf(visitIdOf(tab)) : null);
  const url = tab?.url ?? tab?.openedUrl;
  return (
    tab && {
      ...(tab.favicon && { favicon: tab.favicon }),
      ...(nav.url !== null && { loadStage: nav.loadStage }),
      pictureOf: tab.id,
      tabId: tabIdOfPage(tab),
      ...(tab.title && { title: tab.title }),
      ...(url && { url }),
    }
  );
}

/** A session's developer notes. */
export function useDeveloperNotes({
  chatId,
  sessionId,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}): readonly DeveloperNote[] {
  const records = use(TranscriptRecordsContext);
  const live = useQuery(
    rpcClient.workspace.message.live.developerNotes.experimental_liveOptions({
      input: records ? skipToken : { id: chatId, sessionId },
    }),
  );
  return records ? records.developerNotes.notes : (live.data ?? NO_NOTES);
}

/** What a note's card shows; undefined until it has been read. */
export function useDeveloperNoteBody({
  chatId,
  note,
  sessionId,
}: {
  chatId: ChatId;
  note: string;
  sessionId: StoreId.Session;
}): DeveloperNoteBody | null | undefined {
  const records = use(TranscriptRecordsContext);
  const live = useQuery({
    ...rpcClient.workspace.message.developerNoteBody.queryOptions({
      input: records ? skipToken : { id: chatId, note, sessionId },
    }),
    gcTime: 0,
  });
  return records ? (records.developerNotes.bodies[note] ?? null) : live.data;
}
