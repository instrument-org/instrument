import { type AfterSignInPage } from "@/client/lib/connect-answers";
import { type RPCOutput } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AfterInstrumentSignIn,
  InstrumentLogInPage,
  InstrumentSignInCheck,
  nextAfterInstrumentSignIn,
} from "./instrument-log-in";

type Status = RPCOutput["billing"]["status"];

const account = vi.hoisted(() => ({
  claude: { kind: "signed-out" },
  keys: [] as unknown[],
  status: undefined as unknown,
}));
const toastSuccess = vi.hoisted(() => vi.fn());

const live = vi.hoisted(() => (key: string, read: () => unknown) => ({
  experimental_liveOptions: () => ({
    queryFn: () => Promise.resolve(read()),
    queryKey: [key],
  }),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: { live: { hasToken: live("hasToken", () => true) } },
    billing: {
      offer: {
        queryOptions: () => ({
          queryFn: () => Promise.resolve(null),
          queryKey: ["offer"],
        }),
      },
      openWebsite: { call: vi.fn() },
      status: {
        queryOptions: (options: object) => ({
          ...options,
          queryFn: () => Promise.resolve(account.status),
          queryKey: ["status"],
        }),
      },
    },
    claudeAccount: { live: { status: live("claude", () => account.claude) } },
    workspace: {
      models: {
        live: { storedDefaultModelURI: live("defaultModel", () => null) },
      },
      grokAccount: { live: { status: live("grok", () => ({ accounts: [] })) } },
      chatgptAccount: {
        live: { status: live("chatgpt", () => ({ accounts: [] })) },
      },
      providerConfig: { live: { list: live("keys", () => account.keys) } },
    },
  }),
}));
vi.mock("@/client/components/connect-button", () => ({
  ConnectButton: () => <button type="button">Continue with Google</button>,
}));
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => vi.fn(),
}));
vi.mock("@/client/components/terms-footer", () => ({
  TermsFooter: () => null,
}));
vi.mock("@/client/lib/toast", () => ({
  toast: { error: vi.fn(), success: toastSuccess },
}));

const RUNS = { available: true };
const features = { decisions: RUNS, models: RUNS, search: RUNS };
const trialRunning: Status = {
  account: { state: "active", tier: "trial" },
  canSubscribe: true,
  features,
  plan: "trial",
  trial: { endsAt: "2099-01-01T00:00:00Z", percentUsed: 0, state: "active" },
  windows: [],
};
const noPlan: Status = {
  account: {
    next: {
      action: "start-trial",
      label: "Start free trial",
      page: "/welcome",
    },
    state: "plan-required",
    tier: "free",
  },
  canSubscribe: true,
  features,
  plan: "free",
  trial: { state: "available" },
  windows: [],
};
const paymentFailed: Status = {
  account: {
    next: { action: "update-card", label: "Update card", page: "/account" },
    state: "payment-failed",
    tier: "free",
  },
  canSubscribe: false,
  features,
  plan: "free",
  subscription: {
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2099-01-01T00:00:00Z",
    status: "past_due",
  },
  trial: { state: "ended" },
  windows: [],
};
const subscribed: Status = {
  ...paymentFailed,
  account: { state: "active", tier: "paid" },
  plan: "basic",
  subscription: {
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2099-01-01T00:00:00Z",
    status: "active",
  },
};

describe("nextAfterInstrumentSignIn", () => {
  it.each([
    {
      hasOwnAI: false,
      name: "a subscription",
      next: "finish",
      status: subscribed,
    },
    {
      hasOwnAI: false,
      name: "a running trial",
      next: "finish",
      status: trialRunning,
    },
    { hasOwnAI: true, name: "AI of its own", next: "finish", status: noPlan },
    { hasOwnAI: false, name: "no plan", next: "plans", status: noPlan },
    {
      hasOwnAI: false,
      name: "an unread status",
      next: "plans",
      status: undefined,
    },
    {
      hasOwnAI: false,
      name: "no plan, signed in for images",
      next: "finish",
      purpose: "images" as const,
      status: noPlan,
    },
    {
      hasOwnAI: false,
      name: "no plan, signed in for the account itself",
      next: "signed-in",
      purpose: "account" as const,
      status: noPlan,
    },
    {
      hasOwnAI: true,
      name: "an invite",
      invite: { endsAt: 0 },
      next: "invite",
      status: trialRunning,
    },
    {
      hasOwnAI: true,
      name: "a failed payment",
      next: "notice",
      status: paymentFailed,
    },
    {
      hasOwnAI: true,
      name: "revoked access",
      next: "notice",
      status: {
        ...noPlan,
        account: {
          next: { action: "contact", label: "Contact us" },
          state: "access-revoked",
          tier: "none",
        },
        canSubscribe: false,
        plan: "none",
      },
    },
  ])("$name goes to $next", ({ hasOwnAI, invite, next, purpose, status }) => {
    expect(
      nextAfterInstrumentSignIn({ hasOwnAI, invite, purpose, status }).kind,
    ).toBe(next);
  });
});

describe("InstrumentLogInPage", () => {
  it("is a plain log-in with Google", () => {
    renderWithProviders(
      <InstrumentLogInPage onDismiss={() => {}} onSignedIn={vi.fn()} />,
    );
    expect(screen.getByRole("heading").textContent).toBe(
      "Sign in to Instrument",
    );
    expect(
      screen.getByText(
        "Continue with Google to sign in, or to make an account if you don’t have one yet.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Continue with Google" }),
    ).toBeTruthy();
  });
});

describe("AfterInstrumentSignIn", () => {
  beforeEach(() => {
    account.claude = { kind: "signed-out" };
    account.keys = [];
    toastSuccess.mockClear();
  });

  const result = { outcome: { kind: "ready" } } as const;
  // The log-in dialog's way: the page signed in from stays while the account
  // is read, then either the dialog finishes or the next page replaces it.
  function SignedIn({ onFinish }: { onFinish: () => void }) {
    const [next, setNext] = useState<AfterSignInPage>();
    return next ? (
      <AfterInstrumentSignIn next={next} onFinish={onFinish} result={result} />
    ) : (
      <>
        <InstrumentSignInCheck
          onFinish={onFinish}
          onNext={setNext}
          result={result}
        />
        <p>Log-in page</p>
      </>
    );
  }
  const renderAfter = () => {
    const onFinish = vi.fn();
    renderWithProviders(<SignedIn onFinish={onFinish} />);
    return onFinish;
  };

  it("keeps the page signed in from up while the account is read", () => {
    account.status = trialRunning;
    renderAfter();
    expect(screen.getByText("Log-in page")).toBeTruthy();
    expect(screen.queryByText("Checking your account…")).toBeNull();
  });

  it("finishes with the signed-in toast for an account with a trial running", async () => {
    account.status = trialRunning;
    const onFinish = renderAfter();
    await waitFor(
      () => {
        expect(onFinish).toHaveBeenCalledOnce();
      },
      { interval: 1 },
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      "Signed in to Instrument",
      expect.anything(),
    );
  });

  it("finishes for someone whose Claude plan already brings the AI", async () => {
    account.status = noPlan;
    account.claude = { kind: "signed-in" };
    const onFinish = renderAfter();
    await waitFor(
      () => {
        expect(onFinish).toHaveBeenCalledOnce();
      },
      { interval: 1 },
    );
  });

  it("offers the website's plans to an account with no plan and no AI of its own", async () => {
    account.status = noPlan;
    const onFinish = renderAfter();
    expect(
      await screen.findByRole("heading", { name: "Choose a plan" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "See plans" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(onFinish).not.toHaveBeenCalled();
  });

  it("shows billing's notice for a failed payment rather than the plans", async () => {
    account.status = paymentFailed;
    renderAfter();
    expect(
      await screen.findByRole("heading", {
        name: "Your payment didn’t go through",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update card" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See plans" })).toBeNull();
  });
});
