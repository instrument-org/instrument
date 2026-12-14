import { expect, it } from "vitest";

import {
  isInViewByAgent,
  markPutInViewByAgent,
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

  // A tab opened behind comes up only when the person brings it up.
  markPutInViewByAgent("t-behind", 100);
  expect(seeInView({ href: "/new-tab", tabId: "t-mine" }, 5000)).toBe(false);
  expect(seeInView({ href: "/files/c", tabId: "t-behind" }, 9000)).toBe(false);
  expect(isInViewByAgent("t-behind")).toBe(false);
});
