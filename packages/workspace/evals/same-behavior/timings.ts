// The timing table: the Studio check's runner booted once a round, each on
// a freshly built fixture, timing what the plan measured the move by. Each
// row has its median, quartiles, range and run count. Timings are read,
// never gated on; two commits compare by a table from each.
//
//   pnpm --filter @instrument-org/workspace same-behavior timings [--rounds 4] [--workspace documents]
//
// Rows:
// - launch: the boot marks of each round's boot, in ms from main's start, to
//   the first window's chat list read. A development instance's; a
//   packaged build's launch is `launch-ab.mjs`.
// - first part: scenario 1's prompt sent to the first part of its reply.
// - stop to idle: scenario 5's Stop to the chat reading idle.
// - quit to exit: the instance's stop signal to its last process gone.
// - quit mid-turn to exit: the same, with a turn running and a job in the
//   background (scenario 9), on the instance booted again after that quit.
// - memory: main's and the host's working sets after the scripted turns
//   (`debug.processMemory`).

import path from "node:path";

import { field, listOf } from "./driver";
import { commitHere } from "./headless";
import { writeJSON } from "./snapshot";
import {
  bootAgain,
  lastBootMarks,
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

/** One round's readings, in ms and MB; a missing one was not measured. */
interface RoundTimings {
  firstPartMs?: number;
  hostMB?: number;
  label: string;
  launchMs?: number;
  mainMB?: number;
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

async function timeRound({
  label,
  out,
  workspace,
}: {
  label: string;
  out: string;
  workspace: string;
}): Promise<RoundTimings> {
  await bootAgain(workspace, { fresh: true });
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

/** The table, one row per reading, as Markdown, headed by the commit timed. */
function tableOf(rounds: readonly RoundTimings[], commit: string): string {
  const cell = (values: number[]) => {
    if (values.length === 0) return "-";
    const spread = spreadOf(values);
    return `${spread.median} [${spread.p25}..${spread.p75}] (${spread.min}..${spread.max}) n=${spread.n}`;
  };
  const lines = [
    `| reading | ${commit.slice(0, 9)} |`,
    "| --- | --- |",
    ...ROWS.map(
      ([label, key]) =>
        `| ${label} | ${cell(
          rounds.flatMap((round) =>
            round[key] === undefined ? [] : [round[key]],
          ),
        )} |`,
    ),
  ];
  const forced = rounds.flatMap((round) => [
    ...(round.quitForced ? [round.label] : []),
    ...(round.quitMidTurnForced ? [`${round.label} (mid-turn)`] : []),
  ]);
  if (forced.length > 0) {
    lines.push("", `Killed after 10 s on quit: ${forced.join(", ")}`);
  }
  return lines.join("\n");
}

/** Times `rounds` boots, writing every round's readings to `out/timings.json`. */
export async function runTimings({
  out,
  rounds,
  workspace,
}: {
  out: string;
  rounds: number;
  workspace: string;
}) {
  const timed: RoundTimings[] = [];
  for (let index = 0; index < rounds; index++) {
    const label = String(index + 1);
    process.stderr.write(`round ${label}\n`);
    timed.push(await timeRound({ label, out, workspace }));
  }
  writeJSON(path.join(out, "timings.json"), timed);
  return { rounds: timed, table: tableOf(timed, await commitHere()) };
}
