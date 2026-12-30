import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { type Rule } from "../permissions/rules";
import { movablePlaces } from "./held-folders";
import { holdPlacesFor, mxcFilesystemPolicy, type NativeReach } from "./index";

const base = realpathSync.native(
  mkdtempSync(path.join(os.tmpdir(), "held-folders-")),
);
afterAll(() => rmSync(base, { force: true, recursive: true }));

/** An open folder with a closed file and a read-only folder in it, each a folder further down. */
function setUp() {
  const open = mkdtempSync(path.join(base, "open-"));
  const readOnly = path.join(open, "mid", "read-only");
  const file = path.join(open, "keys", "key.txt");
  const elsewhere = mkdtempSync(path.join(base, "elsewhere-"));
  for (const folder of [readOnly, path.dirname(file)]) {
    mkdirSync(folder, { recursive: true });
  }
  writeFileSync(file, "a key");
  const rule = (level: Rule["level"], at: string): Rule => ({
    level,
    path: at,
    source: "folder",
  });
  const reach: NativeReach = {
    readOnly: [],
    readWrite: [],
    rules: {
      dangerouslyAllowEveryFolder: false,
      home: base,
      rules: [
        rule("allow", open),
        rule("readOnly", readOnly),
        rule("never", file),
        rule("never", elsewhere),
      ],
    },
  };
  const filesystem = mxcFilesystemPolicy(reach, {
    appFolders: [],
    closed: [],
    root: path.parse(base).root,
  });
  return { file, filesystem, open, reach, readOnly };
}

it("finds the places it may not open or change inside a folder a program may change", () => {
  const { file, filesystem, readOnly } = setUp();
  expect(movablePlaces(filesystem).toSorted()).toEqual(
    [file, readOnly].toSorted(),
  );
});

// Windows alone refuses to rename a folder with something open below it, and
// it alone has MXC, which holds a place by its path.
describe.runIf(process.platform === "win32")("while a program runs", () => {
  function start(given: ReturnType<typeof setUp>) {
    const child = Object.assign(new EventEmitter(), { pid: 1 });
    holdPlacesFor(
      {
        argv: ["python.exe"],
        file: "wxc-exec.exe",
        filesystem: given.filesystem,
        kind: "mxc",
        reach: given.reach,
      },
      child,
    );
    return child;
  }

  it("keeps the folders above a closed or read-only place from being renamed until the last one ends", () => {
    const given = setUp();
    const mid = path.join(given.open, "mid");
    const keys = path.join(given.open, "keys");
    const moved = path.join(given.open, "moved");
    const first = start(given);
    const second = start(given);
    first.emit("close");
    for (const folder of [mid, keys, given.open]) {
      expect(() => renameSync(folder, moved)).toThrow(/EPERM|EACCES|EBUSY/);
    }
    writeFileSync(path.join(mid, "beside.txt"), "changed");
    renameSync(path.join(mid, "beside.txt"), path.join(mid, "renamed.txt"));

    second.emit("close");
    renameSync(mid, moved);
    expect(existsSync(path.join(moved, "read-only"))).toBe(true);
    renameSync(keys, path.join(given.open, "moved-keys"));
  });
});
