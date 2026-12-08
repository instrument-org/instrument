import { type SignInDestinationOrLink } from "@/client/components/window/use-sign-in-landing";
import { rpcClient } from "@/client/rpc/client";
import { type ConnectOutcome } from "@/shared/connect-outcome";
import { type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";

import {
  type ConnectFlow,
  type ConnectResult,
  useConnectFlow,
} from "./use-connect-flow";

/**
 * One connect flow per way in, each starting its own sign-in, then checking
 * the plan and choosing the default model in main (`accountCheck.connect`),
 * and answering with a `ConnectOutcome`. Setup, the Add a provider sheet,
 * Settings and the notes above the reply box all connect through these and
 * differ only in how they draw the answer (`lib/connect-copy.ts`).
 */

/** Where a plan's sign-in page opens; the person's own browser unless said. */
interface SignInPlace {
  opensIn?: SignInDestinationOrLink;
}

const failed = (error: unknown): ConnectResult => ({
  outcome: {
    kind: "failed",
    message: error instanceof Error ? error.message : String(error),
  },
});

/**
 * While the website has the account (`on-web`), waits for it to come back:
 * with a plan or a trial, or sent back for a subscription the person
 * already pays for. A wait that ran out with no plan reads as canceled, so
 * the way in shows its choices again rather than going on without a plan.
 */
async function finishOnWeb(signal: AbortSignal): Promise<ConnectResult> {
  const back = await rpcClient.auth.finishOnWeb
    .call(undefined, { signal })
    .catch(failed);
  if (typeof back !== "string") {
    return back;
  }
  return {
    outcome:
      back === "gave-up"
        ? { kind: "canceled" }
        : back === "use-subscription"
          ? { kind: "ready", next: "subscriptions" }
          : { kind: "ready" },
  };
}

/**
 * Signing in to Instrument with Google. Its plan comes from billing. With
 * `plans`, an account already signed in goes to the website's plans instead,
 * and the flow waits there as it does after a sign-in the website took over.
 */
export function useInstrumentConnect(): ConnectFlow<{
  plans?: boolean;
} | void> {
  return useConnectFlow<{ plans?: boolean } | void>({
    onCancel: () => {
      void rpcClient.auth.cancelSignIn.call();
    },
    run: async (input, { onPhase, signal }) => {
      if (input?.plans) {
        const opened = await rpcClient.billing.openWebsite
          .call({ page: "plans", wait: true })
          .then(() => undefined, failed);
        if (opened) {
          return opened;
        }
        onPhase("on-web");
        return finishOnWeb(signal);
      }
      const outcome = await rpcClient.auth.signInSocial.call().catch(failed);
      if (typeof outcome !== "string") {
        return outcome;
      }
      if (outcome === "on-web") {
        onPhase("on-web");
        return finishOnWeb(signal);
      }
      if (outcome === "signed-in") {
        const invite = await rpcClient.auth.takeInvite.call().catch(() => {
          // The sign-in worked; without the invite, setup only skips its
          // welcome, so nothing is worth telling the person.
          return null;
        });
        return { outcome: { kind: "ready", ...(invite && { invite }) } };
      }
      return { outcome: { kind: outcome } satisfies ConnectOutcome };
    },
  });
}

/**
 * Signing in with ChatGPT. `accountId` signs in to that account again; left
 * out, the next attempt after plan access was left unchecked asks the same
 * account again, with the consent screen.
 */
export function useChatGPTConnect(): ConnectFlow<
  (SignInPlace & { accountId?: string }) | void
> {
  const declinedAccount = useRef<string>(undefined);
  return useConnectFlow<(SignInPlace & { accountId?: string }) | void>({
    onCancel: (phase) => {
      void (phase === "checking"
        ? rpcClient.accountCheck.cancel.call({ provider: "chatgpt" })
        : rpcClient.chatgptAccount.cancelSignIn.call());
    },
    run: async (input, { onPhase, signal }) => {
      const accountId = input?.accountId ?? declinedAccount.current;
      const result = await rpcClient.chatgptAccount.signIn
        .call({ accountId, opensIn: input?.opensIn }, { signal })
        .catch((error: unknown) => ({
          error: error instanceof Error ? error.message : String(error),
          outcome: "failed" as const,
        }));
      declinedAccount.current = undefined;
      switch (result.outcome) {
        case "failed": {
          return { outcome: { kind: "failed", message: result.error } };
        }
        case "canceled":
        case "declined": {
          return { outcome: { kind: result.outcome } };
        }
        case "plan-off": {
          // Plan access left unchecked on OpenAI's page.
          declinedAccount.current = result.account?.id;
          return { outcome: { kind: "declined" } };
        }
        case "signed-in": {
          onPhase("checking");
          return rpcClient.accountCheck.connect.call(
            { accountId: result.account?.id, provider: "chatgpt" },
            { signal },
          );
        }
      }
    },
  });
}

/**
 * Connecting a Claude account: Instrument's copy of Claude Code installs when
 * it needs to, the sign-in finishes on Anthropic's page (or with a code pasted
 * from another device), and an account signed in already connects at once.
 * `accountId` signs in to that account again and `another` adds one.
 * `status` is Claude Code's, for the install's progress and the sign-in link.
 */
export function useClaudeConnect() {
  const { data: status } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const flow = useConnectFlow<
    (SignInPlace & { accountId?: string; another?: boolean }) | void
  >({
    onCancel: (phase) => {
      void (phase === "checking"
        ? rpcClient.accountCheck.cancel.call({ provider: "claude" })
        : rpcClient.claudeAccount.cancelSignIn.call({}));
    },
    run: async (input, { onPhase, signal }) => {
      const signedIn = await rpcClient.claudeAccount.signIn
        .call(
          {
            accountId: input?.accountId,
            another: input?.another,
            opensIn: input?.opensIn,
          },
          { signal },
        )
        .catch((error: unknown) => ({
          account: undefined,
          error: error instanceof Error ? error.message : String(error),
        }));
      if (signedIn.error !== undefined) {
        return { outcome: { kind: "failed", message: signedIn.error } };
      }
      if (signedIn.account?.kind === "not-a-plan") {
        // Signed in to an API key or a cloud provider rather than a plan.
        return { outcome: { kind: "no-plan" } };
      }
      if (signedIn.account?.kind !== "signed-in") {
        return {
          outcome: {
            kind: "failed",
            message: "The Claude sign-in ended without finishing",
          },
        };
      }
      onPhase("checking");
      return rpcClient.accountCheck.connect.call(
        { accountId: signedIn.account.id, provider: "claude" },
        { signal },
      );
    },
  });
  return { ...flow, status };
}

/**
 * Signing in with Grok through xAI's device code: `userCode` is the code the
 * browser page asks for, while it waits. xAI names the plan at sign-in, so an
 * account without an eligible paid plan answers at once. `forApp` is the app
 * whose card row asked for the plan, which a sign-in turned down on xAI's
 * page turns down too, and `chatId` the chat whose card it is on.
 */
export function useGrokConnect() {
  const flow = useConnectFlow<
    (SignInPlace & { chatId?: ChatId; forApp?: string }) | void
  >({
    onCancel: (phase) => {
      void (phase === "checking"
        ? rpcClient.accountCheck.cancel.call({ provider: "grok" })
        : rpcClient.grokAccount.cancelSignIn.call());
    },
    run: async (input, { onPhase, signal }) => {
      const result = await rpcClient.grokAccount.signIn
        .call(
          {
            chatId: input?.chatId,
            forApp: input?.forApp,
            opensIn: input?.opensIn,
          },
          { signal },
        )
        .catch((error: unknown) => ({
          error: error instanceof Error ? error.message : String(error),
          outcome: "failed" as const,
        }));
      if (result.outcome === "failed") {
        return { outcome: { kind: "failed", message: result.error } };
      }
      if (result.outcome !== "signed-in") {
        return { outcome: { kind: result.outcome } };
      }
      const { account } = result;
      if (!account) {
        return failed(new Error("Grok signed in without an account"));
      }
      if (account.state === "no-subscription") {
        return { outcome: { kind: "no-plan" } };
      }
      onPhase("checking");
      return rpcClient.accountCheck.connect.call(
        { accountId: account.id, provider: "grok" },
        { signal },
      );
    },
  });
  const { data: status } = useQuery({
    ...rpcClient.grokAccount.live.status.experimental_liveOptions(),
    enabled: flow.phase === "signing-in",
  });
  return {
    ...flow,
    userCode:
      flow.phase === "signing-in" ? status?.pending?.userCode : undefined,
  };
}
