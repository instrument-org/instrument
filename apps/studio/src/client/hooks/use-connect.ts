import { type SignInDestinationOrLink } from "@/client/components/window/use-sign-in-landing";
import { handToWindow } from "@/client/lib/connect-answers";
import { rpcClient } from "@/client/rpc/client";
import {
  type ConnectOutcome,
  type ConnectProvider,
} from "@instrument-org/shared";
import {
  type SignInPurpose,
  type WebsiteWaitPlace,
} from "@/shared/website-wait";
import { type ChatId, type StoreId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

import {
  type ConnectFlow,
  type ConnectResult,
  type ConnectRun,
  connectRun,
  useConnectFlow,
  WINDOW_STARTER,
} from "./use-connect-flow";

/**
 * One connect per provider, kept by the window (`connectRun`): each starts
 * its sign-in, then for a plan checks it and chooses the default model in
 * main (`accountCheck.connect`), and answers with a `ConnectOutcome`. Setup,
 * the Add a provider sheet, Settings, the app pages and the card for an
 * image all start and show these through the hooks below, and differ
 * only in how they draw the answer (`lib/connect-copy.ts`). A surface that
 * leaves mid-sign-in ends nothing: the answer goes to the window
 * (`lib/connect-answers.ts`).
 */

/** What every plan's sign-in takes from the surface that pressed. */
interface PlanInput {
  /** The surface asks for the default model next, so the window does in its place once it left. */
  asksDefaultModel?: boolean;
  /** Where the sign-in page opens; the person's own browser unless said. */
  opensIn?: SignInDestinationOrLink;
}

/** The surface's say over a ready answer; see `ConnectStarter`. */
interface FlowOptions {
  takesSignedIn?: boolean;
}

const failed = (error: unknown): ConnectResult => ({
  outcome: {
    kind: "failed",
    message: error instanceof Error ? error.message : String(error),
  },
});

/** Checks the plan of the account just signed in to, which the answer names. */
async function checkAccount(
  input: { accountId?: string; provider: "chatgpt" | "claude" | "grok" },
  signal: AbortSignal,
): Promise<ConnectResult> {
  const checked = await rpcClient.accountCheck.connect.call(input, { signal });
  return { ...checked, accountId: input.accountId };
}

/** Hands `provider`'s untaken answer to the window, with a way to try again. */
function toWindow<Input extends InstrumentInput | PlanInput | void>(
  provider: ConnectProvider,
  connect: () => ConnectRun<Input>,
) {
  return (result: ConnectResult, input: Input) => {
    handToWindow({
      asksDefaultModel:
        input !== undefined &&
        "asksDefaultModel" in input &&
        input.asksDefaultModel === true,
      isNewAccount:
        input === undefined ||
        !("accountId" in input) ||
        input.accountId === undefined,
      provider,
      result,
      retry: () => {
        void connect().start(input, WINDOW_STARTER);
      },
    });
  };
}

/**
 * While the website has the account (`on-web`), waits for it to come back:
 * with a plan or a trial. One closed, or back with no plan, reads as
 * canceled, so the way in shows its choices again rather than going on
 * without a plan.
 * Outside setup the app-wide dialog waits too (`WebsiteWaitModal`), and says
 * by itself that the plan landed.
 */
async function finishOnWeb(
  place: WebsiteWaitPlace,
  signal: AbortSignal,
): Promise<ConnectResult> {
  const back = await rpcClient.auth.finishOnWeb
    .call(undefined, { signal })
    .catch(failed);
  if (typeof back !== "string") {
    return back;
  }
  switch (back) {
    case "closed":
    case "no-plan": {
      return { outcome: { kind: "canceled", signedIn: true } };
    }
    case "landed": {
      return { isSaid: place === "dialog", outcome: { kind: "ready" } };
    }
  }
}

/** The session whose card for an image or a video was pressed. */
export interface MediaSession {
  chatId: ChatId;
  sessionId: StoreId.Session;
}

type InstrumentInput = {
  /** The session whose card for an image was pressed, which goes on with it once signed in. */
  forImage?: MediaSession;
  /** Setup waits on its own page; everywhere else the app-wide dialog does. */
  place?: WebsiteWaitPlace;
  plans?: boolean;
  /** What was pressed; Instrument's own AI unless said. */
  purpose?: SignInPurpose;
} | void;

/**
 * Signing in to Instrument with Google. Its plan comes from billing. With
 * `plans`, an account already signed in goes to the website's plans instead,
 * and the run waits there as it does after a sign-in the website took over.
 * A ready sign-in no surface takes goes to the window's account check; one
 * back from the plans alone has nothing more to say.
 */
const instrumentConnect: ConnectRun<InstrumentInput> = connectRun({
  onCancel: () => {
    rpcClient.auth.cancelSignIn.call().catch(() => {
      // Ended here either way: whatever main's sign-in answers later finds
      // no attempt to hand it to.
    });
  },
  onUntaken: (result, input) => {
    if (result.isSaid || (result.outcome.kind === "ready" && input?.plans)) {
      return;
    }
    toWindow("instrument", () => instrumentConnect)(result, input);
  },
  run: async (input, { onPhase, signal }) => {
    const { place = "dialog", purpose = "models" } = input ?? {};
    if (input?.plans) {
      const opened = await rpcClient.billing.openWebsite
        .call({ page: "plans", place })
        .then(() => undefined, failed);
      if (opened) {
        return opened;
      }
      onPhase("on-web");
      return finishOnWeb(place, signal);
    }
    const outcome = await rpcClient.auth.signInSocial
      .call({ forImage: input?.forImage, place, purpose })
      .catch(failed);
    if (typeof outcome !== "string") {
      return outcome;
    }
    if (outcome === "on-web") {
      onPhase("on-web");
      return finishOnWeb(place, signal);
    }
    if (outcome === "signed-in") {
      const invite = await rpcClient.auth.takeInvite.call().catch(() => {
        // The sign-in worked; without the invite, setup only skips its
        // welcome, so nothing is worth telling the person.
        return null;
      });
      return { outcome: { kind: "ready", ...(invite && { invite }) }, purpose };
    }
    return { outcome: { kind: outcome } satisfies ConnectOutcome };
  },
});

/**
 * Signing in to Instrument with Google. With `takesSignedIn`, a ready
 * sign-in this hook starts is its caller's to finish while it is on screen
 * (setup, the log-in dialog); otherwise the window's account check finishes
 * it.
 */
export function useInstrumentConnect(
  options?: FlowOptions,
): ConnectFlow<InstrumentInput> {
  return useConnectFlow(instrumentConnect, options);
}

type ChatGPTInput =
  | (PlanInput & { accountId?: string; another?: boolean })
  | void;

/**
 * The account whose plan access was left unchecked on OpenAI's page, which
 * the next attempt that names none asks again, with the consent screen.
 */
let chatgptDeclinedAccount: string | undefined;

/** Signing in with ChatGPT. `accountId` signs in to that account again and `another` adds one. */
const chatgptConnect: ConnectRun<ChatGPTInput> = connectRun({
  onCancel: (phase) => {
    void (phase === "checking"
      ? rpcClient.accountCheck.cancel.call({ provider: "chatgpt" })
      : rpcClient.workspace.chatgptAccount.cancelSignIn.call());
  },
  onUntaken: toWindow("chatgpt", () => chatgptConnect),
  run: async (input, { onPhase, signal }) => {
    const accountId = input?.accountId ?? chatgptDeclinedAccount;
    const result = await rpcClient.workspace.chatgptAccount.signIn
      .call(
        { accountId, another: input?.another, opensIn: input?.opensIn },
        { signal },
      )
      .catch((error: unknown) => ({
        error: error instanceof Error ? error.message : String(error),
        outcome: "failed" as const,
      }));
    chatgptDeclinedAccount = undefined;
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
        chatgptDeclinedAccount = result.account?.id;
        return { outcome: { kind: "declined" } };
      }
      case "signed-in": {
        onPhase("checking");
        return checkAccount(
          { accountId: result.account?.id, provider: "chatgpt" },
          signal,
        );
      }
      case "wrong-account": {
        return { outcome: result.wrongAccount };
      }
    }
  },
});

export function useChatGPTConnect(
  options?: FlowOptions,
): ConnectFlow<ChatGPTInput> {
  return useConnectFlow(chatgptConnect, options);
}

type ClaudeInput =
  | (PlanInput & { accountId?: string; another?: boolean })
  | void;

/**
 * Connecting a Claude account: Instrument's copy of Claude Code installs when
 * it needs to, the sign-in finishes on Anthropic's page (or with a code pasted
 * from another device), and an account signed in already connects at once.
 * `accountId` signs in to that account again and `another` adds one.
 */
const claudeConnect: ConnectRun<ClaudeInput> = connectRun({
  onCancel: (phase) => {
    void (phase === "checking"
      ? rpcClient.accountCheck.cancel.call({ provider: "claude" })
      : rpcClient.claudeAccount.cancelSignIn.call({}));
  },
  onUntaken: toWindow("claude", () => claudeConnect),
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
        wrongAccount: undefined,
      }));
    if (signedIn.error !== undefined) {
      return { outcome: { kind: "failed", message: signedIn.error } };
    }
    if (signedIn.wrongAccount) {
      return { outcome: signedIn.wrongAccount };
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
    return checkAccount(
      { accountId: signedIn.account.id, provider: "claude" },
      signal,
    );
  },
});

/** `status` is Claude Code's, for the install's progress and the sign-in link. */
export function useClaudeConnect(options?: FlowOptions) {
  const { data: status } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const flow = useConnectFlow(claudeConnect, options);
  return { ...flow, status };
}

type GrokInput =
  | (PlanInput & {
      accountId?: string;
      another?: boolean;
      chatId?: ChatId;
      forApp?: string;
      forVideo?: MediaSession;
    })
  | void;

/**
 * Signing in with Grok through xAI's device code. xAI names the plan at
 * sign-in, so an account without a paid plan answers at once. `accountId`
 * signs in to that account again and `another` adds one.
 * `forApp` is the app whose card row asked for the plan, which a sign-in
 * turned down on xAI's page turns down too, and `chatId` the chat whose card
 * it is on. `forVideo` is the session that goes on with its video once signed in.
 */
const grokConnect: ConnectRun<GrokInput> = connectRun({
  onCancel: (phase) => {
    void (phase === "checking"
      ? rpcClient.accountCheck.cancel.call({ provider: "grok" })
      : rpcClient.workspace.grokAccount.cancelSignIn.call());
  },
  onUntaken: toWindow("grok", () => grokConnect),
  run: async (input, { onPhase, signal }) => {
    const result = await rpcClient.workspace.grokAccount.signIn
      .call(
        {
          accountId: input?.accountId,
          another: input?.another,
          chatId: input?.chatId,
          forApp: input?.forApp,
          forVideo: input?.forVideo,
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
    if (result.outcome === "wrong-account") {
      return { outcome: result.wrongAccount };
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
    return checkAccount({ accountId: account.id, provider: "grok" }, signal);
  },
});

/** `userCode` is the code the browser page asks for, while it waits. */
export function useGrokConnect(options?: FlowOptions) {
  const flow = useConnectFlow(grokConnect, options);
  const { data: status } = useQuery({
    ...rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
    enabled: flow.phase === "signing-in",
  });
  return {
    ...flow,
    userCode:
      flow.phase === "signing-in" ? status?.pending?.userCode : undefined,
  };
}
