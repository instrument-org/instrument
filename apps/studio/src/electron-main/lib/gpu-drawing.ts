import { type GpuStatus, readGpuFeatures } from "./gpu-status";

/**
 * Lifts Chromium's limit on how many times a GPU process may end. Read each
 * time one ends, so it can be set and cleared while the app runs.
 */
const NO_CRASH_LIMIT = "disable-gpu-process-crash-limit";

/** How many of a run's ended GPU processes are kept, the newest. */
const KEPT_ENDS = 10;

/**
 * How many GPU processes may end close together, each having hung or lost the
 * GPU, before drawing falls back to software; Chromium's own limit is three.
 * macOS can reset a GPU several times in a few minutes and then leave it
 * alone, and the app draws on it again after each. Not higher, since the
 * windows are frozen until Chromium ends a GPU process that hung.
 */
const EXPLAINED_ENDS_LIMIT = 5;

/** How near each other ends are to count together. */
const CLOSE_TOGETHER_MS = 10 * 60 * 1000;

/** A GPU process that ended in this run. */
export type GpuEnd = {
  at: string;
  cause?: string;
  exitCode: number;
  reason: string;
};

/** Where this run draws, as Chromium last reported it. */
type GpuDrawing =
  | { on: "gpu" }
  | {
      on: "software";
      /** When it fell back from the GPU; absent for a run in software from its start. */
      since?: string;
    };

let drawing: GpuDrawing | undefined;
let ends: GpuEnd[] = [];

/**
 * Follow where the app draws, for the reports that say it, and call
 * `onFallback` when drawing goes from the GPU to software.
 *
 * Chromium starts a GPU process again when one ends, and once three end close
 * together it draws in software until the app quits. In software it counts
 * the same way and has nothing left to fall back to, so the next three close
 * the whole app, with no event before it. While drawing is in software the
 * limit is lifted. On the GPU it is what takes a machine whose GPU process
 * ends over and over to software, so it is lifted only for the first few that
 * hung or lost the GPU (`EXPLAINED_ENDS_LIMIT`).
 *
 * Read only when Chromium reports a change: until its first report, the
 * feature status says software on every machine.
 */
export function watchGpuDrawing(
  app: Electron.App,
  onFallback: (fallback: { ends: GpuEnd[]; status: GpuStatus }) => void,
) {
  drawing = undefined;
  ends = [];
  app.on("child-process-gone", (_event, details) => {
    if (details.type !== "GPU" || details.reason === "clean-exit") {
      return;
    }
    // Falling back starts another process, which would fail too, and running
    // out of fallbacks aborts the app before its quit is done.
    if (isSessionGone(details)) {
      setCrashLimit(app, false);
      return;
    }
    const cause = gpuExitCause(details);
    ends = [
      ...ends,
      {
        at: new Date().toISOString(),
        ...(cause && { cause }),
        exitCode: details.exitCode,
        reason: details.reason,
      },
    ].slice(-KEPT_ENDS);
    if (drawing?.on === "gpu") {
      setCrashLimit(app, !mayEndAgain(ends));
    }
  });
  app.on("gpu-info-update", () => {
    const status = readGpuFeatures(app);
    // Compositing alone: a machine can rasterize in software and still have
    // a GPU to fall back from.
    if (status.features.gpu_compositing?.startsWith("enabled")) {
      if (drawing?.on === "software") {
        setCrashLimit(app, true);
      }
      drawing = { on: "gpu" };
      return;
    }
    if (drawing?.on === "software") {
      return;
    }
    const fellBack = drawing?.on === "gpu";
    drawing = {
      on: "software",
      ...(fellBack && { since: new Date().toISOString() }),
    };
    setCrashLimit(app, false);
    if (fellBack) {
      onFallback({ ends, status });
    }
  });
}

/**
 * Whether the next GPU process may end without drawing falling back.
 * Chromium counts and decides before it says one ended, so what is set for
 * this one applies to the next.
 */
function mayEndAgain(all: GpuEnd[]): boolean {
  const since = Date.now() - CLOSE_TOGETHER_MS;
  const recent = all.filter((end) => Date.parse(end.at) > since);
  return (
    recent.length < EXPLAINED_ENDS_LIMIT - 1 &&
    recent.every((end) => end.cause !== undefined)
  );
}

function setCrashLimit(app: Electron.App, on: boolean) {
  app.commandLine.removeSwitch(NO_CRASH_LIMIT);
  if (!on) {
    app.commandLine.appendSwitch(NO_CRASH_LIMIT);
  }
}

/** When this run fell back from the GPU to software, which slows it until it quits. */
export function gpuFallbackAt(): string | undefined {
  return drawing?.on === "software" ? drawing.since : undefined;
}

/** Where this run draws, in words for a report; none until Chromium has said. */
export function describeGpuDrawing(): string | undefined {
  if (!drawing) {
    return undefined;
  }
  const last = ends.at(-1);
  const ended = last
    ? `; last GPU process ended ${last.at} (${last.cause ?? last.reason})`
    : "";
  if (drawing.on === "gpu") {
    return `on the GPU${ended}`;
  }
  return drawing.since
    ? `in software since ${drawing.since}, after falling back from the GPU${ended}`
    : `in software since the app started${ended}`;
}

/**
 * Whether the desktop session ended under the app, on Linux, where nothing
 * else says so. Chromium moves its main process, alone, into a systemd scope
 * of its own, so a logout stops the scope the app was launched in and ends
 * every other process, the zygote that starts new ones among them, and sends
 * the main process nothing. The next GPU process then fails to launch, as
 * does every process after it.
 */
export function isSessionGone(
  { reason, type }: { reason: string; type: string },
  platform = process.platform,
): boolean {
  return platform === "linux" && type === "GPU" && reason === "launch-failed";
}

/**
 * Why a GPU process ended itself, where its exit code says: Chromium's
 * watchdog ends one that stops responding (`RESULT_CODE_HUNG`), and one that
 * loses the GPU ends itself to start over
 * (`RESULT_CODE_GPU_EXIT_ON_CONTEXT_LOST`).
 */
export function gpuExitCause(
  { exitCode, reason }: { exitCode: number; reason: string },
  platform = process.platform,
): string | undefined {
  if (reason !== "abnormal-exit") {
    return undefined;
  }
  // Off Windows Electron passes on the wait status, the exit code in its second byte.
  switch (platform === "win32" ? exitCode : exitCode >> 8) {
    case 2: {
      return "stopped responding";
    }
    case 34: {
      return "lost the GPU";
    }
    default: {
      return undefined;
    }
  }
}
