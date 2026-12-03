import { describe, expect, it } from "vitest";

import { isOtherAppLink } from "./app-links";

describe("isOtherAppLink", () => {
  it.each([
    "slack://open",
    "obsidian://open?vault=Notes&file=Daily",
    "music://",
    "zoommtg://zoom.us/join?confno=123",
    "spotify:track:6rqhFgbbKwnb9MLmUQDhG6",
  ])("takes %s", (href) => {
    expect(isOtherAppLink(href)).toBe(true);
  });

  it.each([
    "https://example.com",
    "mailto:sam@example.com",
    "javascript:alert(1)",
    "file:///Users/mac-user/a.md",
    "C:/Users/sam/a.md",
    "instrument://chat/abc",
    "instrument-local://chat/abc",
    "x-apple.systempreferences:com.apple.Sound-Settings.extension",
    "ms-settings:sound",
    "ms-msdt:/id",
    "search-ms:query=x",
    "/Users/mac-user/a.md",
    "notes.md",
  ])("refuses %s", (href) => {
    expect(isOtherAppLink(href)).toBe(false);
  });
});
