import { typedWordsAtom } from "@/client/atoms/prompt-value";
import {
  PromptInput,
  type PromptInputRef,
} from "@/client/components/prompt-input";
import { useDraftStaging } from "@/client/components/draft-staging";
import { createDraftAtom } from "@/client/drafts/store";
import { appMentionToken, splitAppMentions } from "@/client/lib/app-mention";
import { type Draft } from "@/shared/drafts";
import { useQuery } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { type RefObject, useEffect } from "react";
import { ulid } from "ulid";

import { chatListOptions } from "./chat-list-query";
import { byLastUserMessage, type Chat } from "./chats";
import { RecentChatRow } from "./chats-mark";
import { useShowChatGroup } from "./chat-group";
import { useDeleteChat } from "./delete-chat";
import { pressShortcut } from "./drag/press-bookmark";
import { PageSection } from "./page-section";
import { useShell } from "./shell-context";
import { chatHref } from "@/shared/window/window-href";

/** How many of the chats that named the app its page lists, newest first. */
const RECENT_CHATS_SHOWN = 5;

/**
 * The box on an app's page: a new chat's composer with the app already named
 * at its head, as if picked from the @ menu. What it sends starts a chat in
 * this tab, the page turning into the chat the way a new tab's box does
 * (`startChat`), filed under no project, since the box names none, with back
 * going to the page. For a service with several accounts the chip names the
 * service alone, and the chat works out which the request is about.
 */
export function AppAskBox({
  inputRef,
  name,
  slug,
  tabId,
}: {
  inputRef: RefObject<PromptInputRef | null>;
  name: string;
  slug: string;
  tabId: string;
}) {
  const shell = useShell();
  const createDraft = useSetAtom(createDraftAtom);
  const staging = useDraftStaging({ input: inputRef });
  const setWords = useSetAtom(typedWordsAtom);
  // Words are kept per app, so a tab moving between apps never carries one
  // app's words or chip into another's box.
  const key = { id: `app:${tabId}:${slug}`, scope: "transient" as const };
  const token = appMentionToken({ name, slug });
  // The app's chip goes in once, ahead of anything typed: words kept from
  // the last time this tab showed the page already have it, or had it taken
  // out.
  useEffect(() => {
    const input = inputRef.current;
    if (input && input.snapshot().prompt === "") {
      input.insertText(token);
    }
  }, [inputRef, token]);
  return (
    <PromptInput
      draftKey={key}
      isLoading={shell.waitingTabIds.has(tabId)}
      onItemsChange={staging.keepItems}
      modelChoice={shell.defaultModelChoice}
      modelURI={shell.defaultModelURI}
      onModelChange={shell.setDefaultModelURI}
      onModelChoiceChange={shell.setDefaultModelChoice}
      onSubmit={(sending) => {
        // The app's chip alone asks nothing.
        if (
          splitAppMentions(sending.prompt)
            .map((segment) => (segment.type === "text" ? segment.text : ""))
            .join("")
            .trim() === "" &&
          sending.files === undefined &&
          sending.folders === undefined
        ) {
          return;
        }
        const now = Date.now();
        const draft: Draft = {
          createdAt: now,
          id: ulid(),
          updatedAt: now,
          words: sending.prompt,
        };
        createDraft(draft);
        shell.startChat(
          draft.id,
          { ...sending, files: staging.filesOf(sending.files) },
          tabId,
          { fromPage: true },
        );
        // The page comes back to this tab with an empty box.
        setWords({ key, words: "" });
      }}
      placeholder={`Ask ${name}`}
      prefilled={[token]}
      ref={inputRef}
    />
  );
}

/**
 * The chats that called the app or named it in what the person sent, newest
 * first, in the chat list's one-line row. A pick brings up the chat's tab
 * group, or opens the chat in this tab when no group has it.
 */
export function AppRecentChats({
  chats,
  onOpen,
}: {
  chats: Chat[];
  onOpen: (href: string) => void;
}) {
  const showChatGroup = useShowChatGroup();
  const deleteChat = useDeleteChat();
  if (chats.length === 0) {
    return null;
  }
  return (
    <PageSection title="Recent chats">
      <div className="flex flex-col">
        {chats.map((chat) => (
          <RecentChatRow
            chat={chat}
            key={chat.id}
            onDelete={() => {
              deleteChat(chat);
            }}
            onOpen={() => {
              if (!showChatGroup(chat.id)) {
                onOpen(chatHref(chat.id));
              }
            }}
            onPress={(event) => {
              pressShortcut(event, {
                href: chatHref(chat.id),
                title: chat.title,
              });
            }}
          />
        ))}
      </div>
    </PageSection>
  );
}

/** The chats that called any of the apps or named one, newest first, as many as their page lists. */
export function useAppRecentChats(slugs: readonly string[]): Chat[] {
  const { data } = useQuery(chatListOptions());
  return byLastUserMessage(
    (data ?? []).filter(
      (chat) =>
        !chat.archived && chat.holds.apps.some((slug) => slugs.includes(slug)),
    ),
  ).slice(0, RECENT_CHATS_SHOWN);
}
