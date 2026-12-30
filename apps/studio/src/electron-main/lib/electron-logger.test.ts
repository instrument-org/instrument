import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const userData = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => userData.dir },
  ipcMain: { on: () => {} },
}));

/** Holds each append to the log file until the test lets it through. */
const appends = vi.hoisted(() => ({
  held: false,
  release: [] as (() => void)[],
}));
vi.mock(import("node:fs/promises"), async (importOriginal) => {
  const actual = await importOriginal();
  const appendFile: typeof actual.appendFile = async (...args) => {
    if (appends.held) {
      await new Promise<void>((resolve) => {
        appends.release.push(resolve);
      });
    }
    return actual.appendFile(...args);
  };
  return { ...actual, appendFile, default: { ...actual.default, appendFile } };
});

beforeEach(() => {
  vi.resetModules();
  userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-log-"));
  appends.held = false;
});
afterEach(() => {
  for (const release of appends.release.splice(0)) {
    release();
  }
  vi.useRealTimers();
  fs.rmSync(userData.dir, { force: true, recursive: true });
});

const mainLog = () => path.join(userData.dir, "logs", "main.log");

// `app.exit` ends main's event loop, which writes the file.
it("has the lines logged so far in the file once flushed", async () => {
  const { flushLog, logger } = await import("./electron-logger");
  logger.info("Quit teardown: exiting");
  await flushLog(10_000);
  expect(fs.readFileSync(mainLog(), "utf8")).toContain(
    "Quit teardown: exiting",
  );
});

it("gives up on a write the disk holds past its time", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { flushLog, logger } = await import("./electron-logger");
  appends.held = true;
  logger.info("Quit teardown: exiting");
  let flushed = false;
  void flushLog(500).then(() => {
    flushed = true;
  });
  await vi.advanceTimersByTimeAsync(499);
  expect(flushed).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(flushed).toBe(true);
});
