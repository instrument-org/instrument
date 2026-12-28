import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  ActionLog,
  actionLog,
  actionsDir,
  newestActionIn,
  recordAction,
} from "./log";

let dir: string;
let now: number;
let log: ActionLog;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "action-log-"));
  now = new Date(2026, 10, 5, 14, 0, 0).getTime();
  log = new ActionLog(dir, { now: () => now });
});

afterEach(() => {
  log.close();
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("ActionLog", () => {
  it("reads back what it wrote, oldest first, within the window", async () => {
    log.record({ kind: "folder", path: "/Users/mac-user/Downloads" });
    now += 60_000;
    log.record({ kind: "edit", path: "/Users/mac-user/Downloads/a.md" });
    now += 60_000;
    log.record({ id: "c1", kind: "chat", title: "Kitchen remodel quotes" });
    const all = await log.read({ since: now - 10 * 60_000 });
    expect(all.map((each) => each.kind)).toEqual(["folder", "edit", "chat"]);
    const last = await log.read({ since: now - 30_000 });
    expect(last.map((each) => each.kind)).toEqual(["chat"]);
  });

  it("is on disk before record returns, so a message sent right after reads it", async () => {
    log.record({ kind: "edit", path: "/Users/mac-user/notes.md" });
    const [file] = fs.readdirSync(dir);
    expect(file).toBe("2026-11-05.jsonl");
    expect(
      JSON.parse(fs.readFileSync(path.join(dir, file ?? ""), "utf8")),
    ).toEqual({
      at: new Date(now).toISOString(),
      kind: "edit",
      path: "/Users/mac-user/notes.md",
    });
  });

  it("leaves out a repeat of the line before within a minute", async () => {
    log.record({ kind: "screen", name: "Apps" });
    now += 10_000;
    log.record({ kind: "screen", name: "Apps" });
    now += 70_000;
    log.record({ kind: "screen", name: "Apps" });
    expect(await log.read({ since: 0 })).toHaveLength(2);
  });

  it("caps a kind at 60 a minute and says how many it left out", async () => {
    for (let index = 0; index < 100; index++) {
      log.record({ kind: "edit", path: `/Users/mac-user/${index}.md` });
    }
    now += 60_000;
    log.record({ kind: "screen", name: "Apps" });
    const read = await log.read({ since: 0 });
    expect(read.filter((each) => each.kind === "edit")).toHaveLength(60);
    expect(read.find((each) => each.kind === "capped")).toMatchObject({
      dropped: 40,
      of: "edit",
    });
  });

  it("joins files moved to the Trash one after another into one line, past the kind's cap", async () => {
    log.record({ kind: "folder", path: "/Users/mac-user/Downloads" });
    for (let index = 0; index < 200; index++) {
      now += 300;
      log.record({
        kind: "trash",
        paths: [`/Users/mac-user/Downloads/${index}.pdf`],
      });
    }
    now += 10_000;
    log.record({ kind: "trash", paths: ["/Users/mac-user/later.pdf"] });
    log.record({ kind: "edit", path: "/Users/mac-user/notes.md" });
    const read = await log.read({ since: 0 });
    expect(
      read.map((each) =>
        each.kind === "trash" ? `trash ${each.paths.length}` : each.kind,
      ),
    ).toEqual(["folder", "trash 200", "trash 1", "edit"]);
    // What a reader of the file sees is whole lines only.
    const [file] = fs.readdirSync(dir);
    const lines = fs
      .readFileSync(path.join(dir, file ?? ""), "utf8")
      .trimEnd()
      .split("\n");
    expect(lines).toHaveLength(4);
  });

  it("keeps a move to the Trash whole when the day has no room to join the next to it", async () => {
    // A day all but full, of lines no reader takes.
    fs.writeFileSync(
      path.join(dir, "2026-11-05.jsonl"),
      `${"x".repeat(2 * 1024 * 1024 - 300)}\n`,
    );
    log.record({ kind: "trash", paths: ["/Users/mac-user/a.pdf"] });
    now += 1000;
    log.record({
      kind: "trash",
      paths: [`/Users/mac-user/${"b".repeat(300)}.pdf`],
    });
    now += 1000;
    log.record({ kind: "trash", paths: ["/Users/mac-user/c.pdf"] });
    expect(
      (await log.read({ since: 0 })).map((each) =>
        each.kind === "trash" ? each.paths : each.kind,
      ),
    ).toEqual([["/Users/mac-user/a.pdf"], "capped"]);
  });

  it("joins no move to the Trash across a past action written after it", async () => {
    log.record({ kind: "trash", paths: ["/Users/mac-user/a.pdf"] });
    log.recordPast([
      { at: new Date(now - 60_000).toISOString(), kind: "folder", path: "/a" },
    ]);
    now += 1000;
    log.record({ kind: "trash", paths: ["/Users/mac-user/b.pdf"] });
    expect(
      (await log.read({ since: 0 })).map((each) =>
        each.kind === "trash" ? each.paths.length : each.kind,
      ),
    ).toEqual(["folder", 1, 1]);
  });

  it("writes past actions into the files of their own days, read back in their places", async () => {
    log.record({ kind: "folder", path: "/b" });
    const yesterday = new Date(2026, 10, 4, 9, 0).toISOString();
    const earlier = new Date(now - 60 * 60_000).toISOString();
    log.recordPast([
      {
        at: yesterday,
        did: "allowed",
        id: "c1",
        kind: "permission",
        path: "/Users/mac-user/Taxes",
        title: "Taxes",
      },
      { at: earlier, kind: "folder", path: "/a" },
    ]);
    expect(fs.readdirSync(dir).toSorted()).toEqual([
      "2026-11-04.jsonl",
      "2026-11-05.jsonl",
    ]);
    expect((await log.read({ since: 0 })).map((each) => each.kind)).toEqual([
      "permission",
      "folder",
      "folder",
    ]);
    now += 60_000;
    log.record({ kind: "edit", path: "/c" });
    expect(
      (
        await log.newestFirst({ limit: 10, since: 0, skip: 0, until: now })
      ).actions.map((each) => ("path" in each ? each.path : each.kind)),
    ).toEqual(["/c", "/b", "/a", "/Users/mac-user/Taxes"]);
  });

  it("reads across midnight from both days' files", async () => {
    now = new Date(2026, 10, 5, 23, 50).getTime();
    log.record({ kind: "folder", path: "/a" });
    now = new Date(2026, 10, 6, 0, 10).getTime();
    log.record({ kind: "folder", path: "/b" });
    expect(fs.readdirSync(dir).toSorted()).toEqual([
      "2026-11-05.jsonl",
      "2026-11-06.jsonl",
    ]);
    const read = await log.read({ since: now - 30 * 60_000 });
    expect(read.map((each) => each.kind === "folder" && each.path)).toEqual([
      "/a",
      "/b",
    ]);
  });

  it("keeps old days until the folder is full, then drops the oldest", () => {
    log.close();
    log = new ActionLog(dir, { maxTotalBytes: 1000, now: () => now });
    for (const day of ["2025-01-01", "2026-10-21", "2026-10-22"]) {
      fs.writeFileSync(path.join(dir, `${day}.jsonl`), "x".repeat(400));
    }
    log.record({ kind: "screen", name: "Apps" });
    expect(fs.readdirSync(dir).toSorted()).toEqual([
      "2026-10-21.jsonl",
      "2026-10-22.jsonl",
      "2026-11-05.jsonl",
    ]);
  });

  it("pages newest first across days, saying when older ones are left", async () => {
    for (const [day, hour] of [
      [3, 9],
      [4, 9],
      [5, 9],
      [5, 10],
    ] as const) {
      now = new Date(2026, 10, day, hour).getTime();
      log.record({ kind: "screen", name: `${day} ${hour}` });
    }
    const page = async (skip: number) =>
      log.newestFirst({ limit: 2, since: 0, skip, until: now });
    const first = await page(0);
    expect(
      first.actions.map((each) => each.kind === "screen" && each.name),
    ).toEqual(["5 10", "5 9"]);
    expect(first.more).toBe(true);
    const second = await page(2);
    expect(
      second.actions.map((each) => each.kind === "screen" && each.name),
    ).toEqual(["4 9", "3 9"]);
    expect(second.more).toBe(false);
  });

  it("removes the lines named and keeps the rest of their days", async () => {
    for (const [day, minute, name] of [
      [4, 0, "Apps"],
      [5, 0, "Skills"],
      [5, 1, "Files"],
    ] as const) {
      now = new Date(2026, 10, day, 9, minute).getTime();
      log.record({ kind: "screen", name });
    }
    const all = await log.read({ since: 0 });
    log.remove(
      all.filter((each) => each.kind === "screen" && each.name !== "Files"),
    );
    now += 60_000;
    log.record({ kind: "screen", name: "after" });
    expect(
      (await log.read({ since: 0 })).map(
        (each) => each.kind === "screen" && each.name,
      ),
    ).toEqual(["Files", "after"]);
  });

  it("clears every day", async () => {
    log.record({ kind: "screen", name: "Apps" });
    log.clear();
    expect(fs.readdirSync(dir)).toEqual([]);
    log.record({ kind: "screen", name: "Skills" });
    expect(await log.read({ since: 0 })).toHaveLength(1);
  });

  it("clears from a time, writing the day it starts in again with its earlier lines", async () => {
    for (const [day, hour] of [
      [3, 9],
      [4, 9],
      [5, 9],
      [5, 13],
      [5, 14],
    ] as const) {
      now = new Date(2026, 10, day, hour).getTime();
      log.record({ kind: "screen", name: `${day} ${hour}` });
    }
    log.clear(new Date(2026, 10, 5, 12).getTime());
    expect(fs.readdirSync(dir).toSorted()).toEqual([
      "2026-11-03.jsonl",
      "2026-11-04.jsonl",
      "2026-11-05.jsonl",
    ]);
    log.record({ kind: "screen", name: "after" });
    expect(
      (await log.read({ since: 0 })).map(
        (each) => each.kind === "screen" && each.name,
      ),
    ).toEqual(["3 9", "4 9", "5 9", "after"]);

    log.clear(new Date(2026, 10, 4).getTime());
    expect(fs.readdirSync(dir)).toEqual(["2026-11-03.jsonl"]);
  });

  it("clears only the actions picked, from a time, and writes the rest again", async () => {
    for (const [day, hour] of [
      [4, 9],
      [5, 9],
      [5, 13],
    ] as const) {
      now = new Date(2026, 10, day, hour).getTime();
      log.record({ kind: "edit", path: `/${day}-${hour}.md` });
      log.record({ kind: "folder", path: `/${day}-${hour}` });
    }
    log.clear(
      new Date(2026, 10, 5, 12).getTime(),
      (action) => action.kind === "folder",
    );
    const left = async () =>
      (await log.read({ since: 0 })).map((each) => "path" in each && each.path);
    expect(await left()).toEqual([
      "/4-9.md",
      "/4-9",
      "/5-9.md",
      "/5-9",
      "/5-13.md",
    ]);
    log.clear(undefined, (action) => action.kind === "folder");
    expect(await left()).toEqual(["/4-9.md", "/5-9.md", "/5-13.md"]);
  });
});

describe("recordAction", () => {
  it("writes nothing until the person is known to keep a history", async () => {
    const config = getWorkspaceConfig();
    const theme = { kind: "setting", name: "Theme" } as const;
    try {
      setWorkspaceConfig({ ...config, mayKeepHistory: () => "not read" });
      recordAction({ ...theme, value: "Dark" });
      setWorkspaceConfig({ ...config, mayKeepHistory: () => true });
      recordAction({ ...theme, value: "Light" });
    } finally {
      setWorkspaceConfig(config);
    }

    expect(await actionLog().read({ since: 0 })).toMatchObject([
      { value: "Light" },
    ]);
  });
});

describe("newestActionIn", () => {
  it("finds the newest action picked, on an earlier day when today has none", async () => {
    const earlier = new ActionLog(actionsDir(dir), { now: () => now });
    const setting = { kind: "setting", name: "Default model" } as const;
    earlier.record({ ...setting, by: "app", value: "first" });
    now += 60_000;
    earlier.record({ ...setting, value: "second" });
    now += 24 * 60 * 60_000;
    earlier.record({ kind: "screen", name: "Apps" });
    earlier.close();
    expect(
      await newestActionIn(dir, (action) => action.kind === "setting"),
    ).toMatchObject({ value: "second" });
    expect(await newestActionIn(dir, (action) => action.kind === "edit")).toBe(
      undefined,
    );
  });

  it("fails where the folder can't be listed, and finds none where it isn't there", async () => {
    expect(await newestActionIn(dir, () => true)).toBe(undefined);
    // A file in the folder's place, which can't be listed on any platform.
    fs.writeFileSync(actionsDir(dir), "");
    await expect(newestActionIn(dir, () => true)).rejects.toThrow("ENOTDIR");
  });
});
