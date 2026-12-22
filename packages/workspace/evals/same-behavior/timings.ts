// The timing table: the Studio check's runner booted in ABBA order, each leg
// on a freshly built fixture with the Workspace Process flag as its mode
// says, timing what the plan measures the move by. Each row has its median,
// quartiles, range and run count per mode. Timings are read, never gated on.
//
//   pnpm --filter @instrument-org/workspace same-behavior timings [--legs off,on] [--rounds 2] [--workspace documents]
//
// Rows:
// - launch: the boot marks of each leg's boot, in ms from main's start, to
//   the first window's chat list read. A development instance's; a
//   packaged build's launch is `launch-ab.mjs` with `--a-feature` and
//   `--b-feature`.
// - first part: scenario 1's prompt sent to the first part of its reply.
// - stop to idle: scenario 5's Stop to the chat reading idle.
// - quit to exit: the instance's stop signal to its last process gone.
// - quit mid-turn to exit: the same, with a turn running and a job in the
//   background (scenario 9), on the instance booted again after that quit.
// - memory: main's and the host's working sets after the scripted turns
//   (`debug.processMemory`), the host absent with the flag off.

import path from "node:path";

import { field, listOf } from "./driver";
import { writeJSON } from "./snapshot";
import {
  bootLeg,
  lastBootMarks,
  type LegMode,
  rpc,
  stopTimed,
  studioDrive,
  studioRun,
} from "./studio";

/** The mark a launch is timed to: the first window has read its chat list. */
const LAUNCH_MARK = "window chat list read";

/**
 * The workspace's host, as `app.getAppMetrics()` names it: by the service
 * name main forks it with (`startWorkspaceHost`).
 */
const HOST_NAME = /^Instrument Workspace /;

/** One leg's readings, in ms and MB; a missing one was not measured. */
interface LegTimings {
  firstPartMs?: number;
  hostMB?: number;
  label: string;
  launchMs?: number;
  mainMB?: number;
  mode: LegMode;
  quitForced: boolean;
  quitMidTurnForced?: boolean;
  quitMidTurnMs?: number;
  quitMs: number;
  stopToIdleMs?: number;
}

const ROWS = [
  ["launch to chat list read (ms)", "launchMs"],
  ["first part (ms)", "firstPartMs"],
  ["stop to idle (ms)", "stopToIdleMs"],
  ["quit to exit (ms)", "quitMs"],
  ["quit mid-turn to exit (ms)", "quitMidTurnMs"],
  ["main working set (MB)", "mainMB"],
  ["host working set (MB)", "hostMB"],
] as const;

/** Working sets by process, read off `debug.processMemory`'s answer. */
function memoryOf(processes: unknown) {
  const megabytes = (row: unknown) => {
    const kb = field(row, "workingSetKb");
    return typeof kb === "number" ? Math.round(kb / 1024) : undefined;
  };
  const rows = listOf(processes);
  return {
    hostMB: megabytes(
      rows.find(
        (row) =>
          field(row, "type") === "Utility" &&
          HOST_NAME.test(String(field(row, "name"))),
      ),
    ),
    mainMB: megabytes(rows.find((row) => field(row, "type") === "Browser")),
  };
}

async function timeLeg({
  label,
  mode,
  out,
  workspace,
}: {
  label: string;
  mode: LegMode;
  out: string;
  workspace: string;
}): Promise<LegTimings> {
  await bootLeg(workspace, mode, { fresh: true });
  const launchMs = lastBootMarks()[LAUNCH_MARK];
  let stopped = false;
  try {
    const run = await studioRun({
      only: [1, 5],
      out: path.join(out, label),
      workspace,
    });
    const memory = memoryOf(await rpc(workspace, "debug.processMemory", {}));
    const timingsOf = (id: number) =>
      run.report.scenarios.find((scenario) => scenario.id === id)?.timings;
    const quit = await stopTimed(workspace);
    // Scenario 9 quits the instance it runs on and boots it again.
    await studioDrive(workspace, ["boot", "--purpose", "same-behavior"]);
    const midTurn = (
      await studioRun({
        only: [9],
        out: path.join(out, label, "quit"),
        workspace,
      })
    ).report.scenarios[0];
    await stopTimed(workspace);
    stopped = true;
    return {
      firstPartMs: timingsOf(1)?.firstPartMs,
      label,
      launchMs,
      mode,
      quitForced: quit.forced,
      quitMidTurnForced: midTurn?.findings.quit?.forced,
      quitMidTurnMs: midTurn?.timings.quitToExitMs,
      quitMs: quit.ms,
      stopToIdleMs: timingsOf(5)?.stopToIdleMs,
      ...memory,
    };
  } finally {
    if (!stopped) await stopTimed(workspace);
  }
}

/** Median, quartiles and range of a list, rounded, with its count. */
function spreadOf(values: readonly number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (q: number) => {
    const index = (sorted.length - 1) * q;
    const low = sorted[Math.floor(index)] ?? Number.NaN;
    const high = sorted[Math.ceil(index)] ?? Number.NaN;
    return Math.round(low + (high - low) * (index - Math.floor(index)));
  };
  return {
    max: at(1),
    median: at(0.5),
    min: at(0),
    n: sorted.length,
    p25: at(0.25),
    p75: at(0.75),
  };
}

/** The table, one row per reading and a column per mode, as Markdown. */
function tableOf(legs: readonly LegTimings[]): string {
  const modes = [...new Set(legs.map((leg) => leg.mode))];
  const name = (mode: LegMode) =>
    mode === "on" ? "S1 (flag on)" : "S0 (flag off)";
  const cell = (values: number[]) => {
    if (values.length === 0) return "-";
    const spread = spreadOf(values);
    return `${spread.median} [${spread.p25}..${spread.p75}] (${spread.min}..${spread.max}) n=${spread.n}`;
  };
  const lines = [
    `| reading | ${modes.map(name).join(" | ")} |`,
    `| --- | ${modes.map(() => "---").join(" | ")} |`,
    ...ROWS.map(
      ([label, key]) =>
        `| ${label} | ${modes
          .map((mode) =>
            cell(
              legs
                .filter((leg) => leg.mode === mode)
                .flatMap((leg) => (leg[key] === undefined ? [] : [leg[key]])),
            ),
          )
          .join(" | ")} |`,
    ),
  ];
  const forced = legs.flatMap((leg) => [
    ...(leg.quitForced ? [leg.label] : []),
    ...(leg.quitMidTurnForced ? [`${leg.label} (mid-turn)`] : []),
  ]);
  if (forced.length > 0) {
    lines.push("", `Killed after 10 s on quit: ${forced.join(", ")}`);
  }
  return lines.join("\n");
}

/**
 * Times `rounds` ABBA passes (`legs[0]`, `legs[1]`, `legs[1]`, `legs[0]`),
 * writing every leg's readings to `out/timings.json`.
 */
export async function runTimings({
  legs,
  out,
  rounds,
  workspace,
}: {
  legs: readonly [LegMode, LegMode];
  out: string;
  rounds: number;
  workspace: string;
}) {
  const [a, b] = legs;
  const order = Array.from({ length: rounds }, () => [a, b, b, a]).flat();
  const timed: LegTimings[] = [];
  for (const [index, mode] of order.entries()) {
    const label = `${index + 1}-${mode === "on" ? "S1" : "S0"}`;
    process.stderr.write(`leg ${label}\n`);
    timed.push(await timeLeg({ label, mode, out, workspace }));
  }
  writeJSON(path.join(out, "timings.json"), timed);
  return { legs: timed, table: tableOf(timed) };
}
