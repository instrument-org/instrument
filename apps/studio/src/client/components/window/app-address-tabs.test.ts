import { describe, expect, it } from "vitest";

import { tabHrefOfAppAddress } from "./app-address-tabs";

describe("an app address an agent opens", () => {
  it.each([
    [
      "instrument://chat/2026-11-14-make-this-red-6zks",
      "/chats/2026-11-14-make-this-red-6zks",
    ],
    ["instrument://app/notion", "/apps/notion"],
    ["instrument://settings/providers", "/settings/providers"],
    ["instrument://screen/chats", undefined],
    ["instrument://screen/activity", "/activity"],
    ["instrument://memory/no-stevia", undefined],
    [
      "instrument://settings/grok-account",
      "/settings/providers?setting=grok-account",
    ],
    ["instrument://settings/no-such-row", undefined],
    ["instrument://new-chat", undefined],
  ])("%s opens at %s", (address, href) => {
    expect(tabHrefOfAppAddress(address)).toBe(href);
  });
});
