import { describe, expect, it, vi } from "vitest";

import { logsService } from "./logs";

const { scopes } = vi.hoisted(() => ({
  scopes: new Map<string, { level: string; line: unknown }[]>(),
}));

vi.mock("@/electron-main/lib/electron-logger", () => ({
  createScopedLogger: (scope: string) => {
    const lines: { level: string; line: unknown }[] = [];
    scopes.set(scope, lines);
    const at =
      (level: string) =>
      (line: unknown): void => {
        lines.push({ level, line });
      };
    return {
      debug: at("debug"),
      error: at("error"),
      info: at("info"),
      warn: at("warn"),
    };
  },
}));

describe("main's log of the host's lines", () => {
  it("writes each line under the host's scope, at its level", () => {
    logsService().write([
      { level: "warn", line: "Could not copy the workspace's records" },
      { level: "debug", line: "held for 12 s" },
    ]);

    expect(scopes.get("workspaceHost")).toEqual([
      { level: "warn", line: "Could not copy the workspace's records" },
      { level: "debug", line: "held for 12 s" },
    ]);
  });
});
