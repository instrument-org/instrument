// The same-behavior check against Studio (modes S0 and S1): the instance
// studio-drive booted from this checkout on a fixture workspace, driven
// through the renderer's own oRPC client, one `studio-drive run` per
// scenario. Boot it first, fresh, so nothing an earlier run left (a chat
// title's number, the activity rows, the stores) reads as a change, with the
// flag set the way the run is meant to see it. A fixture's first boot makes
// the machine folder the flag is written in, so `--feature` takes a second:
//
//   node .agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs boot --purpose same-behavior --workspace documents --fresh
//   node .agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs stop --workspace documents
//   node .agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs boot --purpose same-behavior --workspace documents --feature workspace_process=off
//   pnpm --filter @instrument-org/workspace same-behavior run --studio --workspace documents --out <dir>
//
// Reads each chat's records from the fixture's folders on disk once it has
// settled. A fresh read of the records is the reboot into the other mode,
// which this does not do (`readBack` stays empty).

import { execa } from "execa";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ulid } from "ulid";

import { startModelStub } from "../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";
import { systemTmpdir } from "../lib/eval-tmpdir";
import {
  field,
  listOf,
  processesOf,
  type ScenarioRun,
  settledProcesses,
} from "./driver";
import { Masker } from "./normalize";
import { scenarios } from "./scenarios";
import { commitHere, REPO_ROOT, servePages } from "./headless";
import {
  bothSpellings,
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
async function studioDrive(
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

const rpc = (workspace: string, route: string, input: unknown) =>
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

export async function runInStudio({
  only,
  out,
  workspace,
}: {
  only?: readonly number[];
  out: string;
  workspace: string;
}): Promise<RunReport> {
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
      const leftOver = await settledProcesses(before, undefined, watched);
      places.masks.places.push({
        path: run.chatId,
        token: `<chat:${scenario.name}>`,
      });
      places.workFoldersDir =
        workFoldersDirOf(home, run.chatId) ?? places.workFoldersDir;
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
      const messages = await rpc(workspace, "workspace.message.list", {
        id: run.chatId,
        sessionId: run.sessionId,
      });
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
        },
        id: scenario.id,
        name: scenario.name,
        timings: run.timings,
      });
      writeSnapshot(out, scenario, snapshot);
    }
    const stores = storesOf(places);
    report.stores = stores.broken;
    writeJSON(path.join(out, "stores.json"), stores.logs);
  } finally {
    await stub.close();
    await pages.close();
    fs.rmSync(outsideFolder, { force: true, recursive: true });
  }
  writeJSON(path.join(out, "report.json"), report);
  return report;
}
