import { afterEach, describe, expect, it, vi } from "vitest";

import {
  claudeCodeRelease,
  compareClaudeCodeVersions,
  runsClaudeCode,
} from "./release";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Claude Code versions", () => {
  it.each([
    ["2.1.220", false],
    ["2.1.284", false],
    ["2.1.285", true],
    ["2.1.300", true],
    ["2.2.0", true],
    ["3.0.0", true],
  ])("runs %s: %s", (version, runs) => {
    expect(runsClaudeCode(version)).toBe(runs);
  });

  it("orders by number, not by text", () => {
    expect(
      ["2.1.300", "2.1.99", "2.1.285"].toSorted(compareClaudeCodeVersions),
    ).toEqual(["2.1.99", "2.1.285", "2.1.300"]);
  });

  it("looks up no address to tell which Linux this is", () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    const networkLeftOut: unknown[] = [];
    vi.spyOn(process.report, "getReport").mockImplementation(() => {
      networkLeftOut.push(Reflect.get(process.report, "excludeNetwork"));
      return { header: { glibcVersionRuntime: "2.39" } };
    });

    claudeCodeRelease();

    expect(networkLeftOut).toEqual([true]);
    expect(Reflect.get(process.report, "excludeNetwork")).not.toBe(true);
  });

  it("drives a Claude Code it runs", () => {
    // An Agent SDK pinned to an older build would ship one the app refuses.
    const release = claudeCodeRelease();

    expect(release === undefined || runsClaudeCode(release.version)).toBe(true);
  });
});
