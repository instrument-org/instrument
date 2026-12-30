import { instrumentLinkOf } from "@instrument-org/shared";
import { type LayoutTab, type Refused } from "@instrument-org/workspace/client";

/**
 * Where what an agent opens may go. An agent never makes a tab group: its
 * pages go only into the group of its chat's tab, beside that tab
 * (`besidePlacementOf`), and with no such tab nothing opens.
 */

/** Why an agent's open did nothing, for a chat with no tab in any open group. */
export const NO_CHAT_TAB =
  "the user closed this chat’s tab, so nothing opened. Your pages open only in your chat’s tab group, and it has one again once the user opens the chat.";

/** Why an ask from outside any chat opened nothing. */
export const NO_CHAT = "only a chat’s agent opens tabs, so nothing opened.";

/**
 * The tab an agent's open goes beside: its chat's working tab
 * (`workingTabOf`), or why nothing opens, never a new group.
 */
export function agentChatTabOf<C extends string>(
  chat: C | undefined,
  workingTab: (chat: C) => { group: string; id: string } | undefined,
): Refused | { after: string; group: string } {
  if (chat === undefined) {
    return { refused: NO_CHAT };
  }
  const tab = workingTab(chat);
  return tab === undefined
    ? { refused: NO_CHAT_TAB }
    : { after: tab.id, group: tab.group };
}

/**
 * Where a tab a page asked for opens (a `target=_blank` link, a sign-in
 * popup, the page's menu): right after the page, in its group, or nowhere
 * for an agent's popup from a page with no tab, which has no group to go
 * in. `free` is the person's own open from a page outside any group, which
 * opens as anything else they open would.
 */
export function pageOpenPlaceOf(
  asking: { group?: string; id: string } | undefined,
  { isAgent }: { isAgent: boolean },
):
  | { after: string; group: string; kind: "after" }
  | { kind: "free" }
  | { kind: "none" } {
  if (asking?.group !== undefined) {
    return { after: asking.id, group: asking.group, kind: "after" };
  }
  return isAgent ? { kind: "none" } : { kind: "free" };
}

/**
 * Why `instrument window read` reads nothing from a tab that is no page, and
 * what reads what it shows: an app's own commands for Instrument's page about
 * an app, a path for a file or a folder.
 */
export function notAPageToRead(tab: LayoutTab): string {
  switch (tab.kind) {
    case "builtIn": {
      const link = instrumentLinkOf(tab.address);
      return link?.kind === "app"
        ? `tab ${tab.id} is Instrument’s page about the app ${link.name}, not the app itself, and has no text to read. Reach the app with \`instrument app tools ${link.name}\` and \`instrument app call ${link.name} <tool> '<json>'\`; \`instrument app guide ${link.name}\` is its guide.`
        : `tab ${tab.id} is Instrument’s own ${tab.title} page, which has no text to read; \`instrument window look\` shows it.`;
    }
    case "chat": {
      return `tab ${tab.id} is a chat, which has no page to read.`;
    }
    case "file":
    case "folder": {
      return `tab ${tab.id} shows ${tab.address}; read it by that path.`;
    }
    case "newChat":
    case "website": {
      return `tab ${tab.id} is not a page.`;
    }
  }
}
