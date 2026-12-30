import {
  draftKeyString,
  type PromptDraftKey,
  promptDraftRefAtom,
  storedWordsAtom,
} from "@/client/atoms/prompt-value";
import { type PromptEditorRef } from "@/client/components/prompt-editor";
import { chatBoxesAtom, replyInBox } from "@/client/drafts/chat-box";
import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { flushWords } from "@/client/drafts/settle-words";
import { draftsAtom, updateDraftAtom } from "@/client/drafts/store";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { logger } from "@/client/lib/logger";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { ownerOfDrawnPage } from "@/shared/kept-state";
import { type GuideStepStatus } from "@/shared/guides";
import { type ChatId, type ChatStatus } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useStore } from "jotai";
import { useEffect } from "react";

import { chatListOptions } from "./chat-list-query";
import { whenPutBack, writeRequest } from "./guide-request-box";
import { composerBeside } from "./staged-asks";
import { toastWithUndo, withdrawUndoOffer } from "./undo-offers";
import { type useOpeners } from "./use-openers";
import {
  chatHref,
  matchScreen,
  newChatHref,
} from "@/shared/window/window-href";
import { type useWindowTabs, windowTabsAtom } from "./window-tabs";

/** How long a chat's box has to be drawn before the guide hears its request was not written. */
export const BOX_DRAWN_MS = 5000;

/** Stops watching, for each box by its key, for the words the last request there took the place of. */
const watchedBoxes = new Map<string, () => void>();

/** Where a chat stands, as a guide's step reads it. */
function stepStatusOf(
  status: ChatStatus,
): Exclude<GuideStepStatus, "not-started" | "unsent"> {
  switch (status) {
    case "working":
    case "waiting":
    case "stopped": {
      return status;
    }
    case "idle": {
      return "done";
    }
    case "failed":
    case "limited": {
      return "stopped";
    }
  }
}

/**
 * What the window does for the guides in its tabs (`page-guides.ts` in
 * main): writes a step's request into the box of a chat beside the guide
 * for the person to send, bringing that chat's tab up; opens the address of
 * a link in a guide beside it; and tells main where its chats stand, for
 * each guide's steps.
 */
export function useGuideCommands({
  openPage,
  openScreen,
  windowTabs,
}: {
  openPage: ReturnType<typeof useOpeners>["openPage"];
  openScreen: ReturnType<typeof useOpeners>["openScreen"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  const { data: chats } = useQuery(chatListOptions());
  useEffect(() => {
    if (!chats) {
      return;
    }
    void rpcClient.window.guideChatStatuses
      .call({
        statuses: Object.fromEntries(
          chats.map((chat) => [chat.id, stepStatusOf(chat.status)]),
        ),
      })
      .catch(() => {
        // Main keeps the last statuses it heard, and the next change to the
        // chat list sends them all again.
      });
  }, [chats]);

  /**
   * The box a request goes into, with its tab up beside the guide's: the
   * chat's own, or a new chat's. A new chat's is the one writing into
   * `draft`, else the one up across from the guide, else one in a new tab
   * there.
   */
  const boxBeside = (
    tabId: string,
    { chat, draft }: { chat?: ChatId; draft?: string },
  ): PromptDraftKey | undefined => {
    if (chat) {
      openScreen(chatHref(chat), { from: { kind: "besideTab", tab: tabId } });
      return { chatId: chat, scope: "chat" };
    }
    const state = store.get(windowTabsAtom);
    const group = state.tabs.find((tab) => tab.id === tabId)?.group;
    const boxes = store.get(newChatBoxesAtom);
    const writing =
      draft === undefined
        ? undefined
        : state.tabs.find(
            (tab) =>
              tab.group === group &&
              tab.kind === "screen" &&
              (boxes[tab.id]?.draftId === draft ||
                draftNamedIn(tab.href) === draft),
          );
    if (writing) {
      windowTabs.arriveAt(writing.id);
      return { scope: "newChat", tabId: writing.id };
    }
    const across =
      draft === undefined ? composerBeside(state, tabId) : undefined;
    if (across?.scope === "newChat") {
      windowTabs.arriveAt(across.tabId);
      return across;
    }
    const opened = windowTabs.openScreenBeside(newChatHref(draft), {
      chatTab: tabId,
      gesture: "newTab",
    });
    return opened && { scope: "newChat", tabId: opened.id };
  };

  /** The draft a box is writing into, once its words are written. */
  const draftIn = (box: PromptDraftKey): string | undefined => {
    flushWords(draftKeyString(box));
    if (box.scope === "chat") {
      return replyInBox(
        store.get(draftsAtom),
        store.get(chatBoxesAtom),
        box.chatId,
      )?.id;
    }
    return box.scope === "newChat"
      ? (store.get(newChatBoxesAtom)[box.tabId]?.draftId ?? undefined)
      : undefined;
  };

  /**
   * Writes a request into a box (`writeRequest`) and answers the draft it
   * is in. Words of the person's own it took the place of can be put back
   * from a toast, which goes once they are back, by its Undo or the box's.
   */
  const write = async (
    box: PromptDraftKey,
    request: { isAgain: boolean; words: string },
  ) => {
    const editor = await editorWithin(store, box, BOX_DRAWN_MS);
    if (!editor) {
      logger.warn("Box for a guide request was never drawn");
      return undefined;
    }
    const keyed = draftKeyString(box);
    const replaced = writeRequest(editor, keyed, request);
    watchedBoxes.get(keyed)?.();
    watchedBoxes.delete(keyed);
    const writtenIn = draftIn(box);
    if (replaced !== undefined) {
      // Named as a journal entry is, so the toast can be withdrawn by it.
      const offer = `guide-request:${keyed}`;
      toastWithUndo("Unsent message replaced", {
        journalIds: [offer],
        undo: () => {
          // The box shows another draft by now (the request was sent, or
          // another draft opened in it), which the words were never in:
          // the toast's press has taken its offer down, and nothing is put
          // back.
          if (draftIn(box) !== writtenIn) {
            if (watchedBoxes.get(keyed) === stopWatching) {
              stopWatching();
              watchedBoxes.delete(keyed);
            }
            return;
          }
          store.get(promptDraftRefAtom(box))?.replace(replaced);
          flushWords(keyed);
        },
      });
      const stored = storedWordsAtom(box);
      const stopWatching = whenPutBack(
        {
          read: () => store.get(stored),
          watch: (listener) => store.sub(stored, listener),
        },
        replaced,
        () => {
          watchedBoxes.delete(keyed);
          withdrawUndoOffer(offer);
        },
      );
      watchedBoxes.set(keyed, stopWatching);
    }
    return writtenIn;
  };

  /**
   * Takes a guide's request out of a box it waits in, by its draft, once
   * the guide has written another box: the words go, and what else the
   * draft has stays.
   */
  const takeOut = (draftId: string) => {
    const draft = store.get(draftsAtom).find((each) => each.id === draftId);
    if (!draft) {
      return;
    }
    const boxes = store.get(newChatBoxesAtom);
    const tabId = Object.keys(boxes).find(
      (each) => boxes[each]?.draftId === draftId,
    );
    const box: PromptDraftKey | undefined =
      draft.chatId !== undefined &&
      replyInBox(store.get(draftsAtom), store.get(chatBoxesAtom), draft.chatId)
        ?.id === draftId
        ? { chatId: draft.chatId, scope: "chat" }
        : tabId === undefined
          ? undefined
          : { scope: "newChat", tabId };
    const editor = box && store.get(promptDraftRefAtom(box));
    if (box && editor) {
      editor.replace("");
      flushWords(draftKeyString(box));
      return;
    }
    store.set(updateDraftAtom, {
      id: draftId,
      update: (each) => ({ ...each, words: "" }),
    });
  };

  /**
   * The window's tab a guide's page is up in: its own, or for a page a screen
   * draws (an HTML file in Files), the screen's.
   */
  const tabOfGuide = (pageTab: string) => {
    const page = windowTabs.allTabs.find((tab) => tab.id === pageTab);
    return (page && ownerOfDrawnPage(page)) ?? pageTab;
  };

  return {
    guideOpen: (pageTab: string, url: string) => {
      const tabId = tabOfGuide(pageTab);
      const from = { kind: "besideTab", tab: tabId } as const;
      const address = URL.parse(url);
      const hostPath = hostPathOfFileUrl(address?.href);
      if (address && hostPath !== undefined) {
        openScreen(
          fileHref(hostPath, { place: address.search + address.hash }),
          { from },
        );
      } else if (address) {
        openPage(address.href, { from });
      }
    },
    guideTakeOut: (drafts: string[]) => {
      for (const draft of drafts) {
        takeOut(draft);
      }
    },
    guideStart: ({
      chat,
      draft,
      isAgain,
      requestId,
      tabId: pageTab,
      waitingElsewhere,
      words,
    }: {
      chat?: ChatId;
      draft?: string;
      isAgain: boolean;
      requestId: string;
      tabId: string;
      waitingElsewhere: string[];
      words: string;
    }) => {
      const box = boxBeside(tabOfGuide(pageTab), {
        ...(chat ? { chat } : {}),
        ...(draft ? { draft } : {}),
      });
      void (box ? write(box, { isAgain, words }) : Promise.resolve(undefined))
        .catch((error: unknown) => {
          logger.warn("Guide request was not written", { error });
          return undefined;
        })
        .then((writtenIn) => {
          if (writtenIn !== undefined) {
            for (const elsewhere of waitingElsewhere) {
              if (elsewhere !== writtenIn) {
                takeOut(elsewhere);
              }
            }
          }
          return rpcClient.window.guideStarted.call({
            draft: writtenIn ?? null,
            requestId,
          });
        })
        .catch(() => {
          // Main gives up on the answer after a wait and tells the guide its
          // request was not written.
        });
    },
  };
}

/** The draft a new chat's address names. */
function draftNamedIn(href: string): string | undefined {
  const screen = matchScreen(href);
  return screen.kind === "inbox" ? screen.draft : undefined;
}

/** A box's editor once it is drawn, or nothing after `ms`. */
export function editorWithin(
  store: ReturnType<typeof useStore>,
  box: PromptDraftKey,
  ms: number,
): Promise<null | PromptEditorRef> {
  const drawn = promptDraftRefAtom(box);
  const editor = store.get(drawn);
  if (editor) {
    return Promise.resolve(editor);
  }
  return new Promise((resolve) => {
    const finish = (found: null | PromptEditorRef) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(found);
    };
    const unsubscribe = store.sub(drawn, () => {
      const found = store.get(drawn);
      if (found) {
        finish(found);
      }
    });
    const timer = setTimeout(finish, ms, null);
  });
}
