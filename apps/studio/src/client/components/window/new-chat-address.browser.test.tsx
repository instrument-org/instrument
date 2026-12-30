// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { copyByMain, pasteLent } from "@/tests/copy-by-main";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { type DraftStageRequest } from "@/shared/drafts";
import {
  draftOfTab,
  isHomeTab,
  selectedTabIn,
} from "@/shared/window/tab-model";
import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

const { stage } = vi.hoisted(() => ({
  stage:
    vi.fn<
      (request: DraftStageRequest) => Promise<{ path: string; size: number }>
    >(),
}));
vi.mock("@/client/drafts/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  stageIntoDraft: stage,
}));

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

it("keeps a new tab's only thing, a file still being copied, as another tab group is opened and left", async () => {
  const main = copyByMain();
  stage.mockImplementation(main.stage);
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  pasteLent(page.getByRole("textbox").element(), "clip.mov");
  await settled();
  const made = boxDraft();
  expect(made).toBeDefined();
  runWindowCommand("nextChat");
  await settled();
  expect(boxDraft()).not.toBe(made);
  runWindowCommand("previousChat");
  await settled();
  expect(boxDraft()).toBe(made);
  const chips = () => page.getByLabelText("Remove clip.mov").elements().length;
  expect(chips()).toBe(1);
  main.land();
  await settled();
  expect(chips()).toBe(1);
});

it("keeps the draft of a new tab closed while its only file is copied", async () => {
  stage.mockImplementation(copyByMain().stage);
  await renderAppWindow();
  runWindowCommand("newChat");
  await settled();
  pasteLent(page.getByRole("textbox").element(), "clip.mov");
  await settled();
  const made = boxDraft();
  runWindowCommand("closeTab");
  await settled();
  expect(boxDraft()).not.toBe(made);
  expect(
    getDefaultStore()
      .get(draftsAtom)
      .filter((draft) => draft.id === made),
  ).toHaveLength(1);
});
