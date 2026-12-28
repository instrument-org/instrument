import { sleep } from "radashi";

import { type ChatId } from "../../schemas/chat-id";
import { type BrowserTargetId } from "../../types";
import { getWorkspaceConfig } from "../workspace-config";
import { chatAskStates } from "./asks";
import { closePageCard } from "./drive-asks";

const LOOK_EVERY_MS = 1000;

/**
 * Closes a card that hands the person a page (`instrument window wait`) once
 * they are past the human check the page was, as Done would, and settles when
 * the card is closed, by this or by an answer. Watches for as long as the app
 * runs; a card still up after a restart is answered by its buttons.
 */
export async function closeOnceCheckPasses(
  { askId, chatId }: { askId: string; chatId: ChatId },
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
    const passed = await getWorkspaceConfig()
      .browser.humanCheckPassed?.(targetId, check)
      // A guest that went away mid-look has not passed.
      .catch(() => false);
    if (passed) {
      await closePageCard(chatId, ask, { checkPassed: true });
      return;
    }
  }
}
