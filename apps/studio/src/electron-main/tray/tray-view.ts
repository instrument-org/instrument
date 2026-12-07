import { nextRunOf } from "@/electron-main/schedules/scheduled-here";
import { runTimeWords } from "@/shared/run-time-words";
import type { Chat, DeviceId } from "@instrument-org/workspace/electron";

/** How many chats each part of the menu lists before it says how many more. */
const MAX_ROWS = 8;

/** How many scheduled chats the menu lists before All Scheduled Chats…, as the side panel does. */
const SCHEDULED_ROWS = 4;

/** Which icon the menu bar shows: a chat needs the person, one is working, or neither. */
export type TrayIcon = "ask" | "idle" | "working";

/**
 * A part of the menu: its name, its chats (newest first, or soonest first
 * for Scheduled), and how many past those it leaves out.
 */
export type TraySection = {
  chats: { id: Chat["id"]; line?: string; title: string }[];
  label: "Needs you" | "Scheduled" | "Working";
  more: number;
};

/** What the menu reads of scheduled chats, while they are switched on. */
export type TraySchedules = {
  /** This computer, which runs the schedules that name it. */
  here: DeviceId;
  /** The name another computer goes by, once it is known. */
  nameOf: (device: DeviceId) => string | undefined;
  now: number;
};

/**
 * The line under a chat's title: what it asks while it waits, even with a
 * task still at work, and the step it is on while it works.
 */
function lineOf(chat: Chat): string | undefined {
  const line =
    chat.status === "waiting"
      ? (chat.latest?.text ?? chat.ownStep ?? chat.runningTasks[0]?.step)
      : (chat.ownStep ?? chat.runningTasks[0]?.step ?? chat.latest?.text);
  return line?.split("\n")[0];
}

function count(n: number, one: string, many: string) {
  return `${n.toString()} ${n === 1 ? one : many}`;
}

/** The dimmed line at the head of the menu, summing up what it lists. */
function summaryOf(asks: number, work: number, scheduled: number): string {
  if (asks === 0 && work === 0) {
    return scheduled > 0
      ? "Nothing working"
      : "Chats that are working or need you show here.";
  }
  return [
    ...(work > 0 ? [`${count(work, "chat", "chats")} working`] : []),
    ...(asks > 0 ? [`${count(asks, "chat needs", "chats need")} you`] : []),
  ].join(", ");
}

function section(label: TraySection["label"], list: Chat[]): TraySection[] {
  if (list.length === 0) {
    return [];
  }
  const newest = list.toSorted(
    (a, b) =>
      (b.latest?.at ?? b.lastUserMessageAt) -
      (a.latest?.at ?? a.lastUserMessageAt),
  );
  return [
    {
      chats: newest.slice(0, MAX_ROWS).map((chat) => ({
        id: chat.id,
        line: lineOf(chat),
        title: chat.title,
      })),
      label,
      more: Math.max(newest.length - MAX_ROWS, 0),
    },
  ];
}

/**
 * The scheduled chats with a run to come, soonest first, each with when it
 * runs next and, for one another computer runs, which: "Tomorrow at 8:00
 * AM", "Today at 7:00 AM on Mac mini".
 */
function scheduledSection(
  list: Chat[],
  { here, nameOf, now }: TraySchedules,
): TraySection[] {
  const soonest = list
    .flatMap((chat) => {
      const next = nextRunOf(chat, now);
      return next === undefined ? [] : [{ chat, next }];
    })
    .toSorted((a, b) => a.next - b.next);
  if (soonest.length === 0) {
    return [];
  }
  return [
    {
      chats: soonest.slice(0, SCHEDULED_ROWS).map(({ chat, next }) => {
        const words = runTimeWords(next, now);
        const runsOn = chat.schedule?.runsOn;
        const elsewhere =
          runsOn === undefined || runsOn === here ? undefined : nameOf(runsOn);
        return {
          id: chat.id,
          line: `${words.charAt(0).toUpperCase()}${words.slice(1)}${elsewhere === undefined ? "" : ` on ${elsewhere}`}`,
          title: chat.title,
        };
      }),
      label: "Scheduled",
      more: Math.max(soonest.length - SCHEDULED_ROWS, 0),
    },
  ];
}

/**
 * What the menu bar shows of the chats: a line summing them up, the ones
 * waiting on the person, then the ones at work, then with `schedules` the
 * scheduled ones not already listed, archived chats left out, and the icon:
 * an orange dot while one waits on the person, a green one while one works,
 * and plain otherwise, an unread chat included.
 */
export function trayView(
  chats: readonly Chat[],
  schedules?: TraySchedules,
): {
  icon: TrayIcon;
  sections: TraySection[];
  summary: string;
} {
  const listed = chats.filter((chat) => !chat.archived);
  const asks = listed.filter((chat) => chat.status === "waiting");
  const work = listed.filter((chat) => chat.status === "working");
  const scheduled = schedules
    ? scheduledSection(
        listed.filter(
          (chat) => chat.status !== "waiting" && chat.status !== "working",
        ),
        schedules,
      )
    : [];
  return {
    icon: asks.length > 0 ? "ask" : work.length > 0 ? "working" : "idle",
    sections: [
      ...section("Needs you", asks),
      ...section("Working", work),
      ...scheduled,
    ],
    summary: summaryOf(asks.length, work.length, scheduled.length),
  };
}
