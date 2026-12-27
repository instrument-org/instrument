import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** Where land.sh keeps its slot and the log its checks write, shared by every
 * worktree of the repo. */
export function checkSlotsDir() {
  const commonDir = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: import.meta.dirname, encoding: "utf8" },
  ).trim();
  return path.join(commonDir, "check-slots");
}

/** The pid of the landing whose turn it is, or undefined with none running. */
function runningLanding(slotsDir: string) {
  try {
    const slot = readdirSync(slotsDir).find((name) => /^land\.\d+$/.test(name));
    if (!slot) {
      return undefined;
    }
    const pid = Number(readFileSync(path.join(slotsDir, slot, "pid"), "utf8"));
    if (!pid) {
      return undefined;
    }
    process.kill(pid, 0);
    return pid;
  } catch {
    // No slots yet, a slot let go between the two reads, or a landing that died.
    return undefined;
  }
}

/** Waits while a landing has its turn, for `maxWaitMs` at most, and logs how
 * long as `tests-for-landing took|gave-up <seconds>`. */
export async function waitForLanding(
  slotsDir: string,
  { maxWaitMs, pollMs = 1000 }: { maxWaitMs: number; pollMs?: number },
) {
  const started = Date.now();
  let pid = runningLanding(slotsDir);
  if (!pid || maxWaitMs <= 0) {
    return;
  }
  console.error(
    `tests: waiting up to ${Math.round(maxWaitMs / 1000)}s for the landing that is checking (pid ${pid})`,
  );
  while (pid && Date.now() - started < maxWaitMs) {
    await sleep(pollMs);
    pid = runningLanding(slotsDir);
  }
  const time = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
  try {
    appendFileSync(
      path.join(slotsDir, "log"),
      `${time} tests-for-landing ${pid ? "gave-up" : "took"} ${Math.round((Date.now() - started) / 1000)}\n`,
    );
  } catch {
    // The log is only for a later look; the tests run without it.
  }
}
