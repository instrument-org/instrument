import {
  hasRunToCome,
  nextRunOf,
} from "@/electron-main/schedules/scheduled-here";
import { type ChatNeed, chatNeedOf } from "@/shared/chat-need";
import { runTimeWords } from "@/shared/run-time-words";
import { nextRunTimes, type TrayChat } from "@instrument-org/workspace/chats";
import { type DeviceId } from "@instrument-org/workspace/device";
import { alphabetical, sort } from "radashi";

/** How many chats at work the menu lists before it says how many more. */
const WORKING_ROWS = 8;

/** How many scheduled chats the menu lists before All Scheduled Chats…, as the side panel does. */
const SCHEDULED_ROWS = 4;

/** Which icon the menu bar shows: a chat is working, or none is. */
export type TrayIcon = "idle" | "working";

/**
 * A part of the menu: its name, its chats, and how many past those it leaves
 * out.
 */
export type TraySection = {
  chats: {
    /** What its dot says, the one the chat has in the sidebar. */
    dot?: ChatNeed;
    id: TrayChat["id"];
    line?: string;
    title: string;
  }[];
  label: "Scheduled" | "Working";
  more: number;
};

/** What the menu reads of scheduled chats, while they are switched on. */
export type TraySchedules = {
  /** This computer, which runs the schedules that name it. */
  here: DeviceId;
  /** What run times are written in (`systemDisplayLocale`). */
  locale: string;
  /** The name another computer goes by, once it is known. */
  nameOf: (device: DeviceId) => string | undefined;
  now: number;
};

/** A chat's row before what it says under its title. */
function rowOf(chat: TrayChat): TraySection["chats"][number] {
  const dot = chatNeedOf([chat]);
  return { ...(dot && { dot }), id: chat.id, title: chat.title };
}

/** The chats at work, newest first, each with the step it is on. */
function workingSection(list: TrayChat[]): TraySection[] {
  if (list.length === 0) {
    return [];
  }
  const newest = sort(
    list,
    (chat) => chat.latest?.at ?? chat.lastUserMessageAt,
    true,
  );
  return [
    {
      chats: newest.slice(0, WORKING_ROWS).map((chat) => ({
        ...rowOf(chat),
        line: chat.step ?? chat.latest?.text,
      })),
      label: "Working",
      more: Math.max(newest.length - WORKING_ROWS, 0),
    },
  ];
}

/**
 * What a scheduled chat's last run asks the person, until its next run comes
 * due: a card left from before that says nothing of how the schedule stands.
 */
function askOfLastRun(chat: TrayChat, now: number): string | undefined {
  if (chat.status !== "waiting" || !chat.schedule || !chat.latest) {
    return undefined;
  }
  const following = nextRunTimes(chat.schedule.rule, chat.latest.at, 1)[0];
  return following !== undefined && following <= now
    ? undefined
    : chat.latest.text;
}

/**
 * The scheduled chats: those whose last run waits on the person, then those
 * with a run to come, soonest first, then those paused. Each says which, with
 * when it runs next and, for one another computer runs, where: "Tomorrow at
 * 8:00 AM", "Today at 7:00 AM on Mac mini". One whose schedule has ended is
 * left out, paused or not.
 */
function scheduledSection(
  list: TrayChat[],
  { here, locale, nameOf, now }: TraySchedules,
): TraySection[] {
  const waiting: TraySection["chats"] = [];
  const coming: { next: number; row: TraySection["chats"][number] }[] = [];
  const paused: TraySection["chats"] = [];
  for (const chat of list) {
    const { schedule } = chat;
    const row = rowOf(chat);
    const next = nextRunOf(chat, now);
    if (!schedule || !hasRunToCome(chat, now)) {
      continue;
    }
    const ask = askOfLastRun(chat, now);
    if (ask !== undefined) {
      waiting.push({ ...row, line: `Waiting on you: ${ask}` });
    } else if (next === undefined) {
      paused.push({ ...row, line: "Paused" });
    } else {
      const words = runTimeWords(next, now, locale);
      const elsewhere =
        schedule.runsOn === here ? undefined : nameOf(schedule.runsOn);
      const line = elsewhere === undefined ? words : `${words} on ${elsewhere}`;
      coming.push({ next, row: { ...row, line } });
    }
  }
  const rows = [
    ...waiting,
    ...sort(coming, ({ next }) => next).map(({ row }) => row),
    ...alphabetical(paused, ({ title }) => title),
  ];
  if (rows.length === 0) {
    return [];
  }
  return [
    {
      chats: rows.slice(0, SCHEDULED_ROWS),
      label: "Scheduled",
      more: Math.max(rows.length - SCHEDULED_ROWS, 0),
    },
  ];
}

/**
 * The chats a run of the workspace's process listed, once that run ended:
 * its turns ended with it, so none it listed as working still is, until the
 * next run's list says where each stands.
 */
export function chatsAfterRunEnded(chats: readonly TrayChat[]): TrayChat[] {
  return chats.map((chat) =>
    chat.status === "working" ? { ...chat, status: "stopped" } : chat,
  );
}

/**
 * What the menu bar shows of the chats it can show (`trayChatsOf`): the
 * ones at work, then with `schedules` the scheduled ones not at work, each
 * with the dot it has in the sidebar, and the icon, with a dot while one works. A chat waiting on the person is listed
 * only as a scheduled one: a card left unanswered stays open for good, and
 * its notification and the app's own lists already show it.
 */
export function trayView(
  chats: readonly TrayChat[],
  schedules?: TraySchedules,
): {
  icon: TrayIcon;
  sections: TraySection[];
} {
  const working = chats.filter((chat) => chat.status === "working");
  return {
    icon: working.length > 0 ? "working" : "idle",
    sections: [
      ...workingSection(working),
      ...(schedules
        ? scheduledSection(
            chats.filter((chat) => chat.status !== "working"),
            schedules,
          )
        : []),
    ],
  };
}
