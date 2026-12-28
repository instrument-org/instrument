import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claudeCodeEnvironment, setClaudeCodeSystemProxy } from "./environment";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("claudeCodeEnvironment", () => {
  // Each one, set in the person's shell, runs Claude Code on something other
  // than the account Instrument signed in, overrides what a request asks, or
  // nests it in the Claude Code the app was started from.
  it.each([
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_SIMPLE",
    "CLAUDE_CODE_EFFORT_LEVEL",
    "MCP_TOOL_TIMEOUT",
    "CLAUDE_AUTO_BACKGROUND_TASKS",
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_EFFORT",
  ])("leaves out %s from the shell", (name) => {
    vi.stubEnv(name, "1");
    vi.stubEnv("INSTRUMENT_KEPT", "yes");
    const env = claudeCodeEnvironment(undefined);
    expect(env).not.toHaveProperty(name);
    expect(env.INSTRUMENT_KEPT).toBe("yes");
  });

  it("turns Claude Code's own features off whatever the shell sets", () => {
    vi.stubEnv("ENABLE_TOOL_SEARCH", "true");
    vi.stubEnv("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "0");
    vi.stubEnv("DISABLE_AUTO_COMPACT", "0");
    const env = claudeCodeEnvironment("/config");
    expect({
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: env.CLAUDE_CODE_DISABLE_AUTO_MEMORY,
      CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR,
      DISABLE_AUTO_COMPACT: env.DISABLE_AUTO_COMPACT,
      ENABLE_TOOL_SEARCH: env.ENABLE_TOOL_SEARCH,
    }).toEqual({
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CONFIG_DIR: "/config",
      DISABLE_AUTO_COMPACT: "1",
      ENABLE_TOOL_SEARCH: "false",
    });
  });
});

describe("claudeCodeEnvironment under a system proxy", () => {
  beforeEach(() => {
    for (const name of [
      "HTTPS_PROXY",
      "https_proxy",
      "HTTP_PROXY",
      "http_proxy",
      "NO_PROXY",
      "no_proxy",
    ]) {
      vi.stubEnv(name, undefined);
    }
  });
  afterEach(() => {
    setClaudeCodeSystemProxy(() => undefined);
  });

  it("adds no proxy variables when the system names none", () => {
    setClaudeCodeSystemProxy(() => undefined);
    const env = claudeCodeEnvironment(undefined);
    expect(Object.keys(env).filter((name) => /proxy/i.test(name))).toEqual([]);
  });

  it("hands Claude Code the proxy the system names for its API", () => {
    const proxyFor = vi.fn((_url: string) => "http://corp:8080");
    setClaudeCodeSystemProxy(proxyFor);
    const env = claudeCodeEnvironment(undefined);
    expect(proxyFor).toHaveBeenCalledWith("https://api.anthropic.com/");
    expect({
      HTTP_PROXY: env.HTTP_PROXY,
      HTTPS_PROXY: env.HTTPS_PROXY,
      NO_PROXY: env.NO_PROXY,
    }).toEqual({
      HTTP_PROXY: "http://corp:8080",
      HTTPS_PROXY: "http://corp:8080",
      NO_PROXY: "localhost,127.0.0.1,::1",
    });
  });

  it("keeps the proxy variables the person set", () => {
    vi.stubEnv("https_proxy", "http://mine:3128");
    vi.stubEnv("NO_PROXY", ".internal");
    setClaudeCodeSystemProxy(() => "http://corp:8080");
    const env = claudeCodeEnvironment(undefined);
    expect(
      Object.keys(env)
        .filter((name) => /proxy/i.test(name))
        .toSorted(),
    ).toEqual(["NO_PROXY", "https_proxy"]);
    expect(env.NO_PROXY).toBe(".internal");
  });
});
