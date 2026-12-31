// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end: apps/studio/src/electron-main/**/*.ts with child_process|execa
import { bareNameSpawns } from "@instrument-org/workspace/bare-name-spawns";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const MAIN_DIR = import.meta.dirname;

/**
 * Programs main may start by a bare name with no `env`, as `<path under
 * electron-main/>: <program>`. Main's PATH is the one the app was launched
 * with, so each is one that PATH always finds: a system program, or `git`
 * in a development build, which is started from a terminal.
 */
const BARE_NAMES_ALLOWED = new Set([
  "lib/captures.ts: git",
  "lib/open-external.ts: which",
  "lib/output-folder-icon-linux.ts: gio",
  "lib/setup-dbus-env.ts: dbus-send",
  "lib/update.ts: sh",
  "rpc/routes/workspaces.ts: du",
]);

it("starts a program by a bare name only where the launch PATH has it", () => {
  const started = readdirSync(MAIN_DIR, { recursive: true })
    .map((file) => String(file).split(path.sep).join("/"))
    .filter(
      (file) => /\.(ts|tsx|mts)$/.test(file) && !/\.test\.tsx?$/.test(file),
    )
    .flatMap((file) =>
      bareNameSpawns(readFileSync(path.join(MAIN_DIR, file), "utf8")).map(
        ({ program }) => `${file}: ${program}`,
      ),
    );
  expect(started.filter((each) => !BARE_NAMES_ALLOWED.has(each))).toEqual([]);
  expect(
    [...BARE_NAMES_ALLOWED].filter((each) => !started.includes(each)),
  ).toEqual([]);
});
