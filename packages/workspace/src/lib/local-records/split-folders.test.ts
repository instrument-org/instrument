import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { purgeChat } from "../../test/helpers/chat-marks";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type DeviceId } from "../records/device-id";
import { recordLine } from "../records/record";
import { DEVICE_A, DEVICE_B, header, sessionId } from "../records/test-records";
import { type Copier, runCopier } from "./copier";
import { CopierClient } from "./copier-client";
import { channelPair } from "./copier-protocol";
import { localRecordsLayout } from "./local-layout";

const dir = withTempDir("split-folders");
const CHAT = "2026-12-01-trip-plans-7k3q";
const OTHER = "2026-12-01-garden-beds-2abc";

const closing: { close(): void }[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const each of closing.splice(0)) {
    each.close();
  }
});

const inFolder = (...parts: string[]) =>
  path.join(dir.path, "workspace", ...parts);
const read = (file: string) => fs.readFileSync(file, "utf8");
function write(file: string, text: string, mtime?: Date) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mtime) {
    fs.utimesSync(file, mtime, mtime);
  }
}
const logOf = (device: DeviceId, session = 1) =>
  `${sessionId(session)}.${device}.jsonl`;
const lineOf = (device: DeviceId, seq = 0, session = 1) =>
  recordLine(header(seq, { device, id: sessionId(session) }));

/** A computer whose app opened the workspace's records in the folder of this name. */
async function computer(device: DeviceId, folder = ".instrument") {
  write(inFolder(folder, "workspace.json"), "{}");
  const machineDir = path.join(dir.path, `machine-${device}`);
  const errors: unknown[] = [];
  let copier: Copier | undefined;
  const client = new CopierClient({
    connect: () => {
      const pair = channelPair();
      const running = runCopier(
        { device, folderDataDir: inFolder(folder), machineDir },
        pair.copier,
        {
          onError: (error) => errors.push(error),
          sendDelayMs: 0,
          steadyMs: 0,
          watch: false,
        },
      );
      copier = running;
      const end = () => {
        running.close();
        pair.main.close();
      };
      return { ...pair.main, kill: end, onExit: () => undefined };
    },
    device,
    folderDataDir: inFolder(folder),
    machineDir,
  });
  client.start();
  closing.push({ close: () => client.stop() });
  await client.lookedOnce();
  await client.settled();
  const layout = localRecordsLayout(machineDir);
  return {
    chat: (...parts: string[]) => path.join(layout.chatsDir, ...parts),
    client,
    device: (...parts: string[]) => path.join(layout.devicesDir, ...parts),
    errors,
    layout,
    look: async () => {
      await copier?.look();
      await client.settled();
    },
    status: () => copier?.status(),
  };
}

describe("a workspace folder a sync service split in two", () => {
  it.each([
    ["(1).instrument", "a second folder named by iCloud for Windows"],
    [".instrument (1)", "a second folder named by Google Drive"],
    [".instrument 2", "a second folder named by iCloud on a Mac"],
  ])("reads what another computer wrote in %s, %s", async (half) => {
    write(inFolder(half, "workspace.json"), "{}");
    write(inFolder(half, "chats", CHAT, logOf(DEVICE_B)), lineOf(DEVICE_B));
    write(inFolder(half, "devices", DEVICE_B, "bookmarks.jsonl"), "{}\n");
    const here = await computer(DEVICE_A);
    expect(read(here.chat(CHAT, logOf(DEVICE_B)))).toBe(lineOf(DEVICE_B));
    expect(read(here.device(DEVICE_B, "bookmarks.jsonl"))).toBe("{}\n");
  });

  it.each([
    [
      `chats (1)/${CHAT}/${logOf(DEVICE_B)}`,
      `chats/${CHAT}/${logOf(DEVICE_B)}`,
    ],
    [
      `devices (1)/${DEVICE_B}/bookmarks.jsonl`,
      `devices/${DEVICE_B}/bookmarks.jsonl`,
    ],
    [
      `chats/${CHAT}/attachments (1)/map.png`,
      `chats/${CHAT}/attachments/map.png`,
    ],
    [
      `chats/${CHAT}/notes (1)/${sessionId(1)}.${DEVICE_B}.md`,
      `chats/${CHAT}/notes/${sessionId(1)}.${DEVICE_B}.md`,
    ],
  ])("reads .instrument/%s", async (there, expected) => {
    write(
      inFolder(".instrument", "chats", CHAT, logOf(DEVICE_B, 2)),
      lineOf(DEVICE_B, 0, 2),
    );
    write(inFolder(".instrument", there), lineOf(DEVICE_B));
    const here = await computer(DEVICE_A);
    expect(read(path.join(path.dirname(here.layout.chatsDir), expected))).toBe(
      lineOf(DEVICE_B),
    );
    expect(fs.existsSync(inFolder(".instrument", there))).toBe(true);
  });

  it("keeps two computers in step that each have the other's folder under another name", async () => {
    // Computer B sees only the folder computer A has as `(1).instrument`.
    const half = "(1).instrument";
    const there = await computer(DEVICE_B, half);
    const here = await computer(DEVICE_A);
    write(here.chat(CHAT, logOf(DEVICE_A)), lineOf(DEVICE_A));
    write(here.chat(CHAT, "blobs", "a".repeat(64)), "picture");
    write(there.chat(OTHER, logOf(DEVICE_B)), lineOf(DEVICE_B));
    for (let round = 0; round < 2; round += 1) {
      await here.look();
      await there.look();
    }
    expect(read(there.chat(CHAT, logOf(DEVICE_A)))).toBe(lineOf(DEVICE_A));
    expect(read(there.chat(CHAT, "blobs", "a".repeat(64)))).toBe("picture");
    expect(read(here.chat(OTHER, logOf(DEVICE_B)))).toBe(lineOf(DEVICE_B));

    // Each goes on in the other's chat.
    fs.appendFileSync(here.chat(CHAT, logOf(DEVICE_A)), lineOf(DEVICE_A, 1));
    write(here.chat(OTHER, logOf(DEVICE_A)), lineOf(DEVICE_A));
    write(there.chat(CHAT, logOf(DEVICE_B)), lineOf(DEVICE_B));
    for (let round = 0; round < 2; round += 1) {
      await here.look();
      await there.look();
    }
    for (const each of [here, there]) {
      expect(read(each.chat(CHAT, logOf(DEVICE_A)))).toBe(
        lineOf(DEVICE_A) + lineOf(DEVICE_A, 1),
      );
      expect(read(each.chat(CHAT, logOf(DEVICE_B)))).toBe(lineOf(DEVICE_B));
      expect(read(each.chat(OTHER, logOf(DEVICE_A)))).toBe(lineOf(DEVICE_A));
    }
  });

  it("leaves another device's pictures of a chat it wrote nothing in out of the other half", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    write(
      inFolder(".instrument", "chats", CHAT, logOf(DEVICE_B)),
      lineOf(DEVICE_B),
    );
    write(
      inFolder(".instrument", "chats", CHAT, "attachments", "map.png"),
      "map",
    );
    const here = await computer(DEVICE_A);
    await here.look();
    expect(read(here.chat(CHAT, "attachments", "map.png"))).toBe("map");
    expect(fs.existsSync(inFolder("(1).instrument", "chats", CHAT))).toBe(
      false,
    );
  });

  it("sends both halves the lines an older build wrote to one while this one wrote others", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    const here = await computer(DEVICE_A);
    write(here.chat(CHAT, logOf(DEVICE_A)), lineOf(DEVICE_A));
    await here.look();
    // The older build knows only the plain half, and both number a line 1.
    const olderLine = lineOf(DEVICE_A, 1, 2);
    fs.appendFileSync(
      inFolder(".instrument", "chats", CHAT, logOf(DEVICE_A)),
      olderLine,
    );
    fs.appendFileSync(here.chat(CHAT, logOf(DEVICE_A)), lineOf(DEVICE_A, 1));
    await here.look();
    await here.look();
    for (const half of [".instrument", "(1).instrument"]) {
      const chatDir = inFolder(half, "chats", CHAT);
      const aside = fs
        .readdirSync(chatDir)
        .filter((name) => name.includes("-aside-"));
      expect(aside.map((name) => read(path.join(chatDir, name)))).toEqual([
        lineOf(DEVICE_A) + olderLine,
      ]);
      expect(read(path.join(chatDir, logOf(DEVICE_A)))).toBe(
        lineOf(DEVICE_A) + lineOf(DEVICE_A, 1),
      );
    }
  });

  it("adds each line once where both halves have a log, whichever is behind", async () => {
    const lines = [0, 1, 2].map((seq) => lineOf(DEVICE_B, seq));
    const plain = inFolder(".instrument", "chats", CHAT, logOf(DEVICE_B));
    const other = inFolder("(1).instrument", "chats", CHAT, logOf(DEVICE_B));
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    write(plain, lines.slice(0, 1).join(""));
    write(other, lines.slice(0, 2).join(""));
    const here = await computer(DEVICE_A);
    expect(read(here.chat(CHAT, logOf(DEVICE_B)))).toBe(
      lines.slice(0, 2).join(""),
    );
    write(plain, lines.join(""));
    write(other, lines.join(""));
    await here.look();
    expect(read(here.chat(CHAT, logOf(DEVICE_B)))).toBe(lines.join(""));
  });

  it("keeps the newer of two versions of a file its device rewrites or takes lines out of", async () => {
    const state = `state.${DEVICE_B}.json`;
    const older = new Date("2026-12-01T10:00:00Z");
    const newer = new Date("2026-12-01T11:00:00Z");
    const activity = path.join(DEVICE_B, "activity", "2026-12.jsonl");
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    for (const [half, at, text] of [
      [".instrument", newer, "new"],
      ["(1).instrument", older, "old"],
    ] as const) {
      write(inFolder(half, "chats", CHAT, logOf(DEVICE_B)), lineOf(DEVICE_B));
      write(inFolder(half, "chats", CHAT, state), text, at);
      write(
        inFolder(half, "devices", activity),
        text === "new" ? "one\n" : "one\ncleared\n",
        at,
      );
    }
    const here = await computer(DEVICE_A);
    await here.look();
    expect(read(here.chat(CHAT, state))).toBe("new");
    expect(read(here.device(activity))).toBe("one\n");
  });

  it("follows a chat deleted from the half that had it, and keeps one the other half still has", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    for (const [half, chat] of [
      [".instrument", CHAT],
      ["(1).instrument", CHAT],
      ["(1).instrument", OTHER],
    ] as const) {
      write(inFolder(half, "chats", chat, logOf(DEVICE_B)), lineOf(DEVICE_B));
    }
    write(
      inFolder("(1).instrument", "chats", "2026-12-01-stays-3def", "x"),
      "",
    );
    const here = await computer(DEVICE_A);
    fs.rmSync(inFolder("(1).instrument", "chats", OTHER), { recursive: true });
    fs.rmSync(inFolder("(1).instrument", "chats", CHAT), { recursive: true });
    await here.look();
    expect(fs.existsSync(here.chat(OTHER))).toBe(false);
    expect(fs.existsSync(here.chat(CHAT))).toBe(true);
  });

  it("keeps a chat gone from one half while the other can't be asked about it", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    for (const [half, chat] of [
      [".instrument", CHAT],
      ["(1).instrument", CHAT],
      // More than the one that goes, which would stay if it were most of them.
      [".instrument", OTHER],
      [".instrument", "2026-12-01-choir-songs-3def"],
      [".instrument", "2026-12-01-bike-repair-4ghj"],
    ] as const) {
      write(inFolder(half, "chats", chat, logOf(DEVICE_B)), lineOf(DEVICE_B));
    }
    const here = await computer(DEVICE_A);
    fs.rmSync(inFolder(".instrument", "chats", CHAT), { recursive: true });
    // Nothing in the other half's chats answers, as with a service signed out.
    const unanswered = inFolder("(1).instrument", "chats");
    for (const name of ["stat", "readdir"] as const) {
      // `as`: one function over each one's overloads.
      const answer = fs.promises[name] as (
        at: string,
        options?: object,
      ) => Promise<never>;
      vi.spyOn(fs.promises, name).mockImplementation(((
        at: string,
        options?: object,
      ) =>
        at.startsWith(unanswered)
          ? Promise.reject(
              Object.assign(new Error("Resource deadlock avoided"), {
                code: "EDEADLK",
              }),
            )
          : answer(at, options)) as never);
    }
    await here.look();
    expect(fs.existsSync(here.chat(CHAT))).toBe(true);
  });

  it("removes a chat for good from both halves", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    for (const half of [".instrument", "(1).instrument"]) {
      write(inFolder(half, "chats", CHAT, logOf(DEVICE_B)), lineOf(DEVICE_B));
    }
    const here = await computer(DEVICE_A);
    await purgeChat(
      here.layout.devicesDir,
      ChatIdSchema.parse(CHAT),
      {},
      DEVICE_A,
    );
    expect(await here.client.removeForGood(CHAT, false)).toBe("gone");
    for (const half of [".instrument", "(1).instrument"]) {
      expect(fs.existsSync(inFolder(half, "chats", CHAT))).toBe(false);
      expect(
        fs.existsSync(inFolder(half, "devices", DEVICE_A, "purged.jsonl")),
      ).toBe(true);
    }
  });

  it("leaves a chat in both halves where one has a line not read here", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    for (const half of [".instrument", "(1).instrument"]) {
      write(inFolder(half, "chats", CHAT, logOf(DEVICE_B)), lineOf(DEVICE_B));
    }
    const here = await computer(DEVICE_A);
    await purgeChat(
      here.layout.devicesDir,
      ChatIdSchema.parse(CHAT),
      {},
      DEVICE_A,
    );
    fs.appendFileSync(
      inFolder("(1).instrument", "chats", CHAT, logOf(DEVICE_B)),
      lineOf(DEVICE_B, 1),
    );
    expect(await here.client.removeForGood(CHAT, false)).toBe("changed");
    for (const half of [".instrument", "(1).instrument"]) {
      expect(
        fs.existsSync(inFolder(half, "chats", CHAT, logOf(DEVICE_B))),
      ).toBe(true);
    }
  });

  it("keeps every chat of a half that is gone or put together with the other by hand", async () => {
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    write(
      inFolder("(1).instrument", "chats", CHAT, logOf(DEVICE_B)),
      lineOf(DEVICE_B),
    );
    write(
      inFolder("(1).instrument", "chats", OTHER, logOf(DEVICE_B)),
      lineOf(DEVICE_B),
    );
    const here = await computer(DEVICE_A);
    fs.mkdirSync(inFolder(".instrument", "chats"), { recursive: true });
    fs.renameSync(
      inFolder("(1).instrument", "chats", CHAT),
      inFolder(".instrument", "chats", CHAT),
    );
    fs.rmSync(inFolder("(1).instrument"), { recursive: true });
    await here.look();
    write(here.chat(CHAT, logOf(DEVICE_A)), lineOf(DEVICE_A));
    await here.look();
    expect((await here.status())?.toSend).toBe(0);

    // The service brings it back with only one of its chats in it.
    write(inFolder("(1).instrument", "workspace.json"), "{}");
    write(
      inFolder("(1).instrument", "chats", CHAT, logOf(DEVICE_B)),
      lineOf(DEVICE_B),
    );
    await here.look();
    await here.look();
    expect(read(here.chat(CHAT, logOf(DEVICE_B)))).toBe(lineOf(DEVICE_B));
    expect(read(here.chat(OTHER, logOf(DEVICE_B)))).toBe(lineOf(DEVICE_B));
  });

  it.each([
    [".instrument-backup", true],
    [".instrument copy", true],
    ["(1).instrument", false],
  ])("leaves %s alone, with a workspace's record: %s", async (name, has) => {
    if (has) {
      write(inFolder(name, "workspace.json"), "{}");
    }
    write(inFolder(name, "chats", CHAT, logOf(DEVICE_B)), lineOf(DEVICE_B));
    const here = await computer(DEVICE_A);
    write(here.chat(OTHER, logOf(DEVICE_A)), lineOf(DEVICE_A));
    await here.look();
    expect(fs.existsSync(here.chat(CHAT))).toBe(false);
    expect(fs.existsSync(inFolder(name, "chats", OTHER))).toBe(false);
  });
});
