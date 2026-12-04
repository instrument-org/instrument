import { instrumentLinkOf } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { instrumentAddressOf, screenOfHref } from "./instrument-screens";

describe("built-in pages", () => {
  it.each([
    ["/settings", { name: "settings" }, "instrument://settings/general"],
    [
      "/settings/providers?setting=x",
      { name: "settings", part: "providers" },
      "instrument://settings/providers",
    ],
    ["/chat-list?q=roof", { name: "chats" }, "instrument://screen/chats"],
    [
      "/settings/memory",
      { name: "settings", part: "memory" },
      "instrument://settings/memory",
    ],
    ["/activity", { name: "activity" }, "instrument://screen/activity"],
    ["/apps", { name: "apps" }, "instrument://screen/apps"],
    ["/files", { name: "files" }, "instrument://screen/files"],
    ["/projects", { name: "projects" }, "instrument://screen/projects"],
  ])("%s is %j at %s", (href, screen, address) => {
    expect(screenOfHref(href)).toEqual(screen);
    expect(instrumentAddressOf(href)).toBe(address);
  });

  it.each([
    "/settings/theme",
    "/memory/roofs",
    "/files/Users/x",
    "/chats/c",
    "/projects/travel",
  ])("%s is no built-in page", (href) => {
    expect(screenOfHref(href)).toBeUndefined();
  });
});

describe("a task's address", () => {
  const href = "/tasks/ses_01J9TASK?chat=2026-11-17-hotels";

  it("names its chat, which opens it from anywhere", () => {
    expect(instrumentAddressOf(href)).toBe(
      "instrument://task/ses_01J9TASK?chat=2026-11-17-hotels",
    );
    expect(instrumentLinkOf(instrumentAddressOf(href) ?? "")?.href).toBe(href);
  });

  it("is the bare task where the tab names no chat", () => {
    expect(instrumentAddressOf("/tasks/ses_01J9TASK")).toBe(
      "instrument://task/ses_01J9TASK",
    );
  });
});
