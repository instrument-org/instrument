// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  draftOfTab,
  isHomeTab,
  selectedTabIn,
} from "@/shared/window/tab-model";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

function tabUp() {
  const store = getDefaultStore();
  return selectedTabIn(store.get(windowTabsAtom), store.get(groupOnScreenAtom));
}

/** The draft the box of the tab up writes into. */
function boxDraft() {
  const id = tabUp()?.id;
  return id === undefined
    ? undefined
    : (getDefaultStore().get(newChatBoxesAtom)[id]?.draftId ?? undefined);
}

/** What the draft the box of the tab up writes into holds. */
function boxWords() {
  const id = boxDraft();
  return getDefaultStore()
    .get(draftsAtom)
    .find((draft) => draft.id === id)?.words;
}

/** Types into the box up and waits for the words to reach its draft. */
async function typed(words: string) {
  await userEvent.keyboard(words);
  await expect.poll(boxWords).toBe(words);
}

it("names a new tab's draft in its address only while it holds something, writing into the one draft throughout", async () => {
  await renderAppWindow();
  await settled();
  const box = page.getByRole("textbox");
  await userEvent.click(box);

  await typed("Hotels");
  const made = boxDraft();
  expect(made).toBeDefined();
  await expect.poll(() => draftOfTab(tabUp()!)).toBe(made);

  // Backspaced as a person would. `userEvent.clear` selects the text from
  // script and then presses Delete, and on CI that has left the words in the
  // editor, selected.
  await userEvent.keyboard("{Backspace}".repeat("Hotels".length));
  await expect.poll(boxWords).toBe("");
  await expect.poll(() => isHomeTab(tabUp()!)).toBe(true);
  expect(boxDraft()).toBe(made);

  await typed("Flights");
  await expect.poll(() => draftOfTab(tabUp()!)).toBe(made);
  expect(boxDraft()).toBe(made);
});

/** The words the box up shows. */
function boxText() {
  return page.getByRole("textbox").element().textContent;
}

it("empties a new tab's box when its draft is sent from another device", async () => {
  await renderAppWindow();
  await settled();
  await userEvent.click(page.getByRole("textbox"));
  await typed("Hotels");
  const made = boxDraft();
  await expect.poll(() => draftOfTab(tabUp()!)).toBe(made);

  resetDrafts(
    getDefaultStore()
      .get(draftsAtom)
      .map((draft) =>
        draft.id === made
          ? {
              ...draft,
              send: {
                chatId: ChatIdSchema.parse("2026-12-17-sent-from-the-laptop"),
                device: "dev_laptop",
                stage: "sending" as const,
              },
            }
          : draft,
      ),
  );

  await expect.poll(boxText).toBe("");
  await expect.poll(boxDraft).toBeUndefined();
  await expect.poll(() => isHomeTab(tabUp()!)).toBe(true);
  await expect
    .element(page.getByText("Draft sent from another device"))
    .toBeVisible();
});

it("empties a new tab's box when its draft is deleted elsewhere, and its next words start a draft of their own", async () => {
  await renderAppWindow();
  await settled();
  await userEvent.click(page.getByRole("textbox"));
  await typed("Hotels");
  const made = boxDraft();
  await expect.poll(() => draftOfTab(tabUp()!)).toBe(made);

  resetDrafts(
    getDefaultStore()
      .get(draftsAtom)
      .filter((draft) => draft.id !== made),
  );

  await expect.poll(boxText).toBe("");
  await expect.poll(() => isHomeTab(tabUp()!)).toBe(true);
  await typed("Flights");
  expect(boxDraft()).not.toBe(made);
});
