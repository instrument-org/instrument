import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { type ReachedPath } from "../workspace-fs-layout";
import { sqlite3ProgramArgs, sqlite3Reads } from "./sqlite3-args";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite3-args-"));
afterAll(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

/** A file whose header names a journal mode: 1 a rollback journal, 2 WAL. */
function database(name: string, version: 1 | 2, wal?: string) {
  const file = path.join(dir, name);
  const header = Buffer.alloc(100);
  header.fill(version, 18, 20);
  fs.writeFileSync(file, header);
  if (wal !== undefined) {
    fs.writeFileSync(`${file}-wal`, wal);
  }
  return file;
}

describe("sqlite3Reads", () => {
  it.each<[string[], string[]]>([
    [["a.db", "select 1"], ["a.db"]],
    [["-json", "-separator", "x", "a.db", ".tables"], ["a.db"]],
    [["--cmd", ".mode box", "a.db"], ["a.db"]],
    [
      ["-init", "setup.sql", "a.db"],
      ["a.db", "setup.sql"],
    ],
    [["file:/x/a%20b.db?mode=ro"], ["/x/a b.db"]],
    [[":memory:", "select 1"], []],
    [[], []],
  ])("%j", (args, expected) => {
    expect(sqlite3Reads(args)).toEqual(expected);
  });
});

describe("sqlite3ProgramArgs", () => {
  const program = (file: string, readOnly: boolean, ...options: string[]) =>
    sqlite3ProgramArgs(
      [...options, file, "select 1"],
      {
        // The tests' own files, which no rule is asked about.
        reached: (at) => at as ReachedPath,
        writeRefusal: () => (readOnly ? "refused" : undefined),
      },
      "linux",
    );

  it("leaves a database the chat may write as it is, without ~/.sqliterc", async () => {
    const file = database("mine.db", 2);
    expect(await program(file, false)).toEqual([
      "-batch",
      "-init",
      "/dev/null",
      file,
      "select 1",
    ]);
    expect(await program(file, false, "-init", "own.sql")).toEqual([
      "-batch",
      "-init",
      "own.sql",
      file,
      "select 1",
    ]);
  });

  it.each([
    [["-header", "-csv"], "-header"],
    [["--header", "-noheader", "-csv"], "-noheader"],
  ])(
    "says the last header option of %j after the mode",
    async (options, last) => {
      const file = database("header.db", 2);
      expect((await program(file, false, ...options)).slice(3)).toEqual([
        ...options,
        last,
        file,
        "select 1",
      ]);
      expect((await program(file, true, ...options, "--")).slice(-4)).toEqual([
        last,
        "--",
        expect.stringContaining("immutable=1"),
        "select 1",
      ]);
    },
  );

  it("opens one it may only read by the way it keeps its writes", async () => {
    const rollback = database("rollback.db", 1);
    expect((await program(rollback, true)).slice(3)).toEqual([
      "-readonly",
      rollback,
      "select 1",
    ]);
    const waiting = database("waiting.db", 2, "writes");
    expect(await program(waiting, true)).toContain(waiting);
    const settled = database("50% #1.db", 2, "");
    expect((await program(settled, true)).at(-2)).toMatch(
      /^file:\/.*\/50%25 %231\.db\?immutable=1$/,
    );
  });
});
