// What a run of the same-behavior check keeps of each scenario, read off
// disk and the router once the chat has settled, and the report beside it.

import fs from "node:fs";
import path from "node:path";

import { type HostCrashFindings, type ScenarioRun } from "./driver";
import { hashOf, logFindings, Masker, type Masks } from "./normalize";

/** What one scenario left behind, masked: the part two runs must agree on. */
export interface ScenarioSnapshot {
  /**
   * What main hears from the workspace while the scenario runs, by stream
   * (`host-events.ts`), each in the order it arrived. Headless only.
   */
  events?: Record<string, unknown[]>;
  /** Hashes of the files in the chat's work folder, by masked path. */
  files: Record<string, string>;
  /** Every line of every record file of the chat, by masked path. */
  records: Record<string, string[]>;
  /** What the router answers about the chat once it settled. */
  rpc: Record<string, unknown>;
}

/** What has to hold when one workspace's instance stops and another's boots. */
interface WorkspaceSwitchFindings {
  /** Whether the first workspace's records and synced stores read the same after the second ran. */
  firstUnchanged: boolean;
  /** Processes of the first workspace's instance still running once it stopped. */
  leftOfFirst: string[];
}

/** What has to hold when the app quits mid-turn and boots again. */
export interface QuitFindings {
  /** Whether the background job the turn started was gone once the app was. */
  backgroundGone: boolean;
  /** Whether the app had to be killed, which `studio-drive stop` does 10 s on. */
  forced: boolean;
  /** Whether the open turn read back settled on the next boot. */
  interrupted: boolean;
  /** The app's processes, its host's among them, still running once it quit. */
  leftRunning: string[];
  /**
   * Whether this computer's status reads closed, in the local copy and in
   * the workspace folder. Only the local copy's is held to: a stop of the
   * app's process group signals the records copier too, which ends before
   * the quit's last send, so the workspace folder's is read, not held to.
   */
  statusClosed: { local: boolean; workspace: boolean };
}

/** What has to hold of one scenario's run, whatever the other run did. */
export interface ScenarioFindings {
  duplicates: string[];
  foreignDevice: string[];
  /** What a scenario that crashes the host found around the crash. */
  hostCrash?: HostCrashFindings;
  /** What a scenario that quits the app mid-turn found (Studio). */
  quit?: QuitFindings;
  /** What stopping one workspace and booting another found (Studio). */
  workspaceSwitch?: WorkspaceSwitchFindings;
  /** Processes the turn started that were still running once it settled. */
  leftOver: string[];
  timedOut: boolean;
}

export interface RunReport {
  commit: string;
  mode: "headless" | "studio";
  /** Whether each chat's messages read the same once a fresh actor read the same folder. */
  readBack: { chat: string; equal: boolean }[];
  scenarios: {
    findings: ScenarioFindings;
    id: number;
    name: string;
    timings: ScenarioRun["timings"];
  }[];
  /** Lines of the synced stores written twice, or by another device. */
  stores: string[];
}

/** What a run of the check is over: its folders and its device. */
export interface RunPlaces {
  deviceId: string;
  /** The folders a chat's records are in, each holding a folder per chat. */
  chatsDirs: readonly string[];
  /** The folders the synced stores' device logs are in. */
  devicesDirs: readonly string[];
  masks: Masks;
  workFoldersDir: string;
}

/** Both spellings of a folder: as named, and with its links resolved (`/var` is `/private/var`). */
export function bothSpellings(folder: string, token: string) {
  const real = fs.existsSync(folder) ? fs.realpathSync(folder) : folder;
  return real === folder
    ? [{ path: folder, token }]
    : [
        { path: folder, token },
        { path: real, token },
      ];
}

function walk(folder: string): string[] {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .flatMap((entry) =>
      entry.isFile() ? [path.join(entry.parentPath, entry.name)] : [],
    );
}

const linesOf = (file: string) =>
  fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "");

/**
 * The chat's records, every line masked, its work folder's files, hashed,
 * and what the router answered and main heard, masked.
 */
export function snapshotOf(
  places: RunPlaces,
  chatId: string,
  {
    events,
    rpc,
  }: { events?: Record<string, unknown[]>; rpc: Record<string, unknown> },
): {
  findings: Omit<ScenarioFindings, "leftOver" | "timedOut">;
  snapshot: ScenarioSnapshot;
} {
  const masker = new Masker(places.masks);
  const recordFiles = places.chatsDirs
    .flatMap((dir) => walk(path.join(dir, chatId)))
    .sort();
  const records: Record<string, string[]> = {};
  const findings = {
    duplicates: [] as string[],
    foreignDevice: [] as string[],
  };
  for (const file of recordFiles) {
    if (!/\.(jsonl?|md|txt)$/.test(file)) {
      records[masker.text(file)] = [hashOf(fs.readFileSync(file))];
      continue;
    }
    const lines = linesOf(file);
    records[masker.text(file)] = lines.map((line) => masker.line(line));
    // Only this device's logs: another device's are not this run's to write.
    if (
      file.endsWith(".jsonl") &&
      path.basename(file).includes(places.deviceId)
    ) {
      const found = logFindings(lines, { deviceId: places.deviceId });
      findings.duplicates.push(
        ...found.duplicates.map((line) => masker.line(line)),
      );
      findings.foreignDevice.push(
        ...found.foreignDevice.map((line) => masker.line(line)),
      );
    }
  }
  const files = Object.fromEntries(
    walk(path.join(places.workFoldersDir, chatId))
      .sort()
      .map((file) => [
        masker.text(file),
        hashOf(masker.text(fs.readFileSync(file, "utf8"))),
      ]),
  );
  return {
    findings,
    snapshot: {
      ...(events && {
        events: Object.fromEntries(
          Object.entries(events).map(([stream, heard]) => [
            stream,
            heard.map((each) => masker.value(each)),
          ]),
        ),
      }),
      files,
      records,
      rpc: Object.fromEntries(
        Object.entries(rpc).map(([key, value]) => [key, masker.value(value)]),
      ),
    },
  };
}

/** Lines sorted by what each says once masked on its own, ids numbered within the line. */
function inOrderOfContent(lines: readonly string[], masks: Masks): string[] {
  return lines
    .map((line) => ({ key: new Masker(masks).line(line), line }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ line }) => line);
}

/**
 * The one device that wrote a synced store's log in `devicesDirs`, or ""
 * where none or several did: the device of a run whose scenarios wrote no
 * chat to read it from (scenario 11 alone). A fixture's seeder leaves only
 * its `device.json`.
 */
function onlyDeviceIn(devicesDirs: readonly string[]): string {
  const devices = new Set(
    devicesDirs.flatMap((dir) =>
      fs.existsSync(dir)
        ? fs
            .readdirSync(dir, { withFileTypes: true })
            .filter(
              (entry) =>
                entry.isDirectory() &&
                entry.name.startsWith("dev_") &&
                fs
                  .readdirSync(path.join(dir, entry.name))
                  .some((file) => file.endsWith(".jsonl")),
            )
            .map((entry) => entry.name)
        : [],
    ),
  );
  const [only] = devices;
  return devices.size === 1 && only !== undefined ? only : "";
}

/** The chat an activity line was written for, where it names one. */
function chatOfLine(line: string): unknown {
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === "object" && parsed !== null && "chat" in parsed
      ? parsed.chat
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Every synced store's device log, masked, and the lines of them written
 * twice or by another device. The activity of the chats in `leftOut`, whose
 * records differ between runs by design (`crashHostOnceRunning`), is left
 * out of the logs compared.
 */
export function storesOf(
  places: RunPlaces,
  { leftOut = [] }: { leftOut?: readonly string[] } = {},
) {
  const deviceId = places.deviceId || onlyDeviceIn(places.devicesDirs);
  const masks = { ...places.masks, deviceId };
  const masker = new Masker(masks);
  const files = places.devicesDirs
    .flatMap(walk)
    .filter((file) => file.endsWith(".jsonl"))
    .sort();
  const broken: string[] = [];
  const logs: Record<string, string[]> = {};
  for (const file of files) {
    const lines = linesOf(file);
    // The activity log takes a line as each model request ends, so the
    // requests of two sessions running at once (a chat and its task) land
    // in either order: its lines are compared in order of what they say.
    const compared = file.includes(`${path.sep}activity${path.sep}`)
      ? inOrderOfContent(
          lines.filter((line) => !leftOut.includes(String(chatOfLine(line)))),
          masks,
        )
      : lines;
    logs[masker.text(file)] = compared.map((line) => masker.line(line));
    const found = logFindings(lines, { deviceId });
    broken.push(
      ...[...found.duplicates, ...found.foreignDevice].map((line) =>
        masker.line(line),
      ),
    );
  }
  return { broken, logs };
}

/**
 * Writes one scenario's snapshot where `compare` reads it, or, for one whose
 * records differ between runs by design, beside it in `checks/` to read.
 */
export function writeSnapshot(
  out: string,
  scenario: { id: number; name: string },
  snapshot: ScenarioSnapshot,
  { compared = true }: { compared?: boolean } = {},
) {
  const dir = path.join(out, compared ? "scenarios" : "checks");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${scenario.id}-${scenario.name}.json`),
    `${JSON.stringify(snapshot, null, 2)}\n`,
  );
}

export function writeJSON(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** What a run broke, one line each, for a summary and for `compare`. */
export function brokenOf(findings: ScenarioFindings): string[] {
  return [
    ...(findings.timedOut ? ["timed out"] : []),
    ...(findings.duplicates.length > 0
      ? [`${findings.duplicates.length} line(s) written twice`]
      : []),
    ...(findings.foreignDevice.length > 0
      ? [`${findings.foreignDevice.length} line(s) of another device`]
      : []),
    ...(findings.leftOver.length > 0
      ? [`left running: ${findings.leftOver.join("; ")}`]
      : []),
    ...(findings.hostCrash ? hostCrashBroken(findings.hostCrash) : []),
    ...(findings.quit ? quitBroken(findings.quit) : []),
    ...(findings.workspaceSwitch
      ? [
          ...(findings.workspaceSwitch.firstUnchanged
            ? []
            : ["the first workspace changed while the second was open"]),
          ...(findings.workspaceSwitch.leftOfFirst.length > 0
            ? [
                `left running after the first workspace stopped: ${findings.workspaceSwitch.leftOfFirst.join("; ")}`,
              ]
            : []),
        ]
      : []),
  ];
}

/**
 * What a host crash scenario broke. Where there was no host to crash, the
 * chat was stopped instead, so only what a stop promises is checked there.
 */
function hostCrashBroken(found: HostCrashFindings): string[] {
  const after = found.crashed ? "the crash" : "the stop";
  return [
    ...(found.crashed && !found.callAfterCrash.answered
      ? [`a call after the crash failed: ${found.callAfterCrash.why ?? ""}`]
      : []),
    ...(found.interrupted
      ? []
      : [`the open turn did not settle after ${after}`]),
    ...(found.crashed && !found.reaped
      ? ["the background process outlived the crash"]
      : []),
    ...(found.nextMessage ? [] : [`no reply to the message after ${after}`]),
  ];
}

/** What a quit mid-turn broke. */
function quitBroken(found: QuitFindings): string[] {
  return [
    ...(found.forced ? ["the quit did not finish and was killed"] : []),
    ...(found.interrupted
      ? []
      : ["the open turn did not read back settled after the quit"]),
    ...(found.backgroundGone ? [] : ["the background job outlived the quit"]),
    ...(found.leftRunning.length > 0
      ? [`left running after the quit: ${found.leftRunning.join("; ")}`]
      : []),
    ...(found.statusClosed.local
      ? []
      : ["the local copy's status was not written closed"]),
  ];
}
