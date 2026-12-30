import ms from "ms";

import { SCHEDULED_RUN_NUDGES } from "../../model-text/notes/scheduled-run-model-text";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { type Schedule } from "../../schemas/schedule";
import { type Stopper } from "../../schemas/stop-notice";
import { type RunAtClose } from "./last-run";
import { type RunEnd, type RunRefusal } from "./run-verdict";
import { type MemoryLevel } from "../page-lifetime";
import { missedRuns, type MissedRuns } from "./missed-runs";
import { lastRunTimeBetween, nextRunTimes, runTimes } from "./run-times";
import { runTitle } from "./schedule-words";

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
  chatId: ChatId;
  schedule: Schedule;
  /** When the setting was written, in epoch ms: no run time before it is caught up. */
  setAt: number;
}

/** A chat's runs missed while the app was closed, for the person to run or leave. */
export interface MissedChatRuns extends MissedRuns {
  chatId: ChatId;
  /** Whether a run of the chat is waiting its turn in the queue. */
  isStarting: boolean;
  /** Why they didn't run: the app was closed. */
  reason: "appClosed";
}

/** A run under way, by its chat and the run time it is for (none for Run Now). */
export interface RunUnderWay {
  chatId: ChatId;
  /** Whether it was taken up from a run of the workspace's host process that ended, which it may have crashed. */
  cutOffBefore?: true;
  due?: number;
}

/** A schedule's instructions, as a run's part takes them. */
function instructionsOf({ instructions }: Schedule) {
  return instructions === undefined ? {} : { instructions };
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
   * The latest run time the chat's records say a run was for; rejects when
   * the records can't be read, which is not the same as no run.
   */
  lastRunDue: (chatId: ChatId) => Promise<number | undefined>;
  /**
   * What the chat's latest run started with, for a run cut off as the
   * workspace's host process ended; rejects when the records can't be read.
   */
  lastRunPart: (chatId: ChatId) => Promise<ScheduledRunPart | undefined>;
  /**
   * When the chat last ran, whoever started it: the run times up to then are
   * behind it. Rejects when the records can't be read.
   */
  lastRunOver: (chatId: ChatId) => Promise<number | undefined>;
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
  /** Told whenever what `missedRuns` answers may have changed. */
  missedRunsChanged: () => void;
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
  /** The latest run time run or skipped; none read yet. */
  handledThrough?: number;
  /** The runs missed while the app was closed, `null` for none; absent until read. */
  missed?: MissedRuns | null;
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

/** A start waiting its turn in the queue. */
interface Start {
  chatId: ChatId;
  part: ScheduledRunPart;
  /** The `setAt` of the schedule it came from: a start from one since changed is dropped. */
  setAt: number;
}

/**
 * Runs chats' schedules on this computer: works out each run time from the
 * stored rule, catches up the latest one missed within {@link CATCH_UP_MS}
 * while the app was open, leaves the ones missed while it was closed to the
 * person (`missedRuns`), and starts runs one at a time through a queue that
 * waits out critical memory, low memory for {@link LOW_MEMORY_HOLD_MS} and a dark wake, waits {@link SYNC_WAIT_MS} after a
 * launch or a sleep and keeps {@link START_GAP_MS} between starts. A run time that comes while the
 * chat works, here or on another computer, stays owed until that turn is
 * over. One that comes while the chat's last run is under way or queued is
 * skipped and named by its next run.
 * Owns nothing but timing: a run is an ordinary turn `startRun` starts.
 */
export function createScheduler(deps: SchedulerDeps) {
  const { syncWaitMs = SYNC_WAIT_MS } = deps;
  const chats = new Map<ChatId, Timed>();
  const running = new Map<ChatId, Running>();
  const queue: Start[] = [];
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
      !looksAgain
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

  /**
   * The runs a chat missed while the app was closed, with none since; none
   * while the chat runs, or where its schedule starts none here.
   */
  async function missedOf(chat: Timed): Promise<MissedRuns | undefined> {
    const { chatId, schedule, setAt } = chat;
    const runsHere = () =>
      schedule.runsOn === deps.deviceId &&
      !schedule.paused &&
      !deps.isTrashed(chatId) &&
      !running.has(chatId);
    if (!runsHere()) {
      return undefined;
    }
    if (chat.missed === undefined) {
      try {
        const lastRunOver = await deps.lastRunOver(chatId);
        chat.missed =
          missedRuns({
            after: Math.max(setAt, lastRunOver ?? Number.NEGATIVE_INFINITY),
            launchedAt: deps.launchedAt,
            rule: schedule.rule,
          }) ?? null;
      } catch (error) {
        deps.log(`Could not read ${chatId}: ${String(error)}`);
        return undefined;
      }
    }
    return runsHere() ? (chat.missed ?? undefined) : undefined;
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
    chat.skipped = skipped;
    looksAgain = true;
    arm();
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
    for (const chat of chats.values()) {
      const { chatId, schedule } = chat;
      if (schedule.runsOn !== deps.deviceId || deps.isTrashed(chatId)) {
        continue;
      }
      let isWorking: boolean;
      try {
        // Catching up from the setting's time could run a slot a run already
        // took, and a chat that can't be read may be working: wait for reads
        // that work.
        chat.handledThrough ??= await deps.lastRunDue(chatId);
        isWorking = await deps.isWorking(chatId);
      } catch (error) {
        deps.log(`Could not read ${chatId}: ${String(error)}`);
        looksAgain = true;
        continue;
      }
      if (schedule.paused) {
        continue;
      }
      const from = Math.max(
        now - CATCH_UP_MS,
        deps.launchedAt,
        chat.setAt,
        chat.handledThrough ?? Number.NEGATIVE_INFINITY,
      );
      const due = lastRunTimeBetween(schedule.rule, from, now);
      if (due === undefined) {
        continue;
      }
      // Owed behind its own last run, one that takes longer than the time
      // between two would start again the moment it ends.
      const hasRun =
        running.has(chatId) || queue.some((start) => start.chatId === chatId);
      if (!hasRun && (isWorking || (await isBusyElsewhere(chatId)))) {
        looksAgain = true;
        continue;
      }
      const missed: number[] = [];
      for (const time of runTimes(schedule.rule, from)) {
        if (time >= due) {
          break;
        }
        missed.push(time);
      }
      skip(chat, missed);
      chat.handledThrough = due;
      if (hasRun) {
        deps.log(`Skipping ${chatId}'s run: its last one is not over`);
        skip(chat, [due]);
        continue;
      }
      const skipped = chat.skipped;
      chat.skipped = [];
      queue.push({
        chatId,
        setAt: chat.setAt,
        part: {
          by: "schedule",
          due,
          ...instructionsOf(schedule),
          name: runTitle(schedule.rule, due) ?? schedule.name,
          ...(skipped.length > 0 ? { skipped } : {}),
          timeZone: schedule.rule.timeZone,
        },
      });
    }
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

  /** Starts a run unless one of the chat is under way; says whether it did. */
  async function begin(chatId: ChatId, part: ScheduledRunPart) {
    if (running.has(chatId)) {
      return false;
    }
    const run: Running = {
      checks: 0,
      lastWriteAt: Date.now(),
      nudges: 0,
      part,
      release: deps.holdAwake({ chatId, due: part.due }),
    };
    running.set(chatId, run);
    deps.missedRunsChanged();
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

  /** Starts what the queue holds, first in first out, one at a time. */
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
        // The wait is for changes made elsewhere, and the person is here.
        const held =
          queue[0]?.part.by === "person" ? 0 : startsAfter - performance.now();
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
        const start = queue.shift();
        if (!start) {
          break;
        }
        const chat = chats.get(start.chatId);
        if (
          !chat ||
          chat.setAt !== start.setAt ||
          chat.schedule.paused ||
          chat.schedule.runsOn !== deps.deviceId ||
          deps.isTrashed(start.chatId) ||
          // It ran while this waited its turn.
          (start.part.by === "person" && (await missedOf(chat)) === undefined)
        ) {
          deps.missedRunsChanged();
          continue;
        }
        if (
          !running.has(start.chatId) &&
          // One that can't be read may be working.
          ((await deps.isWorking(start.chatId).catch(() => true)) ||
            (await isBusyElsewhere(start.chatId)))
        ) {
          owe(chat, start.part);
          deps.missedRunsChanged();
          continue;
        }
        if (running.has(start.chatId)) {
          skip(chat, start.part.due === undefined ? [] : [start.part.due]);
          deps.missedRunsChanged();
          continue;
        }
        // Not waited for: one that waits holds up none of the others.
        void begin(start.chatId, start.part);
        lastStartAt = performance.now();
      }
    } finally {
      draining = false;
    }
  }

  function finish(chatId: ChatId) {
    const run = running.get(chatId);
    running.delete(chatId);
    run?.release();
    delete chats.get(chatId)?.missed;
    deps.missedRunsChanged();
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
      finish(chatId);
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
        chats.set(chat.chatId, { ...chat, skipped: [] });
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
      deps.missedRunsChanged();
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
          deps.missedRunsChanged();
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
      chats.set(chatId, {
        ...read,
        handledThrough: had?.handledThrough,
        skipped: had?.skipped ?? [],
      });
      deps.missedRunsChanged();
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
    /** Something of the chat was written, which a run under way counts as alive. */
    wrote(chatId: ChatId) {
      const run = running.get(chatId);
      if (run) {
        run.lastWriteAt = Date.now();
      }
    },
    /** The computer woke: looks at every schedule at once. */
    woke() {
      return tick();
    },
    /**
     * The person's Run Now, or Run Once on This Computer where the schedule
     * runs on another: starts a run here at once, past the queue, unless the
     * chat is working or being trashed. It is for no run time, so the
     * computer that runs the schedule neither skips one for it nor runs one
     * again.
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
      return begin(chatId, askedRun(chat));
    },
    /** Every chat that missed a run while the app was closed and has had none since. */
    async missedRuns(): Promise<MissedChatRuns[]> {
      const found = await Promise.all(
        [...chats.values()].map(async (chat) => {
          const missed = await missedOf(chat);
          return (
            missed && {
              ...missed,
              chatId: chat.chatId,
              isStarting: queue.some((start) => start.chatId === chat.chatId),
              reason: "appClosed" as const,
            }
          );
        }),
      );
      return found.filter((missed) => missed !== undefined);
    },
    /**
     * The person's yes to running what these chats missed: each that still
     * missed a run gets one, as a Run Now, through the queue, ahead of the
     * runs no one asked for.
     */
    async runMissed(chatIds: readonly ChatId[]) {
      const starts: Start[] = [];
      for (const chatId of new Set(chatIds)) {
        const chat = chats.get(chatId);
        if (chat && (await missedOf(chat))) {
          starts.push({ chatId, part: askedRun(chat), setAt: chat.setAt });
        }
      }
      queue.unshift(...starts);
      deps.missedRunsChanged();
      void drain();
    },
    /**
     * Whether the workspace's folder may still be catching up with other
     * computers after a launch or a sleep ({@link SYNC_WAIT_MS}).
     */
    maySyncBeBehind() {
      noticeSleep();
      return performance.now() < startsAfter;
    },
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
