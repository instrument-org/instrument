import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { browserTargetOf } from "../../types";
import { noteTabCommand } from "../tab-activity";
import { notePageRefusedPicker, pageRefusedPickersNote } from "./page-pickers";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const CHAT = ChatIdSchema.parse("2026-12-02-pickers");

function drivenTab() {
  const tab = browserTargetOf(StoreId.newTabId());
  const sessionId = StoreId.newSessionId();
  noteTabCommand(
    browser,
    { tabId: tab, targetId: tab },
    { chatId: CHAT, sessionId },
  );
  return { sessionId, tab };
}

describe("a picker a page was refused while an agent drove it", () => {
  it("is told once to the session that drove the tab, each kind once", () => {
    const { sessionId, tab } = drivenTab();
    notePageRefusedPicker(tab, "file");
    notePageRefusedPicker(tab, "file");
    notePageRefusedPicker(tab, "print");
    notePageRefusedPicker(tab, "menu");

    expect(pageRefusedPickersNote({ sessionId })?.replaceAll(tab, "<tab>"))
      .toMatchInlineSnapshot(`
        "The page in tab <tab> tried to open a file chooser, which is not shown for your clicks: attach files with \`agent-browser upload <file input> <path>\`. A file only the user has, ask them for.
        The page in tab <tab> tried to open the print dialog, which is not shown for your clicks. Save the page as a PDF with \`agent-browser pdf <path>\`.
        The page in tab <tab> tried to open a dropdown's menu, which is not shown for your clicks or keys, so nothing in it was chosen: choose with \`agent-browser select <dropdown> '<option>'\`.
        "
      `);
    expect(pageRefusedPickersNote({ sessionId })).toBeUndefined();
  });

  it("is dropped for a tab no session acted in", () => {
    const { sessionId } = drivenTab();
    notePageRefusedPicker(browserTargetOf(StoreId.newTabId()), "save");

    expect(pageRefusedPickersNote({ sessionId })).toBeUndefined();
  });
});
