import { resetStudioModals } from "@/client/atoms/studio-modal";
import { atom, getDefaultStore } from "jotai";

import { type ChatPlace } from "./chats";
import { matchScreen } from "@/shared/window/window-href";

/**
 * Which chats a side panel opens on: a place's, words to search for, or
 * every scheduled chat in its sections.
 */
export interface ChatsAsk {
  /** Put the caret in the panel's search. */
  focus?: boolean;
  place?: ChatPlace;
  /** Every scheduled chat, listed whole in the panel's Scheduled section. */
  scheduled?: boolean;
  search?: string;
}

/**
 * The chats asked for from anywhere in the window, a chord, a link or a
 * call outside React included, which the window shows in the side panel of
 * the group up (`useChatsAsks`) and clears.
 */
export const chatsAskAtom = atom<ChatsAsk | null>(null);

/**
 * Shows chats in the side panel of the group up, closing whatever dialog
 * is up: every chat, or the ones `ask` narrows to.
 */
export function showChatsInPanel(ask: ChatsAsk = {}) {
  resetStudioModals();
  getDefaultStore().set(chatsAskAtom, { ...ask });
}

/**
 * The chats an address of the chat list names (`/chat-list`, with a `place`
 * or words `q` to search for, or `place=scheduled` for every scheduled chat),
 * which the side panel shows; nothing for any other address.
 */
export function chatsAskOf(href: string): ChatsAsk | undefined {
  const screen = matchScreen(href);
  if (screen.kind !== "chats") {
    return undefined;
  }
  const query = new URL(href, "http://x").searchParams;
  const place = query.get("place");
  const search = query.get("q");
  if (place === "scheduled") {
    return { scheduled: true };
  }
  return {
    ...(place === "archived" || place === "drafts" ? { place } : {}),
    ...(search ? { search } : {}),
  };
}
