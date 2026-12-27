import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { copyUnreadable, removeUnreadableCopies } from "./unreadable-copies";

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "unreadable-copies-"));
});
afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

it("keeps the first copy of a file damaged again and again, and the latest four", () => {
  const file = path.join(dir, "state.json");
  fs.writeFileSync(path.join(dir, "state.json.old.unreadable-1"), "another's");
  // As fast as they can be made, so more than one in a millisecond.
  for (let time = 1; time <= 9; time += 1) {
    fs.writeFileSync(file, `damaged ${time.toString()}`);
    copyUnreadable(file);
  }
  const contents = () =>
    fs
      .readdirSync(dir)
      .toSorted()
      .map((name) => fs.readFileSync(path.join(dir, name), "utf8"));

  expect(contents()).toEqual([
    "damaged 9",
    "another's",
    "damaged 1",
    "damaged 6",
    "damaged 7",
    "damaged 8",
    "damaged 9",
  ]);

  removeUnreadableCopies(file);
  expect(contents()).toEqual(["damaged 9", "another's"]);
});

it("makes a copy, and removes the others it can, when an old one can't be deleted", () => {
  const file = path.join(dir, "state.json");
  fs.writeFileSync(file, "damaged");
  for (let time = 1; time <= 6; time += 1) {
    fs.writeFileSync(`${file}.unreadable-${time.toString()}`, "older");
  }
  const remove = fs.rmSync;
  const held = vi.spyOn(fs, "rmSync").mockImplementation((target, options) => {
    if (target === `${file}.unreadable-2`) {
      throw Object.assign(new Error("EPERM: not permitted"), { code: "EPERM" });
    }
    remove(target, options);
  });

  const copy = copyUnreadable(file);
  held.mockRestore();

  expect(copy && fs.readFileSync(copy, "utf8")).toBe("damaged");
  expect(fs.readdirSync(dir).toSorted()).toEqual(
    [
      "state.json",
      ...[1, 2, 4, 5, 6].map((time) => `state.json.unreadable-${time}`),
      path.basename(copy ?? ""),
    ].toSorted(),
  );
});
