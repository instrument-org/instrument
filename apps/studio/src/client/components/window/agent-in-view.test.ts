import { expect, it } from "vitest";

import {
  isInViewByAgent,
  markPutInViewByAgent,
  seeFileShown,
  seeInView,
} from "./agent-in-view";

it("keeps a tab an agent put in view the agent's until the person moves on", () => {
  // The agent opens a folder in front.
  markPutInViewByAgent("t-folder", 0);
  expect(seeInView({ href: "/files/a", tabId: "t-mine" }, 10)).toBe(false);
  expect(seeInView({ href: "/files/a", tabId: "t-folder" }, 20)).toBe(true);
  expect(isInViewByAgent("t-folder")).toBe(true);
  // The person goes into a folder inside it.
  expect(seeInView({ href: "/files/a/b", tabId: "t-folder" }, 30)).toBe(false);
  expect(isInViewByAgent("t-folder")).toBe(false);

  // The agent raises it again; the person goes to another tab and back.
  markPutInViewByAgent("t-folder", 40);
  expect(seeInView({ href: "/files/a/b", tabId: "t-folder" }, 50)).toBe(true);
  expect(seeInView({ href: "/new-tab", tabId: "t-mine" }, 60)).toBe(false);
  expect(seeInView({ href: "/files/a/b", tabId: "t-folder" }, 70)).toBe(false);

  // A tab opened behind is the person's when they bring it up, however
  // late, and whether or not another tab was seen meanwhile.
  markPutInViewByAgent("t-behind", 100);
  expect(seeInView({ href: "/files/c", tabId: "t-behind" }, 5000)).toBe(false);
  expect(isInViewByAgent("t-behind")).toBe(false);
});

it("keeps a file the agent showed beside the chat the agent's, whatever it asks next", () => {
  seeInView({ href: "/chats/pantry", tabId: "t-chat" }, 0);
  // Shown on the other side; the keyboard stays in the chat.
  markPutInViewByAgent("t-file", 0);
  seeFileShown({ file: "/notes/list.md", isShown: true, tabId: "t-file" }, 10);
  expect(isInViewByAgent("t-file")).toBe(true);
  // Asked to show it again, and a replacement opened behind it.
  markPutInViewByAgent("t-file", 2000);
  markPutInViewByAgent("t-other", 2000);
  expect(isInViewByAgent("t-file")).toBe(true);
  // The person opens another file in it.
  seeFileShown({ file: "/notes/old.md", isShown: true, tabId: "t-file" }, 5000);
  expect(isInViewByAgent("t-file")).toBe(false);
});
