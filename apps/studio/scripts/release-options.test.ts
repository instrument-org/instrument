import { describe, expect, it } from "vitest";

import { releaseOptions } from "./release-options";

describe("releaseOptions", () => {
  it("reads each option, its value after a space or an equals sign", () => {
    const asked = {
      channel: "beta",
      noPush: true,
      notes: "notes.md",
      onto: "main",
      releaseType: "minor",
      version: "4.0.0-beta.0",
    };
    const spaced =
      "minor beta --no-push --notes notes.md --onto main --version 4.0.0-beta.0";
    const joined =
      "minor beta --no-push --notes=notes.md --onto=main --version=4.0.0-beta.0";
    expect(releaseOptions(spaced.split(" "))).toEqual(asked);
    expect(releaseOptions(joined.split(" "))).toEqual(asked);
  });

  it("releases and pushes the next patch unless told otherwise", () => {
    expect(releaseOptions(["patch"])).toMatchObject({
      channel: undefined,
      noPush: false,
      releaseType: "patch",
      version: undefined,
    });
  });

  it.each([
    ["an option it doesn't know", ["minor", "alpha", "--help"]],
    ["an option passed after --", ["patch", "--", "--no-push"]],
    ["one argument too many", ["patch", "beta", "now"]],
    ["another release type", ["major"]],
    ["another channel", ["patch", "nightly"]],
    ["an option without its value", ["patch", "--notes", "--no-push"]],
    ["an empty value", ["patch", "--onto="]],
    ["a version that isn't one", ["patch", "--version", "next"]],
  ])("refuses %s", (_what, args) => {
    expect(() => releaseOptions(args)).toThrow();
  });
});
