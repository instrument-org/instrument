import ms from "ms";
import { isEqual, unique } from "radashi";

import { SCHEDULED_RUN_NUDGES } from "../../model-text/notes/scheduled-run-model-text";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { type Schedule } from "../../schemas/schedule";
import { type Stopper } from "../../schemas/stop-notice";
import { type LastRun, type RunAtClose } from "./last-run";
import { type RunEnd, type RunRefusal } from "./run-verdict";
import { type MemoryLevel } from "../page-lifetime";
import {
  LATE_AFTER_MS,
  missedElsewhere,
  type MissedRuns,
  missedRuns,
  type TimeSpan,
} from "./missed-runs";
import { lastRunTimeBetween, nextRunTimes, runTimes } from "./run-times";
import { runTitle } from "./schedule-words";
import { type UnfinishedRun } from "./unfinished-run";

/** The longest the timer waits before it looks at the clock again. */
const MAX_TIMER_MS = ms("60 seconds");

/** How far back a missed run time is still caught up after a sleep. */
const CATCH_UP_MS = ms("7 days");

/** The least time between two scheduled starts. */
const START_GAP_MS = ms("60 seconds");

/** How long the start queue waits before reading memory, or a dark wake, again. */
const RECHECK_MS = ms("30 seconds");

/**
 * How long memory may read low before runs start all the same: a small
 * computer can read low all day, and one run a minute is a load it can take.
 */
const LOW_MEMORY_HOLD_MS = ms("10 minutes");

/**
 * How long nothing starts after a launch or a sleep: the person may have
 * paused, stopped or changed a schedule on another computer or the phone
 * meanwhile, which reaches this one only as its sync engine catches up.
 */
const SYNC_WAIT_MS = ms("1 minute");

/** How long a run's turn may write nothing before it is interrupted. */
export const HUNG_MS = ms("15 minutes");

/**
 * How far the wall clock may move apart from the monotonic one between two
 * ticks before the scheduler says the clock changed or the computer slept.
 */
const CLOCK_SLACK_MS = ms("10 seconds");

/** How many skipped run times one run's part names, the latest kept. */
const SKIPPED_NAMED = 10;

/** A chat with a schedule, and when the schedule was last set. */
export interface ScheduledChat {
  /** The times the chat was archived, in epoch ms, oldest first: it missed no run in them. */
  archivedSpans?: readonly TimeSpan[];
  chatId: ChatId;
  schedule: Schedule;
  /** When the setting was written, in epoch ms: no run time before it is caught up, but for one waiting as it was edited. */
  setAt: number;
}

/** A run under way, by its chat and the run time it is for (none for a Run Now with none waiting). */
export interface RunUnderWay {
  chatId: ChatId;
  /** Whether it was taken up from a run of the workspace's host process that ended, which it may have crashed. */
  cutOffBefore?: true;
  due?: number;
}

/** A schedule's instructions, as a run's part takes them. */
function instructionsOf({ instructions }: Pick<Schedule, "instructions">) {
  return instructions === undefined ? {} : { instructions };
}

/** The rule's run times after `from` and at or before `to`, soonest first. */
function runTimesBetween(rule: Schedule["rule"], from: number, to: number) {
  const times: number[] = [];
  for (const time of runTimes(rule, from)) {
    if (time > to) {
      break;
    }
    times.push(time);
  }
  return times;
}

/** What a schedule's own run for `due` starts with, naming the run times `skipped` before it. */
function dueRun(
  { name, rule, ...schedule }: Schedule,
  due: number,
  skipped: readonly number[],
): ScheduledRunPart {
  return {
    by: "schedule",
    due,
    ...instructionsOf(schedule),
    name: runTitle(rule, due) ?? name,
    ...(skipped.length > 0 ? { skipped: [...skipped] } : {}),
    timeZone: rule.timeZone,
  };
}

/** What a run the person asks for starts with. */
function askedRun({ schedule }: ScheduledChat): ScheduledRunPart {
  return {
    by: "person",
    ...instructionsOf(schedule),
    name: schedule.name,
    timeZone: schedule.rule.timeZone,
  };
}

/**
 * How long after a run time another computer missed the person is told of it
 * by a notification: one from before that is only on the bar and the page.
 */
const TELL_MISSED_WITHIN_MS = ms("1 day");

/** What a run's turn starts with (the `scheduledRun` part's data). */
export interface ScheduledRunPart {
  by: "person" | "schedule";
  due?: number;
  instructions?: string;
  name: string;
  nudge?: number;
  skipped?: number[];
  timeZone: string;
}

export interface SchedulerDeps {
  deviceId: DeviceId;
  /** Holds the computer awake while the chat's run works, until the returned release. */
  holdAwake: (run: RunUnderWay) => () => void;
  /**
   * Stops a run's turn that has written nothing for {@link HUNG_MS}, as the
   * app, and leaves its chat unread: its chat's settling is never published,
   * so the run ends here.
   */
  interrupt: (chatId: ChatId) => void;
  isDarkWake: () => Promise<boolean>;
  /**
   * Whether the chat is on its way to the Trash, which runs nothing of it.
   * Once it is gone `chatRemoved` drops it, and a put back reads it again
   * (`scheduleChanged`), so its schedule picks up as it was.
   */
  isTrashed: (chatId: ChatId) => boolean;
  /** Whether anything of the chat's is under way on this computer. */
  isWorking: (chatId: ChatId) => Promise<boolean>;
  /**
   * Whether another computer that is awake has a turn of the chat under way,
   * which a run started now would wait behind. Apart from `isWorking`, since
   * a run that ended here is over whatever that computer does, and since one
   * that went to sleep or crashed partway reads as awake for minutes after.
   */
  isWorkingElsewhere: (chatId: ChatId) => Promise<boolean>;
  /**
   * How another install of the app on this same computer stands, given how
   * long this one has been up past the wait after a launch or a sleep
   * (`otherInstall`): none for another computer's device.
   */
  otherInstall: (
    device: DeviceId,
    settledMs: number,
  ) => Promise<"left" | "running" | undefined>;
  /** Has this device run the chat's schedule in place of `from`, an install on this computer that is `left`. */
  takeOver: (chatId: ChatId, from: DeviceId) => Promise<void>;
  /**
   * The time the chat's records say its run times are run through: the
   * latest one a run was for, or when the person last started one for none,
   * on any computer. Rejects when the records can't be read, which is not
   * the same as no run.
   */
  lastRunDue: (chatId: ChatId) => Promise<number | undefined>;
  /**
   * What the chat's latest run started with, for a run cut off as the
   * workspace's host process ended; rejects when the records can't be read.
   */
  lastRunPart: (chatId: ChatId) => Promise<ScheduledRunPart | undefined>;
  /**
   * When the chat last ran, whoever started it, and how that run stopped
   * short where it did. Rejects when the records can't be read.
   */
  lastRun: (chatId: ChatId) => Promise<LastRun>;
  /**
   * When the app was opened, in epoch ms, which every run of the workspace's
   * host process until it quits shares: a run time up to then passed while
   * the app was closed, and starts only when the person asks.
   */
  launchedAt: number;
  /** Every chat that has a schedule, read once at start. */
  listSchedules: () => Promise<ScheduledChat[]>;
  log: (message: string) => void;
  memoryLevel: () => Promise<MemoryLevel>;
  /**
   * How a run under way as the app closed was left; none where the chat's
   * latest run is another, as where this one never got its message written.
   * Rejects when the records can't be read.
   */
  runAtClose: (run: RunUnderWay) => Promise<RunAtClose | undefined>;
  /** Whether the chat has a card or a question up for the person. */
  isAsking: (chatId: ChatId) => Promise<boolean>;
  /** Keeps that the person skipped what these chats didn't finish, through the time given for each. */
  keepSkipped: (through: ReadonlyMap<ChatId, number>) => Promise<void>;
  /** The time each chat was skipped through (`keepSkipped`), on any computer. */
  skipped: () => Promise<ReadonlyMap<ChatId, number>>;
  /** Told whenever what `unfinishedRuns` answers may have changed. */
  unfinishedRunsChanged: () => void;
  /** Told whenever what `waitingRuns` answers may have changed, but for a run that begins, which `holdAwake` tells of. */
  waitingRunsChanged: () => void;
  /**
   * Tells the person a run stopped before it finished as the app closed, by
   * a quit or a crash, and leaves its chat unread. Nothing starts it again.
   */
  notifyCutOffByClosing: (chatId: ChatId) => void;
  /**
   * Tells the person a run failed as its turn, or a nudge's, could not
   * start: the chat has no model, or its model can't be reached.
   */
  notifyNotStarted: (chatId: ChatId) => void;
  /**
   * Tells the person a run stopped short and is nudged no more, or was
   * interrupted, and what refused it where that is why.
   */
  notifyStalled: (chatId: ChatId, refusal?: RunRefusal) => void;
  /** Lists the chat's tab group in the sidebar: its run ended waiting on the person. */
  showChat: (chatId: ChatId) => void;
  /**
   * Tells the person of the runs another computer missed while it was
   * asleep or closed (`tellOfMissedRun`); `later` where it is to be asked
   * again.
   */
  tellMissedElsewhere: (
    chatId: ChatId,
    missed: MissedRuns,
    runsOn: DeviceId,
  ) => Promise<"done" | "later">;
  /** One chat's schedule as it stands, none when it has none; rejects when it can't be read. */
  readSchedule: (chatId: ChatId) => Promise<ScheduledChat | undefined>;
  /**
   * Starts the run's turn in the chat; settles once the turn is under way,
   * which can wait behind another computer's turn for as long as that runs.
   */
  startRun: (chatId: ChatId, part: ScheduledRunPart) => Promise<void>;
  /** {@link SYNC_WAIT_MS} unless given. */
  syncWaitMs?: number;
  /**
   * How the run that just settled ended, when that can be told; `cutOff`
   * for a run taken up from a run of the workspace's host process that
   * ended, which ended whatever the run had started.
   */
  runEnd: (
    chatId: ChatId,
    cutOff: boolean,
  ) => Promise<Pick<RunEnd, "refusal" | "verdict"> | undefined>;
}

/** A chat the scheduler times, and the run times it has dealt with. */
interface Timed extends ScheduledChat {
  /** Whether what it didn't finish is left out while another computer works in it, which each look asks again. */
  busyElsewhere?: boolean;
  /** The latest run time run or skipped; none read yet. */
  handledThrough?: number;
  /**
   * The run times that waited to be run as the schedule was edited and that
   * its rule still has, oldest first: owed though they are from before `setAt`.
   */
  kept: number[];
  /** What its records say of its latest run; absent until read, and again once it may have changed. */
  lastRun?: LastRun;
  /** How many times `lastRun` was forgotten, so a read under way then isn't kept. */
  lastRunForgotten: number;
  /** Run times skipped since the last run, which the next one names. */
  skipped: number[];
}

/** A run under way, from its start to its chat settling. */
interface Running {
  /** How many times its chat has settled: only the latest one's check counts. */
  checks: number;
  lastWriteAt: number;
  nudges: number;
  part: ScheduledRunPart;
  release: () => void;
}

/** What a chat's schedule didn't finish, before anything is asked for. */
type Unfinished = Omit<UnfinishedRun, "chatId" | "progress">;

/** A start waiting its turn in the queue. */
interface Start {
  /** Whether the person asked for it, in place of a run that didn't finish. */
  asked?: true;
  chatId: ChatId;
  part: ScheduledRunPart;
  /**
   * The `setAt` of the schedule it came from, or of the edit it was kept
   * through: a start from a schedule since changed is dropped.
   */
  setAt: number;
  /** When to try one the person asked for again, on the monotonic clock, once its chat was found at work. */
  triedAgainAt?: number;
}

/**
 * Runs chats' schedules on this computer: works out each run time from the
 * stored rule, catches up the latest one missed within {@link CATCH_UP_MS}
 * while the app was open, leaves the ones missed while it was closed to the
 * person (`unfinishedRuns`), and starts runs one at a time through a queue that
 * waits out critical memory, low memory for {@link LOW_MEMORY_HOLD_MS} and a dark wake, waits {@link SYNC_WAIT_MS} after a
 * launch or a sleep and keeps {@link START_GAP_MS} between starts. A run time that comes while the
 * chat works, here or on another computer, stays owed until that turn is
 * over. One that comes while the chat's last run is under way or queued is
 * skipped and named by its next run. One waiting as its schedule is edited
 * runs by the schedule as edited, while its rule still has that time.
 * Owns nothing but timing: a run is an ordinary turn `startRun` starts.
 */
export function createScheduler(deps: SchedulerDeps) {
  const { syncWaitMs = SYNC_WAIT_MS } = deps;
  const chats = new Map<ChatId, Timed>();
  const running = new Map<ChatId, Running>();
  const queue: Start[] = [];
  /**
   * What a chat hadn't finished as a run of it started, kept until that run
   * is over and nothing it asked waits on the person.
   */
  const followed = new Map<ChatId, Unfinished>();
  let timer: NodeJS.Timeout | undefined;
  let draining = false;
  let stopped = false;
  /** Whether a chat it couldn't read, or a run owed behind a turn of its chat, is to be looked at again. */
  let looksAgain = false;
  /** On the monotonic clock, so a clock set back doesn't hold the queue. */
  let lastStartAt = Number.NEGATIVE_INFINITY;
  /** Nothing starts before this, on the monotonic clock. */
  let startsAfter = Number.NEGATIVE_INFINITY;
  /** When a look, or the queue, last read the wall clock. */
  let lastSeen: number | undefined;
  let lastTick: { mono: number; wall: number } | undefined;
  /** The time the last look dealt with run times up to. */
  let lookedThrough: number | undefined;
  let ticking: Promise<void> = Promise.resolve();

  const wait = (delay: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, delay).unref();
    });

  function arm() {
    clearTimeout(timer);
    if (stopped) {
      return;
    }
    const now = Date.now();
    let soonest = Number.POSITIVE_INFINITY;
    for (const chat of chats.values()) {
      // A time that came since the last look is one it didn't see.
      const [next] = nextRunTimes(chat.schedule.rule, lookedThrough ?? now, 1);
      if (next !== undefined) {
        soonest = Math.min(soonest, next);
      }
    }
    if (
      soonest === Number.POSITIVE_INFINITY &&
      running.size === 0 &&
      !looksAgain &&
      ![...chats.values()].some(({ busyElsewhere }) => busyElsewhere)
    ) {
      return;
    }
    timer = setTimeout(
      () => {
        void tick();
      },
      Math.max(0, Math.min(MAX_TIMER_MS, soonest - now)),
    );
    timer.unref();
  }

  function skip(chat: Timed, times: number[]) {
    chat.skipped = [...chat.skipped, ...times].slice(-SKIPPED_NAMED);
  }

  /**
   * Holds the queue after a sleep. A look and the queue each come at least
   * every MAX_TIMER_MS while there is a run to start or one under way, so a
   * longer gap is a sleep, whichever of them notices it first. A run could
   * write nothing in it either, so its silence starts over.
   */
  function noticeSleep() {
    const now = Date.now();
    if (
      lastSeen !== undefined &&
      now - lastSeen > MAX_TIMER_MS + CLOCK_SLACK_MS
    ) {
      startsAfter = performance.now() + syncWaitMs;
      for (const run of running.values()) {
        run.lastWriteAt = now;
      }
    }
    lastSeen = now;
  }

  /** Has the chat's latest run read again, since its records may say otherwise by now. */
  function forgetLastRun(chatId: ChatId) {
    const chat = chats.get(chatId);
    if (chat) {
      chat.lastRun = undefined;
      chat.lastRunForgotten += 1;
    }
    deps.unfinishedRunsChanged();
  }

  /**
   * What waits on the person of a chat: the runs missed since its last one,
   * while the app was closed or by the computer that runs it, or else how
   * that last one stopped short. None while the chat runs, is paused, or was
   * skipped through it, or while another computer works in it, whose run may
   * be the one that reads as stopped.
   */
  async function unfinishedOf(
    { chatId }: Pick<ScheduledChat, "chatId">,
    skipped: ReadonlyMap<ChatId, number>,
  ): Promise<Unfinished | undefined> {
    const chat = chats.get(chatId);
    const unfinished = chat && (await leftUnfinished(chat, skipped));
    if (!unfinished) {
      return undefined;
    }
    if (await isBusyElsewhere(chatId)) {
      chat.busyElsewhere = true;
      arm();
      return undefined;
    }
    return chats.get(chatId) === chat && !running.has(chatId)
      ? unfinished
      : undefined;
  }

  /** `unfinishedOf`, whatever another computer does in the chat. */
  async function leftUnfinished(
    chat: Timed,
    skipped: ReadonlyMap<ChatId, number>,
  ): Promise<Unfinished | undefined> {
    const { chatId } = chat;
    const isOut = () =>
      deps.isTrashed(chatId) ||
      running.has(chatId) ||
      chats.get(chatId) !== chat;
    if (chat.schedule.paused || isOut()) {
      return undefined;
    }
    let { lastRun } = chat;
    const { lastRunForgotten } = chat;
    if (lastRun === undefined) {
      try {
        lastRun = await deps.lastRun(chatId);
      } catch (error) {
        deps.log(`Could not read ${chatId}: ${String(error)}`);
        return undefined;
      }
      if (isOut()) {
        return undefined;
      }
      if (chat.lastRunForgotten === lastRunForgotten) {
        chat.lastRun = lastRun;
      }
    }
    const { archivedSpans = [], schedule } = chat;
    const { rule, runsOn } = schedule;
    const through = skipped.get(chatId) ?? Number.NEGATIVE_INFINITY;
    const after = Math.max(
      chat.setAt,
      lastRun.over ?? Number.NEGATIVE_INFINITY,
      through,
    );
    if (runsOn !== deps.deviceId) {
      // Another install's here are soon this one's, from their next time on.
      const missed =
        maySyncBeBehind() ||
        (await deps.otherInstall(runsOn, settledMs())) !== undefined
          ? undefined
          : missedElsewhere({ after, archivedSpans, now: Date.now(), rule });
      return missed && { ...missed, reason: "otherComputer" };
    }
    const missed = missedRuns({
      after,
      archivedSpans,
      launchedAt: deps.launchedAt,
      rule,
    });
    if (missed) {
      return { ...missed, reason: "appClosed" };
    }
    const stop = lastRun.stopped;
    if (!stop || stop.at <= through) {
      return undefined;
    }
    const { at, ...how } = stop;
    return { ...how, first: at, last: at };
  }

  /** What the person skipped, or nothing where that can't be read. */
  async function readSkipped() {
    try {
      return await deps.skipped();
    } catch (error) {
      deps.log(`Could not read what was skipped: ${String(error)}`);
      return new Map<ChatId, number>();
    }
  }

  /**
   * What the run the person asks for in place of one that didn't finish
   * starts with: one that was cut off or got partway carries on, as a nudge
   * does, and any other starts over.
   */
  async function askedAgain(
    chat: ScheduledChat,
    { partway, reason }: Unfinished,
  ): Promise<ScheduledRunPart> {
    const part =
      reason === "cutOff" || partway
        ? await deps.lastRunPart(chat.chatId).catch(() => undefined)
        : undefined;
    if (!part) {
      return askedRun(chat);
    }
    const { skipped: _skipped, ...rest } = part;
    return { ...rest, by: "person", nudge: 1 };
  }

  /** Whether the workspace's folder may still be catching up with other computers ({@link SYNC_WAIT_MS}). */
  function maySyncBeBehind() {
    return settledMs() < 0;
  }

  /** How long the app has been up with the computer awake, past the wait after a launch or a sleep; negative within it. */
  function settledMs() {
    return performance.now() - startsAfter;
  }

  /** Takes over a schedule left on another install of the app on this computer, which nothing else would ever run. */
  async function takeOverLeft({ chatId, schedule: { runsOn } }: Timed) {
    try {
      if ((await deps.otherInstall(runsOn, settledMs())) === "left") {
        await deps.takeOver(chatId, runsOn);
      }
    } catch (error) {
      deps.log(`Could not take over ${chatId}'s schedule: ${String(error)}`);
    }
  }

  /** Tells the person of the runs of a chat that the computer that runs it missed lately; says whether to look again to tell of them. */
  async function tellMissedElsewhere(chat: Timed): Promise<boolean> {
    try {
      const missed = await leftUnfinished(chat, await readSkipped());
      return (
        missed?.reason === "otherComputer" &&
        Date.now() - missed.last < TELL_MISSED_WITHIN_MS &&
        (await deps.tellMissedElsewhere(
          chat.chatId,
          { first: missed.first, last: missed.last },
          chat.schedule.runsOn,
        )) === "later"
      );
    } catch (error) {
      deps.log(`Could not tell of ${chat.chatId}'s run: ${String(error)}`);
      return false;
    }
  }

  /** Whether another computer works in the chat, as one that can't be read may. */
  async function isBusyElsewhere(chatId: ChatId) {
    try {
      return await deps.isWorkingElsewhere(chatId);
    } catch (error) {
      deps.log(`Could not read ${chatId}: ${String(error)}`);
      return true;
    }
  }

  /** Has the run time of a start taken from the queue owed again, as if not looked at yet. */
  function owe(chat: Timed, { due, skipped = [] }: ScheduledRunPart) {
    if (due === undefined) {
      return;
    }
    // Those skipped since it was queued come after it, so are found again too.
    chat.handledThrough = due - 1;
    chat.kept = stillRunTimes(chat, [due, ...chat.skipped, ...chat.kept]);
    chat.skipped = skipped;
    looksAgain = true;
    arm();
  }

  /** The chat's run times that have come and are owed a run, oldest first. */
  function owedTimes(
    { handledThrough, kept, schedule, setAt }: Timed,
    now: number,
  ) {
    const after = Math.max(
      now - CATCH_UP_MS,
      deps.launchedAt,
      handledThrough ?? Number.NEGATIVE_INFINITY,
    );
    return [
      ...kept.filter((time) => time > after),
      ...runTimesBetween(schedule.rule, Math.max(after, setAt), now),
    ];
  }

  /** Those of `times`, oldest first, from before the schedule was set that its rule has. */
  function stillRunTimes(
    { schedule, setAt }: ScheduledChat,
    times: readonly number[],
  ) {
    const [first] = times;
    if (first === undefined || first > setAt) {
      return [];
    }
    const has = new Set(runTimesBetween(schedule.rule, first - 1, setAt));
    return times.filter((time) => has.has(time));
  }

  /**
   * Whether `read` is the chat's schedule edited, which leaves what waits to
   * be run waiting. One that was or is paused or another computer's is not,
   * nor one with nothing changed but when it was set, as a pause and a resume
   * between two reads leave it.
   */
  function isEdit(had: ScheduledChat, read: ScheduledChat) {
    return (
      [had, read].every(
        ({ schedule }) => !schedule.paused && schedule.runsOn === deps.deviceId,
      ) && !isEqual(had.schedule, read.schedule)
    );
  }

  /**
   * The run times owed as the schedule was edited that stay so: none once
   * the latest, the one that would get the run, is no longer a run time.
   */
  function keptThrough(had: Timed, read: ScheduledChat) {
    const owed = owedTimes(had, Date.now());
    const due = owed.at(-1);
    return due !== undefined &&
      runTimesBetween(read.schedule.rule, due - 1, due).length > 0
      ? stillRunTimes(read, owed)
      : [];
  }

  /**
   * Has the chat's own start in the queue run by the schedule as it was
   * edited (`isEdited`), and takes it out where its time is no longer a run
   * time or the schedule was changed otherwise.
   */
  function updateQueued(
    { chatId, schedule, setAt }: ScheduledChat,
    isEdited: boolean,
  ) {
    const start = queue.find(
      (queued) => !queued.asked && queued.chatId === chatId,
    );
    if (!start || start.setAt === setAt) {
      return;
    }
    const { due, skipped = [] } = start.part;
    if (
      isEdited &&
      due !== undefined &&
      runTimesBetween(schedule.rule, due - 1, due).length > 0
    ) {
      // In place: the queue finds the start it is about to begin by identity.
      start.part = dueRun(schedule, due, skipped);
      start.setAt = setAt;
    } else {
      queue.splice(queue.indexOf(start), 1);
    }
  }

  /**
   * The time the chat's run times are run or skipped through, on any
   * computer. Read as each one is owed and again as its run is about to
   * start, since the person may have run or skipped it on another computer
   * meanwhile. Rejects when the chat's records can't be read.
   */
  async function readThrough(chatId: ChatId) {
    const [ran, skipped] = await Promise.all([
      deps.lastRunDue(chatId),
      readSkipped(),
    ]);
    return Math.max(
      ran ?? Number.NEGATIVE_INFINITY,
      skipped.get(chatId) ?? Number.NEGATIVE_INFINITY,
    );
  }

  /** Has the run times run or skipped on any computer (`readThrough`) count as dealt with. */
  async function readHandled(chat: Timed) {
    const through = await readThrough(chat.chatId);
    chat.handledThrough = Math.max(
      chat.handledThrough ?? Number.NEGATIVE_INFINITY,
      through,
    );
  }

  /** The chat's latest run time that has come and is owed a run. */
  function owedTime(chat: Timed, now: number) {
    return owedTimes(chat, now).at(-1);
  }

  /** Has the run times owed count as dealt with through `due`, which gets the run, the ones before it skipped. */
  function dealWith(chat: Timed, now: number, due: number) {
    skip(
      chat,
      owedTimes(chat, now).filter((time) => time < due),
    );
    chat.handledThrough = due;
    chat.kept = [];
  }

  /** What the run for `due` starts with, naming the run times skipped since the last one. */
  function runDue(chat: Timed, due: number): ScheduledRunPart {
    const { schedule, skipped } = chat;
    chat.skipped = [];
    return dueRun(schedule, due, skipped);
  }

  /**
   * Takes the run of the chat's own schedule that has come and not started,
   * from the queue or as it is owed; none where there is none, or where
   * another computer runs the schedule.
   */
  function takeWaiting(chatId: ChatId): ScheduledRunPart | undefined {
    const index = queue.findIndex(
      (start) => !start.asked && start.chatId === chatId && !isOff(start),
    );
    if (index !== -1) {
      return queue.splice(index, 1)[0]?.part;
    }
    const chat = chats.get(chatId);
    if (
      !chat ||
      chat.schedule.paused ||
      chat.schedule.runsOn !== deps.deviceId
    ) {
      return undefined;
    }
    const now = Date.now();
    const due = owedTime(chat, now);
    if (due === undefined) {
      return undefined;
    }
    dealWith(chat, now, due);
    return runDue(chat, due);
  }

  /** Deals with each chat's latest run time that has come, then sets the timer. */
  async function look() {
    const wall = Date.now();
    const mono = performance.now();
    if (
      lastTick &&
      Math.abs(wall - lastTick.wall - (mono - lastTick.mono)) > CLOCK_SLACK_MS
    ) {
      deps.log("The clock moved or the computer slept; looking again");
    }
    noticeSleep();
    lastTick = { mono, wall };
    looksAgain = false;
    for (const [chatId, run] of running) {
      if (wall - run.lastWriteAt > HUNG_MS) {
        deps.log(`Interrupting ${chatId}: nothing written for too long`);
        finish(chatId);
        deps.interrupt(chatId);
        deps.notifyStalled(chatId);
      }
    }
    const now = Date.now();
    lookedThrough = now;
    let hasElsewhere = false;
    for (const chat of chats.values()) {
      const { chatId, schedule } = chat;
      if (deps.isTrashed(chatId)) {
        continue;
      }
      if (chat.busyElsewhere && !(await isBusyElsewhere(chatId))) {
        chat.busyElsewhere = false;
        forgetLastRun(chatId);
      }
      if (schedule.runsOn !== deps.deviceId) {
        await takeOverLeft(chat);
        hasElsewhere ||= !schedule.paused;
        looksAgain = (await tellMissedElsewhere(chat)) || looksAgain;
        // A time its computer may yet tell of counts as missed only later.
        looksAgain ||=
          !schedule.paused &&
          (maySyncBeBehind() ||
            lastRunTimeBetween(
              schedule.rule,
              now - LATE_AFTER_MS - MAX_TIMER_MS,
              now,
            ) !== undefined);
        continue;
      }
      let isWorking: boolean;
      try {
        // Catching up from the setting's time could run a slot a run already
        // took, and a chat that can't be read may be working: wait for reads
        // that work.
        if (!schedule.paused && owedTime(chat, now) !== undefined) {
          await readHandled(chat);
        }
        isWorking = await deps.isWorking(chatId);
      } catch (error) {
        deps.log(`Could not read ${chatId}: ${String(error)}`);
        looksAgain = true;
        continue;
      }
      if (schedule.paused) {
        continue;
      }
      const due = owedTime(chat, now);
      if (due === undefined) {
        continue;
      }
      // Owed behind its own last run, one that takes longer than the time
      // between two would start again the moment it ends.
      const starts = queue.filter((start) => start.chatId === chatId);
      const hasRun = running.has(chatId) || starts.some(({ asked }) => !asked);
      // One the person asked for can be skipped or dropped before it starts,
      // so this one stays owed until it does.
      if (
        !hasRun &&
        (starts.length > 0 || isWorking || (await isBusyElsewhere(chatId)))
      ) {
        looksAgain = true;
        continue;
      }
      // Its schedule changed while this waited, which looks at it again.
      if (chats.get(chatId) !== chat) {
        continue;
      }
      dealWith(chat, now, due);
      if (hasRun) {
        deps.log(`Skipping ${chatId}'s run: its last one is not over`);
        skip(chat, [due]);
        continue;
      }
      queue.push({ chatId, setAt: chat.setAt, part: runDue(chat, due) });
    }
    if (hasElsewhere) {
      deps.unfinishedRunsChanged();
    }
    deps.waitingRunsChanged();
    void drain();
  }

  function tick() {
    ticking = ticking
      .then(look)
      .catch((error: unknown) => {
        deps.log(`Scheduler tick failed: ${String(error)}`);
      })
      .finally(arm);
    return ticking;
  }

  /** Starts a run unless one of the chat is under way; says whether it did. `unfinished` is what the chat hadn't finished. */
  async function begin(
    chatId: ChatId,
    part: ScheduledRunPart,
    unfinished: Unfinished | undefined,
  ) {
    if (running.has(chatId)) {
      return false;
    }
    if (unfinished) {
      followed.set(chatId, unfinished);
    }
    const run: Running = {
      checks: 0,
      lastWriteAt: Date.now(),
      nudges: part.nudge ?? 0,
      part,
      release: deps.holdAwake({ chatId, due: part.due }),
    };
    running.set(chatId, run);
    deps.unfinishedRunsChanged();
    // The timer is what notices a run that stops writing.
    arm();
    await startTurn(run, chatId, part);
    return true;
  }

  /**
   * Starts a turn of a run, its own or a nudge's. One that can't be started
   * ends the run, which the person is told of unless it ended while the
   * turn waited to start: its chat went, or the person stopped it.
   */
  async function startTurn(
    run: Running,
    chatId: ChatId,
    part: ScheduledRunPart,
  ) {
    try {
      await deps.startRun(chatId, part);
    } catch (error) {
      deps.log(`Could not start a turn of ${chatId}'s run: ${String(error)}`);
      if (running.get(chatId) === run) {
        finish(chatId);
        deps.notifyNotStarted(chatId);
      }
    }
  }

  /** Whether a start's schedule has since changed, been paused or moved, or its chat is gone. */
  function isOff({ asked, chatId, setAt }: Start) {
    const chat = chats.get(chatId);
    return (
      !chat ||
      chat.setAt !== setAt ||
      chat.schedule.paused ||
      deps.isTrashed(chatId) ||
      (!asked && chat.schedule.runsOn !== deps.deviceId)
    );
  }

  /** Whether anything of the chat's is under way, here or on another computer, as in one that can't be read may be. */
  async function isBusy(chatId: ChatId) {
    return (
      (await deps.isWorking(chatId).catch(() => true)) ||
      (await isBusyElsewhere(chatId))
    );
  }

  /** Whether a queued run's time was run or skipped on another computer since it was queued. */
  async function isDealtWith({ due }: ScheduledRunPart, chatId: ChatId) {
    try {
      return due !== undefined && due <= (await readThrough(chatId));
    } catch (error) {
      // It was read as the run was queued.
      deps.log(`Could not read ${chatId}: ${String(error)}`);
      return false;
    }
  }

  /** The first start in the queue that isn't waiting to be tried again. */
  function nextStart() {
    return queue.find(
      ({ triedAgainAt = Number.NEGATIVE_INFINITY }) =>
        triedAgainAt <= performance.now(),
    );
  }

  /**
   * Starts what the queue holds, first in first out, one at a time; one the
   * person asked for whose chat is at work lets the others by until it is over.
   */
  async function drain() {
    if (draining) {
      return;
    }
    draining = true;
    /** Since when, on the monotonic clock, memory has read low at every look, and since when it has held the queue. */
    let lowSince: number | undefined;
    let heldSince: number | undefined;
    try {
      while (queue.length > 0 && !stopped) {
        noticeSleep();
        const next = nextStart();
        if (!next) {
          await wait(RECHECK_MS);
          continue;
        }
        // The wait is for changes made elsewhere, and the person is here.
        const held = next.asked ? 0 : startsAfter - performance.now();
        if (held > 0) {
          await wait(held);
          continue;
        }
        const memory = await deps.memoryLevel();
        const now = performance.now();
        lowSince = memory === "low" ? (lowSince ?? now) : undefined;
        if (
          memory === "critical" ||
          (lowSince !== undefined && now - lowSince < LOW_MEMORY_HOLD_MS)
        ) {
          if (heldSince === undefined) {
            deps.log(`Holding scheduled runs: memory is ${memory}`);
            heldSince = now;
          }
          await wait(RECHECK_MS);
          continue;
        }
        if (heldSince !== undefined) {
          const minutes = Math.round((now - heldSince) / ms("1 minute"));
          deps.log(
            `Starting scheduled runs again after ${minutes} minutes: memory is ${memory}`,
          );
          heldSince = undefined;
        }
        const sinceLast = performance.now() - lastStartAt;
        if (sinceLast < START_GAP_MS) {
          await wait(START_GAP_MS - sinceLast);
          continue;
        }
        if (await deps.isDarkWake()) {
          await wait(RECHECK_MS);
          continue;
        }
        const start = nextStart();
        if (!start) {
          continue;
        }
        const { asked, chatId } = start;
        // Read while it is in the queue, where a Run Now can still take it.
        const mayStart = !isOff(start) && !running.has(chatId);
        const isChatBusy = mayStart && (await isBusy(chatId));
        const wasDealtWith =
          mayStart &&
          !asked &&
          !isChatBusy &&
          (await isDealtWith(start.part, chatId));
        if (asked && isChatBusy) {
          start.triedAgainAt = performance.now() + RECHECK_MS;
          continue;
        }
        if (start.triedAgainAt !== undefined) {
          // What was read while its chat was at work says no run stopped.
          forgetLastRun(chatId);
        }
        const unfinished = asked
          ? await unfinishedOf(start, await readSkipped())
          : undefined;
        // From here to its beginning nothing is waited for, so a run that
        // starts goes from waiting to under way at once.
        const index = queue.indexOf(start);
        if (index === -1) {
          continue;
        }
        queue.splice(index, 1);
        // Read only here: an edit of the schedule meanwhile changes it.
        const { part } = start;
        const chat = chats.get(chatId);
        if (
          !chat ||
          isOff(start) ||
          // It ran while this waited its turn, or the person took it up or skipped it.
          wasDealtWith ||
          (asked && !unfinished)
        ) {
          deps.unfinishedRunsChanged();
          deps.waitingRunsChanged();
          continue;
        }
        if (!asked && isChatBusy) {
          owe(chat, part);
          deps.unfinishedRunsChanged();
          continue;
        }
        if (running.has(chatId)) {
          skip(chat, part.due === undefined ? [] : [part.due]);
          deps.unfinishedRunsChanged();
          continue;
        }
        // Not waited for: one that waits holds up none of the others.
        void begin(chatId, part, unfinished);
        lastStartAt = performance.now();
        if (asked) {
          // Takes the place of a run time owed behind it, however soon it ends.
          void tick();
        }
      }
    } finally {
      draining = false;
    }
  }

  /** Ends a run; one that ended waiting on the person (`asks`) is followed until they answer. */
  function finish(chatId: ChatId, { asks = false }: { asks?: boolean } = {}) {
    const run = running.get(chatId);
    running.delete(chatId);
    run?.release();
    if (!asks) {
      followed.delete(chatId);
    }
    forgetLastRun(chatId);
  }

  /**
   * Checks how a run whose chat settled ended, and nudges it on or lets it
   * go; `cutOff` for a run taken up from a run of the host process that
   * ended, which is nudged on only the `first` time: one whose own work ends
   * the host would otherwise use up every start of it.
   */
  async function checkRun(
    chatId: ChatId,
    by: Stopper | undefined,
    cutOff?: "again" | "first",
  ) {
    const run = running.get(chatId);
    if (!run) {
      if (followed.has(chatId) && !(await deps.isAsking(chatId))) {
        followed.delete(chatId);
      }
      forgetLastRun(chatId);
      return;
    }
    // The person's Stop ends the run: nudging it would undo their stop.
    if (by === "person") {
      finish(chatId);
      return;
    }
    run.checks += 1;
    const check = run.checks;
    // The run ended while its check was read (its chat went, or the person
    // stopped it), or its chat settled again, which has a check of its own.
    const isPast = () => running.get(chatId) !== run || run.checks !== check;
    const end = await deps
      .runEnd(chatId, cutOff !== undefined)
      .catch(() => undefined);
    if (isPast()) {
      return;
    }
    if (end?.verdict !== "stalled") {
      finish(chatId, { asks: end?.verdict === "waiting" });
      if (end?.verdict === "waiting") {
        deps.showChat(chatId);
      }
      return;
    }
    // A nudge would only be refused again.
    if (end.refusal !== undefined) {
      deps.log(`${chatId}'s run was refused: ${end.refusal}`);
      finish(chatId);
      deps.notifyStalled(chatId, end.refusal);
      return;
    }
    if (cutOff === "again" || run.nudges >= SCHEDULED_RUN_NUDGES) {
      deps.log(
        cutOff === "again"
          ? `${chatId}'s run was cut off a second time`
          : `${chatId}'s run stalled after every nudge`,
      );
      finish(chatId);
      deps.notifyStalled(chatId);
      return;
    }
    // The person got the chat working since: its next settling is checked.
    const isWorking = await deps.isWorking(chatId).catch(() => false);
    if (isWorking || isPast()) {
      return;
    }
    run.nudges += 1;
    run.lastWriteAt = Date.now();
    const { skipped: _skipped, ...part } = run.part;
    await startTurn(run, chatId, { ...part, nudge: run.nudges });
  }

  /**
   * Whether a run that was under way here is still this computer's to see to:
   * its schedule runs here, or the person started it (for no run time), here
   * whichever computer the schedule runs on.
   */
  function isOwnRun({ chatId, due }: Pick<RunUnderWay, "chatId" | "due">) {
    const chat = chats.get(chatId);
    return (
      chat !== undefined &&
      (due === undefined || chat.schedule.runsOn === deps.deviceId)
    );
  }

  /**
   * What comes of a run that was under way as the app closed: the person is
   * told once where it stopped short, and nothing starts it again. Whether
   * one whose last reply is whole was done, or left tasks or commands at
   * work that ended with the app, is for its check to say.
   */
  async function settleClosedOn(run: RunUnderWay) {
    const { chatId } = run;
    const isOver = () => !isOwnRun(run) || deps.isTrashed(chatId);
    if (isOver()) {
      return;
    }
    const left = await deps.runAtClose(run);
    if (left === undefined || left === "answered") {
      return;
    }
    const verdict =
      left === "cutOff"
        ? "stalled"
        : (await deps.runEnd(chatId, true).catch(() => undefined))?.verdict;
    if (isOver()) {
      return;
    }
    if (verdict === "stalled") {
      deps.log(`${chatId}'s run was cut off as the app closed`);
      deps.notifyCutOffByClosing(chatId);
    } else if (verdict === "waiting") {
      deps.showChat(chatId);
    }
  }

  return {
    /**
     * Starts timing every schedule there is, and takes up the runs of
     * `cutOff`, the runs under way in a run of the workspace's host process
     * that ended: each whose chat's latest run is for the same run time, as
     * a run whose chat just settled, its check told it was cut off, so one
     * that stopped short is nudged on, its nudges counted from where it
     * was, or ended if it was cut off before (`cutOffBefore`), and one that
     * finished is let go. One whose turn never began is owed, and caught up
     * as any run time no run started for. The runs of `closedOn`, under way
     * as the app last closed, are told of and never taken up.
     */
    async start(
      cutOff: readonly RunUnderWay[] = [],
      closedOn: readonly RunUnderWay[] = [],
    ) {
      startsAfter = performance.now() + syncWaitMs;
      for (const chat of await deps.listSchedules()) {
        chats.set(chat.chatId, {
          ...chat,
          kept: [],
          lastRunForgotten: 0,
          skipped: [],
        });
      }
      const takenUp = await Promise.all(
        cutOff.map(async ({ chatId, cutOffBefore, due }) => {
          const part = isOwnRun({ chatId, due })
            ? await deps.lastRunPart(chatId).catch((error: unknown) => {
                deps.log(`Could not read ${chatId}'s run: ${String(error)}`);
                return undefined;
              })
            : undefined;
          if (!part || part.due !== due || running.has(chatId)) {
            return undefined;
          }
          running.set(chatId, {
            checks: 0,
            lastWriteAt: Date.now(),
            nudges: part.nudge ?? 0,
            part,
            release: deps.holdAwake({ chatId, cutOffBefore: true, due }),
          });
          return { chatId, cutOff: cutOffBefore ? "again" : "first" } as const;
        }),
      );
      for (const run of takenUp) {
        if (run !== undefined) {
          const { chatId } = run;
          void checkRun(chatId, undefined, run.cutOff).catch(
            (error: unknown) => {
              deps.log(`Could not settle ${chatId}'s run: ${String(error)}`);
            },
          );
        }
      }
      for (const run of closedOn) {
        void settleClosedOn(run).catch((error: unknown) => {
          deps.log(`Could not read ${run.chatId}'s run: ${String(error)}`);
        });
      }
      deps.unfinishedRunsChanged();
      await tick();
    },
    /** Reads one chat's schedule again, after its settings changed. */
    async scheduleChanged(chatId: ChatId) {
      let read: ScheduledChat | undefined;
      try {
        read = await deps.readSchedule(chatId);
      } catch (error) {
        // An unreadable setting is not a removed schedule: keep timing the
        // one read last, until a read works.
        deps.log(`Could not read ${chatId}'s schedule: ${String(error)}`);
        return;
      }
      const had = chats.get(chatId);
      if (!read) {
        if (had) {
          chats.delete(chatId);
          deps.unfinishedRunsChanged();
          await tick();
        }
        return;
      }
      if (
        had?.setAt === read.setAt &&
        had.schedule.runsOn === read.schedule.runsOn
      ) {
        return;
      }
      const isEdited = had !== undefined && isEdit(had, read);
      updateQueued(read, isEdited);
      chats.set(chatId, {
        ...read,
        handledThrough: had?.handledThrough,
        kept: isEdited ? keptThrough(had, read) : [],
        lastRunForgotten: 0,
        skipped: had?.skipped ?? [],
      });
      deps.unfinishedRunsChanged();
      await tick();
    },
    chatRemoved(chatId: ChatId) {
      chats.delete(chatId);
      finish(chatId);
      queue.splice(
        0,
        queue.length,
        ...queue.filter((start) => start.chatId !== chatId),
      );
    },
    /** The chat came to rest: a run of it is over, or nudged on. */
    settled(chatId: ChatId, by?: Stopper) {
      return checkRun(chatId, by);
    },
    /**
     * Something of the chat was written, which a run under way counts as
     * alive; `isLive` where only the running turn's memory has it yet.
     */
    wrote(chatId: ChatId, isLive = false) {
      const run = running.get(chatId);
      if (run) {
        run.lastWriteAt = Date.now();
      } else if (!isLive && chats.get(chatId)?.lastRun) {
        forgetLastRun(chatId);
      }
    },
    /** The computer woke: looks at every schedule at once. */
    woke() {
      return tick();
    },
    /**
     * The person's Run Now, or Run Once on This Computer where the schedule
     * runs on another: starts a run here at once, past the queue, unless the
     * chat is working or being trashed. Where the schedule's own run waits
     * its turn here, this is that run. Any other is for no run time: the
     * computer that runs the schedule still runs each one after it, and
     * none it has yet to run from before it.
     */
    async runNow(chatId: ChatId) {
      const chat = chats.get(chatId) ?? (await deps.readSchedule(chatId));
      if (
        !chat ||
        deps.isTrashed(chatId) ||
        running.has(chatId) ||
        (await deps.isWorking(chatId))
      ) {
        return false;
      }
      const unfinished = await unfinishedOf(chat, await readSkipped());
      const timed = chats.get(chatId);
      if (timed) {
        await readHandled(timed).catch((error: unknown) => {
          deps.log(`Could not read ${chatId}: ${String(error)}`);
        });
      }
      if (running.has(chatId)) {
        return false;
      }
      const waiting = takeWaiting(chatId);
      return begin(
        chatId,
        waiting ? { ...waiting, by: "person" } : askedRun(chat),
        unfinished,
      );
    },
    /**
     * Every chat with a run that didn't finish and waits on the person, and
     * each whose run started since, until that run is over.
     */
    async unfinishedRuns(): Promise<UnfinishedRun[]> {
      const skipped = await readSkipped();
      const found = await Promise.all(
        [...chats.values()].map(
          async ({ chatId }): Promise<undefined | UnfinishedRun> => {
            const since = followed.get(chatId);
            if (since) {
              return {
                ...since,
                chatId,
                progress: running.has(chatId) ? "running" : "asking",
              };
            }
            const unfinished = await unfinishedOf({ chatId }, skipped);
            return (
              unfinished && {
                ...unfinished,
                chatId,
                // The schedule's own start is its next run, not this one.
                ...(queue.some(
                  (start) => start.asked && start.chatId === chatId,
                ) && { progress: "starting" }),
              }
            );
          },
        ),
      );
      return found.filter((run) => run !== undefined);
    },
    /**
     * The person's yes to running what these chats didn't finish: each that
     * still has something gets one run, as they ask, through the queue, ahead
     * of the runs no one asked for.
     */
    async runMissed(chatIds: readonly ChatId[]) {
      const skipped = await readSkipped();
      const starts: Start[] = [];
      for (const chatId of new Set(chatIds)) {
        const unfinished = await unfinishedOf({ chatId }, skipped);
        const chat = chats.get(chatId);
        if (chat && unfinished) {
          starts.push({
            asked: true,
            chatId,
            part: await askedAgain(chat, unfinished),
            setAt: chat.setAt,
          });
        }
      }
      const isNew = ({ chatId }: Start) =>
        !queue.some((start) => start.asked && start.chatId === chatId);
      queue.splice(
        queue.filter(({ asked }) => asked).length,
        0,
        ...starts.filter(isNew),
      );
      deps.unfinishedRunsChanged();
      deps.waitingRunsChanged();
      void drain();
    },
    /**
     * The person's no to running what these chats didn't finish, which takes
     * back a run of it still waiting its turn. Their next runs come as ever.
     */
    async skipUnfinished(chatIds: readonly ChatId[]) {
      const asked = new Set(chatIds);
      queue.splice(
        0,
        queue.length,
        ...queue.filter((start) => !start.asked || !asked.has(start.chatId)),
      );
      const skipped = await readSkipped();
      const through = new Map<ChatId, number>();
      for (const chatId of asked) {
        followed.delete(chatId);
        const unfinished = await unfinishedOf({ chatId }, skipped);
        if (unfinished) {
          through.set(
            chatId,
            unfinished.reason === "otherComputer"
              ? Date.now() - LATE_AFTER_MS
              : unfinished.last,
          );
        }
      }
      if (through.size > 0) {
        await deps.keepSkipped(through);
      }
      deps.unfinishedRunsChanged();
      deps.waitingRunsChanged();
    },
    /**
     * Whether a run is under way, waits its turn to start or is owed: one the
     * app closing now would cut off, or leave to the person as missed. A chat
     * that can't be read counts as owing none, so it holds nothing up for good.
     */
    async hasRunOwed(): Promise<boolean> {
      if (running.size > 0 || queue.some((start) => !isOff(start))) {
        return true;
      }
      const now = Date.now();
      for (const chat of chats.values()) {
        const { chatId, schedule } = chat;
        const isOwed = () => owedTime(chat, now) !== undefined;
        if (
          schedule.paused ||
          schedule.runsOn !== deps.deviceId ||
          deps.isTrashed(chatId) ||
          !isOwed()
        ) {
          continue;
        }
        try {
          await readHandled(chat);
        } catch {
          continue;
        }
        if (isOwed()) {
          return true;
        }
      }
      return false;
    },
    /**
     * The chats whose run has come and not begun, in the queue or owed, as
     * the last look and the clock have it: the app closing now would leave
     * it to the person as missed.
     */
    waitingRuns(): ChatId[] {
      const now = Date.now();
      return unique([
        ...queue.filter((start) => !isOff(start)).map(({ chatId }) => chatId),
        ...[...chats.values()]
          .filter(
            (chat) =>
              !chat.schedule.paused &&
              chat.schedule.runsOn === deps.deviceId &&
              !deps.isTrashed(chat.chatId) &&
              owedTime(chat, now) !== undefined,
          )
          .map(({ chatId }) => chatId),
      ]);
    },
    /** Whether other computers' changes may still be on their way ({@link SYNC_WAIT_MS}). */
    isCatchingUp: maySyncBeBehind,
    /** Whether a run of the chat is under way, from its start to its settling. */
    isRunning(chatId: ChatId) {
      return running.has(chatId);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      for (const chatId of running.keys()) {
        finish(chatId);
      }
    },
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;
