import { StoreId } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import { newsSince, seenIn } from "./chat-card-news";
import { type CardFile, type CardLink } from "./chat-card-parts";

const messageId = StoreId.newMessageId();

function file(path: string, more: Partial<CardFile> = {}): CardFile {
  return {
    at: 1,
    hostPath: path,
    isHere: true,
    isSent: false,
    messageId,
    path,
    ...more,
  };
}

function links(...pages: string[]): CardLink[] {
  return pages.map((page) => ({
    at: 1,
    messageId,
    name: page,
    place: { host: "example.com", name: "example.com" },
    url: `https://example.com/${page}`,
  }));
}

const list = file("/list.md");
const seen = seenIn([list], links("menu"));

it.each([
  ["nothing", [list], links("menu"), undefined],
  ["a file", [file("/work/map.pdf"), list], [], "Added map.pdf"],
  ["files", [file("/a.pdf"), file("/b.pdf"), list], [], "Added 2 files"],
  ["a link", [list], links("menu", "wine"), "Added example.com link"],
  [
    "a file and links",
    [file("/a.pdf"), list],
    links("menu", "wine", "tea"),
    "Added 1 file, 2 links",
  ],
  ["a new version", [file("/list.md", { version: 2 })], [], "Updated list.md"],
  [
    "a file the person sent",
    [file("/a.pdf", { isSent: true }), list],
    [],
    undefined,
  ],
])("says what a reply added: %s", (_, files, linked, words) => {
  expect(newsSince(seen, files, linked)?.words).toBe(words);
});
