import { OnScreenSchema } from "@/shared/problem-reports";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { onScreenOf, screenKindOf } from "./on-screen";
import { type WindowTabs } from "@/shared/window/tab-model";
import { chatHref, matchScreen } from "@/shared/window/window-href";

const ROOFER = ChatIdSchema.parse("2026-10-01-roofer");

describe("screenKindOf", () => {
  it.each([
    [chatHref(ROOFER), "chat"],
    ["/settings/storage", "settings/storage"],
    ["/settings", "settings"],
    ["/chat-list?q=roof", "chats"],
  ])("%s is %s", (href, kind) => {
    expect(screenKindOf(matchScreen(href))).toBe(kind);
  });
});

describe("onScreenOf", () => {
  it("names a split's sides by kind and the side with the keyboard", () => {
    const state: WindowTabs = {
      activeByGroup: { g: "page" },
      besideByGroup: { g: "chat" },
      tabs: [
        {
          group: "g",
          id: "page",
          kind: "page",
          openedAt: 0,
          title: "Roof quotes",
          url: "https://roofer.example/quotes?id=7",
        },
        {
          group: "g",
          href: chatHref(ROOFER),
          id: "chat",
          kind: "screen",
          side: 1,
        },
      ],
    };
    const onScreen = onScreenOf(state, "g");
    expect(onScreen).toEqual({ focused: "left", sides: ["page", "chat"] });
    expect(OnScreenSchema.parse(onScreen)).toEqual(onScreen);
  });

  it("leaves out the side with the keyboard for one side", () => {
    const state: WindowTabs = {
      activeByGroup: { g: "s" },
      tabs: [{ group: "g", href: "/settings/apps", id: "s", kind: "screen" }],
    };
    expect(onScreenOf(state, "g")).toEqual({ sides: ["settings/apps"] });
  });
});
