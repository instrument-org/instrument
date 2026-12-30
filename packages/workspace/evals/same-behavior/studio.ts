// The same-behavior check against Studio: the instance studio-drive booted
// from this checkout on a fixture workspace, driven through the renderer's
// own oRPC client, one `studio-drive run` per scenario. Boot it first,
// fresh, so nothing an earlier run left (a chat title's number, the
// activity rows, the stores) reads as a change:
//
//   node .agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs boot --purpose same-behavior --workspace documents --fresh
//   pnpm --filter @instrument-org/workspace same-behavior run --studio --workspace documents --out <dir>
//
// Reads each chat's records from the fixture's folders on disk once it has
// settled. A single run leaves `readBack` empty: a fresh read of the records
// is the reboot `runRounds` does after each round.
//
// `run --studio --rounds <n>` boots the instance itself, on a freshly built
// fixture for each round, and compares each round with the first, which
// should come out equal:
//
//   pnpm --filter @instrument-org/workspace same-behavior run --studio --rounds 2 [--workspace documents] [--second-workspace long-chat] [--only 1,10,11]

import { execa } from "execa";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ulid } from "ulid";

import { compareRuns } from "./compare";
import { startModelStub } from "../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";
import { systemTmpdir } from "../lib/eval-tmpdir";
import {
  field,
  isRunning,
  listOf,
  processesOf,
  type ScenarioRun,
  settledProcesses,
  turnSettled,
} from "./driver";
import { Masker } from "./normalize";
import { scenarios } from "./scenarios";
import { commitHere, REPO_ROOT, servePages } from "./headless";
import {
  bothSpellings,
  type QuitFindings,
  type RunPlaces,
  type RunReport,
  snapshotOf,
  storesOf,
  writeJSON,
  writeSnapshot,
} from "./snapshot";

const STUDIO_DRIVE = path.join(
  REPO_ROOT,
  ".agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs",
);
const DRIVER = path.join(import.meta.dirname, "driver.ts");

/** One studio-drive command against the fixture's instance, answering what it printed as JSON. */
export async function studioDrive(
  workspace: string,
  args: string[],
): Promise<unknown> {
  const { stderr, stdout } = await execa(
    "node",
    [STUDIO_DRIVE, ...args, "--workspace", workspace],
    {
      cwd: REPO_ROOT,
      // The person's own home and temp folder, where studio-drive keeps its
      // instances' records, not the ones this process gave the evals.
      env: {
        HOME: os.userInfo().homedir,
        TMPDIR: systemTmpdir(),
        USERPROFILE: os.userInfo().homedir,
      },
      reject: false,
    },
  );
  if (stdout.trim() === "") {
    throw new Error(
      `studio-drive ${args.slice(0, 2).join(" ")} printed nothing: ${stderr}`,
    );
  }
  const printed: unknown = JSON.parse(stdout);
  const failed =
    printed !== null && typeof printed === "object"
      ? field(printed, "error")
      : undefined;
  if (failed !== undefined) {
    throw new Error(
      `studio-drive ${args.slice(0, 2).join(" ")}: ${JSON.stringify(failed)}`,
    );
  }
  return printed;
}

/** What `studio-drive run` answered: the default export's value. */
async function runDriver(workspace: string, args: unknown): Promise<unknown> {
  const file = path.join(os.tmpdir(), `same-behavior-args-${ulid()}.json`);
  fs.writeFileSync(file, JSON.stringify(args));
  try {
    const printed = await studioDrive(workspace, [
      "run",
      DRIVER,
      "--quiet",
      "--args",
      `@${file}`,
    ]);
    return printed !== null && typeof printed === "object"
      ? field(printed, "value")
      : undefined;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export const rpc = (workspace: string, route: string, input: unknown) =>
  studioDrive(workspace, ["rpc", route, JSON.stringify(input)]);

/** The machine folder a workspace has in this application data (`workspaces.json`). */
function machineDirOf(userDataDir: string, workspaceDir: string): string {
  const listed: unknown = JSON.parse(
    fs.readFileSync(path.join(userDataDir, "workspaces.json"), "utf8"),
  );
  const entries =
    listed !== null && typeof listed === "object"
      ? field(listed, "workspaces")
      : undefined;
  for (const entry of listOf(entries)) {
    const at = field(entry, "path");
    const id = field(entry, "id");
    if (
      typeof at === "string" &&
      typeof id === "string" &&
      path.resolve(userDataDir, at) === workspaceDir
    ) {
      return path.join(userDataDir, "machine", id);
    }
  }
  throw new Error(`No machine folder for ${workspaceDir} in ${userDataDir}.`);
}

/**
 * The folder a chat's work folder is in, found by its name under the
 * instance's home: `.instrument-dev` for a development build, `.instrument`
 * for a release.
 */
function workFoldersDirOf(home: string, chatId: string): string | undefined {
  return [".instrument-dev", ".instrument"]
    .map((name) => path.join(home, name, "work"))
    .filter((root) => fs.existsSync(root))
    .flatMap((root) =>
      fs.readdirSync(root).map((name) => path.join(root, name)),
    )
    .find((dir) => fs.existsSync(path.join(dir, chatId)));
}

/** A chat a run read once it settled, to read again after a reboot. */
interface ReadChat {
  chatId: string;
  messages: unknown;
  sessionId: string;
}

/** What one run against an instance left: its report, the chats it read, and its folders. */
export interface StudioRun {
  places: RunPlaces;
  read: ReadChat[];
  report: RunReport;
  /** The instance's application data, which its processes' command lines name. */
  userDataDir: string;
  /** The folders that hold the workspace's records and synced stores. */
  writtenDirs: string[];
}

export async function runInStudio(options: {
  only?: readonly number[];
  out: string;
  workspace: string;
}): Promise<RunReport> {
  return (await studioRun(options)).report;
}

export async function studioRun({
  only,
  out,
  workspace,
}: {
  only?: readonly number[];
  out: string;
  workspace: string;
}): Promise<StudioRun> {
  const info = await rpc(workspace, "debug.systemInfo", {});
  const rootDir = field(
    listOf(info).find((row) => field(row, "title") === "Workspace Root"),
    "value",
  );
  if (typeof rootDir !== "string")
    throw new Error("The instance did not say where its workspace is.");
  // A fixture's workspace is `<application data>/workspace`, its home beside the application data.
  const userDataDir = path.dirname(rootDir);
  const home = `${userDataDir}-home`;
  const machineDir = machineDirOf(userDataDir, rootDir);

  const outsideFolder = fs.realpathSync(
    fs.mkdtempSync(
      path.join(systemTmpdir(), "instrument-same-behavior-outside-"),
    ),
  );
  fs.writeFileSync(
    path.join(outsideFolder, "inside.txt"),
    "A file outside the chat's folders.\n",
  );
  const pages = await servePages();
  const chosen = scenarios({ ...pages, outsideFolder }).filter(
    (scenario) =>
      scenario.modes.includes("studio") &&
      (only === undefined || only.includes(scenario.id)),
  );
  const stub = await startModelStub([], {
    scripts: Object.fromEntries(
      chosen.flatMap((scenario) => Object.entries(scenario.scripts)),
    ),
  });
  const report: RunReport = {
    commit: await commitHere(),
    mode: "studio",
    readBack: [],
    scenarios: [],
    stores: [],
  };
  const read: ReadChat[] = [];
  /** Chats whose records differ between runs by design, read and never compared. */
  const leftOut: string[] = [];
  const places: RunPlaces = {
    chatsDirs: [
      path.join(machineDir, "records", "chats"),
      path.join(rootDir, ".instrument", "chats"),
    ],
    deviceId: "",
    devicesDirs: [
      path.join(machineDir, "records", "devices"),
      path.join(rootDir, ".instrument", "devices"),
    ],
    masks: {
      deviceId: "",
      places: [
        ...bothSpellings(machineDir, "<machine>"),
        ...bothSpellings(rootDir, "<root>"),
        ...bothSpellings(userDataDir, "<user-data>"),
        ...bothSpellings(home, "<home>"),
        ...bothSpellings(outsideFolder, "<outside>"),
        ...bothSpellings(REPO_ROOT, "<repo>"),
        ...bothSpellings(systemTmpdir(), "<tmp>"),
      ],
    },
    workFoldersDir: path.join(home, ".instrument", "work"),
  };
  try {
    const modelURI = String(
      await runDriver(workspace, {
        register: { baseURL: stub.baseURL, modelId: stub.modelId },
      }),
    );
    for (const scenario of chosen) {
      process.stderr.write(`${scenario.id} ${scenario.name}\n`);
      const watched = [rootDir, home];
      const before = new Set(
        processesOf(undefined, watched).map((each) => each.pid),
      );
      const answered = await runDriver(workspace, { modelURI, scenario });
      // What the driver's default export answered, crossed as JSON.
      const run = answered as ScenarioRun;
      // A quit's processes are looked for once the app is gone.
      const leftOver = scenario.quitOnceRunning
        ? []
        : await settledProcesses(before, undefined, watched);
      places.masks.places.push({
        path: run.chatId,
        token: `<chat:${scenario.name}>`,
      });
      const workFoldersDir = workFoldersDirOf(home, run.chatId);
      if (workFoldersDir && workFoldersDir !== places.workFoldersDir) {
        places.workFoldersDir = workFoldersDir;
        // Named for the workspace with a suffix made up when it was built.
        places.masks.places.push(...bothSpellings(workFoldersDir, "<work>"));
      }
      if (places.deviceId === "") {
        const settings = places.chatsDirs
          .flatMap((dir) =>
            fs.existsSync(path.join(dir, run.chatId))
              ? fs.readdirSync(path.join(dir, run.chatId))
              : [],
          )
          .find((name) => name.startsWith("settings."));
        places.deviceId = settings?.split(".")[1] ?? "";
        places.masks.deviceId = places.deviceId;
      }
      const quit = scenario.quitOnceRunning
        ? await quitMidTurn(workspace, run, { places, userDataDir })
        : undefined;
      const messages = await rpc(workspace, "workspace.message.list", {
        id: run.chatId,
        sessionId: run.sessionId,
      });
      read.push({ chatId: run.chatId, messages, sessionId: run.sessionId });
      const { findings, snapshot } = snapshotOf(places, run.chatId, {
        rpc: {
          messages,
          ...(scenario.hasTasks
            ? {
                tasks: await rpc(workspace, "workspace.chats.tasks", {
                  id: run.chatId,
                }),
              }
            : {}),
        },
      });
      const masker = new Masker(places.masks);
      report.scenarios.push({
        findings: {
          ...findings,
          leftOver: leftOver.map((each) => masker.text(each)),
          timedOut: run.timedOut,
          ...(run.hostCrash && { hostCrash: run.hostCrash }),
          ...(quit && {
            quit: {
              ...quit,
              interrupted: turnSettled(
                await rpc(workspace, "workspace.chats.byId", {
                  id: run.chatId,
                }),
                listOf(
                  Array.isArray(messages)
                    ? messages
                    : field(messages, "messages"),
                ),
              ),
              leftRunning: quit.leftRunning.map((each) => masker.text(each)),
            },
          }),
        },
        id: scenario.id,
        name: scenario.name,
        timings: run.timings,
      });
      writeSnapshot(out, scenario, snapshot, {
        compared: !scenario.crashHostOnceRunning,
      });
      if (scenario.crashHostOnceRunning) {
        leftOut.push(run.chatId);
      }
    }
    const stores = storesOf(places, { leftOut });
    report.stores = stores.broken;
    writeJSON(path.join(out, "stores.json"), stores.logs);
  } finally {
    await stub.close();
    await pages.close();
    fs.rmSync(outsideFolder, { force: true, recursive: true });
  }
  writeJSON(path.join(out, "report.json"), report);
  return {
    places,
    read,
    report,
    userDataDir,
    writtenDirs: [...places.chatsDirs, ...places.devicesDirs],
  };
}

/** Whether this computer's `status.json` in the devices folder reads closed. */
function statusClosed(devicesDir: string, deviceId: string): boolean {
  const file = path.join(devicesDir, deviceId, "status.json");
  if (!fs.existsSync(file)) return false;
  const status: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  return field(status, "state") === "closed";
}

/**
 * Scenario 9, a quit mid-turn: with the turn's background job started and
 * its next `bash` call running, stops the instance as a signal does,
 * timing it to every process gone, and looks for what of the app outlived
 * it: its processes (the host's among them), the background job, and this
 * computer's status left open, in the local copy and, the copier's last
 * send, in the workspace folder. Then boots the instance again to read the
 * chat back. A job still running is ended by its pid, since this run's turn
 * started it.
 */
async function quitMidTurn(
  workspace: string,
  run: ScenarioRun,
  { places, userDataDir }: { places: RunPlaces; userDataDir: string },
): Promise<Omit<QuitFindings, "interrupted">> {
  const stopped = await stopTimed(workspace);
  run.timings.quitToExitMs = stopped.ms;
  const leftRunning = processesOf(undefined, [userDataDir])
    // Electron's crash reporter outlives the app on a timer of its own.
    .filter((each) => !each.command.includes("chrome_crashpad_handler"))
    .map((each) => each.command);
  const { backgroundPid } = run;
  const backgroundGone =
    backgroundPid !== undefined && !isRunning(backgroundPid);
  if (backgroundPid !== undefined && isRunning(backgroundPid)) {
    process.kill(backgroundPid, "SIGTERM");
  }
  const [localDevices, workspaceDevices] = places.devicesDirs;
  const closed = {
    local:
      localDevices !== undefined && statusClosed(localDevices, places.deviceId),
    workspace:
      workspaceDevices !== undefined &&
      statusClosed(workspaceDevices, places.deviceId),
  };
  await studioDrive(workspace, ["boot", "--purpose", "same-behavior"]);
  return {
    backgroundGone,
    forced: stopped.forced,
    leftRunning,
    statusClosed: closed,
  };
}

/**
 * Stops the fixture's instance and boots it again, on a fixture built anew
 * where `fresh`.
 */
export async function bootAgain(
  workspace: string,
  { fresh }: { fresh: boolean },
) {
  await studioDrive(workspace, ["stop"]);
  await studioDrive(workspace, [
    "boot",
    "--purpose",
    "same-behavior",
    ...(fresh ? ["--fresh"] : []),
  ]);
}

/** One hash over every file under the folders, by path and bytes. */
function hashOfFolders(dirs: readonly string[]): string {
  const hash = createHash("sha256");
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort();
    for (const file of files) {
      hash.update(file).update(fs.readFileSync(file));
    }
  }
  return hash.digest("hex");
}

/**
 * Scenario 11, a workspace switch: with the first workspace's instance
 * stopped, boots a second fixture, runs scenario 1 there and stops it. The first workspace's records and synced stores must read
 * the same after, and nothing of its instance may be left running. The
 * second's scenario 1 snapshot stands as scenario 11's.
 */
async function switchWorkspace({
  first,
  out,
  second,
}: {
  first: StudioRun;
  out: string;
  second: string;
}) {
  const leftOfFirst = processesOf(undefined, [first.userDataDir])
    // Electron's crash reporter outlives the app on a timer of its own.
    .filter((each) => !each.command.includes("chrome_crashpad_handler"))
    .map((each) => new Masker(first.places.masks).text(each.command));
  const before = hashOfFolders(first.writtenDirs);
  await bootAgain(second, { fresh: true });
  const secondOut = path.join(out, "second-workspace");
  let switched: StudioRun;
  try {
    switched = await studioRun({
      only: [1],
      out: secondOut,
      workspace: second,
    });
  } finally {
    await studioDrive(second, ["stop"]);
  }
  const ran = switched.report.scenarios[0];
  if (!ran) throw new Error(`Scenario 1 did not run on ${second}.`);
  fs.mkdirSync(path.join(out, "scenarios"), { recursive: true });
  fs.copyFileSync(
    path.join(secondOut, "scenarios", `${ran.id}-${ran.name}.json`),
    path.join(out, "scenarios", "11-workspace-switch.json"),
  );
  first.report.scenarios.push({
    findings: {
      ...ran.findings,
      workspaceSwitch: {
        firstUnchanged: hashOfFolders(first.writtenDirs) === before,
        leftOfFirst,
      },
    },
    id: 11,
    name: "workspace-switch",
    timings: ran.timings,
  });
}

/** One round of `runRounds`: its label and where it is written. */
interface Round {
  label: string;
  out: string;
}

/**
 * The same-behavior check against Studio, `rounds` times: the fixture booted
 * fresh and the scenarios run on it, then the instance booted again to read
 * every chat it wrote once more (`readBack`), and, with scenario 11 chosen,
 * `secondWorkspace` booted after it stops (scenario 11). Each later round is
 * compared with the first, which it should match.
 */
export async function runRounds({
  only,
  out,
  rounds,
  secondWorkspace,
  workspace,
}: {
  only?: readonly number[];
  out: string;
  rounds: number;
  secondWorkspace: string;
  workspace: string;
}) {
  const ran: Round[] = [];
  for (let index = 0; index < rounds; index++) {
    const label = String(index + 1);
    const roundOut = path.join(out, label);
    process.stderr.write(`round ${label}\n`);
    await bootAgain(workspace, { fresh: true });
    let run: StudioRun;
    try {
      run = await studioRun({ only, out: roundOut, workspace });
    } finally {
      await studioDrive(workspace, ["stop"]);
    }

    // Read back on a launch of its own, as the next launch reads it.
    await bootAgain(workspace, { fresh: false });
    try {
      for (const chat of run.read) {
        const again = await rpc(workspace, "workspace.message.list", {
          id: chat.chatId,
          sessionId: chat.sessionId,
        });
        run.report.readBack.push({
          chat: chat.chatId,
          equal:
            JSON.stringify(
              new Masker(run.places.masks).value(chat.messages),
            ) === JSON.stringify(new Masker(run.places.masks).value(again)),
        });
      }
    } finally {
      await studioDrive(workspace, ["stop"]);
    }

    if (only === undefined || only.includes(11)) {
      await switchWorkspace({
        first: run,
        out: roundOut,
        second: secondWorkspace,
      });
    }
    writeJSON(path.join(roundOut, "report.json"), run.report);
    ran.push({ label, out: roundOut });
  }
  const [first, ...rest] = ran;
  if (!first) throw new Error("No round ran.");
  return {
    rounds: ran,
    verdicts: rest.map((round) => ({
      against: first.label,
      round: round.label,
      ...compareRuns(
        first.out,
        round.out,
        path.join(out, `diffs-${first.label}-${round.label}`),
      ),
    })),
  };
}

/**
 * The boot marks of the instance that booted last from this checkout, by
 * name, in ms from its process's start (`logBootMark`, a window's id left
 * out of its marks' names). A development build logs to the checkout's dev
 * log, one file per boot, the newest under `current.jsonl`.
 */
export function lastBootMarks(): Record<string, number> {
  const marks: Record<string, number> = {};
  const log = fs.readFileSync(
    path.join(REPO_ROOT, "apps/studio/.logs/current.jsonl"),
    "utf8",
  );
  for (const line of log.split("\n")) {
    if (!line.includes('"scope":"boot"')) continue;
    let message: unknown;
    try {
      message = field(JSON.parse(line), "msg");
    } catch {
      // A line still being written.
      continue;
    }
    const mark =
      typeof message === "string" ? /^(.+) at (\d+)ms$/.exec(message) : null;
    if (!mark?.[1]) continue;
    marks[mark[1].replace(/^window \S+ /, "window ")] ??= Number(mark[2]);
  }
  return marks;
}

/**
 * Stops the fixture's instance, answering how long it took from the stop's
 * signal to every process of it gone (`studio-drive stop` waits for that),
 * and whether it had to be killed, which it is 10 s on.
 */
export async function stopTimed(
  workspace: string,
): Promise<{ forced: boolean; ms: number }> {
  const from = Date.now();
  const stopped = await studioDrive(workspace, ["stop"]);
  return { forced: field(stopped, "forced") === true, ms: Date.now() - from };
}
