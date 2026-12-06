import { createDraftAtom } from "@/client/drafts/store";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import { logger } from "@/client/lib/logger";
import { createMessageOptions } from "@/client/lib/message-sends";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { ownerOfHostGroup } from "@/shared/kept-state";
import { type GuideStepStatus } from "@/shared/guides";
import { type Draft } from "@/shared/drafts";
import { type ChatId, type ChatStatus } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useStore } from "jotai";
import { useEffect, useRef } from "react";
import { ulid } from "ulid";

import { chatListOptions } from "./chat-list-query";
import { type WindowShell } from "./shell-context";
import { type useOpeners } from "./use-openers";
import { chatHref, newChatHref } from "./window-href";
import { type useWindowTabs } from "./window-tabs";

/** How long a new chat's tab has to be drawn before the guide hears its chat did not start. */
const TAB_DRAWN_MS = 5000;

/** Where a chat stands, as a guide's step reads it. */
function stepStatusOf(status: ChatStatus): GuideStepStatus {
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
 * main): starts a step's chat in a new tab beside the guide, or sends to the
 * chat a step continues and brings it up there; opens an address beside the
 * guide; and tells main where its chats stand, for each guide's steps.
 */
export function useGuideCommands({
  defaultModelChoice,
  defaultModelURI,
  openPage,
  openScreen,
  startChat,
  windowTabs,
}: {
  defaultModelChoice: WindowShell["defaultModelChoice"];
  defaultModelURI: WindowShell["defaultModelURI"];
  openPage: ReturnType<typeof useOpeners>["openPage"];
  openScreen: ReturnType<typeof useOpeners>["openScreen"];
  startChat: WindowShell["startChat"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  // Read when a command arrives, after the render that drew a new tab.
  const latest = useRef({ defaultModelChoice, defaultModelURI, startChat });
  latest.current = { defaultModelChoice, defaultModelURI, startChat };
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
      .catch(() => undefined);
  }, [chats]);

  /** Starts a chat with `words` in a new tab beside the guide's. */
  const startBeside = (tabId: string, words: string) =>
    new Promise<ChatId | undefined>((resolve) => {
      const { defaultModelURI: modelURI } = latest.current;
      if (!modelURI) {
        resolve(undefined);
        return;
      }
      const now = Date.now();
      const draft: Draft = {
        createdAt: now,
        id: ulid(),
        updatedAt: now,
        words,
      };
      store.set(createDraftAtom, draft);
      const opened = windowTabs.openScreenBeside(newChatHref(draft.id), {
        chatTab: tabId,
        gesture: "newTab",
      });
      if (!opened) {
        resolve(undefined);
        return;
      }
      // The chat starts in its tab once the tab is drawn.
      const until = Date.now() + TAB_DRAWN_MS;
      const start = () => {
        if (!getGroupTabRouter(opened.id)) {
          if (Date.now() > until) {
            logger.warn("A guide's chat tab was never drawn");
            resolve(undefined);
            return;
          }
          requestAnimationFrame(start);
          return;
        }
        latest.current.startChat(
          draft.id,
          {
            modelChoice: latest.current.defaultModelChoice,
            modelURI,
            prompt: words,
          },
          opened.id,
          { onChat: resolve },
        );
      };
      requestAnimationFrame(start);
    });

  /** Sends `words` to `chat` and brings it up beside the guide's tab. */
  const sendTo = async (tabId: string, chat: ChatId, words: string) => {
    const info = await rpcClient.workspace.chats.info.call({ id: chat });
    const modelURI = info.modelURI ?? latest.current.defaultModelURI;
    if (!modelURI) {
      return undefined;
    }
    openScreen(chatHref(chat), { from: { kind: "besideTab", tab: tabId } });
    await createMessageOptions().mutationFn({
      id: chat,
      modelURI,
      prompt: words,
    });
    return chat;
  };

  /**
   * The window's tab a guide's page is up in: its own, or for a page a screen
   * draws (an HTML file in Files), the screen's.
   */
  const tabOfGuide = (pageTab: string) =>
    ownerOfHostGroup(
      windowTabs.allTabs.find((tab) => tab.id === pageTab)?.group,
    ) ?? pageTab;

  return {
    guideOpen: (pageTab: string, url: string) => {
      const tabId = tabOfGuide(pageTab);
      const from = { kind: "besideTab", tab: tabId } as const;
      const address = URL.parse(url);
      if (address?.protocol === "file:") {
        openScreen(fileHref(decodeURIComponent(address.pathname)), { from });
      } else if (address) {
        openPage(address.href, { from });
      }
    },
    guideStart: ({
      chat,
      requestId,
      tabId: pageTab,
      words,
    }: {
      chat?: ChatId;
      requestId: string;
      tabId: string;
      words: string;
    }) => {
      const tabId = tabOfGuide(pageTab);
      void (chat ? sendTo(tabId, chat, words) : startBeside(tabId, words))
        .catch((error: unknown) => {
          logger.warn("A guide's chat did not start", { error });
          return undefined;
        })
        .then((started) =>
          rpcClient.window.guideStarted.call({
            chat: started ?? null,
            requestId,
          }),
        )
        .catch(() => undefined);
    },
  };
}
