import { NEW_TAB_HREF } from "@/shared/window/window-tab";
import { chatsAskOf } from "@/client/components/window/chats-ask";
import { useGroupTab } from "@/client/components/window/group-tab";
import { useSidePanel } from "@/client/components/window/side-panel-state";
import { SCREENS } from "@/shared/instrument-screens";
import { matchScreen, newChatHref } from "@/shared/window/window-href";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

/**
 * The chat list's address, which no page draws: its chats are in the side
 * panel. A tab that comes to stand here, one restored from an earlier build
 * or a step back in its history, opens its group's side panel on the chats
 * the address names (a place's, or a search) and becomes a new tab. One an
 * earlier build left at a project's chats (`?project=<id>`) becomes that
 * project's page instead, and one at the scheduled chats (`?place=scheduled`)
 * the Scheduled chats page.
 */
export const Route = createFileRoute("/_app/chat-list")({
  component: ChatListRoute,
});

function ChatListRoute() {
  const groupTab = useGroupTab();
  const router = useRouter();
  const { openChats } = useSidePanel(groupTab?.group);
  const leave = useEffectEvent(() => {
    const { href } = router.history.location;
    if (matchScreen(href).kind === "scheduled") {
      router.history.replace(SCREENS.scheduled.href);
      return;
    }
    const project = new URL(href, "http://tabs").searchParams.get("project");
    if (project && groupTab) {
      router.history.replace(newChatHref(undefined, { project }));
      return;
    }
    openChats(chatsAskOf(href) ?? {});
    router.history.replace(NEW_TAB_HREF);
  });
  useEffect(() => {
    leave();
  }, []);
  return null;
}
