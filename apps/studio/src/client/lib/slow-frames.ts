import { rpcClient } from "@/client/rpc/client";
import { type SlowFrames } from "@/shared/slow-frames";

/** How long a stretch lasts, from its first slow frame to its report. */
export const STRETCH_MS = 5 * 60_000;

/** A frame this long is the computer asleep or the process held. */
const HELD_MS = 10_000;

/** How long one part of a script's name may be. */
const MAX_NAME_LENGTH = 48;

/** The parts of `PerformanceLongAnimationFrameTiming` read here, which TypeScript's DOM types leave out. */
export type LongFrame = {
  blockingDuration: number;
  duration: number;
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
 * Tells main about the frames this window took 50 ms or longer to draw, once
 * every five minutes at most and never for a stretch without one. Chromium
 * finds the frames itself, so a window that keeps up runs nothing here. A
 * page in the in-app browser is a process of its own, whose frames are not
 * among them.
 */
export function watchSlowFrames() {
  let slow: LongFrame[] = [];
  new PerformanceObserver((list) => {
    // The type asked for below is the only one the observer is given.
    const frames = list.getEntries() as unknown as LongFrame[];
    const wasEmpty = slow.length === 0;
    slow.push(...frames.filter((frame) => frame.duration < HELD_MS));
    if (wasEmpty && slow.length > 0) {
      // oxlint-disable-next-line studio/no-loose-timers -- the window reports for as long as it lives, and a stretch's frames go out whatever comes after
      setTimeout(() => {
        const stretch = summarizeSlowFrames(
          slow,
          /^https?:$/.test(location.protocol),
        );
        slow = [];
        rpcClient.window.noteSlowFrames.call(stretch).catch(() => {
          // A line for the log alone; the next stretch sends its own.
        });
      }, STRETCH_MS);
    }
  }).observe({ type: "long-animation-frame" });
}

/** Adds up one stretch's slow frames and names the scripts that took the most time. */
export function summarizeSlowFrames(
  slow: readonly LongFrame[],
  namesScripts: boolean,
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
