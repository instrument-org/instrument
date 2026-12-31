import { INBOX_HREF } from "@/shared/window/app-tab-ops";
import { GroupView } from "@/client/components/window/group-view";
import { useGroupTab } from "@/client/components/window/group-tab";
import { chatHref, matchScreen } from "@/shared/window/window-href";
import { rpcClient } from "@/client/rpc/client";
import { StoreId } from "@instrument-org/workspace/client";
import {
  createFileRoute,
  Outlet,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

export const Route = createFileRoute("/_app")({
  component: TabContent,
});

/**
 * One of the window's tabs, as its address has it: a tab group. The window
 * around the tabs is drawn once, by the window, whatever tab is up. A tab of
 * a group is the screen alone, under the row its group's view draws.
 */
function TabContent() {
  const href = useRouterState({
    select: (routerState) => routerState.location.href,
  });
  const groupTab = useGroupTab();
  if (groupTab) {
    return <Outlet />;
  }
  const screen = matchScreen(href);
  switch (screen.kind) {
    case "group": {
      return <GroupView group={screen.group} />;
    }
    // A chat or a draft asked for by its address: the window moves to the
    // group with its tab (`useTabGroupUpkeep`).
    case "chat":
    case "chatLink":
    case "inbox": {
      return <GroupView group={undefined} />;
    }
    case "chatOfSession": {
      return <ChatOfSession sessionId={screen.session} />;
    }
    // Anything else the window was sent to (a screen, a link address, an
    // address no screen answers) goes to a group's tab or where it lives
    // (`useTabGroupUpkeep`), so the window's own tab draws none of it.
    case "activity":
    case "app":
    case "apps":
    case "bookmarks":
    case "browser":
    case "chats":
    case "computer":
    case "context":
    case "debug":
    case "extensions":
    case "help":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "settings":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return null;
    }
  }
}

/**
 * A chat named by its session, the way addresses were written before a
 * chat had an id of its own: the tab moves to the chat's own address once
 * the workspace says which chat that session is, or to the inbox when it is
 * none's.
 */
function ChatOfSession({ sessionId }: { sessionId: StoreId.Session }) {
  const router = useRouter();
  const chat = useQuery(
    rpcClient.workspace.chats.ofSession.queryOptions({
      input: { sessionId },
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const answer = chat.data;
  useEffect(() => {
    if (answer) {
      router.history.replace(answer.id ? chatHref(answer.id) : INBOX_HREF);
    }
  }, [answer, router]);
  return <GroupView group={undefined} />;
}
