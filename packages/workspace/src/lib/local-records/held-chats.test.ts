import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { purgeChat } from "../../test/helpers/chat-marks";
import { withTempDir } from "../../test/helpers/temp-dir";
import { logFileName } from "../records/file-names";
import { DEVICE_A, sessionId } from "../records/test-records";
import { HeldChats } from "./held-chats";
import { localRecordsLayout } from "./local-layout";

const dir = withTempDir("held-chats");
const CHAT = ChatIdSchema.parse("2026-12-01-trip-plans-7k3q");
const OTHER = "2026-12-02-garden-notes-4m8x";

let held: HeldChats;
const local = () => localRecordsLayout(dir.path);
const logOf = (chat: string) =>
  path.join(local().chatsDir, chat, logFileName(sessionId(1), DEVICE_A));

beforeEach(async () => {
  held = new HeldChats(local());
  for (const chat of [CHAT, OTHER]) {
    await fs.mkdir(path.dirname(logOf(chat)), { recursive: true });
    await fs.writeFile(logOf(chat), "one\n");
  }
});

async function purge(read?: Record<string, number>) {
  await purgeChat(local().devicesDir, CHAT, read);
  await held.read();
}

describe("the chats the copier holds", () => {
  it("are those some computer purged, named once for the files and purges they have", async () => {
    await held.read();
    expect(await held.toJudge()).toEqual([]);

    await purge();
    expect([held.isHeld(CHAT), held.isHeld(OTHER)]).toEqual([true, false]);
    expect(await held.toJudge()).toEqual([CHAT]);
    expect(await held.toJudge()).toEqual([]);
    expect(await held.toJudge({ every: true })).toEqual([CHAT]);

    await fs.appendFile(logOf(CHAT), "two\n");
    expect(await held.toJudge()).toEqual([CHAT]);
    await purge({ [DEVICE_A]: 1 });
    expect(await held.toJudge()).toEqual([CHAT]);
  });

  it("are held no more once said to stay, until another purge", async () => {
    await purge();
    expect(held.judged(CHAT, false)).toBe(false);
    expect([held.isHeld(CHAT), held.staysHere(CHAT)]).toEqual([true, false]);

    expect(held.judged(CHAT, true)).toBe(true);
    expect([held.isHeld(CHAT), held.staysHere(CHAT)]).toEqual([false, true]);
    // Said again, it has not just come to stay.
    expect(held.judged(CHAT, true)).toBe(false);
    expect(await held.toJudge({ every: true })).toEqual([]);

    await purge({ [DEVICE_A]: 1 });
    expect([held.isHeld(CHAT), held.staysHere(CHAT)]).toEqual([true, false]);
  });

  it("never include a chat nobody purged, whatever is said of it", async () => {
    await purge();

    expect(held.judged(OTHER, true)).toBe(false);
    expect(held.staysHere(OTHER)).toBe(false);
  });
});
