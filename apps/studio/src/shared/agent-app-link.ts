import { instrumentLinkOf } from "@instrument-org/shared";
import { ChatIdSchema } from "@instrument-org/workspace/client";

import { isScreenName } from "./instrument-screens";

/**
 * Whether an agent's press on a link to the app's own `instrument://` address
 * opens it: only what can wait in a tab behind the one the person has up. A
 * project, a skill, a memory, the chat list, a tab, a tab group and a task
 * each open over the window or bring a tab up, and a verb (`new`, `update`)
 * does something, so those wait for the person's own click.
 */
export function opensBehindForAgent(url: string): boolean {
  const link = instrumentLinkOf(url);
  switch (link?.kind) {
    case "app":
    case "settings": {
      return true;
    }
    case "chat": {
      return ChatIdSchema.safeParse(link.name).success;
    }
    case "screen": {
      return isScreenName(link.name) && link.name !== "chats";
    }
    case undefined:
    case "group":
    case "memory":
    case "project":
    case "skill":
    case "tab":
    case "task": {
      return false;
    }
  }
}
