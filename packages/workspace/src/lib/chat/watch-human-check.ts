import { sleep } from "radashi";

import { type BrowserConfig, type BrowserTargetId } from "../../types";
import { chatAskStates } from "./asks";
import { type ChatTabsOptions } from "./chat-page-tabs";
import { closePageCard } from "./drive-asks";

const LOOK_EVERY_MS = 1000;

/**
 * Closes a card that hands the person a page (`instrument window wait`) once
 * they are past the human check the page was, as Done would, and settles when
 * the card is closed, by this or by an answer. Watches for as long as the app
 * runs; a card still up after a restart is answered by its buttons.
 */
export async function closeOnceCheckPasses(
  {
    askId,
    browser,
    chatId,
    tabHost,
  }: ChatTabsOptions & {
    askId: string;
    browser: Pick<BrowserConfig, "humanCheckPassed">;
  },
  targetId: BrowserTargetId,
  check: { documentId: number; url: string },
): Promise<void> {
  for (;;) {
    await sleep(LOOK_EVERY_MS);
    const ask = (await chatAskStates(chatId)).find(
      (state) => state.live && state.ask.id === askId,
    )?.ask;
    if (ask?.kind !== "permission") {
      return;
    }
    const passed = await browser
      .humanCheckPassed?.(targetId, check)
      // A guest that went away mid-look has not passed.
      .catch(() => false);
    if (passed) {
      await closePageCard({ browser, chatId, tabHost }, ask, {
        checkPassed: true,
      });
      return;
    }
  }
}
