import { beforeEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { browserTargetOf } from "../../types";
import { noteTabCommand } from "../tab-activity";
import {
  notePageFollowedLink,
  pageFollowedLinksNote,
} from "./page-followed-links";

const CHAT = ChatIdSchema.parse("2026-12-02-links");

describe("a link to an app a page followed while an agent drove it", () => {
  beforeEach(() => {
    createMockChatConfig(CHAT);
  });

  it("is told once to the session that drove the tab: opened, refused, or naming nothing", async () => {
    const tab = browserTargetOf(StoreId.newTabId());
    const sessionId = StoreId.newSessionId();
    noteTabCommand(
      createStubBrowserConfig(),
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId },
    );
    notePageFollowedLink(tab, {
      opened: true,
      url: "instrument://screen/files",
    });
    notePageFollowedLink(tab, { opened: false, url: "slack://open?team=T1" });
    notePageFollowedLink(tab, { opened: false, url: "slack://open?team=T1" });
    notePageFollowedLink(tab, {
      opened: false,
      url: "instrument://screen/help",
    });
    notePageFollowedLink(tab, {
      opened: true,
      url: "instrument://chat/2026-12-01-deleted",
    });

    expect(
      (await pageFollowedLinksNote({ sessionId }))?.replaceAll(tab, "<tab>"),
    ).toMatchInlineSnapshot(`
      "The page in tab <tab> opened instrument://screen/files, a screen of the app, in a tab of the user's, without bringing it up. It is theirs to use: \`agent-browser\` cannot read or drive it.
      The page in tab <tab> tried to open slack://open?team=T1, which your click there does not open, and pressing it again won't help. Ask the user to click it if they need it open.
      The page in tab <tab> tried to open instrument://screen/help, which your click there does not open, and pressing it again won't help. To show it to the user, use \`instrument window show 'instrument://screen/help' --behind\`.
      The page in tab <tab> followed a link to instrument://chat/2026-12-01-deleted, which names nothing in the app: no chat by that id. Fix the link's address.
      "
    `);
    expect(await pageFollowedLinksNote({ sessionId })).toBeUndefined();
  });
});
