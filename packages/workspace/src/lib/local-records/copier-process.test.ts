import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { stuckFile } from "../../test/helpers/stuck-file";
import { withTempDir } from "../../test/helpers/temp-dir";
import { recordLine } from "../records/record";
import { DEVICE_A, DEVICE_B, header, sessionId } from "../records/test-records";
import { type CopierConnection, CopierClient } from "./copier-client";
import { spawnCopier } from "./copier-process";
import { localRecordsLayout } from "./local-layout";

/**
 * The copier as the app runs it, a process of its own (from source, through
 * tsx), killed and stuck the ways the app meets it.
 */

const dir = withTempDir("copier-process");
const CHAT = "2026-12-01-trip-plans-7k3q";
const ENTRY = path.join(import.meta.dirname, "copier-main.ts");

const stopping: (() => void)[] = [];
afterEach(() => {
  for (const stop of stopping.splice(0)) {
    stop();
  }
});

const dataDir = (...parts: string[]) =>
  path.join(dir.path, "workspace", ".instrument", ...parts);
const machineDir = () => path.join(dir.path, "machine");

/** The copier process and main's client, with the connection running now. */
function startCopier() {
  let current: CopierConnection | undefined;
  const client = new CopierClient({
    connect: () => {
      current = spawnCopier({
        args: ["--import", "tsx", ENTRY],
        command: process.execPath,
        start: {
          device: DEVICE_A,
          folderDataDir: dataDir(),
          machineDir: machineDir(),
          workspaceDbFile: path.join(machineDir(), "workspace.db"),
        },
      });
      return current;
    },
    device: DEVICE_A,
    folderDataDir: dataDir(),
    machineDir: machineDir(),
    restartDelaysMs: [0],
  });
  client.start();
  stopping.push(() => {
    client.stop();
  });
  return { client, current: () => current };
}

/** Answers once `check` holds, looking every 50 ms, or throws past `ms`. */
async function until(check: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error("Not in time");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const exists = (file: string) => fs.existsSync(file);
const read = (file: string) =>
  exists(file) ? fs.readFileSync(file) : Buffer.alloc(0);

describe("the copier's process", { timeout: 60_000 }, () => {
  it("sends every line once, however often it is killed mid-send", async () => {
    const log = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const localLog = path.join(
      localRecordsLayout(machineDir()).chatsDir,
      CHAT,
      log,
    );
    const folderLog = dataDir("chats", CHAT, log);
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    fs.mkdirSync(path.dirname(localLog), { recursive: true });
    const { current } = startCopier();

    // Lines written in bursts, the copier killed a while after each: before
    // its send, during it, or after.
    let seq = 0;
    for (const killAfterMs of [100, 450, 520, 700, 300, 600]) {
      for (let n = 0; n < 6; n++, seq++) {
        fs.appendFileSync(
          localLog,
          recordLine(header(seq, { device: DEVICE_A, id: sessionId(1) })),
        );
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      await new Promise((resolve) => setTimeout(resolve, killAfterMs));
      current()?.kill();
    }
    await until(() => read(folderLog).equals(read(localLog)), 30_000);
    expect(read(folderLog).toString()).toBe(read(localLog).toString());
  });

  it.skipIf(process.platform === "win32")(
    "leaves main free while a read in the workspace folder is stuck, and dies at once when killed",
    async () => {
      // Another device's log that a stuck service never brings.
      fs.mkdirSync(dataDir("chats", CHAT), { recursive: true });
      const stuckPath = dataDir(
        "chats",
        CHAT,
        `${sessionId(1)}.${DEVICE_B}.jsonl`,
      );
      const stuck = stuckFile(stuckPath);
      stopping.push(stuck.release);
      fs.writeFileSync(
        dataDir("chats", CHAT, `${sessionId(2)}.${DEVICE_B}.jsonl`),
        recordLine(header(0, { device: DEVICE_B, id: sessionId(2) })),
      );
      const { client, current } = startCopier();
      // Listed as arriving: its other log is taken in, the stuck one is not.
      await until(
        () => client.status?.arriving.includes(CHAT) === true,
        20_000,
      );

      // Main's own loop keeps time while the copier waits on the pipe.
      let ticks = 0;
      let latest = 0;
      let last = Date.now();
      const ticker = setInterval(() => {
        const now = Date.now();
        latest = Math.max(latest, now - last);
        last = now;
        ticks += 1;
      }, 20);
      expect(await client.takeIn([])).toEqual({ behind: false });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      clearInterval(ticker);
      expect(ticks).toBeGreaterThan(30);
      expect(latest).toBeLessThan(200);
      // The copier's read is still waiting on the pipe: a writer opens only
      // where there is a reader.
      expect(() =>
        fs.closeSync(
          fs.openSync(
            stuckPath,
            fs.constants.O_WRONLY | fs.constants.O_NONBLOCK,
          ),
        ),
      ).not.toThrow();

      const connection = current();
      const ended = new Promise<number>((resolve) => {
        const at = Date.now();
        connection?.onExit(() => {
          resolve(Date.now() - at);
        });
      });
      client.stop();
      expect(await ended).toBeLessThan(1000);
    },
  );
});
