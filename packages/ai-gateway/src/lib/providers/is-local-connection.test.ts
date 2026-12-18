import { describe, expect, it } from "vitest";

import { isLocalConnection } from "./is-local-connection";

describe("isLocalConnection", () => {
  it.each([
    ["ollama", undefined, true],
    ["openai-compatible", "http://127.0.0.1:8080/v1", true],
    ["openai-compatible", "http://192.168.1.20:8080/v1", true],
    ["openai-compatible", "http://172.20.0.5:8080/v1", true],
    ["openai-compatible", "http://studio.local:1234/v1", true],
    ["openai-compatible", "http://[::1]:8080/v1", true],
    ["openai-compatible", "http://[fd12::1]:8080/v1", true],
    ["openai-compatible", "https://api.example.com/v1", false],
    ["openai-compatible", "http://172.32.0.5/v1", false],
    ["openai-compatible", "http://8.8.8.8/v1", false],
    ["openai-compatible", "not a url", false],
    ["openai", undefined, false],
  ] as const)("%s at %s: %s", (type, baseURL, expected) => {
    expect(isLocalConnection({ baseURL, type })).toBe(expected);
  });
});
