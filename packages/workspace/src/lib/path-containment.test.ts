import { describe, expect, it } from "vitest";

import { relativeWithin } from "./path-containment";

describe("relativeWithin", () => {
  it.each([
    ["the root itself", "/Users/sam/chat", "/"],
    ["a child", "/Users/sam/chat/output/report.pdf", "/output/report.pdf"],
    ["a trailing slash on the root", "/Users/sam/chat/", "/"],
    ["a sibling sharing a prefix", "/Users/sam/chats/output", null],
    ["a longer name", "/Users/sam/chat-2/output", null],
    ["an unrelated folder", "/Users/sam/Photos", null],
    ["a bare relative path", "output/report.pdf", null],
  ])("%s", (_case, path, expected) => {
    expect(relativeWithin("/Users/sam/chat", path)).toBe(expected);
  });
});
