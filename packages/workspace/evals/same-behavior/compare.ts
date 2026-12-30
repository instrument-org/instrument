// Compares two runs of the same-behavior check: each scenario's snapshot and
// the synced stores must match line for line, and neither run may have
// broken an invariant.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { brokenOf, type RunReport, writeJSON } from "./snapshot";

export interface Verdict {
  /** What either run broke, whatever the other did. */
  broken: string[];
  /** Snapshots that differ, each with a `.diff` in `diffs`. */
  differ: string[];
  diffs: string;
  same: boolean;
}

/** `diff -u` of two files; it exits 1 when they differ, which is no failure here. */
function unifiedDiff(a: string, b: string): string {
  try {
    return execFileSync("diff", ["-u", a, b], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    const stdout: unknown =
      error !== null && typeof error === "object"
        ? Reflect.get(error, "stdout")
        : undefined;
    if (typeof stdout === "string" && stdout !== "") return stdout;
    throw error;
  }
}

const snapshotsOf = (dir: string) => [
  ...(fs.existsSync(path.join(dir, "scenarios"))
    ? fs.readdirSync(path.join(dir, "scenarios"))
    : []
  ).map((name) => `scenarios/${name}`),
  ...(fs.existsSync(path.join(dir, "stores.json")) ? ["stores.json"] : []),
];

function brokenIn(dir: string): string[] {
  // Written by this check's own run.
  const report = JSON.parse(
    fs.readFileSync(path.join(dir, "report.json"), "utf8"),
  ) as RunReport;
  return [
    ...report.scenarios.flatMap((scenario) =>
      brokenOf(scenario.findings).map(
        (what) => `${scenario.id}-${scenario.name}: ${what}`,
      ),
    ),
    ...report.readBack
      .filter((each) => !each.equal)
      .map((each) => `${each.chat} reads back differently`),
    ...report.stores.map(
      (line) => `synced store line written twice or by another device: ${line}`,
    ),
  ].map((what) => `${path.basename(dir)}: ${what}`);
}

/** Compares the runs in `base` and `head`, writing a diff per snapshot that differs and `report.json` into `diffsDir`. */
export function compareRuns(
  base: string,
  head: string,
  diffsDir: string,
): Verdict {
  fs.rmSync(diffsDir, { force: true, recursive: true });
  fs.mkdirSync(diffsDir, { recursive: true });
  const differ: string[] = [];
  for (const name of [
    ...new Set([...snapshotsOf(base), ...snapshotsOf(head)]),
  ].sort()) {
    const a = path.join(base, name);
    const b = path.join(head, name);
    const label = path.basename(name, ".json");
    if (
      fs.existsSync(a) &&
      fs.existsSync(b) &&
      fs.readFileSync(a, "utf8") === fs.readFileSync(b, "utf8")
    ) {
      continue;
    }
    differ.push(label);
    fs.writeFileSync(
      path.join(diffsDir, `${label}.diff`),
      fs.existsSync(a) && fs.existsSync(b)
        ? unifiedDiff(a, b)
        : `Only in ${fs.existsSync(a) ? base : head}\n`,
    );
  }
  const broken = [...brokenIn(base), ...brokenIn(head)];
  const verdict: Verdict = {
    broken,
    differ,
    diffs: diffsDir,
    same: differ.length === 0 && broken.length === 0,
  };
  writeJSON(path.join(diffsDir, "report.json"), verdict);
  return verdict;
}
