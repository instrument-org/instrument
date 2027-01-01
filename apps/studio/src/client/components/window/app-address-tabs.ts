import { settingsHrefOf } from "@/client/components/settings/settings-href";
import { settingsTargetOf } from "@/client/components/settings/settings-index";
import { isScreenName, SCREENS } from "@/shared/instrument-screens";
import { instrumentLinkOf } from "@instrument-org/shared";

/**
 * The tab address an agent's `instrument://` address opens at: a chat, an
 * app, a task, a built-in page, a part of Settings or a single setting,
 * which is its part with the row to light. Undefined for one that names no
 * tab: a memory, a skill or a project opens outside the tabs.
 */
export function tabHrefOfAppAddress(address: string): string | undefined {
  const link = instrumentLinkOf(address);
  switch (link?.kind) {
    case "app":
    case "chat":
    case "task": {
      return link.href;
    }
    case "screen": {
      // The chat list is the side panel's, which no tab shows.
      if (!isScreenName(link.name) || link.name === "chats") {
        return undefined;
      }
      const screen = SCREENS[link.name];
      return "href" in screen ? screen.href : undefined;
    }
    case "settings": {
      // A name Settings has no row or part for is words to search for, which
      // is no tab to open.
      return settingsTargetOf(link.name).kind === "search"
        ? undefined
        : settingsHrefOf({ setting: link.name });
    }
    case undefined:
    case "group":
    case "memory":
    case "project":
    case "skill":
    case "tab": {
      return undefined;
    }
  }
}

/** Why an `instrument://` address opened no tab. */
export function noTabAt(address: string): string {
  const link = instrumentLinkOf(address);
  if (link?.kind === "screen" && link.name === "chats") {
    return `${address} is the chat list, which shows in the side panel and in no tab; \`instrument chats list\` reads it.`;
  }
  return `${address} names no tab: a chat, an app, a task, a built-in page, a part of Settings or a setting opens as one, by the address \`instrument window list\` prints.`;
}
