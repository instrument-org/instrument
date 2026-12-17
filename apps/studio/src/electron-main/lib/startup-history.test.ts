import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  launchesToReport,
  neverOpened,
  parseLaunches,
  readPastLaunches,
  reasonAfterFailing,
  recoveryReason,
  stageOf,
  unreportedFailure,
} from "./startup-history";

const BOOTED = Date.parse("2026-12-16T08:00:00.000Z");
/** The process of a launch still running. */
const ALIVE = 4;

let count = 0;

/** A launch's lines as `startup-stages.ts` writes them. */
function launch(
  said: string[],
  {
    at = "2026-12-16T09:14:00.000Z",
    pid = 100 + count,
    version = "3.2.0",
  } = {},
) {
  count += 1;
  return [`version ${version}`, "stage start-crash-reporter", ...said]
    .map(
      (text, i) => `${at} ${pid.toString()}@${at} +${i.toString()}ms ${text}`,
    )
    .join("\n");
}

const died = (options?: Parameters<typeof launch>[1]) =>
  launch(["stage open-workspace"], options);
const opened = () => launch(["stage load-rest-of-main", "started"]);
const recoveryClosed = () =>
  launch(["stage open-recovery-window", "exited with code 0"]);
/** One force-quit while it asked the person something. */
const leftAtQuestion = () =>
  launch(["stage wait-for-ready", "waiting for an answer"]);
/** A launch that threw and showed the window over its own failure. */
const failedWithWindow = () =>
  launch([
    "stage load-rest-of-main",
    "failed: no database",
    "stage open-recovery-window",
    "exited with code 0",
  ]);

const CONTEXT = {
  bootedAt: BOOTED,
  isAlive: (pid: number) => pid === ALIVE,
  launchId: "1@now",
  version: "3.2.0",
};
const read = (launches: string[]) => parseLaunches(launches.join("\n"));
/** What a launch decides after these, its own first lines last in the log. */
const decide = (launches: string[]) => {
  const all = read([...launches, launch([])]);
  return recoveryReason(all, { ...CONTEXT, launchId: all.at(-1)?.id });
};

beforeEach(() => {
  count = 0;
});

describe("recoveryReason", () => {
  it.each([
    ["nothing before it", [], undefined],
    ["one launch that died", [opened(), died()], undefined],
    ["two in a row", [opened(), died(), died()], "stopped-twice"],
    ["two with one that opened between", [died(), opened(), died()], undefined],
    ["the window, closed", [died(), died(), recoveryClosed()], undefined],
    [
      "another that died after the window",
      [died(), died(), recoveryClosed(), died()],
      "stopped-again",
    ],
    [
      "a launch that showed the window over its own failure",
      [died(), failedWithWindow()],
      undefined,
    ],
    [
      "one that threw with no window to show",
      [died(), launch(["failed: no database", "exited with code 0"])],
      "stopped-twice",
    ],
    [
      "one that ended in an error of its own",
      [died(), launch(["exited with code 1"])],
      "stopped-twice",
    ],
  ])("after %s", (_case, launches, reason) => {
    expect(decide(launches)).toBe(reason);
  });

  it.each([
    ["still running", died({ pid: ALIVE })],
    [
      "that lost the lock",
      launch(["lock held elsewhere, so this launch exits"]),
    ],
    ["quit or relaunched on purpose", launch(["exited with code 0"])],
    ["force-quit at a question", leftAtQuestion()],
    ["cut off by a restart", died({ at: "2026-12-16T07:59:00.000Z" })],
  ])("passes over a launch %s", (_case, other) => {
    expect(decide([died(), other])).toBeUndefined();
    expect(decide([died(), other, died()])).toBe("stopped-twice");
  });

  it("counts a launch that died once its question was answered", () => {
    const answered = launch([
      "waiting for an answer",
      "answered",
      "stage show-first-window",
    ]);
    expect(decide([died(), answered])).toBe("stopped-twice");
  });

  it("starts over on another version, and on a log from a build that named none", () => {
    const unnamed = launch(["stage open-workspace"]).replace(
      /^.*version 3\.2\.0\n/,
      "",
    );
    expect(decide([died({ version: "3.1.9" }), died()])).toBeUndefined();
    expect(decide([unnamed, died()])).toBeUndefined();
  });

  it("sends every launch to a window still up, whichever came and went since", () => {
    const up = launch(["stage open-recovery-window"], { pid: ALIVE });
    const another = launch([
      "stage open-recovery-window",
      "lock held elsewhere, so this launch exits",
      "exited with code 0",
    ]);
    expect(decide([died(), died(), up])).toBe("stopped-twice");
    expect(decide([died(), died(), up, another])).toBe("stopped-twice");
  });

  it("opens the app after a restart that cut the window off, though its process id is in use again", () => {
    const cutOff = launch(["stage open-recovery-window"], {
      at: "2026-12-16T07:59:00.000Z",
      pid: ALIVE,
    });
    expect(decide([cutOff])).toBeUndefined();
  });

  it("opens the app when this launch can't write the log, which would show the window on every launch", () => {
    expect(recoveryReason(read([died(), died()]), CONTEXT)).toBeUndefined();
  });

  it("leaves this launch's own lines out", () => {
    const launches = read([died(), died()]);
    expect(
      recoveryReason(launches, {
        ...CONTEXT,
        launchId: launches.at(-1)?.id,
      }),
    ).toBeUndefined();
  });
});

it.each([
  [[opened()], "stopped-once"],
  [[opened(), died()], "stopped-twice"],
  [[opened(), failedWithWindow()], "stopped-again"],
])(
  "says over a launch that fails itself what came before it",
  (before, reason) => {
    expect(reasonAfterFailing(read(before), CONTEXT)).toBe(reason);
  },
);

it("offers the launch before this one, unless the window already did", () => {
  const launches = read([opened(), died()]);
  expect(unreportedFailure(launches, CONTEXT)).toBe(launches[1]);
  expect(
    unreportedFailure(read([died(), died(), recoveryClosed()]), CONTEXT),
  ).toBeUndefined();
});

it("tells a process that never opened the app from one that did", () => {
  const launches = read([opened(), died({ pid: 50 })]);
  expect(neverOpened(50, launches, CONTEXT)).toBe(true);
  expect(neverOpened(launches[0]?.pid, launches, CONTEXT)).toBe(false);
});

it("reports the last two launches that failed, oldest first, and never the window's own", () => {
  const launches = read([died(), died(), recoveryClosed(), failedWithWindow()]);
  const reported = launchesToReport(launches, CONTEXT);
  expect(reported).toEqual([launches[1], launches[3]]);
  expect(reported.map(stageOf)).toEqual([
    "open-workspace",
    "load-rest-of-main",
  ]);
});

describe("readPastLaunches", () => {
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "startup-history-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { force: true, recursive: true });
  });

  it("finds the launches a rotation moved to the previous log", () => {
    fs.writeFileSync(
      path.join(dir, "startup-stages.old.log"),
      `${opened()}\n${died()}\n`,
    );
    fs.writeFileSync(path.join(dir, "startup-stages.log"), `${died()}\n`);

    expect(reasonAfterFailing(readPastLaunches(dir), CONTEXT)).toBe(
      "stopped-twice",
    );
    expect(readPastLaunches(dir)).toHaveLength(3);
  });

  it("reads only the end of a log of any size", () => {
    fs.writeFileSync(
      path.join(dir, "startup-stages.log"),
      `${opened()}\n${"x\n".repeat(64 * 1024)}${died()}\n`,
    );

    expect(readPastLaunches(dir)).toHaveLength(1);
  });

  it("has none where there is no log, and skips a line cut short", () => {
    expect(readPastLaunches(dir)).toEqual([]);
    fs.writeFileSync(
      path.join(dir, "startup-stages.log"),
      `${died()}\n2026-12-16T09:14:00.000Z 10`,
    );
    expect(readPastLaunches(dir)).toHaveLength(1);
  });
});
