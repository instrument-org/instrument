// The same-behavior check: runs scripted scenarios against the workspace and
// keeps what each left behind, masked, so two commits' runs can be compared
// line for line. See `docs/plans/workspace-in-its-host-process.md`.
//
//   pnpm --filter @instrument-org/workspace same-behavior run [--out <dir>] [--only 1,5] [--keep]
//   pnpm --filter @instrument-org/workspace same-behavior run --studio --workspace <fixture> [--out <dir>] [--only 1]
//   pnpm --filter @instrument-org/workspace same-behavior run --studio --abba [--legs off,on] [--workspace <fixture>] [--second-workspace <fixture>] [--only 1,10,11]
//   pnpm --filter @instrument-org/workspace same-behavior timings [--legs off,on] [--rounds 2] [--workspace <fixture>] [--out <dir>]
//   pnpm --filter @instrument-org/workspace same-behavior compare <base dir> <head dir> [--out <diffs dir>]
//   pnpm --filter @instrument-org/workspace same-behavior commits <base> <head> [--only 1,5]
//
// `run` is mode H (`headless.ts`); with `--studio` it drives the Studio
// instance studio-drive booted from this checkout (`studio.ts`), and with
// `--abba` as well it boots that instance itself in ABBA order, the flag as
// `--legs` says, reads each leg back in the other mode and compares the
// legs, exiting 1 unless all match and none broke anything. `--keep`
// leaves the run's workspace in place to read. `compare` writes one diff per
// snapshot that differs and a `report.json` saying which differ and what
// either run broke; it exits 1 unless both match and neither broke
// anything. `timings` prints the timing table (`timings.ts`) from rounds of
// ABBA boots. `commits` runs both commits headless, one after the other, in a
// checkout of the check's own, and compares them.

import "../lib/sandbox-home";
import "../../scripts/lib/test-node-env";
import "../../scripts/lib/define-globals-apply";

import { execa } from "execa";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { ulid } from "ulid";

import { compareRuns } from "./compare";
import { REPO_ROOT, runHeadless } from "./headless";
import { brokenOf, type RunReport } from "./snapshot";
import type { LegMode } from "./studio";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    abba: { type: "boolean" },
    keep: { type: "boolean" },
    legs: { type: "string" },
    only: { type: "string" },
    out: { type: "string" },
    rounds: { type: "string" },
    "second-workspace": { type: "string" },
    studio: { type: "boolean" },
    workspace: { type: "string" },
  },
});

/** The report a run wrote into its folder. */
function readReport(dir: string): RunReport {
  // Written by this check's own run.
  return JSON.parse(
    fs.readFileSync(path.join(dir, "report.json"), "utf8"),
  ) as RunReport;
}

/** Where runs go unless `--out` says: the checkout's gitignored `.tmp/`. */
const RUNS_DIR = path.join(REPO_ROOT, ".tmp/same-behavior");

function summaryOf(report: RunReport) {
  return {
    readBack:
      report.readBack.length === 0
        ? "not read back"
        : report.readBack.every((each) => each.equal)
          ? "equal"
          : report.readBack,
    scenarios: report.scenarios.map(({ findings, id, name, timings }) => ({
      broken: brokenOf(findings),
      id,
      name,
      timings,
    })),
    stores: report.stores,
  };
}

/**
 * Runs both commits headless in `.tmp/same-behavior/checkout`, a worktree
 * made on first use, and compares the runs. Each commit has to carry this
 * check.
 */
async function compareCommits(
  base: string,
  head: string,
  only: string | undefined,
) {
  const checkout = path.join(RUNS_DIR, "checkout");
  const runDir = path.join(RUNS_DIR, ulid());
  if (!fs.existsSync(checkout)) {
    await execa("git", ["worktree", "add", "--detach", checkout, base], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
    await execa(
      path.join(REPO_ROOT, ".claude/hooks/worktree-setup.sh"),
      [checkout],
      { stdio: "inherit" },
    );
  }
  for (const [label, commit] of [
    ["base", base],
    ["head", head],
  ] as const) {
    const sha = (
      await execa("git", ["rev-parse", "--verify", `${commit}^{commit}`], {
        cwd: REPO_ROOT,
      })
    ).stdout.trim();
    await execa("git", ["checkout", "--detach", sha], {
      cwd: checkout,
      stdio: "inherit",
    });
    await execa("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
      cwd: checkout,
      stdio: "inherit",
    });
    await execa(
      "pnpm",
      [
        "--filter",
        "@instrument-org/workspace",
        "same-behavior",
        "run",
        "--out",
        path.join(runDir, label),
        ...(only === undefined ? [] : ["--only", only]),
      ],
      { cwd: checkout, stdio: "inherit" },
    );
  }
  return compareRuns(
    path.join(runDir, "base"),
    path.join(runDir, "head"),
    path.join(runDir, "diffs"),
  );
}

const [command = "run", ...rest] = positionals;
const only = values.only?.split(",").map(Number);

/** `--legs`: the flag on the first and last leg, then on the two between. */
function legsOf(text: string): [LegMode, LegMode] {
  const [a, b, ...more] = text.split(",");
  const isMode = (mode: string | undefined): mode is LegMode =>
    mode === "off" || mode === "on";
  if (!isMode(a) || !isMode(b) || more.length > 0)
    throw new Error(`--legs takes two of off and on, as off,on: ${text}`);
  return [a, b];
}

switch (command) {
  case "run": {
    const out = path.resolve(values.out ?? path.join(RUNS_DIR, ulid()));
    if (values.abba) {
      if (!values.studio)
        throw new Error("--abba runs against Studio: add --studio.");
      const { runAbba } = await import("./studio");
      const run = await runAbba({
        legs: legsOf(values.legs ?? "off,on"),
        only,
        out,
        secondWorkspace: values["second-workspace"] ?? "long-chat",
        workspace: values.workspace ?? "documents",
      });
      const summary = {
        legs: run.legs.map((leg) => ({
          label: leg.label,
          ...summaryOf(readReport(leg.out)),
        })),
        verdicts: run.verdicts,
      };
      process.stdout.write(
        `${JSON.stringify(summary, null, 2)}\nWritten to ${out}\n`,
      );
      process.exitCode = run.verdicts.every((verdict) => verdict.same) ? 0 : 1;
      break;
    }
    const report = values.studio
      ? await (
          await import("./studio")
        ).runInStudio({
          only,
          out,
          workspace: values.workspace ?? "documents",
        })
      : await runHeadless({ keep: values.keep === true, only, out });
    process.stdout.write(
      `${JSON.stringify(summaryOf(report), null, 2)}\nWritten to ${out}\n`,
    );
    break;
  }
  case "timings": {
    const out = path.resolve(values.out ?? path.join(RUNS_DIR, ulid()));
    const { runTimings } = await import("./timings");
    const { table } = await runTimings({
      legs: legsOf(values.legs ?? "off,on"),
      out,
      rounds: Number(values.rounds ?? "2"),
      workspace: values.workspace ?? "documents",
    });
    process.stdout.write(`${table}\nWritten to ${out}\n`);
    break;
  }
  case "compare": {
    const [base, head] = rest;
    if (!base || !head)
      throw new Error(
        "Usage: same-behavior compare <base dir> <head dir> [--out <diffs dir>]",
      );
    const verdict = compareRuns(
      path.resolve(base),
      path.resolve(head),
      path.resolve(values.out ?? path.join(head, "diffs")),
    );
    process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
    process.exitCode = verdict.same ? 0 : 1;
    break;
  }
  case "commits": {
    const [base, head] = rest;
    if (!base || !head)
      throw new Error(
        "Usage: same-behavior commits <base commit> <head commit> [--only 1,5]",
      );
    const verdict = await compareCommits(base, head, values.only);
    process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
    process.exitCode = verdict.same ? 0 : 1;
    break;
  }
  default: {
    throw new Error(`No command ${command}: run, timings, compare or commits.`);
  }
}
