import fs from "node:fs";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { purgeChat } from "../../test/helpers/chat-marks";
import { servicesOfConfig } from "../../test/helpers/services-of-config";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type Copier, runCopier } from "../local-records/copier";
import {
  type CopierConnection,
  CopierClient,
} from "../local-records/copier-client";
import { channelPair, type CopyStatus } from "../local-records/copier-protocol";
import { kindOfDomain } from "../local-records/device-files";
import {
  installedRecordsCopier,
  recordsCopyOf,
  refuseRecordsCopiesHere,
} from "../local-records/held-copies";
import { localRecordsLayout } from "../local-records/local-layout";
import { recordLine } from "../records/record";
import { DEVICE_B, header, sessionId } from "../records/test-records";
import { storeFolders } from "../synced-store/held-stores";
import { openSyncedStore } from "../synced-store/synced-store";
import { syncedLine } from "../synced-store/synced-record";
import { getWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import { workspaceLayout } from "../workspace-layout";
import { installCopierFromMain } from "./copier-from-main";
import { overPort, serveOnPort } from "./link";
import { mainClientOver, mainLinkOver, serveMain } from "./main-contract";
import { copierServiceOf } from "./main-contract/copier";
import { notServedYetGroup } from "./not-served-yet";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";
import { type MainServices } from "./protocol";

const dir = withTempDir("copier-from-main");
const T0 = Date.parse("2026-12-01T12:00:00.000Z");

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) {
    close();
  }
});

// This file is the workspace's host, where the copier main started is the
// one sender of what the workspace writes.
beforeAll(() => {
  refuseRecordsCopiesHere();
});

/** The workspace the test setup made, and this computer's folder for it. */
function place() {
  const { deviceId, rootDir, workspaceMachineDir } = workspacePlaces();
  return { deviceId, rootDir, workspaceMachineDir };
}

const dataDir = (...parts: string[]) =>
  path.join(workspaceLayout(place().rootDir).dataDir, ...parts);
const local = () => localRecordsLayout(place().workspaceMachineDir);

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const read = (file: string) => fs.readFileSync(file, "utf8");

/**
 * Main's copier client over a copier in memory, served to the host over a
 * node MessageChannel as main serves it, and the host's copier installed
 * over that link.
 */
function hostCopierOverMain() {
  const { deviceId, rootDir, workspaceMachineDir } = place();
  const copiers: Copier[] = [];
  const client = new CopierClient({
    connect: (): CopierConnection => {
      const pair = channelPair();
      copiers.push(
        runCopier(
          {
            device: deviceId,
            folderDataDir: workspaceLayout(rootDir).dataDir,
            machineDir: workspaceMachineDir,
          },
          pair.copier,
          { sendDelayMs: 0, steadyMs: 0, watch: false },
        ),
      );
      return {
        ...pair.main,
        kill: () => {
          pair.main.close();
        },
        onExit: () => undefined,
      };
    },
    device: deviceId,
    folderDataDir: workspaceLayout(rootDir).dataDir,
    machineDir: workspaceMachineDir,
    restartDelaysMs: [0],
  });
  client.start();

  const services: Partial<MainServices> = {
    copier: copierServiceOf(() => client),
    hostSetup: notServedYetGroup("services.hostSetup"),
    layoutMarks: notServedYetGroup("services.layoutMarks"),
    logs: notServedYetGroup("services.logs"),
    processes: notServedYetGroup("services.processes"),
    shell: notServedYetGroup("services.shell"),
  };
  const channel = new MessageChannel();
  serveOnPort(
    serveMain(servicesOfConfig(getWorkspaceConfig(), services)),
    channel.port2,
    {},
    { interceptors: [throwWireErrors] },
  );
  const { client: link } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const main = mainClientOver(mainLinkOver(link, () => undefined));

  installCopierFromMain(main, {
    deviceId,
    rootDir,
    workspaceMachineDir,
  });
  closing.push(() => {
    channel.port1.close();
    channel.port2.close();
    client.stop();
    for (const each of copiers) {
      each.close();
    }
  });
  const copier = installedRecordsCopier();
  if (!copier) {
    throw new Error("The host's copier was not installed");
  }
  return { copier, copiers, main, mainCopier: client };
}

describe("the host's records copier, through main", () => {
  it("is what a synced store opens through, where none is built in the host", () => {
    const { deviceId, rootDir } = place();
    expect(() => recordsCopyOf({ device: deviceId, rootDir })).toThrow(
      "copies only through the one main started",
    );

    const { copier } = hostCopierOverMain();

    expect(recordsCopyOf({ device: deviceId, rootDir })).toBe(copier);
  });

  it("sends what a store in the host writes, takes in another device's, and tells the store", async () => {
    const { copier } = hostCopierOverMain();
    const { deviceId, rootDir } = place();
    const store = await openSyncedStore({
      ...storeFolders("bookmarks", { device: deviceId, rootDir }),
      device: deviceId,
      domain: "bookmarks",
      now: () => T0,
    });
    closing.push(() => {
      store.close();
    });

    await store.apply([{ key: "a", t: "set", value: { title: "A" } }]);
    await copier.settled();
    expect(read(dataDir("devices", deviceId, "bookmarks.jsonl"))).toBe(
      read(copier.localPath(`${deviceId}/bookmarks.jsonl`)),
    );

    write(
      dataDir("devices", DEVICE_B, "bookmarks.jsonl"),
      syncedLine({
        at: new Date(T0),
        device: DEVICE_B,
        key: "b",
        seq: 0,
        t: "set",
        value: { title: "B" },
      }),
    );
    // Taken in by a call of the host's own, so the store hears of it only
    // through the copier's changes.
    await expect(copier.takeIn([kindOfDomain("bookmarks")])).resolves.toEqual({
      behind: false,
    });
    await vi.waitFor(() => {
      expect(store.get("b")).toEqual({ title: "B" });
    });
  });

  it("mirrors the copier's status as it changes", async () => {
    const { copier } = hostCopierOverMain();
    const heard: CopyStatus[] = [];
    copier.onStatus((status) => {
      heard.push(status);
    });

    await copier.lookedOnce();

    await vi.waitFor(() => {
      expect(heard.at(-1)?.lookedOnce).toBe(true);
    });
    expect(copier.status).toEqual(heard.at(-1));
  });

  it("notes a chat going to the Trash here, takes it out of the folder, and sends it whole once it is back", async () => {
    const chat = "2026-12-02-garden-beds-4m8p";
    const log = `${sessionId(1)}.${place().deviceId}.jsonl`;
    const line = recordLine(
      header(0, { device: place().deviceId, id: sessionId(1) }),
    );
    write(dataDir("chats", chat, log), line);
    const { copier, mainCopier } = hostCopierOverMain();
    const told = {
      putBack: vi.spyOn(mainCopier, "sendPutBack"),
      trashed: vi.spyOn(mainCopier, "chatTrashed"),
    };
    await copier.settled();
    const here = path.join(local().chatsDir, chat);
    expect(fs.existsSync(here)).toBe(true);

    copier.chatTrashing(chat);
    // Written before the chat's local copy goes, with no wait on main.
    expect(fs.readdirSync(local().trashedDir)).toEqual([chat]);
    const trash = path.join(dir.path, "Trash");
    fs.mkdirSync(trash);
    fs.renameSync(here, path.join(trash, chat));
    copier.chatTrashed(chat);
    await copier.settled();
    // Told main's copier before the wait for it to settle reached it.
    expect(told.trashed).toHaveBeenCalledWith(chat);
    expect(fs.existsSync(dataDir("chats", chat))).toBe(false);
    expect(fs.readdirSync(local().trashedDir)).toEqual([]);

    copier.chatPutBack(chat);
    fs.renameSync(path.join(trash, chat), here);
    copier.chatPutBack(chat);
    await copier.settled();
    expect(told.putBack).toHaveBeenCalledTimes(2);
    expect(read(dataDir("chats", chat, log))).toBe(line);
  });

  it("sends a chat again in the run after one that ended in the middle of trashing it, and leaves one that went out of the folder", async () => {
    const { deviceId } = place();
    const stayed = "2026-12-06-kite-frame-2h8r";
    const went = "2026-12-06-lamp-shade-5t1n";
    const log = `${sessionId(1)}.${deviceId}.jsonl`;
    const line = (seq: number) =>
      recordLine(header(seq, { device: deviceId, id: sessionId(1) }));
    for (const chat of [stayed, went]) {
      write(path.join(local().chatsDir, chat, log), line(0));
    }
    const { copier, main, mainCopier } = hostCopierOverMain();
    await copier.settled();
    copier.chatTrashing(stayed);
    copier.chatTrashing(went);
    fs.renameSync(
      path.join(local().chatsDir, went),
      path.join(dir.path, "trashed"),
    );

    // The next run, with main's client and the copier still up.
    installCopierFromMain(main, place());
    fs.appendFileSync(path.join(local().chatsDir, stayed, log), line(1));
    await mainCopier.settled();

    expect(read(dataDir("chats", stayed, log))).toBe(line(0) + line(1));
    expect(fs.existsSync(dataDir("chats", went))).toBe(false);
  });

  it("keeps the note of a chat going to the Trash again just after it was put back", async () => {
    const chat = "2026-12-04-pond-pump-7q3w";
    const { deviceId } = place();
    write(
      path.join(local().chatsDir, chat, `${sessionId(1)}.${deviceId}.jsonl`),
      recordLine(header(0, { device: deviceId, id: sessionId(1) })),
    );
    const { copier, mainCopier } = hostCopierOverMain();
    const told = vi.spyOn(mainCopier, "sendPutBack");

    copier.chatPutBack(chat);
    // The put back is still on its way to main.
    copier.chatTrashing(chat);
    await copier.settled();

    expect(told).toHaveBeenCalledWith(chat);
    expect(fs.readdirSync(local().trashedDir)).toEqual([chat]);
  });

  it("tells of each device's log the copier took into a chat already here", async () => {
    const chat = "2026-12-03-bread-starter-9x2k";
    const { deviceId } = place();
    const theirs = `${sessionId(1)}.${DEVICE_B}.jsonl`;
    const line = recordLine(header(0, { device: DEVICE_B, id: sessionId(1) }));
    write(path.join(local().chatsDir, chat, theirs), line);
    write(
      dataDir("chats", chat, theirs),
      line + recordLine(header(1, { device: DEVICE_B, id: sessionId(1) })),
    );
    const own = `${sessionId(2)}.${deviceId}.jsonl`;
    write(
      dataDir("chats", chat, own),
      recordLine(header(0, { device: deviceId, id: sessionId(2) })),
    );
    const { copier, copiers } = hostCopierOverMain();
    const heard: string[] = [];
    copier.onChatFiles((files) => {
      heard.push(...files);
    });

    await copiers.at(-1)?.chats.takeInGroup(chat);

    await vi.waitFor(() => {
      expect(heard.toSorted()).toEqual(
        [`${chat}/${own}`, `${chat}/${theirs}`].toSorted(),
      );
    });
  });

  it("hears of a purged chat the copier held before it listened, and has it sent once it says it stays", async () => {
    const chat = ChatIdSchema.parse("2026-12-05-seed-swap-3k7d");
    const { deviceId } = place();
    const log = `${sessionId(1)}.${deviceId}.jsonl`;
    const line = recordLine(header(0, { device: deviceId, id: sessionId(1) }));
    write(path.join(local().chatsDir, chat, log), line);
    await purgeChat(local().devicesDir, chat);
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    const { copier } = hostCopierOverMain();
    await copier.lookedOnce();
    await copier.settled();
    expect(fs.existsSync(dataDir("chats", chat))).toBe(false);

    const heard: string[] = [];
    const stop = copier.onHeldChats((chats) => {
      heard.push(...chats);
    });
    await vi.waitFor(() => {
      expect(heard).toEqual([chat]);
    });
    stop();

    copier.judged(chat, true);
    await vi.waitFor(() => {
      expect(read(dataDir("chats", chat, log))).toBe(line);
    });
  });
});
