import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { runCopier } from "../local-records/copier";
import { CopierClient } from "../local-records/copier-client";
import { channelPair } from "../local-records/copier-protocol";
import { localRecordsLayout } from "../local-records/local-layout";
import { DEVICE_A, DEVICE_B, header, sessionId } from "../records/test-records";
import { recordLine } from "../records/record";
import { openWorkspaceDb } from "../workspace-db";
import { workspaceLayout } from "../workspace-layout";
import {
  markNewWorkspace,
  settleWorkspace,
  updateRegistry,
  workspaceMachineDirOf,
} from "./workspaces";

const dir = withTempDir("replaced-folder");
const userDataDir = () => path.join(dir.path, "userData");
const machineDir = () => workspaceMachineDirOf(userDataDir(), "default");
const local = () => localRecordsLayout(machineDir());
const folder = () => path.join(dir.path, "Instrument");

const closing: { stop(): void }[] = [];
afterEach(() => {
  for (const each of closing.splice(0)) {
    each.stop();
  }
});

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Every file under a folder, by its path there, with what it holds. */
function filesIn(at: string): Record<string, string> {
  return Object.fromEntries(
    fs
      .readdirSync(at, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [
          path.relative(at, file).split(path.sep).join("/"),
          fs.readFileSync(file, "utf8"),
        ] as const;
      })
      .toSorted(([a], [b]) => (a < b ? -1 : 1)),
  );
}

const line = (device: typeof DEVICE_A, seq = 0) =>
  recordLine(header(seq, { device, id: sessionId(1) }));
const chatNamed = (n: number) => `2026-12-01-chat-${n}-7k3${n}`;
const chatsNamed = (count: number) =>
  Array.from({ length: count }, (_, n) => chatNamed(n));

const opening = () => ({
  userDataDir: userDataDir(),
  workspace: {
    id: "default",
    isDefault: true,
    path: folder(),
    pinned: false,
  },
});

/** What a launch does to the workspace in `folder()` before its copier starts. */
function open() {
  markNewWorkspace(opening());
  settleWorkspace(opening());
}

/** A launch over the workspace in `folder()`, up to the copier's first look being done. */
async function launch() {
  open();
  const { dataDir } = workspaceLayout(folder());
  const client = new CopierClient({
    connect: () => {
      const pair = channelPair();
      const copier = runCopier(
        { device: DEVICE_A, folderDataDir: dataDir, machineDir: machineDir() },
        pair.copier,
        {
          database: () =>
            openWorkspaceDb(path.join(machineDir(), "workspace.db")).database,
          sendDelayMs: 0,
          steadyMs: 0,
          watch: false,
        },
      );
      return {
        ...pair.main,
        kill: () => {
          copier.close();
          pair.main.close();
        },
        onExit: () => undefined,
      };
    },
    device: DEVICE_A,
    folderDataDir: dataDir,
    machineDir: machineDir(),
  });
  closing.push(client);
  client.start();
  await client.settled();
  return client;
}

/** `count` chats this computer and another wrote in, in step with the workspace folder. */
async function inStep(count: number) {
  updateRegistry(userDataDir(), () => ({
    active: "default",
    workspaces: [{ id: "default", path: folder() }],
  }));
  const { chatsDir, devicesDir } = workspaceLayout(folder());
  for (const chat of chatsNamed(count)) {
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    write(path.join(chatsDir, chat, theirs), line(DEVICE_B));
    write(path.join(chatsDir, chat, "blobs", "picture.png"), "theirs");
    const here = path.join(local().chatsDir, chat);
    write(path.join(here, `${sessionId(1)}.${DEVICE_A}.jsonl`), line(DEVICE_A));
    write(path.join(here, `state.${DEVICE_A}.json`), "{}");
    write(path.join(here, "attachments", "itinerary.pdf"), "mine");
  }
  write(path.join(local().devicesDir, DEVICE_A, "device.json"), "{}");
  const client = await launch();
  client.stop();
  expect(filesIn(chatsDir)).toEqual(filesIn(local().chatsDir));
  expect(fs.readdirSync(devicesDir)).toEqual([DEVICE_A]);
  return filesIn(local().chatsDir);
}

it("keeps what had arrived of a chat that was still downloading, but for one being deleted", async () => {
  await inStep(4);
  const { arrivingDir, trashedDir } = local();
  const [coming, going] = ["2026-12-02-coming-9m2q", "2026-12-02-going-4t8w"];
  const log = `${sessionId(2)}.${DEVICE_B}.jsonl`;
  for (const chat of [coming, going]) {
    write(path.join(arrivingDir, chat, log), line(DEVICE_B));
  }
  write(path.join(trashedDir, going), "");
  fs.rmSync(workspaceLayout(folder()).dataDir, { recursive: true });

  await launch();
  const names = [...chatsNamed(4), coming];
  expect(fs.readdirSync(local().chatsDir).toSorted()).toEqual(names);
  const { chatsDir } = workspaceLayout(folder());
  expect(fs.readdirSync(chatsDir).toSorted()).toEqual(names);
  expect(fs.readdirSync(path.join(chatsDir, coming))).toEqual([log]);
});

it("gives a folder no record until every chat is noted, where making it a workspace failed", async () => {
  await inStep(2);
  const { trashedFromFolderDir } = local();
  const { dataDir, identityFile } = workspaceLayout(folder());
  fs.rmSync(dataDir, { recursive: true });
  // No note can be made while a file has the notes' name, as on a full disk.
  fs.rmSync(trashedFromFolderDir, { force: true, recursive: true });
  fs.writeFileSync(trashedFromFolderDir, "");
  expect(() => markNewWorkspace(opening())).toThrow();
  expect(() => settleWorkspace(opening())).toThrow();
  expect(fs.existsSync(identityFile)).toBe(false);

  fs.rmSync(trashedFromFolderDir);
  open();
  expect(fs.readdirSync(trashedFromFolderDir)).toEqual(chatsNamed(2));
});

// Two chats gone read as deleted on another computer, and five as a fault of
// the folder that ends.
it.each([2, 5])(
  "keeps all %i chats of a workspace whose .instrument folder was taken out, and sends them whole",
  async (count) => {
    const before = await inStep(count);
    fs.rmSync(workspaceLayout(folder()).dataDir, { recursive: true });

    // A launch that ended before its copier sent anything.
    open();
    const client = await launch();
    const { chatsDir, devicesDir } = workspaceLayout(folder());
    expect(filesIn(local().chatsDir)).toEqual(before);
    expect(filesIn(chatsDir)).toEqual(before);
    expect(client.status?.failed).toEqual([]);
    expect(filesIn(devicesDir)).toEqual(filesIn(local().devicesDir));

    // In step again: one deleted on another computer goes as any does.
    client.stop();
    fs.rmSync(path.join(chatsDir, chatNamed(0)), { recursive: true });
    await launch();
    expect(fs.readdirSync(local().chatsDir).toSorted()).toEqual(
      chatsNamed(count).slice(1),
    );
  },
);
