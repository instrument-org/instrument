import { StoreId } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import { newsSince, seenIn } from "./chat-card-news";
import { type CardFile, type CardPlace } from "./chat-card-parts";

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

function place(name: string, ...pages: string[]): CardPlace {
  return {
    links: pages.map((page) => ({
      at: 1,
      messageId,
      name: page,
      url: `https://${name}/${page}`,
    })),
    name,
    site: name,
  };
}

const list = file("/list.md");
const seen = seenIn([list], place("example.com", "menu").links);

it.each([
  ["nothing", [list], [place("example.com", "menu")], undefined],
  ["a file", [file("/work/map.pdf"), list], [], "Added map.pdf"],
  ["files", [file("/a.pdf"), file("/b.pdf"), list], [], "Added 2 files"],
  [
    "a link",
    [list],
    [place("example.com", "menu", "wine")],
    "Added example.com link",
  ],
  [
    "a file and links",
    [file("/a.pdf"), list],
    [place("example.com", "menu", "wine", "tea")],
    "Added 1 file, 2 links",
  ],
  ["a new version", [file("/list.md", { version: 2 })], [], "Updated list.md"],
  [
    "a file the person sent",
    [file("/a.pdf", { isSent: true }), list],
    [],
    undefined,
  ],
])("says what a reply added: %s", (_, files, places, words) => {
  expect(newsSince(seen, files, places)?.words).toBe(words);
});
