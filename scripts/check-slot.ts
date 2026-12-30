import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/** How many builds of the app run at once on this computer. */
export const BUILDS_AT_ONCE = 1;

/** The check-slot.mjs of the primary checkout's agent-hooks, so every checkout
 * counts by one version, or of this checkout's own where the primary has none;
 * undefined with neither. */
export function findCheckSlot() {
  const commonDir = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: import.meta.dirname, encoding: "utf8" },
  ).trim();
  return [path.dirname(commonDir), path.dirname(import.meta.dirname)]
    .map((root) =>
      path.join(
        root,
        "node_modules/@instrument-org/agent-hooks/check-slot.mjs",
      ),
    )
    .find((file) => existsSync(file));
}

/**
 * Waits for one of `slots` slots under `name` and holds it until the returned
 * function is called or this process ends. Goes on without one on CI, with no
 * check-slot.mjs installed, and after `waitSeconds`.
 *
 * A process of its own holds the slot and ends with its stdin, which closes
 * however this one ends, so no slot outlives its holder.
 */
export async function holdSlot(
  name: string,
  slots: number,
  waitSeconds: number | string,
) {
  const checkSlot = process.env.CI ? undefined : findCheckSlot();
  if (!checkSlot) {
    return () => undefined;
  }
  const holder = spawn(
    process.execPath,
    [
      checkSlot,
      name,
      String(slots),
      process.execPath,
      "-e",
      "console.log('held'); process.stdin.resume()",
    ],
    {
      env: { ...process.env, CHECK_SLOT_WAIT_SECONDS: String(waitSeconds) },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  await new Promise<void>((resolve) => {
    holder.stdout.once("data", () => {
      resolve();
    });
    holder.once("error", () => {
      resolve();
    });
    holder.once("exit", () => {
      resolve();
    });
  });
  return () => {
    holder.stdin.end();
  };
}
