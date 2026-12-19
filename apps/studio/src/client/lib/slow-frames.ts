import { rpcClient } from "@/client/rpc/client";
import { type SlowFrames } from "@/shared/slow-frames";

import { startRollingProfile, timeInSpans } from "./frame-profiler";
import {
  createInteractionTally,
  EVENT_THRESHOLD_MS,
  type EventEntry,
  type FrameOf,
} from "./slow-interactions";

/** How long a stretch lasts, from its first slow frame to its report. */
export const STRETCH_MS = 5 * 60_000;

/** A frame this long is the computer asleep or the process held. */
const HELD_MS = 10_000;

/** Event Timing's entries of 16 ms or longer; TypeScript's DOM types leave the threshold out. */
const EVENTS: PerformanceObserverInit & { durationThreshold: number } = {
  durationThreshold: EVENT_THRESHOLD_MS,
  type: "event",
};

/** How long one part of a script's name may be. */
const MAX_NAME_LENGTH = 48;

/** The parts of `PerformanceLongAnimationFrameTiming` read here, which TypeScript's DOM types leave out. */
export type LongFrame = {
  blockingDuration: number;
  duration: number;
  /** When the first click, press or key the frame handled came in; 0 for none. */
  firstUIEventTimestamp: number;
  scripts: readonly {
    duration: number;
    forcedStyleAndLayoutDuration: number;
    invoker: string;
    invokerType: string;
    sourceFunctionName: string;
    sourceURL: string;
  }[];
  startTime: number;
  /** 0 for a frame that drew nothing. */
  styleAndLayoutStart: number;
};

/**
 * Tells main about the frames this window took 50 ms or longer to draw, and
 * the interactions it was slow to answer (`slow-interactions.ts`), once every
 * five minutes at most and never for a stretch without either. Chromium finds
 * both itself, so a window that keeps up runs nothing here. A page in the
 * in-app browser is a process of its own, whose frames and input are not
 * among them.
 *
 * While profiling is on (the `frame_profiler` flag), a sampling profile runs
 * beside it, and each stretch also names the components and hooks the
 * samples taken in its slow frames fell under (`frame-profiler.ts`).
 */
export function watchSlowFrames() {
  let slow: LongFrame[] = [];
  let sampled: Map<string, number> | undefined;
  let profile: ReturnType<typeof startRollingProfile>;
  const readProfile = (
    trace: Parameters<typeof timeInSpans>[0],
    intervalMs: number,
  ) => {
    if (sampled === undefined) {
      return;
    }
    for (const [name, ms] of timeInSpans(trace, slow, intervalMs)) {
      sampled.set(name, (sampled.get(name) ?? 0) + ms);
    }
  };
  const interactions = createInteractionTally();
  let isStretching = false;
  const startStretch = () => {
    if (isStretching) {
      return;
    }
    isStretching = true;
    // oxlint-disable-next-line studio/no-loose-timers -- the window reports for as long as it lives, and a stretch's frames go out whatever comes after
    setTimeout(() => {
      void (async () => {
        // The profile running now has the stretch's last samples.
        await profile?.flush();
        const namesScripts = /^https?:$/.test(location.protocol);
        const frames = slow;
        const stretch =
          frames.length > 0
            ? summarizeSlowFrames(frames, namesScripts, sampled)
            : undefined;
        const answered = interactions.isEmpty()
          ? undefined
          : interactions.take(frameOfInput(frames, namesScripts));
        slow = [];
        isStretching = false;
        if (sampled !== undefined) {
          sampled = new Map();
        }
        if (stretch) {
          await rpcClient.window.noteSlowFrames.call(stretch);
        }
        if (answered) {
          await rpcClient.window.noteSlowInteractions.call(answered);
        }
      })().catch(() => {
        // A line for the log alone; the next stretch sends its own.
      });
    }, STRETCH_MS);
  };
  new PerformanceObserver((list) => {
    // The type asked for below is the only one the observer is given.
    const frames = list.getEntries() as unknown as LongFrame[];
    slow.push(...frames.filter((frame) => frame.duration < HELD_MS));
    if (slow.length > 0) {
      startStretch();
    }
  }).observe({ type: "long-animation-frame" });
  new PerformanceObserver((list) => {
    // The type asked for below is the only one the observer is given.
    if (interactions.add(list.getEntries() as unknown as EventEntry[])) {
      startStretch();
    }
  }).observe(EVENTS);
  return {
    /** Starts or stops the sampling profile beside the frames. */
    setProfiling: (on: boolean) => {
      if (on === (profile !== undefined)) {
        return;
      }
      if (on) {
        sampled = new Map();
        profile = startRollingProfile(readProfile);
        if (profile === undefined) {
          sampled = undefined;
        }
        return;
      }
      const ending = profile;
      profile = undefined;
      sampled = undefined;
      void ending?.stop();
    },
  };
}

/** Adds up one stretch's slow frames and names the scripts that took the most time. */
export function summarizeSlowFrames(
  slow: readonly LongFrame[],
  namesScripts: boolean,
  sampled?: ReadonlyMap<string, number>,
): SlowFrames {
  const scripts = new Map<
    string,
    { forcedLayoutMs: number; ms: number; runs: number }
  >();
  let scriptMs = 0;
  let layoutMs = 0;
  for (const frame of slow) {
    if (frame.styleAndLayoutStart > 0) {
      layoutMs += frame.startTime + frame.duration - frame.styleAndLayoutStart;
    }
    for (const script of frame.scripts) {
      scriptMs += script.duration;
      const name = nameOf(script);
      const total = scripts.get(name) ?? { forcedLayoutMs: 0, ms: 0, runs: 0 };
      total.forcedLayoutMs += script.forcedStyleAndLayoutDuration;
      total.ms += script.duration;
      total.runs += 1;
      scripts.set(name, total);
    }
  }
  const sum = (of: (frame: LongFrame) => number) =>
    Math.round(slow.reduce((total, frame) => total + of(frame), 0));
  const totalMs = sum((frame) => frame.duration);
  return {
    blockingMs: sum((frame) => frame.blockingDuration),
    frames: slow.length,
    layoutMs: Math.round(layoutMs),
    maxMs: Math.round(Math.max(...slow.map((frame) => frame.duration))),
    namesScripts,
    otherMs: Math.max(0, totalMs - Math.round(layoutMs) - Math.round(scriptMs)),
    over100: slow.filter((frame) => frame.duration >= 100).length,
    ...(sampled && {
      sampled: [...sampled]
        .sort(([, a], [, b]) => b - a)
        .slice(0, 3)
        .map(([name, ms]) => ({
          ms: Math.round(ms),
          name: name.slice(0, MAX_NAME_LENGTH),
        })),
    }),
    scriptMs: Math.round(scriptMs),
    top: [...scripts]
      .sort(([, a], [, b]) => b.ms - a.ms)
      .slice(0, 3)
      .map(([name, { forcedLayoutMs, ms, runs }]) => ({
        forcedLayoutMs: Math.round(forcedLayoutMs),
        ms: Math.round(ms),
        name,
        runs,
      })),
    totalMs,
  };
}

/**
 * Finds the long frame that handled an input: the one whose first input it
 * is, or failing that the one its handlers ran in.
 */
function frameOfInput(
  frames: readonly LongFrame[],
  namesScripts: boolean,
): FrameOf {
  return (entry) => {
    const frame =
      frames.find(
        (each) =>
          each.firstUIEventTimestamp > 0 &&
          Math.abs(each.firstUIEventTimestamp - entry.startTime) < 1,
      ) ??
      frames.find(
        (each) =>
          each.startTime <= entry.processingStart &&
          entry.processingStart <= each.startTime + each.duration,
      );
    if (!frame) {
      return undefined;
    }
    const top = frame.scripts.reduce<LongFrame["scripts"][number] | undefined>(
      (longest, script) =>
        longest === undefined || script.duration > longest.duration
          ? script
          : longest,
      undefined,
    );
    return {
      layoutMs:
        frame.styleAndLayoutStart > 0
          ? Math.round(
              frame.startTime + frame.duration - frame.styleAndLayoutStart,
            )
          : 0,
      ms: Math.round(frame.duration),
      ...(namesScripts && top && { script: nameOf(top).slice(0, 80) }),
    };
  };
}

/**
 * A script by what ran it, its function and its file. What ran it can be an
 * element's id or an image's address, so anything but a plain name
 * (`MessagePort.onmessage`, `TimerHandler:setTimeout`) is given as its kind.
 */
function nameOf({
  invoker,
  invokerType,
  sourceFunctionName,
  sourceURL,
}: LongFrame["scripts"][number]) {
  const file = sourceURL.split(/[?#]/, 1)[0]?.split("/").at(-1);
  return [
    /^[\w.:]+$/.test(invoker) ? invoker : invokerType,
    sourceFunctionName,
    file,
  ]
    .filter(Boolean)
    .map((part) => part?.slice(0, MAX_NAME_LENGTH))
    .join(" ");
}
