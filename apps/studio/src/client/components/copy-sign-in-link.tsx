import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useEffect, useState } from "react";

/** How long after the browser opens a return to the app counts as coming back. */
const BACK_AFTER_MS = 3000;
/** How long a sign-in waits with the app in front before the link shows anyway. */
const SHOW_ANYWAY_AFTER_MS = 20_000;

/** The waiting line once the link is copied. */
export const PASTE_SIGN_IN_LINK = "Paste the sign-in link into any browser";

type Provider = "chatgpt" | "grok" | "instrument" | "openrouter";

/**
 * "Copy the sign-in link" under a sign-in waiting in the browser, for someone
 * who signs in with another browser or profile. It stays hidden while the
 * browser is in front, so it never reads as the next step: it shows once the
 * app is in front again a few seconds after the browser opened, or once the
 * app has been in front for a while with the sign-in still open.
 */
export function useCopySignInLink(
  provider: Provider | undefined,
  waiting: boolean,
) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [wasWaiting, setWasWaiting] = useState(waiting);
  if (waiting !== wasWaiting) {
    setWasWaiting(waiting);
    if (!waiting) {
      setShown(false);
      setCopied(false);
    }
  }

  useEffect(() => {
    if (!waiting) {
      return;
    }
    const startedAt = Date.now();
    const onFocus = () => {
      if (Date.now() - startedAt >= BACK_AFTER_MS) {
        setShown(true);
      }
    };
    const timeout = setTimeout(() => {
      if (document.hasFocus()) {
        setShown(true);
      }
    }, SHOW_ANYWAY_AFTER_MS);
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("focus", onFocus);
    };
  }, [waiting]);

  const copy = async (to: Provider) => {
    const isCopied = await rpcClient.signInLink.copy
      .call({ provider: to })
      .catch(() => false);
    if (isCopied) {
      setCopied(true);
    } else {
      toast.error("Couldn’t copy the link");
    }
  };

  return {
    copied,
    link:
      provider !== undefined && waiting && shown ? (
        <button
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          onClick={() => {
            void copy(provider);
          }}
          type="button"
        >
          Copy the sign-in link
        </button>
      ) : null,
  };
}
