import { describe, expect, it } from "vitest";

import { type ActionInput } from "./schema";
import { actionSentence } from "./sentence";

type Change = Extract<ActionInput, { kind: "change" }>;

const change = (
  did: Change["did"],
  thing: Change["thing"],
  name: string,
  more: Pick<Change, "from" | "to"> = {},
): Change => ({ did, kind: "change", name, thing, ...more });

/** A change of each wording the app records, by what was changed. */
const CHANGES: Change[] = [
  change("archived", "chat", "Roof quotes"),
  change("renamed", "chat", "Roof quotes", { from: "New chat" }),
  change("moved", "chat", "Roof quotes", { to: "House" }),
  change("moved", "chat", "Roof quotes"),
  change("model changed", "chat", "Roof quotes", { to: "GPT-6 via ChatGPT" }),
  change("trashed", "chat", "Roof quotes"),
  change("undone", "chat", "Roof quotes"),
  change("removed", "project", "House"),
  change("forgotten", "memory", "Prefers metric units"),
  change("turned off", "extension", "Dark Reader"),
  change("removed", "extension", "Dark Reader"),
  change("moved", "workspace", "Home", { to: "/Users/mac-user/Instrument" }),
  change("cleared", "browsing data", "Cookies and site data", {
    to: "example.com",
  }),
  change("cleared", "browsing data", "Browsing history"),
  change("removed", "folder", "/Users/mac-user/Desktop/untitled folder"),
  change("undone", "bookmarks", "3 bookmarks"),
  change("added", "bookmark", "Harbor timetable"),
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
