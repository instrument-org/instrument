import { describe, expect, it } from "vitest";

import { type ActionInput } from "./schema";
import { actionSentence } from "./sentence";

type Change = Extract<ActionInput, { kind: "change" }>;

const chat = {
  id: "c1",
  kind: "change",
  name: "Roof quotes",
  thing: "chat",
} as const;

/** A change of each wording the app records, by what was changed. */
const CHANGES: Change[] = [
  { ...chat, did: "archived" },
  { ...chat, did: "renamed", from: "New chat" },
  { ...chat, did: "moved", to: "House" },
  { ...chat, did: "moved" },
  { ...chat, did: "model changed", to: "GPT-6 via ChatGPT" },
  { ...chat, did: "trashed" },
  { did: "undone", kind: "change", name: "Roof quotes", thing: "chat" },
  { did: "removed", kind: "change", name: "House", thing: "project" },
  {
    did: "forgotten",
    kind: "change",
    name: "Prefers metric units",
    thing: "memory",
  },
  {
    did: "turned off",
    kind: "change",
    name: "Dark Reader",
    thing: "extension",
  },
  { did: "removed", kind: "change", name: "Dark Reader", thing: "extension" },
  {
    did: "moved",
    kind: "change",
    name: "Home",
    thing: "workspace",
    to: "/Users/mac-user/Instrument",
  },
  {
    did: "cleared",
    kind: "change",
    name: "Cookies and site data",
    thing: "browsing data",
    to: "example.com",
  },
  {
    did: "cleared",
    kind: "change",
    name: "Browsing history",
    thing: "browsing data",
  },
  {
    did: "removed",
    kind: "change",
    name: "/Users/mac-user/Desktop/untitled folder",
    thing: "folder",
  },
  { did: "undone", kind: "change", name: "3 bookmarks", thing: "bookmarks" },
  { did: "added", kind: "change", name: "Harbor timetable", thing: "bookmark" },
];

describe("actionSentence", () => {
  // Kept as a snapshot so review shows a change to the exact words the
  // agent reads for a change.
  it("says each change as the agent reads it", () => {
    expect(CHANGES.map((each) => actionSentence(each, (hostPath) => hostPath)))
      .toMatchInlineSnapshot(`
      [
        "archived the chat "Roof quotes"",
        "renamed the chat "New chat" to "Roof quotes"",
        "moved the chat "Roof quotes" to the project "House"",
        "took the chat "Roof quotes" out of its project",
        "changed the model of the chat "Roof quotes" to GPT-6 via ChatGPT",
        "moved the chat "Roof quotes" to the Trash",
        "undid what an agent changed in the chat "Roof quotes"",
        "deleted the project "House"",
        "forgot the memory "Prefers metric units"",
        "turned off the extension "Dark Reader"",
        "removed the extension "Dark Reader"",
        "moved the workspace "Home" to /Users/mac-user/Instrument",
        "cleared the browser's cookies and site data (example.com)",
        "cleared the browser's browsing history",
        "removed the empty folder /Users/mac-user/Desktop/untitled folder",
        "undid what an agent changed in 3 bookmarks",
        "added the bookmark "Harbor timetable"",
      ]
    `);
  });
});
