import {
  useChatGPTConnect,
  useClaudeConnect,
  useGrokConnect,
} from "@/client/hooks/use-connect";
import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { showConnectToast } from "@/client/lib/connect-toast";
import { useContext, useState } from "react";

import { WindowContext } from "./context";
import { useOptionalPlanSignIns } from "./plan-sign-in";
import { type SignInDestinationOrLink } from "./use-sign-in-landing";

/**
 * A plan's sign-in from a surface that isn't the AI's own page (Providers in
 * Settings, a stopped turn): the window's, which can open in its own browser
 * and says how it went in a toast; outside the app window, its own, which
 * only goes to the person's browser.
 */
export function usePlanConnect() {
  const appWindow = useContext(WindowContext);
  const signIns = useOptionalPlanSignIns();
  const flows = {
    chatgpt: useChatGPTConnect({ takesSignedIn: true }),
    claude: useClaudeConnect({ takesSignedIn: true }),
    grok: useGrokConnect({ takesSignedIn: true }),
  };
  const canSignInHere = signIns !== null && Boolean(appWindow?.browser);
  // Where each sign-in started outside the app window went, while it waits.
  const [startedIn, setStartedIn] = useState<
    Partial<Record<PlanProvider, SignInDestinationOrLink>>
  >({});

  const start = (
    provider: PlanProvider,
    {
      accountId,
      another,
      asksDefaultModel,
      where,
    }: {
      accountId?: string;
      another?: boolean;
      /** Asks for the default model once a new account connects; it does unless said. */
      asksDefaultModel?: boolean;
      where: SignInDestinationOrLink;
    },
  ) => {
    if (signIns !== null && appWindow !== null) {
      signIns[provider].start({
        accountId,
        ...(another === true && { another }),
        // One signed in to again leaves the default where it was.
        asksDefaultModel: asksDefaultModel ?? accountId === undefined,
        openPage: appWindow.openPage,
        where: where === "app" && !canSignInHere ? "external" : where,
      });
      return;
    }
    // Outside the app window a page can only open in the person's browser.
    const opensIn = where === "link" ? where : "external";
    setStartedIn((current) => ({ ...current, [provider]: opensIn }));
    const started = flows[provider].start({
      ...(accountId && { accountId }),
      ...(another === true && { another }),
      opensIn,
    });
    void started.then((result) => {
      if (result) {
        showConnectToast(
          { ...result, isNewAccount: accountId === undefined },
          provider,
          () => {
            start(provider, {
              ...(accountId && { accountId }),
              ...(another === true && { another }),
              where,
            });
          },
        );
      }
    });
  };
  return {
    canSignInHere,
    cancel: (provider: PlanProvider) => {
      (signIns ?? flows)[provider].cancel();
    },
    phase: (provider: PlanProvider) => (signIns ?? flows)[provider].phase,
    start,
    /** Where a sign-in under way was sent, or undefined while none is. */
    waitingIn: (provider: PlanProvider): SignInDestinationOrLink | undefined =>
      signIns
        ? signIns[provider].waitingIn
        : flows[provider].waiting
          ? (startedIn[provider] ?? "external")
          : undefined,
  };
}
