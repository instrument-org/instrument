import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { CLAUDE_USAGE_URL } from "@/client/lib/plan-account-stop";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";

/** Each plan's own page for its usage, where more can be bought, by the slug of the app that signs in to its site. */
const USAGE_PAGES = {
  chatgpt: "https://chatgpt.com/settings/usage",
  claude: CLAUDE_USAGE_URL,
} as const;

/**
 * Opens a plan's usage page: in a split beside the tab asking, in the app's
 * browser, when the plan's app (ChatGPT, Claude) is connected on this
 * computer, which says that browser is signed in to its site; in the default
 * browser otherwise, where the person is more likely signed in.
 */
export function useOpenUsagePage(plan: keyof typeof USAGE_PAGES) {
  const appWindow = useContext(WindowContext);
  const tab = useGroupTab()?.id;
  const openLink = useOpenExternalLink();
  const { data } = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const isSignedInHere =
    data?.apps.find((app) => app.slug === plan)?.status === "connected";
  const url = USAGE_PAGES[plan];
  return () => {
    if (isSignedInHere && appWindow) {
      appWindow.openPage(url, {
        gesture: "split",
        ...(tab ? { from: { kind: "tab", tab } } : {}),
      });
      return;
    }
    openLink(url, { addReferral: false });
  };
}
