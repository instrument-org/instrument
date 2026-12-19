import { describe, expect, it } from "vitest";

import {
  clipboardFilesBeyondEvent,
  shouldAttachClipboardItem,
} from "./paste-clipboard";

describe("shouldAttachClipboardItem", () => {
  it.each([
    // Word/PowerPoint on macOS: text + image rendering of that text.
    {
      expected: false,
      hasText: true,
      isOnDisk: false,
      item: { kind: "file", type: "image/png" },
      name: "image alongside text (Word paste)",
    },
    {
      expected: false,
      hasText: true,
      isOnDisk: false,
      item: { kind: "file", type: "image/tiff" },
      name: "tiff alongside text",
    },
    // Genuine image paste with no text should attach.
    {
      expected: true,
      hasText: false,
      isOnDisk: false,
      item: { kind: "file", type: "image/png" },
      name: "image-only paste",
    },
    // Real files attach even when text is present (e.g. copied PDF + name).
    {
      expected: true,
      hasText: true,
      isOnDisk: false,
      item: { kind: "file", type: "application/pdf" },
      name: "non-image file with text",
    },
    // A Finder-style copy of an image: its name as text, the file on disk.
    {
      expected: true,
      hasText: true,
      isOnDisk: true,
      item: { kind: "file", type: "image/png" },
      name: "image file copied with its name as text",
    },
    // Plain string clipboard entries are never attachments.
    {
      expected: false,
      hasText: true,
      isOnDisk: false,
      item: { kind: "string", type: "text/plain" },
      name: "text string item",
    },
  ])("$name", ({ expected, hasText, isOnDisk, item }) => {
    expect(shouldAttachClipboardItem({ hasText, isOnDisk, item })).toBe(
      expected,
    );
  });
});

describe("clipboardFilesBeyondEvent", () => {
  it("keeps the copied files the paste event left out, in order", () => {
    expect(
      clipboardFilesBeyondEvent(
        [
          { isFolder: false, path: "/Users/mac-user/a.png" },
          { isFolder: true, path: "/Users/mac-user/Notes" },
          { isFolder: false, path: "/Users/mac-user/b.pdf" },
        ],
        ["/Users/mac-user/a.png"],
      ).map((file) => file.path),
    ).toEqual(["/Users/mac-user/Notes", "/Users/mac-user/b.pdf"]);
  });
});
