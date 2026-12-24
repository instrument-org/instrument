import { aboutPage } from "@/client/components/toast-leads";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { rpcClient } from "@/client/rpc/client";

import { hostOf } from "./bookmark-edits";

const setFrequentHidden = (url: string, isHidden: boolean) =>
  rpcClient.history.setFrequentHidden.call({ isHidden, url });

/**
 * Takes the site of `url` off Frequently visited, with Undo in the toast that
 * says so. Its pages stay in history and in Recent pages.
 */
export function hideFrequentSite(url: string) {
  const about = aboutPage({ title: hostOf(url), url });
  setFrequentHidden(url, true)
    .then(() => {
      toast("Removed from Frequently visited", {
        ...about,
        action: {
          label: UNDO_LABEL,
          onClick: () => {
            void setFrequentHidden(url, false).catch((error: unknown) => {
              toast.error("Couldn’t put the site back", {
                cause: error,
                line: about.line,
              });
            });
          },
        },
      });
    })
    .catch((error: unknown) => {
      toast.error("Couldn’t remove the site", {
        cause: error,
        line: about.line,
      });
    });
}
