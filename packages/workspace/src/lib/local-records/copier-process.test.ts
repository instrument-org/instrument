import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { stuckFile } from "../../test/helpers/stuck-file";
import { withTempDir } from "../../test/helpers/temp-dir";
import { recordLine } from "../records/record";
import { DEVICE_A, DEVICE_B, header, sessionId } from "../records/test-records";
import {
  type CopierClientOptions,
  type CopierConnection,
  CopierClient,
} from "./copier-client";
import { type CopierUncaught } from "./copier-protocol";
import { spawnCopier } from "./copier-process";
import { localRecordsLayout } from "./local-layout";

/**
 * The copier as the app runs it, a process of its own (from source, through
 * tsx), killed and stuck the ways the app meets it.
 */

const dir = withTempDir("copier-process");
const CHAT = "2026-12-01-trip-plans-7k3q";
const ENTRY = path.join(import.meta.dirname, "copier-main.ts");

const stopping: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const stop of stopping.splice(0)) {
    await stop();
  }
});

const dataDir = (...parts: string[]) =>
  path.join(dir.path, "workspace", ".instrument", ...parts);
const machineDir = () => path.join(dir.path, "machine");

/** The copier process and main's client, with the connection running now. */
function startCopier({
  nodeArgs = [],
  ...options
}: { nodeArgs?: string[] } & Pick<
  CopierClientOptions,
  "onError" | "onUncaught"
> = {}) {
  let current: CopierConnection | undefined;
  let exited = Promise.resolve();
  const client = new CopierClient({
    connect: () => {
      const connection = spawnCopier({
        args: ["--import", "tsx", ...nodeArgs, ENTRY],
        command: process.execPath,
        start: {
          device: DEVICE_A,
          folderDataDir: dataDir(),
          machineDir: machineDir(),
          workspaceDbFile: path.join(machineDir(), "workspace.db"),
        },
      });
      exited = new Promise((resolve) => {
        connection.onExit(() => {
          resolve();
        });
      });
      current = connection;
      return connection;
    },
    device: DEVICE_A,
    folderDataDir: dataDir(),
    machineDir: machineDir(),
    restartDelaysMs: [0],
    ...options,
  });
  client.start();
  // Windows keeps a killed process's files open until it has exited, and
  // refuses to remove the temporary folder while workspace.db is open.
  stopping.push(async () => {
    client.stop();
    await exited;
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

/**
 * Runs the copier over a workspace folder with a stuck log, in a Node
 * process of its own with a thread pool of one, either in that process
 * (`in-process`) or as the app runs it (`process`), and answers whether a
 * stat of a file on this side was held up meanwhile and whether the
 * copier's read was waiting on the stuck log.
 */
async function probeMainThreadPool(
  mode: "in-process" | "process",
  root: string,
): Promise<{ held: boolean; readWaiting: boolean }> {
  const code = `
    import fs from "node:fs";
    import path from "node:path";
    import { runCopier } from ${JSON.stringify(path.join(import.meta.dirname, "copier.ts"))};
    import { channelPair } from ${JSON.stringify(path.join(import.meta.dirname, "copier-protocol.ts"))};
    import { spawnCopier } from ${JSON.stringify(path.join(import.meta.dirname, "copier-process.ts"))};
    const [mode, root, stuckPath, entry] = process.argv.slice(1);
    const start = {
      device: ${JSON.stringify(DEVICE_A)},
      folderDataDir: path.join(root, "workspace", ".instrument"),
      machineDir: path.join(root, "machine"),
    };
    const stop =
      mode === "in-process"
        ? runCopier(start, channelPair().copier, { watch: false }).close
        : spawnCopier({ args: ["--import", "tsx", entry], command: process.execPath, start }).kill;
    const mine = path.join(root, "mine.txt");
    fs.writeFileSync(mine, "here");
    let held = false;
    for (let n = 0; n < 30 && !held; n++) {
      held = await Promise.race([
        fs.promises.stat(mine).then(() => false),
        new Promise((resolve) => setTimeout(() => resolve(true), 300)),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    let readWaiting = false;
    try {
      fs.closeSync(fs.openSync(stuckPath, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
      readWaiting = true;
    } catch {}
    stop();
    console.log(JSON.stringify({ held, readWaiting }));
    process.exit(0);
  `;
  const chat = path.join(root, "workspace", ".instrument", "chats", CHAT);
  fs.mkdirSync(chat, { recursive: true });
  const stuckPath = path.join(chat, `${sessionId(1)}.${DEVICE_B}.jsonl`);
  stuckFile(stuckPath);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      code,
      mode,
      root,
      stuckPath,
      ENTRY,
    ],
    { env: { ...process.env, UV_THREADPOOL_SIZE: "1" }, timeout: 30_000 },
  );
  // Only the last line: the copier may log before it.
  return z
    .object({ held: z.boolean(), readWaiting: z.boolean() })
    .parse(JSON.parse(stdout.trim().split("\n").at(-1) ?? ""));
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
    fs.writeFileSync(dataDir("workspace.json"), "{}");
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

  it("reports a copier that ends on its own with how it ended and the end of its stderr, and not one stopped", async () => {
    const errors: unknown[] = [];
    // The first copier dies at once; the one started again keeps running.
    const scripts = [
      `process.stderr.write("x".repeat(5000) + "the last words"); process.exit(3);`,
      "setInterval(() => undefined, 1000);",
    ];
    const exits: Promise<unknown>[] = [];
    const client = new CopierClient({
      connect: () => {
        const connection = spawnCopier({
          args: ["-e", scripts[Math.min(exits.length, 1)] ?? ""],
          command: process.execPath,
          start: {
            device: DEVICE_A,
            folderDataDir: dataDir(),
            machineDir: machineDir(),
          },
        });
        exits.push(new Promise((resolve) => connection.onExit(resolve)));
        return connection;
      },
      device: DEVICE_A,
      folderDataDir: dataDir(),
      machineDir: machineDir(),
      onError: (error) => errors.push(error),
      restartDelaysMs: [0],
    });
    client.start();
    stopping.push(async () => {
      client.stop();
      await Promise.all(exits);
    });

    await until(() => errors.length > 0, 10_000);
    const [error] = errors;
    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : "";
    expect(message).toMatch(
      /^The copier ended with code 3 after \d+ms, its stderr ending:\n/,
    );
    expect(message).toMatch(/the last words$/);
    expect(message.length).toBeLessThan(5000);

    await until(() => exits.length === 2, 10_000);
    client.stop();
    await Promise.all(exits);
    expect(errors).toHaveLength(1);
  });

  it("tells main of an error nothing in it caught, with its type and stack, a few times where it repeats", async () => {
    // Throws in one place ten times once the copier listens for it.
    const planted = `
      const timer = setInterval(() => {
        if (process.listenerCount("uncaughtException") === 0) return;
        clearInterval(timer);
        for (let n = 0; n < 10; n++) {
          setImmediate(function throwPlanted() { throw new TypeError("planted " + n); });
        }
      }, 10);`;
    const errors: unknown[] = [];
    const uncaught: CopierUncaught[] = [];
    const { client } = startCopier({
      nodeArgs: [
        "--import",
        `data:text/javascript,${encodeURIComponent(planted)}`,
      ],
      onError: (error) => errors.push(error),
      onUncaught: (each) => uncaught.push(each),
    });

    await until(() => uncaught.length >= 5, 20_000);
    // Answered after everything the copier sent before it.
    await client.settled();
    expect(uncaught).toHaveLength(5);
    expect(uncaught[0]).toMatchObject({
      error: {
        stack: expect.stringContaining("throwPlanted"),
        type: "TypeError",
        value: "planted 0",
      },
      heldBack: 0,
      mechanism: "uncaughtException",
      process: { name: "records-copier" },
    });
    expect(errors).toEqual([]);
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

      // Main still hears the copier while it waits on the pipe.
      expect(await client.takeIn([])).toEqual({ behind: false });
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

  // The stuck read holds a thread of the pool its process does file work
  // on: in main's own process it would hold up main's every file read.
  it.skipIf(process.platform === "win32")(
    "keeps main's file reads going while the copier's read is stuck, where a copier in main would hold them",
    async () => {
      expect(
        await probeMainThreadPool("process", path.join(dir.path, "apart")),
      ).toEqual({ held: false, readWaiting: true });
      expect(
        (await probeMainThreadPool("in-process", path.join(dir.path, "in")))
          .held,
      ).toBe(true);
    },
  );
});
