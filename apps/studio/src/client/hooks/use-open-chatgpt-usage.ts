import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";

/** ChatGPT's own page for a plan's usage, where more can be bought. */
const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage";

/**
 * Opens ChatGPT's usage page: in a split beside the tab asking, in the app's
 * browser, when the ChatGPT app is connected on this computer, which says
 * that browser is signed in to chatgpt.com; in the default browser
 * otherwise, where the person is more likely signed in.
 */
export function useOpenChatGPTUsage() {
  const appWindow = useContext(WindowContext);
  const tab = useGroupTab()?.id;
  const openLink = useOpenExternalLink();
  const { data } = useQuery(
    rpcClient.apps.live.list.experimental_liveOptions(),
  );
  const isSignedInHere =
    data?.apps.find((app) => app.slug === "chatgpt")?.status === "connected";
  return () => {
    if (isSignedInHere && appWindow) {
      appWindow.openPage(CHATGPT_USAGE_URL, {
        gesture: "split",
        ...(tab ? { from: { kind: "tab", tab } } : {}),
      });
      return;
    }
    openLink(CHATGPT_USAGE_URL, { addReferral: false });
  };
}
