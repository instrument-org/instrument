import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

/**
 * What the person has typed so far in each box a page waits on, by the box's
 * id: a page's own prompt, and a site's username and password. A tab's panel
 * goes whenever another tab comes up on its side, so what is typed is kept
 * here for the box to have as the tab comes back. A password is in here, so
 * none of it is ever written to disk or logged, and it goes with its box
 * (`ForgetTypedAnswers`).
 */
export const typedInPrompts = new Map<string, string>();
export const typedInSignIns = new Map<
  string,
  { password: string; username: string }
>();

/**
 * Drops what was typed in each box once no page waits on it: answered,
 * canceled, its tab closed, or its page gone somewhere else. Mounted for as
 * long as the window is, whichever tab is up.
 */
export function ForgetTypedAnswers() {
  const { data: dialogs } = useQuery(
    rpcClient.browser.live.pageDialogs.experimental_liveOptions(),
  );
  const { data: signIns } = useQuery(
    rpcClient.browser.live.signIns.experimental_liveOptions(),
  );
  useEffect(() => {
    forgetGone(typedInPrompts, dialogs);
  }, [dialogs]);
  useEffect(() => {
    forgetGone(typedInSignIns, signIns);
  }, [signIns]);
  useEffect(
    () => () => {
      typedInPrompts.clear();
      typedInSignIns.clear();
    },
    [],
  );
  return null;
}

function forgetGone(
  typed: Map<string, unknown>,
  waiting: readonly { id: string }[] | undefined,
) {
  if (waiting === undefined) {
    return;
  }
  for (const id of typed.keys()) {
    if (!waiting.some((box) => box.id === id)) {
      typed.delete(id);
    }
  }
}
