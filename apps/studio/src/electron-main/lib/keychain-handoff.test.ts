import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getName: () => "Instrument", getPath: () => os.tmpdir() },
}));

const {
  handOverKeychainItem,
  helperOutcome,
  pendingAttempts,
  restoreKeychainItemAtLaunch,
} = await import("./keychain-handoff");

const NEW_APP = "/tmp/instrument-3-x/unpacked/Instrument.app";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    fs.rmSync(folder, { force: true, recursive: true });
  }
});

/** A helper file and a marker path in a fresh folder. */
function setUp({ helper = true }: { helper?: boolean } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "keychain-handoff-"));
  folders.push(folder);
  const paths = {
    helper: path.join(folder, "instrument-keychain-handoff"),
    marker: path.join(folder, "keychain-handoff-pending"),
  };
  if (helper) {
    fs.writeFileSync(paths.helper, "");
  }
  return { folder, paths };
}

/** A helper run that prints `result: <result>` and exits with `exitCode`. */
function ran(result: string, exitCode = result === "failed" ? 1 : 0) {
  return {
    exitCode,
    output: `SecKeychainSetUserInteractionAllowed(false): 0 (No error.)\nresult: ${result}`,
    timedOut: false,
  };
}

describe("helperOutcome", () => {
  it.each([
    [ran("handed-over"), "handed-over"],
    [ran("nothing-to-hand-over"), "nothing-to-hand-over"],
    [ran("restored"), "restored"],
    [ran("failed"), "failed"],
    [ran("handed-over", 1), "failed"],
    [{ exitCode: 2, output: "--name is required", timedOut: false }, "failed"],
    [{ exitCode: null, output: "", timedOut: true }, "timed-out"],
  ])("reads %j as %s", (result, outcome) => {
    expect(helperOutcome(result)).toBe(outcome);
  });
});

describe("handOverKeychainItem", () => {
  it("hands the item over and clears the marker", async () => {
    const { paths } = setUp();
    const run = vi.fn(async () => ran("handed-over"));
    const handoff = await handOverKeychainItem({ newApp: NEW_APP, paths, run });
    expect(handoff).toMatchObject({ outcome: "handed-over", settled: true });
    expect(run.mock.calls).toEqual([
      [paths.helper, ["--name", "Instrument", NEW_APP]],
    ]);
    expect(fs.existsSync(paths.marker)).toBe(false);
  });

  it("settles when there is no item to hand over", async () => {
    const { paths } = setUp();
    const run = vi.fn(async () => ran("nothing-to-hand-over"));
    const handoff = await handOverKeychainItem({ newApp: NEW_APP, paths, run });
    expect(handoff).toMatchObject({ outcome: "nothing-to-hand-over" });
    expect(handoff.restore).toBeUndefined();
    expect(run).toHaveBeenCalledOnce();
    expect(fs.existsSync(paths.marker)).toBe(false);
  });

  it("restores after a failure, and clears the marker once the restore settles", async () => {
    const { paths } = setUp();
    const run = vi
      .fn()
      .mockResolvedValueOnce(ran("failed"))
      .mockResolvedValueOnce(ran("restored"));
    const handoff = await handOverKeychainItem({ newApp: NEW_APP, paths, run });
    expect(handoff).toMatchObject({
      outcome: "failed",
      restore: { outcome: "restored" },
      settled: true,
    });
    expect(run.mock.calls[1]).toEqual([
      paths.helper,
      ["--name", "Instrument", "--restore"],
    ]);
    expect(fs.existsSync(paths.marker)).toBe(false);
  });

  it("restores after a timeout, and keeps the marker when that fails too", async () => {
    const { paths } = setUp();
    const run = vi
      .fn()
      .mockResolvedValueOnce({ exitCode: null, output: "", timedOut: true })
      .mockResolvedValueOnce(ran("failed"));
    const handoff = await handOverKeychainItem({ newApp: NEW_APP, paths, run });
    expect(handoff).toMatchObject({
      outcome: "timed-out",
      restore: { outcome: "failed" },
      settled: false,
    });
    expect(pendingAttempts(paths.marker)).toBe(1);
  });

  it("counts each attempt on a pending handoff, and gives up after the third without running", async () => {
    const { paths } = setUp();
    fs.writeFileSync(paths.marker, "2\n");
    const run = vi.fn(async () => ran("failed"));
    expect(
      await handOverKeychainItem({ newApp: NEW_APP, paths, run }),
    ).toMatchObject({ outcome: "failed", settled: false });
    expect(pendingAttempts(paths.marker)).toBe(3);
    run.mockClear();
    expect(
      await handOverKeychainItem({ newApp: NEW_APP, paths, run }),
    ).toMatchObject({ outcome: "gave-up", settled: false });
    expect(run).not.toHaveBeenCalled();
  });

  it("runs nothing without the helper", async () => {
    const { paths } = setUp({ helper: false });
    const run = vi.fn();
    const handoff = await handOverKeychainItem({ newApp: NEW_APP, paths, run });
    expect(handoff).toMatchObject({ outcome: "unavailable", settled: true });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("restoreKeychainItemAtLaunch", () => {
  it("does nothing without a pending handoff", () => {
    const { folder, paths } = setUp();
    const run = vi.fn();
    expect(
      restoreKeychainItemAtLaunch({
        logFile: path.join(folder, "install.log"),
        paths,
        run,
      }),
    ).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it("restores from the stash, clears the marker and logs it", () => {
    const { folder, paths } = setUp();
    fs.writeFileSync(paths.marker, "1\n");
    const logFile = path.join(folder, "install.log");
    const run = vi.fn(() => ran("restored"));
    expect(restoreKeychainItemAtLaunch({ logFile, paths, run })).toBe(
      "restored",
    );
    expect(run.mock.calls).toEqual([
      [paths.helper, ["--name", "Instrument", "--restore"]],
    ]);
    expect(fs.existsSync(paths.marker)).toBe(false);
    expect(fs.readFileSync(logFile, "utf8")).toContain(
      "keychain restore at launch: restored",
    );
  });

  it("keeps the marker for the next launch when the restore fails", () => {
    const { folder, paths } = setUp();
    fs.writeFileSync(paths.marker, "1\n");
    const run = vi.fn(() => ran("failed"));
    expect(
      restoreKeychainItemAtLaunch({
        logFile: path.join(folder, "install.log"),
        paths,
        run,
      }),
    ).toBe("failed");
    expect(pendingAttempts(paths.marker)).toBe(2);
  });

  it("stops trying once the pending handoff has had three runs", () => {
    const { folder, paths } = setUp();
    fs.writeFileSync(paths.marker, "3\n");
    const run = vi.fn();
    expect(
      restoreKeychainItemAtLaunch({
        logFile: path.join(folder, "install.log"),
        paths,
        run,
      }),
    ).toBe("gave-up");
    expect(run).not.toHaveBeenCalled();
  });
});
