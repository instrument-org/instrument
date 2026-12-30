import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

import { noteBookmarkMoves, notedBookmarkMoves } from "./bookmark-moves";

it("notes a move over a note a power cut left damaged, keeping the damaged one", () => {
  const machineDir = fs.mkdtempSync(path.join(os.tmpdir(), "bookmark-note-"));
  onTestFinished(() => {
    fs.rmSync(machineDir, { force: true, recursive: true });
  });
  const name = WORKSPACE_MACHINE_ENTRIES.bookmarkMoves;
  const damaged = "\0".repeat(64);
  fs.writeFileSync(path.join(machineDir, name), damaged);
  const moves = [{ from: "/work/Garden", to: "/work/Yard" }];

  noteBookmarkMoves(machineDir, moves);

  expect(notedBookmarkMoves(machineDir)).toEqual([{ moves }]);
  const aside = fs
    .readdirSync(machineDir)
    .find((file) => file.startsWith(`${name}.unreadable-`));
  expect(fs.readFileSync(path.join(machineDir, aside ?? ""), "utf8")).toBe(
    damaged,
  );
});
