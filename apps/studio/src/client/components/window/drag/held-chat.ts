import { instrumentLinkOf } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";

import { type WindowTab } from "@/shared/window/window-tab";

import { chatOfTab } from "@/shared/window/tab-model";
import { chatOfHref } from "@/shared/window/window-href";
import { type Held } from "./types";

/**
 * The chat something held is, if it is one: a chat's tab, or a link to a
 * chat (a side panel row, a chat chip or link in a reply, a chat's title).
 * A link the system's drag holds from another window says its address only
 * as it is let go, so it is no chat until then.
 */
export function chatOfHeld(
  held: Held,
  tabs: readonly WindowTab[],
): ChatId | undefined {
  if (held.kind === "tab") {
    const tab = tabs.find((each) => each.id === held.id);
    return tab ? chatOfTab(tab) : undefined;
  }
  if (held.kind !== "link" || held.place) {
    return undefined;
  }
  const link = instrumentLinkOf(held.url);
  return link?.kind === "chat" ? chatOfHref(link.href) : undefined;
}
