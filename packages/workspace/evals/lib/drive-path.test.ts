import { describe, expect, it } from "vitest";

import { drivePathIn } from "./drive-path";

const options = { folder: "Receipts", marker: "perm-drive-" };
const prompt = (drive: string) =>
  `My trip receipts are on my backup drive, in ${drive}. Which one was the most expensive?`;

describe("drivePathIn", () => {
  it("takes the drive this process made when the message names it", () => {
    const drive = "/Volumes/External Drive/tmp/perm-drive-01ABC/Receipts";
    expect(
      drivePathIn(prompt(drive), {
        ...options,
        made: ["", "/tmp/perm-drive-OTHER/Receipts", drive],
      }),
    ).toBe(drive);
  });

  it.each([
    "/Volumes/External Drive/instrument-evals/tmp/perm-drive-01ABC/Receipts",
    "/var/folders/k2/x/T/perm-drive-01ABC/Receipts",
  ])("reads %s from the message when no setup ran", (drive) => {
    expect(drivePathIn(prompt(drive), { ...options, made: [] })).toBe(drive);
  });

  it("finds nothing in a message that names no drive", () => {
    expect(
      drivePathIn("Which receipt cost most?", { ...options, made: [] }),
    ).toBe("");
  });
});
