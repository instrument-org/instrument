import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  hasOpenedSince,
  launchesToReport,
  neverOpened,
  nextLaunchOpensRecovery,
  parseLaunches,
  readPastLaunches,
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
/** One that stopped at a step, or at a question, and was quit after a wait. */
const quitAfter = (seconds: number, step = "stage load-rest-of-main") => {
  const pid = 100 + count;
  const at = "2026-12-16T09:14:00.000Z";
  const quitAt = new Date(Date.parse(at) + seconds * 1000).toISOString();
  return [
    launch([step], { at, pid }),
    `${quitAt} ${pid.toString()}@${at} +${(seconds * 1000).toString()}ms exited with code 0`,
  ].join("\n");
};
const threw = (options?: Parameters<typeof launch>[1]) =>
  launch(
    ["stage load-rest-of-main", "failed: no database", "exited with code 1"],
    options,
  );
/** One whose recovery window couldn't start, so it went on as the app and threw. */
const threwInPlaceOfWindow = () =>
  launch(["stage open-recovery-window", "failed: no database"]);
/** A recovery window that couldn't come up, which starts the app again. */
const windowFailed = () =>
  launch([
    "stage open-recovery-window",
    "recovery window didn't open: no renderer",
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
    ["one that threw", [opened(), threw()], "stopped-once"],
    [
      "one that threw and is still on its way out",
      [opened(), threw({ pid: ALIVE })],
      "stopped-once",
    ],
    ["one that threw after another died", [died(), threw()], "stopped-twice"],
    [
      "one that threw after the window",
      [threw(), recoveryClosed(), threw()],
      "stopped-again",
    ],
    [
      "one that threw where the window couldn't start",
      [threw(), threwInPlaceOfWindow()],
      undefined,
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
    ["quit within seconds", quitAfter(5)],
    ["quit at a question left up", quitAfter(40, "waiting for an answer")],
    ["cut off by a restart", died({ at: "2026-12-16T07:59:00.000Z" })],
  ])("passes over a launch %s", (_case, other) => {
    expect(decide([died(), other])).toBeUndefined();
    expect(decide([died(), other, died()])).toBe("stopped-twice");
  });

  it("counts a launch that hung with its window up until the person quit it", () => {
    expect(decide([opened(), quitAfter(40)])).toBeUndefined();
    expect(decide([opened(), quitAfter(40), quitAfter(40)])).toBe(
      "stopped-twice",
    );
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

describe("nextLaunchOpensRecovery", () => {
  /** Asked by the last of these launches, which has just thrown. */
  const asks = (launches: string[]) => {
    const all = read(launches);
    return nextLaunchOpensRecovery(all, {
      ...CONTEXT,
      launchId: all.at(-1)?.id,
    });
  };

  it.each([
    ["the first to throw", [opened(), threw()]],
    ["one after another died", [died(), threw()]],
    ["one after the window was closed", [threw(), recoveryClosed(), threw()]],
  ])("starts again for the window after %s", (_case, launches) => {
    expect(asks(launches)).toBe(true);
    expect(decide(launches)).toBeDefined();
  });

  it.each([
    ["the launch before it threw too", [threw(), threw()]],
    [
      "the window before it couldn't come up",
      [threw(), windowFailed(), threw()],
    ],
    ["it was to be the window itself", [died(), threwInPlaceOfWindow()]],
    ["its failure isn't in the log", [opened(), died()]],
  ])("never starts again when %s", (_case, launches) => {
    expect(asks(launches)).toBe(false);
  });

  it("never starts again when the log doesn't have this launch", () => {
    expect(nextLaunchOpensRecovery(read([threw()]), CONTEXT)).toBe(false);
  });
});

it.each([
  ["an app that opened after it", "2026-12-16T09:20:00.000Z", true],
  ["one that opened before it", "2026-12-16T09:10:00.000Z", false],
])("tells the window of %s, whatever its version", (_case, at, isOpen) => {
  const other = launch(["started"], { at, version: "3.3.0" });
  expect(hasOpenedSince(read([other]), "7@2026-12-16T09:14:00.000Z")).toBe(
    isOpen,
  );
});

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
  const launches = read([died(), died(), recoveryClosed(), threw()]);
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
