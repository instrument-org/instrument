import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

/** An address, since Node imports no Windows path. */
const WATCHDOG = new URL("./quit-watchdog.ts", import.meta.url).href;

it("ends a process whose main thread never comes back", async () => {
  // The main thread spins forever after arming, as it did in a quit that hung.
  const child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `const { writeSync } = await import("node:fs");
       const { armQuitWatchdog } = await import(${JSON.stringify(WATCHDOG)});
       armQuitWatchdog(200);
       writeSync(1, "armed");
       for (;;) {}`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const started = Date.now();
  let said = "";
  child.stdout.on("data", (chunk: Buffer) => {
    said += chunk.toString();
  });
  const ended = await new Promise<{ signal: NodeJS.Signals | null }>(
    (resolve) => {
      child.on("close", (_code, signal) => {
        resolve({ signal });
      });
    },
  );
  // Otherwise it ended by itself, before the watchdog was there to end it.
  expect(said).toBe("armed");
  expect(Date.now() - started).toBeLessThan(5000);
  expect(ended.signal ?? "SIGKILL").toBe("SIGKILL");
});

it.skipIf(process.platform === "win32")(
  "ends a process whose exit waits on a read that never returns",
  async () => {
    // A named pipe with no writer: its read waits in the kernel, as a read of
    // a file a stuck cloud service keeps by name only does, and the exit
    // waits on that read.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quit-watchdog-"));
    const pipe = path.join(dir, "stuck");
    execFileSync("mkfifo", [pipe]);
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        `const fs = await import("node:fs");
         const { armQuitWatchdog } = await import(${JSON.stringify(WATCHDOG)});
         fs.readFile(${JSON.stringify(pipe)}, () => {});
         armQuitWatchdog(500);
         setTimeout(() => process.exit(0), 100);`,
      ],
      { stdio: "ignore" },
    );
    const started = Date.now();
    const ended = await new Promise<{ signal: NodeJS.Signals | null }>(
      (resolve) => {
        child.on("exit", (_code, signal) => {
          resolve({ signal });
        });
      },
    );
    fs.rmSync(dir, { force: true, recursive: true });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(ended.signal).toBe("SIGKILL");
  },
);

it("leaves a process that exits in time to exit on its own", async () => {
  const child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `const { armQuitWatchdog } = await import(${JSON.stringify(WATCHDOG)});
       armQuitWatchdog(60_000);`,
    ],
    { stdio: "ignore" },
  );
  const code = await new Promise<number | null>((resolve) => {
    child.on("exit", (exitCode) => {
      resolve(exitCode);
    });
  });
  expect(code).toBe(0);
});
