import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getName: () => "Instrument", getPath: () => os.tmpdir() },
}));

const { checkKeychainAtLaunch, readKeychainCheck } =
  await import("./keychain-check");

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    fs.rmSync(folder, { force: true, recursive: true });
  }
});

/** A helper file and a log path in a fresh folder. */
function setUp({ helper = true }: { helper?: boolean } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "keychain-check-"));
  folders.push(folder);
  const paths = {
    helper: path.join(folder, "instrument-keychain-check"),
    logFile: path.join(folder, "instrument-3-install.log"),
  };
  if (helper) {
    fs.writeFileSync(paths.helper, "");
  }
  return paths;
}

/** A helper run that prints `restore: <restore>` and `item: <item>` and exits 0. */
function ran(restore: string, item: string) {
  return {
    exitCode: 0,
    output: `SecKeychainSetUserInteractionAllowed(false): 0 (No error.)\nrestore: ${restore}\nitem: ${item}`,
    timedOut: false,
  };
}

describe("readKeychainCheck", () => {
  it.each([
    [ran("nothing-to-restore", "readable"), "nothing-to-restore", "readable"],
    [ran("nothing-to-restore", "missing"), "nothing-to-restore", "missing"],
    [ran("nothing-to-restore", "asks"), "nothing-to-restore", "asks"],
    [ran("restored", "readable"), "restored", "readable"],
    [ran("failed", "asks"), "failed", "asks"],
    [ran("something-else", "unheard-of"), "failed", "failed"],
    [{ ...ran("restored", "readable"), exitCode: 1 }, "failed", "failed"],
    [
      { exitCode: 2, output: "--name is required", timedOut: false },
      "failed",
      "failed",
    ],
    [{ exitCode: null, output: "", timedOut: true }, "failed", "failed"],
  ])("reads %j", (result, restore, item) => {
    expect(readKeychainCheck(result)).toMatchObject({ item, restore });
  });
});

describe("checkKeychainAtLaunch", () => {
  it("runs nothing without the helper", async () => {
    const paths = setUp({ helper: false });
    const run = vi.fn();
    expect(await checkKeychainAtLaunch({ ...paths, run })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it("runs the helper with the app's name and logs nothing on the usual launch", async () => {
    const paths = setUp();
    const run = vi.fn(async () => ran("nothing-to-restore", "readable"));
    expect(await checkKeychainAtLaunch({ ...paths, run })).toMatchObject({
      item: "readable",
      restore: "nothing-to-restore",
    });
    expect(run.mock.calls).toEqual([[paths.helper, ["--name", "Instrument"]]]);
    expect(fs.existsSync(paths.logFile)).toBe(false);
  });

  it("logs a restore from the stash", async () => {
    const paths = setUp();
    const run = vi.fn(async () => ran("restored", "readable"));
    expect(await checkKeychainAtLaunch({ ...paths, run })).toMatchObject({
      item: "readable",
      restore: "restored",
    });
    expect(fs.readFileSync(paths.logFile, "utf8")).toContain(
      "keychain check at launch: restore restored, item readable",
    );
  });

  it("logs a run that timed out, and says it couldn't tell", async () => {
    const paths = setUp();
    const run = vi.fn(async () => ({
      exitCode: null,
      output: "",
      timedOut: true,
    }));
    expect(await checkKeychainAtLaunch({ ...paths, run })).toMatchObject({
      item: "failed",
      restore: "failed",
    });
    expect(fs.readFileSync(paths.logFile, "utf8")).toContain("timed out");
  });

  it("still reports what it found when the log can't be written", async () => {
    const paths = setUp();
    const run = vi.fn(async () => ran("restored", "asks"));
    expect(
      await checkKeychainAtLaunch({
        ...paths,
        logFile: path.join(paths.logFile, "no-such-folder", "log"),
        run,
      }),
    ).toMatchObject({ item: "asks", restore: "restored" });
  });
});
