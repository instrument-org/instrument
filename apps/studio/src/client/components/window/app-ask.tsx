import { sidebarProjectAtom } from "@/client/atoms/tab-groups";
import { typedWordsAtom } from "@/client/atoms/prompt-value";
import {
  PromptInput,
  type PromptInputRef,
} from "@/client/components/prompt-input";
import { AppChipContext } from "@/client/components/app-mention";
import { createDraftAtom } from "@/client/drafts/store";
import {
  accountMention,
  accountPickOf,
  type ServiceAccount,
} from "@/client/lib/account-mention";
import {
  type AppMention,
  appMentionToken,
  splitAppMentions,
} from "@/client/lib/app-mention";
import { type Draft } from "@/shared/drafts";
import { useQuery } from "@tanstack/react-query";
import { useSetAtom, useStore } from "jotai";
import { type RefObject, useEffect } from "react";
import { ulid } from "ulid";

import { AccountChip } from "./app-account-chip";
import { chatListOptions } from "./chat-list-query";
import { byLastUserMessage, type Chat } from "./chats";
import { RecentChatRow } from "./chats-mark";
import { useShowChatGroup } from "./chat-group";
import { useDeleteChat } from "./delete-chat";
import { pressShortcut } from "./drag/press-bookmark";
import { PageSection } from "./page-section";
import { useShell } from "./shell-context";
import { chatHref } from "./window-href";

/** How many of the chats that named the app its page lists, newest first. */
const RECENT_CHATS_SHOWN = 5;

/**
 * The box on an app's page: a new chat's composer with the app already named
 * at its head, as if picked from the @ menu. What it sends starts a chat in
 * this tab, the page turning into the chat the way a new tab's box does
 * (`startChat`), filed as a new chat in this group would be, with back going
 * to the page. A service with several accounts wears a chip naming which
 * the chat may use, every one until one is picked from its menu.
 */
export function AppAskBox({
  accounts = [],
  inputRef,
  name,
  projectId,
  slug,
  tabId,
}: {
  /** The service's accounts, for one with several. */
  accounts?: readonly ServiceAccount[];
  inputRef: RefObject<PromptInputRef | null>;
  name: string;
  /** The project the tab's group is in, which the chat is filed under. */
  projectId: string | undefined;
  slug: string;
  tabId: string;
}) {
  const shell = useShell();
  const store = useStore();
  const createDraft = useSetAtom(createDraftAtom);
  const setWords = useSetAtom(typedWordsAtom);
  // Words are kept per app, so a tab moving between apps never carries one
  // app's words or chip into another's box.
  const key = { id: `app:${tabId}:${slug}`, scope: "transient" as const };
  const several = accounts.length > 1;
  const token = appMentionToken(
    several
      ? accountMention({ accounts, name, pick: { kind: "all" } })
      : { name, slug },
  );
  // The app's chip goes in once, ahead of anything typed: words kept from
  // the last time this tab showed the page already have it, or had it taken
  // out.
  useEffect(() => {
    const input = inputRef.current;
    if (input && input.snapshot().prompt === "") {
      input.insertText(`${token} `);
    }
  }, [inputRef, token]);
  const chip = (mention: AppMention) => {
    const pick = several
      ? accountPickOf(mention, { accounts, name })
      : undefined;
    if (pick === undefined) {
      return undefined;
    }
    return (
      <AccountChip
        accounts={accounts}
        name={name}
        onClosed={() => {
          inputRef.current?.focusEnd();
        }}
        onPick={(picked) => {
          const box = inputRef.current;
          if (!box) {
            return;
          }
          const { items, prompt } = box.snapshot();
          box.swapIn({
            items,
            prompt: prompt.replace(
              appMentionToken(mention),
              appMentionToken(accountMention({ accounts, name, pick: picked })),
            ),
          });
        }}
        pick={pick}
      />
    );
  };
  return (
    <AppChipContext value={chip}>
      <PromptInput
        draftKey={key}
        isLoading={false}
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
          const filed = projectId ?? store.get(sidebarProjectAtom);
          const now = Date.now();
          const draft: Draft = {
            createdAt: now,
            id: ulid(),
            ...(shell.projects.some((project) => project.id === filed)
              ? { projectId: filed }
              : {}),
            updatedAt: now,
            words: sending.prompt,
          };
          createDraft(draft);
          shell.startChat(draft.id, sending, tabId, { fromPage: true });
          // The page comes back to this tab with an empty box.
          setWords({ key, words: "" });
        }}
        placeholder={`Ask ${name}`}
        ref={inputRef}
      />
    </AppChipContext>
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
