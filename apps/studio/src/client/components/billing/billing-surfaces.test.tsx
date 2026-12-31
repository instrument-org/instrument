import { loginModalAtom } from "@/client/atoms/login-modal";
import { continueAfterWebsite } from "@/client/lib/billing-website";
import { type RPCInput, type RPCOutput } from "@/client/rpc/client";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { renderWithProviders } from "@/tests/render";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { type SessionMessage } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { AccountSection } from "../settings/account-section";
import { InstrumentAccountCard } from "../settings/instrument-account-card";
import { WindowContext, type WindowContextValue } from "../window/context";
import { useChatNote } from "./chat-note";

const OURS =
  "instrument/auto?provider=instrument&providerConfigId=instrument" as AIGatewayModelURI.Type;
const CHATGPT =
  "openai/gpt-6.2?provider=chatgpt-account&providerConfigId=chatgpt" as AIGatewayModelURI.Type;
const CLAUDE =
  "anthropic/claude-sonnet-5-5?provider=claude-account&providerConfigId=claude" as AIGatewayModelURI.Type;

/** A Claude model's address on one of the person's accounts. */
function claudeModel(modelId: string, providerConfigId = "claude") {
  return `anthropic/${modelId}?provider=claude-account&providerConfigId=${providerConfigId}` as AIGatewayModelURI.Type;
}

/** The chat's note as the reply box draws it. */
function ChatNoteHarness({
  isAgentRunning,
  messages,
  modelURI = OURS,
  onContinue,
  onOpenPicker,
  onPickModel = () => {},
  picks,
}: {
  isAgentRunning: boolean;
  messages: SessionMessage.WithParts[];
  modelURI?: AIGatewayModelURI.Type;
  onContinue?: (modelURI?: AIGatewayModelURI.Type) => void;
  onOpenPicker?: () => void;
  onPickModel?: (modelURI: AIGatewayModelURI.Type) => void;
  /** The model the picker the note opens hands back, as a person picking it would. */
  picks?: AIGatewayModelURI.Type;
}) {
  const note = useChatNote({ isAgentRunning, messages, modelURI, onContinue });
  return note ? (
    <div data-holds-send={String(note.holdsSend)}>
      {note.render({
        nudge: 0,
        openModelPicker: (then) => {
          onOpenPicker?.();
          if (picks) {
            then?.(picks);
          }
        },
        pickModel: onPickModel,
      })}
    </div>
  ) : null;
}
/** Says once billing's status is read, so a test can wait for it. */
function StatusRead() {
  const { data } = useBillingStatus();
  return data ? <span>status read</span> : null;
}
type Offer = RPCOutput["billing"]["offer"];
type Status = RPCOutput["billing"]["status"];

// What the mocked platform answers, set per test.
const {
  mutation,
  openLink,
  openWebsite,
  platform,
  query,
  saveDefaultModel,
  toastError,
} = vi.hoisted(() => {
  const answers: {
    apps: unknown[];
    connections: unknown[];
    defaultModel: unknown;
    models: unknown[];
    offer: unknown;
    signedIn: boolean;
    status: unknown;
  } = {
    apps: [],
    connections: [],
    defaultModel: undefined,
    models: [],
    offer: null,
    signedIn: true,
    status: null,
  };
  return {
    mutation:
      (
        answer: (input: never) => Promise<unknown> = () =>
          Promise.resolve({ url: "" }),
      ) =>
      (options?: object) => ({
        mutationFn: answer,
        ...options,
      }),
    openLink: vi.fn((_input: { url: string }) => Promise.resolve()),
    openWebsite: vi.fn(
      (
        _input: RPCInput["billing"]["openWebsite"],
      ): Promise<RPCOutput["billing"]["openWebsite"]> => Promise.resolve(null),
    ),
    platform: answers,
    query: (key: string, read: () => unknown) => (options?: object) => ({
      queryFn: () => Promise.resolve(read()),
      queryKey: [key],
      ...options,
    }),
    saveDefaultModel: vi.fn((_input: { modelURI: string }) =>
      Promise.resolve({ changed: true }),
    ),
    toastError: vi.fn(),
  };
});

vi.mock("@/client/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast: { error: toastError },
}));

// The synced dismissals store, kept across renders the way it outlasts a launch.
const { dismissed } = vi.hoisted(() => ({
  dismissed: {} as Record<string, unknown>,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: {
          experimental_liveOptions: query("hasToken", () => platform.signedIn),
        },
      },
    },
    billing: {
      offer: { queryOptions: query("offer", () => platform.offer) },
      openWebsite: { call: openWebsite },
      status: {
        key: () => ["status"],
        queryOptions: query("status", () => platform.status),
      },
    },
    user: {
      live: {
        me: {
          experimental_liveOptions: query("me", () =>
            platform.signedIn
              ? { email: "dana@example.com", id: "u1", name: "Dana Ortiz" }
              : null,
          ),
        },
      },
    },
    workspace: {
      apps: {
        live: {
          list: {
            experimental_liveOptions: query("apps", () => ({
              apps: platform.apps,
            })),
          },
        },
      },
      models: {
        setDefaultModelURI: { mutationOptions: mutation(saveDefaultModel) },
        live: {
          defaultModelURI: {
            experimental_liveOptions: query(
              "defaultModel",
              () => platform.defaultModel,
            ),
          },
          list: {
            experimental_liveOptions: query("models", () => ({
              connections: platform.connections,
              models: platform.models,
            })),
          },
        },
      },
      decision: { available: { queryKey: () => ["decision-available"] } },
      dismissals: {
        live: {
          list: {
            experimental_liveOptions: query("dismissals", () => ({
              ...dismissed,
            })),
          },
        },
        set: {
          mutationOptions: () => ({
            mutationFn: async (input: {
              dismissals: Record<string, unknown>;
            }) => {
              Object.assign(dismissed, input.dismissals);
            },
          }),
        },
      },
    },
    utils: {
      events: {
        windowFocusChanged: {
          experimental_liveOptions: query("focus", () => null),
        },
      },
      openExternalLink: { mutationOptions: mutation(openLink) },
    },
  }),
}));

const windows = [{ anchor: "first_use", duration: "PT5H", key: "5h" }];
const OFFER: Offer = {
  offerVersion: "v",
  plans: [
    {
      allowance: { multiple: 1, windows },
      description: null,
      features: [],
      key: "basic",
      name: "Basic",
      price: { currency: "usd", interval: "month", unitAmount: 1000 },
    },
    {
      allowance: { multiple: 4, windows },
      description: null,
      features: [],
      key: "pro",
      name: "Pro",
      price: { currency: "usd", interval: "month", unitAmount: 4000 },
    },
  ],
  trial: { available: false, cardRequired: false, days: 7 },
};

const SOON = new Date(Date.now() + 3 * 3_600_000).toISOString();
const NEXT_MONTH = new Date(Date.now() + 30 * 86_400_000).toISOString();

// The next steps the platform names, as it words them.
const START_TRIAL = {
  action: "start-trial",
  label: "Start free trial",
  page: "/welcome",
};
const CHOOSE_PLAN = {
  action: "choose-plan",
  label: "Choose a plan",
  page: "/welcome",
};
const UPGRADE = {
  action: "upgrade",
  label: "Upgrade",
  page: "/welcome",
  plan: "pro",
};
const UPDATE_CARD = {
  action: "update-card",
  label: "Update card",
  page: "/account",
};
const CONTACT = { action: "contact", label: "Contact us" };

const RUNS = { available: true };
const EVERY_FEATURE_RUNS = {
  decisions: RUNS,
  dictation: RUNS,
  images: RUNS,
  models: RUNS,
  search: RUNS,
};

/** Every feature refused the way the platform refuses an account outright. */
const everyFeatureRefused = (
  outcome: string,
  next: { action: string; label: string },
) => {
  const refused = {
    available: false,
    code: "subscription-required",
    next,
    outcome,
  };
  return {
    decisions: refused,
    dictation: refused,
    images: refused,
    models: refused,
    search: refused,
  };
};

const onBasic = (
  subscription: Partial<NonNullable<Status["subscription"]>> = {},
  percent = 30,
): Status => {
  const full = percent >= 100;
  return {
    account: {
      ...(full && { next: UPGRADE, resetsAt: SOON }),
      planName: "Basic",
      state: full ? "limit-reached" : "active",
      tier: "paid",
      upgradeTo: "pro",
    },
    canSubscribe: false,
    features: {
      ...EVERY_FEATURE_RUNS,
      models: full
        ? {
            available: false,
            code: "usage-limit-exceeded",
            next: UPGRADE,
            outcome: "limit-reached",
            resetsAt: SOON,
          }
        : RUNS,
    },
    plan: "basic",
    subscription: {
      cancelAtPeriodEnd: false,
      currentPeriodEnd: NEXT_MONTH,
      plan: "basic",
      status: "active",
      ...subscription,
    },
    trial: { state: "ended" },
    windows: [
      {
        key: "5h",
        label: "Current 5 hours",
        percentUsed: percent,
        period: "the current 5 hours",
        resetsAt: SOON,
      },
    ],
  };
};

/** A subscription whose renewal failed, which no longer entitles. */
const paymentFailed = (): Status => ({
  ...onBasic({ status: "past_due" }),
  account: {
    next: UPDATE_CARD,
    planName: "Basic",
    state: "payment-failed",
    tier: "free",
  },
  features: everyFeatureRefused("payment-failed", UPDATE_CARD),
  plan: "free",
  windows: [],
});

/** A paid subscription whose access was revoked after a dispute. */
const revoked = (): Status => ({
  ...onBasic(),
  account: { next: CONTACT, state: "access-revoked", tier: "none" },
  features: everyFeatureRefused("access-revoked", CONTACT),
  plan: "none",
  windows: [],
});

// Pro, with a downgrade to Basic waiting for the end of the period.
const onProSwitchingToBasic = (): Status => ({
  ...onBasic({
    plan: "pro",
    scheduledChange: { at: NEXT_MONTH, plan: "basic" },
  }),
  account: { planName: "Pro", state: "active", tier: "paid" },
  plan: "pro",
});

const periodEnd = new Date(NEXT_MONTH).toLocaleDateString("en-US", {
  day: "numeric",
  month: "long",
  ...(new Date(NEXT_MONTH).getFullYear() === new Date().getFullYear()
    ? {}
    : { year: "numeric" }),
});

/** The free allowance, for an account that has never started its trial. */
const onFree = (
  paused?: { resetsAt: string },
  models: { next: { action: string; label: string }; outcome: string } = {
    next: START_TRIAL,
    outcome: "plan-required",
  },
): Status => {
  const spent = paused && {
    available: false,
    code: "usage-limit-exceeded",
    next: START_TRIAL,
    outcome: "limit-reached",
    ...paused,
  };
  return {
    account: { next: models.next, state: models.outcome, tier: "free" },
    canSubscribe: true,
    features: {
      decisions: spent ?? RUNS,
      dictation: RUNS,
      images: spent ?? RUNS,
      models: { available: false, code: "subscription-required", ...models },
      search: spent ?? RUNS,
    },
    plan: "free",
    trial: { state: "available" },
    windows: [
      {
        key: "free",
        label: "Free usage",
        percentUsed: paused ? 100 : 10,
        period: "your free usage",
      },
    ],
  };
};

const OFFER_WITH_TRIAL: Offer = {
  ...OFFER,
  trial: { available: true, cardRequired: false, days: 7 },
};

const onTrial = (percentUsed = 0): Status => ({
  account: { state: "active", tier: "trial" },
  canSubscribe: true,
  features: EVERY_FEATURE_RUNS,
  plan: "trial",
  trial: { endsAt: NEXT_MONTH, percentUsed, state: "active" },
  windows: [],
});

beforeEach(() => {
  for (const key of Object.keys(dismissed)) {
    delete dismissed[key];
  }
  openLink.mockClear();
  openWebsite.mockClear();
  toastError.mockClear();
  platform.apps = [];
  platform.connections = [];
  platform.models = [];
  platform.offer = OFFER;
  platform.signedIn = true;
  platform.status = null;
});

describe("Instrument's row in Settings > AI providers", () => {
  it.each([
    { button: "Start free trial", name: "the trial", status: () => onFree() },
    {
      button: "Choose a plan",
      name: "the plans once the trial is used up",
      status: () =>
        onFree(undefined, { next: CHOOSE_PLAN, outcome: "trial-ended" }),
    },
  ])("offers $name to an account with no plan", async ({ button, status }) => {
    platform.status = status();
    renderWithProviders(<InstrumentAccountCard />);

    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(openWebsite).toHaveBeenCalledWith(
      expect.objectContaining({ page: "plans" }),
    );
  });

  it("offers nothing more on a plan", async () => {
    platform.status = onBasic();
    renderWithProviders(<InstrumentAccountCard />);

    expect(await screen.findByText("Basic")).toBeDefined();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});

describe("Settings > Account", () => {
  it.each([
    {
      expected: ["Dana Ortiz", "Sign out", "Basic", "Manage plan", "30%"],
      name: "on a plan",
      status: onBasic(),
    },
    {
      expected: ["Ends", "Keep my plan"],
      name: "canceled",
      status: onBasic({ cancelAtPeriodEnd: true }),
    },
    {
      expected: ["Update card", "AI is paused until you update your card"],
      name: "payment failed",
      status: paymentFailed(),
    },
    {
      expected: [
        "Free account",
        "^Includes web search, dictation and image generation. A plan adds Instrument’s AI models.$",
        "Choose a plan",
      ],
      name: "the free account once the trial is used up",
      status: onFree(undefined, { next: CHOOSE_PLAN, outcome: "trial-ended" }),
    },
    {
      expected: [
        "Free trial",
        "Choose a plan",
        "45%",
        "Ends sooner if it’s used up",
      ],
      name: "on the trial",
      status: onTrial(45),
    },
  ])("shows $name", async ({ expected, status }) => {
    platform.status = status;
    renderWithProviders(<AccountSection />);

    for (const text of expected) {
      expect(await screen.findAllByText(new RegExp(text))).not.toHaveLength(0);
    }
  });

  it("shows a plan's name and usage with no price, renewal date or second billing button", async () => {
    platform.status = onBasic();
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("Basic")).toBeDefined();
    expect(screen.queryByText(/\$/)).toBeNull();
    expect(screen.queryByText(/Renews/)).toBeNull();
    expect(screen.queryByText("Manage billing")).toBeNull();
    expect(screen.queryByText("Usage limits")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manage plan" }));
    expect(openWebsite).toHaveBeenCalledWith({ page: "account" });
  });

  it("says when a scheduled downgrade starts, and keeps the plan on the website", async () => {
    platform.status = onProSwitchingToBasic();
    renderWithProviders(<AccountSection />);

    expect(
      await screen.findByText(
        `Switches to Basic on ${periodEnd}. You keep Pro until then.`,
      ),
    ).toBeDefined();
    expect(screen.getByText("Pro")).toBeDefined();
    expect(screen.queryByText("Manage plan")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Keep my plan" }));
    expect(openWebsite).toHaveBeenCalledWith({ page: "account" });
  });

  it("offers a plan rather than the trial while trials can't start", async () => {
    platform.offer = { ...OFFER, trial: null };
    platform.status = onFree(undefined, {
      next: CHOOSE_PLAN,
      outcome: "trials-unavailable",
    });
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("Free account")).toBeDefined();
    expect(screen.queryByText(/free trial/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Choose a plan" })).toBeDefined();
  });

  it("offers the free trial on the free allowance, on the website", async () => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree();
    renderWithProviders(<AccountSection />);

    expect(
      await screen.findByText("Start a free trial of Instrument’s AI"),
    ).toBeDefined();
    expect(
      await screen.findByText(
        "Get access to Instrument’s AI models with a 7-day free trial, no card required.",
      ),
    ).toBeDefined();
    // What the account has already stands above what the trial adds.
    expect(
      screen.getByText("Includes web search, dictation and image generation."),
    ).toBeDefined();
    expect(screen.queryByText(/used your free/)).toBeNull();
    // The free window is not a plan's limit, so it gets no meter.
    expect(screen.queryByRole("meter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start free trial" }));
    expect(openWebsite).toHaveBeenCalledWith({ page: "plans", trial: true });
  });

  it("says when free search and suggestions come back once the allowance is spent", async () => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree({ resetsAt: NEXT_MONTH });
    renderWithProviders(<AccountSection />);

    expect(
      await screen.findByText(
        `You’ve used your free web search, image generation, and suggestions until ${periodEnd}.`,
      ),
    ).toBeDefined();
    expect(
      await screen.findByRole("button", { name: "Start free trial" }),
    ).toBeDefined();
  });

  it("names only what the platform gives the free account", async () => {
    const used = onFree(
      { resetsAt: NEXT_MONTH },
      { next: CHOOSE_PLAN, outcome: "trial-ended" },
    );
    platform.status = {
      ...used,
      features: {
        ...used.features,
        dictation: {
          available: false,
          code: "subscription-required",
          next: START_TRIAL,
          outcome: "plan-required",
        },
      },
    };
    renderWithProviders(<AccountSection />);

    // Search and images are only paused, and dictation is kept for a plan.
    expect(
      await screen.findByText(/^Includes web search and image generation\./),
    ).toBeDefined();
  });

  it("calls an account with no access at all no plan", async () => {
    platform.status = {
      ...onFree(),
      account: { next: CHOOSE_PLAN, state: "trial-ended", tier: "none" },
      features: everyFeatureRefused("trial-ended", CHOOSE_PLAN),
    };
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("No plan")).toBeDefined();
    expect(screen.queryByText(/Includes/)).toBeNull();
  });

  it("offers only a way to sign in while signed out", async () => {
    platform.signedIn = false;
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("Sign in to Instrument")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Continue with Google" }),
    ).toBeDefined();
    expect(screen.queryByText("Plan")).toBeNull();
  });

  it("names the plan a failed payment is for", async () => {
    platform.status = paymentFailed();
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("Basic")).toBeDefined();
  });

  it("offers no plan change while a payment is owed", async () => {
    platform.status = paymentFailed();
    renderWithProviders(<AccountSection />);

    await screen.findByText("Update card");
    expect(screen.queryByText("Manage plan")).toBeNull();
  });

  it("offers nothing to buy on a paid subscription whose access was revoked", async () => {
    platform.status = revoked();
    renderWithProviders(<AccountSection />);

    await screen.findByText("Instrument isn’t available on this account");
    expect(screen.queryByText("Manage plan")).toBeNull();
    expect(screen.queryByText("Choose a plan")).toBeNull();
    expect(screen.queryByText("Keep my plan")).toBeNull();
  });

  it("asks for a new card while a failed payment's grace days keep the plan going", async () => {
    platform.status = {
      ...onBasic({ status: "past_due" }),
      account: { ...onBasic().account, paymentDue: true },
    };
    renderWithProviders(<AccountSection />);

    expect(
      await screen.findByRole("button", { name: "Update card" }),
    ).toBeDefined();
    // The platform changes a plan only once it's paid up.
    expect(screen.queryByRole("button", { name: "Manage plan" })).toBeNull();
  });

  it("names a plan someone else pays for, with nothing to buy or manage", async () => {
    platform.status = {
      ...onBasic(),
      account: { planName: "Team", state: "active", tier: "paid" },
      plan: "team",
      subscription: undefined,
    };
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("Team")).toBeDefined();
    expect(screen.queryByText("No plan")).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage plan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose a plan" })).toBeNull();
  });

  it("labels each window's meter in the platform's words", async () => {
    platform.status = {
      ...onBasic(),
      windows: [
        { key: "day", label: "Today", percentUsed: 12, period: "today" },
      ],
    };
    renderWithProviders(<AccountSection />);

    expect(await screen.findByText("Today")).toBeDefined();
  });

  it("leaves the card out of the trial's line when the trial asks for one", async () => {
    platform.offer = {
      ...OFFER_WITH_TRIAL,
      trial: { available: true, cardRequired: true, days: 14 },
    };
    platform.status = onFree();
    renderWithProviders(<AccountSection />);

    expect(
      await screen.findByText(/with a 14-day free trial\.$/),
    ).toBeDefined();
    expect(screen.queryByText(/no card required/)).toBeNull();
  });
});

describe("the chat's billing notice", () => {
  const refusedTurn = (body: object, status = 429) =>
    [
      {
        id: "msg_user",
        metadata: { createdAt: new Date(Date.now() - 5000), sessionId: "s" },
        parts: [],
        role: "user",
      },
      {
        id: "msg_refused",
        metadata: {
          aiGatewayModel: { name: "Auto", params: { provider: "instrument" } },
          createdAt: new Date(Date.now() - 4000),
          error: {
            classification: "usage-limit",
            kind: "api-call",
            message: "Refused",
            name: "AI_APICallError",
            responseBody: JSON.stringify({ error: body }),
            statusCode: status,
            url: "http://localhost/gateway",
          },
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
      // Context the session records after a turn, which is no reply.
      { id: "msg_context", metadata: {}, parts: [], role: "session-context" },
    ] as unknown as SessionMessage.WithParts[];

  it("offers Upgrade at a limit on the lower plan, leading with the next plan", async () => {
    platform.status = onBasic({}, 100);
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn({
          code: "usage-limit-exceeded",
          next: UPGRADE,
          outcome: "limit-reached",
          resetsAt: SOON,
          window: "5h",
        })}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Upgrade" }));
    expect(screen.getByText(/It resets/)).toBeDefined();
    expect(openWebsite).toHaveBeenCalledWith({ page: "plans", plan: "pro" });
  });

  it("offers Continue once a plan has been bought", async () => {
    platform.status = onBasic();
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn(
          {
            code: "subscription-required",
            next: CHOOSE_PLAN,
            outcome: "trial-ended",
            reason: "trial-ended",
          },
          402,
        )}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Continue" }),
    ).toBeDefined();
  });

  it("says nothing while the turn is still running", () => {
    platform.status = onBasic({}, 100);
    const { container } = renderWithProviders(
      <ChatNoteHarness
        isAgentRunning
        messages={refusedTurn({ code: "usage-limit-exceeded", window: "5h" })}
      />,
    );

    expect(container.innerHTML).toBe("");
  });

  it("warns quietly at 80% of a window", async () => {
    platform.status = onBasic({}, 86);
    renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={[]} />,
    );

    expect(
      await screen.findByText(/You’ve used 86% of your plan/),
    ).toBeDefined();
  });

  /** The trial with a moment of it left, which is today wherever the test runs. */
  const onTrialsLastDay = (percentUsed = 0): Status => ({
    ...onTrial(percentUsed),
    trial: {
      endsAt: new Date(Date.now() + 60_000).toISOString(),
      percentUsed,
      state: "active",
    },
  });
  const trialEndingNote = () =>
    document.querySelector('[data-billing-notice="trial-ending"]');

  it("says the trial is ending ahead of its usage, until it is dismissed for that trial", async () => {
    platform.status = onTrialsLastDay(86);
    const { unmount } = renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={[]} />,
    );

    expect(
      await screen.findByText(
        "Choose a plan to keep using Instrument’s AI models.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/86% of your free trial/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See plans" }));
    expect(openWebsite).toHaveBeenCalledWith({ page: "plans" });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText(/86% of your free trial/)).toBeDefined();
    unmount();
    const again = renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={[]} />,
    );
    expect(await screen.findByText(/86% of your free trial/)).toBeDefined();
    expect(trialEndingNote()).toBeNull();
    again.unmount();

    platform.status = onTrialsLastDay();
    renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={[]} />,
    );
    await vi.waitFor(() => {
      expect(trialEndingNote()).not.toBeNull();
    });
  });

  it("leaves the trial's end out of a chat on the person's own AI", async () => {
    platform.status = onTrialsLastDay();
    renderWithProviders(
      <>
        <ChatNoteHarness isAgentRunning={false} messages={[]} />
        <div data-testid="own-ai">
          <ChatNoteHarness
            isAgentRunning={false}
            messages={[]}
            modelURI={CLAUDE}
          />
        </div>
      </>,
    );

    // Both chats read the same answers, so once one has its note the other
    // would too.
    await vi.waitFor(() => {
      expect(trialEndingNote()).not.toBeNull();
    });
    expect(screen.getByTestId("own-ai").innerHTML).toBe("");
  });

  it("offers Change model beside the fix while the chat can't run", async () => {
    platform.status = onBasic({}, 100);
    platform.models = [{ params: { provider: "claude-account" } }];
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn({ code: "usage-limit-exceeded", window: "5h" })}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Change model" }),
    ).toBeDefined();
    // The status confirms the window is spent, so a send waits for it.
    await vi.waitFor(
      () => {
        expect(
          document
            .querySelector("[data-holds-send]")
            ?.getAttribute("data-holds-send"),
        ).toBe("true");
      },
      { interval: 1 },
    );
  });

  it("leaves Change model out when Instrument's models are all there is", async () => {
    platform.status = onBasic({}, 100);
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn({ code: "usage-limit-exceeded", window: "5h" })}
      />,
    );

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change model" })).toBeNull();
  });

  it.each([
    {
      addsProvider: true,
      name: "a spent window",
      status: () => onBasic({}, 100),
    },
    { addsProvider: true, name: "revoked access", status: revoked },
    { addsProvider: false, name: "a failed payment", status: paymentFailed },
    {
      addsProvider: false,
      models: [{ params: { provider: "claude-account" } }],
      name: "a spent window beside another provider",
      status: () => onBasic({}, 100),
    },
  ])(
    "offers Add a provider where no other model could run, for $name",
    async ({ addsProvider, models = [], status }) => {
      platform.status = status();
      platform.models = models;
      renderWithProviders(
        <ChatNoteHarness isAgentRunning={false} messages={[]} />,
      );

      await screen.findByRole("alert");
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("button", { name: "Add a provider" }) !== null,
        ).toBe(addsProvider);
      });
    },
  );

  const chatgptStop = () =>
    [
      {
        id: "msg_refused",
        metadata: {
          aiGatewayModel: {
            name: "GPT",
            params: { provider: "chatgpt-account" },
          },
          createdAt: new Date(),
          error: {
            classification: "usage-limit",
            kind: "api-call",
            message: "Refused",
            name: "AI_APICallError",
            responseBody: JSON.stringify({
              error: { resets_in_seconds: 3600 },
            }),
            statusCode: 429,
            url: "https://chatgpt.com",
          },
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
    ] as unknown as SessionMessage.WithParts[];

  it("opens ChatGPT's usage page in a split where the ChatGPT app is connected", async () => {
    platform.apps = [{ slug: "chatgpt", status: "connected" }];
    const openPage = vi.fn(() => undefined);
    renderWithProviders(
      // Only openPage is read by the note.
      <WindowContext.Provider
        value={{ openPage } as unknown as WindowContextValue}
      >
        <ChatNoteHarness
          isAgentRunning={false}
          messages={chatgptStop()}
          modelURI={CHATGPT}
        />
      </WindowContext.Provider>,
    );

    const manage = await screen.findByRole("button", { name: "Manage usage" });
    // Long enough for the apps list the note reads the connection from.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    fireEvent.click(manage);
    expect(openPage).toHaveBeenCalledWith(
      "https://chatgpt.com/settings/usage",
      { gesture: "split" },
    );
    expect(openLink).not.toHaveBeenCalled();
  });

  it("opens Settings at the row of the account that reached its limit", async () => {
    const openScreen = vi.fn();
    const [stopped] = chatgptStop();
    const params = {
      provider: "claude-account",
      providerConfigId: "claude-account-a",
    };
    renderWithProviders(
      <WindowContext.Provider
        value={
          // Only these two are read by the note.
          { chatId: "chat", openScreen } as unknown as WindowContextValue
        }
      >
        <ChatNoteHarness
          isAgentRunning={false}
          messages={
            [
              {
                ...stopped,
                metadata: {
                  ...stopped?.metadata,
                  aiGatewayModel: { name: "Claude", params },
                },
              },
            ] as unknown as SessionMessage.WithParts[]
          }
          modelURI={
            `anthropic/claude-sonnet-5.6?${new URLSearchParams(params).toString()}` as AIGatewayModelURI.Type
          }
        />
      </WindowContext.Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "See usage" }));
    expect(openScreen).toHaveBeenCalledWith(
      "/settings/providers?setting=provider%3Aclaude-account-a",
    );
  });

  it("offers ChatGPT's usage page and Try again before a ChatGPT plan's limit resets", async () => {
    const onContinue = vi.fn();
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={
          [
            {
              id: "msg_refused",
              metadata: {
                aiGatewayModel: {
                  name: "GPT",
                  params: { provider: "chatgpt-account" },
                },
                createdAt: new Date(),
                error: {
                  classification: "usage-limit",
                  kind: "api-call",
                  message: "Refused",
                  name: "AI_APICallError",
                  responseBody: JSON.stringify({
                    error: { resets_in_seconds: 3600 },
                  }),
                  statusCode: 429,
                  url: "https://chatgpt.com",
                },
                sessionId: "s",
              },
              parts: [],
              role: "assistant",
            },
          ] as unknown as SessionMessage.WithParts[]
        }
        modelURI={CHATGPT}
        onContinue={onContinue}
      />,
    );

    await screen.findByRole("button", { name: "Manage usage" });
    // The filled one is last.
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Try again", "Change model", "Manage usage"]);
    fireEvent.click(screen.getByRole("button", { name: "Manage usage" }));
    await vi.waitFor(() => {
      expect(openLink.mock.calls[0]?.[0]).toEqual({
        url: "https://chatgpt.com/settings/usage",
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("offers Claude's usage page to add credits for a Claude turn refused for them", async () => {
    const onContinue = vi.fn();
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={
          [
            {
              id: "msg_refused",
              metadata: {
                aiGatewayModel: {
                  name: "Claude",
                  params: { provider: "claude-account" },
                },
                createdAt: new Date(),
                error: {
                  classification: "usage-limit",
                  kind: "api-call",
                  message: "You're out of usage credits.",
                  name: "AI_APICallError",
                  responseBody: JSON.stringify({
                    error: { type: "claude_account_credits_required" },
                  }),
                  statusCode: 402,
                  url: "claude-account://",
                },
                sessionId: "s",
              },
              parts: [],
              role: "assistant",
            },
          ] as unknown as SessionMessage.WithParts[]
        }
        modelURI={CLAUDE}
        onContinue={onContinue}
      />,
    );

    expect(
      await screen.findByText("You’re out of Claude usage credits."),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Add credits" }));
    await vi.waitFor(() => {
      expect(openLink.mock.calls[0]?.[0]).toEqual({
        url: "https://claude.ai/settings/usage",
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  const claudeReply = (id: string, extraUsage?: object) => ({
    id,
    metadata: {
      aiGatewayModel: {
        name: "Claude",
        params: { provider: "claude-account", providerConfigId: "claude" },
      },
      createdAt: new Date(),
      ...(extraUsage && { extraUsage }),
      sessionId: "s",
    },
    parts: [],
    role: "assistant",
  });

  it("says a Claude chat went on to extra usage, until it is dismissed for that run", async () => {
    // Noon, so a reset an hour on is later today and never "tomorrow at".
    vi.useFakeTimers({ now: new Date(2026, 5, 10, 12), toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    const messages = [
      claudeReply("msg_within"),
      claudeReply("msg_over", { planResetsAt: resetsAt }),
    ] as unknown as SessionMessage.WithParts[];
    const harness = (more: object[] = []) => (
      <ChatNoteHarness
        isAgentRunning
        messages={[
          ...messages,
          ...(more as unknown as SessionMessage.WithParts[]),
        ]}
        modelURI={CLAUDE}
      />
    );
    const { rerender } = renderWithProviders(harness());

    expect(
      await screen.findByText("You’re using Claude extra usage."),
    ).toBeDefined();
    expect(screen.getByText(/^Your usage limit resets at /)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Manage usage" }));
    await vi.waitFor(() => {
      expect(openLink.mock.calls[0]?.[0]).toEqual({
        url: "https://claude.ai/settings/usage",
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    // Another reply in the same run stays dismissed.
    rerender(
      harness([claudeReply("msg_over_again", { planResetsAt: resetsAt })]),
    );
    expect(screen.queryByText("You’re using Claude extra usage.")).toBeNull();
    // A later run, past the plan's next reset, is said again.
    rerender(
      harness([
        claudeReply("msg_within_again"),
        claudeReply("msg_next_run", { planResetsAt: resetsAt + 86_400 }),
      ]),
    );
    expect(
      await screen.findByText("You’re using Claude extra usage."),
    ).toBeDefined();
  });

  // A chat from another computer names the connection it has there, and its
  // turns here run on this computer's own.
  it("says so where the chat's model is reached through another connection here", async () => {
    platform.connections = [{ id: "claude", type: "claude-account" }];
    platform.models = [
      {
        canonicalId: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        params: { provider: "claude-account", providerConfigId: "claude" },
        uri: CLAUDE,
      },
    ];
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={
          [claudeReply("msg_over", {})] as unknown as SessionMessage.WithParts[]
        }
        modelURI={
          "anthropic/claude-sonnet-5-5?provider=claude-account&providerConfigId=elsewhere" as AIGatewayModelURI.Type
        }
      />,
    );
    expect(
      await screen.findByText("You’re using Claude extra usage."),
    ).toBeDefined();
  });

  describe("a Claude plan close to a limit", () => {
    const WORK =
      "anthropic/claude-sonnet-5-5?provider=claude-account&providerConfigId=work" as AIGatewayModelURI.Type;
    const HOME =
      "anthropic/claude-sonnet-5-5?provider=claude-account&providerConfigId=home" as AIGatewayModelURI.Type;
    const near = /^You’ve used \d+% of your Claude plan/;
    const resetsAt = () => Math.floor(Date.now() / 1000) + 3600;
    const reply = (
      providerConfigId: string,
      percentUsed: number,
      { limit = "five_hour", reset = resetsAt() } = {},
    ) => ({
      id: `msg_${providerConfigId}_${String(percentUsed)}_${limit}`,
      metadata: {
        aiGatewayModel: {
          name: "Claude",
          params: { provider: "claude-account", providerConfigId },
        },
        createdAt: new Date(),
        planUsage: { limit, percentUsed, resetsAt: reset },
        sessionId: "s",
      },
      parts: [],
      role: "assistant",
    });
    const harness = (
      modelURI: AIGatewayModelURI.Type,
      ...messages: object[]
    ) => (
      <ChatNoteHarness
        isAgentRunning={false}
        messages={messages as unknown as SessionMessage.WithParts[]}
        modelURI={modelURI}
      />
    );

    beforeEach(() => {
      // Noon, so a reset an hour on is later today and never "tomorrow at".
      vi.useFakeTimers({ now: new Date(2026, 5, 10, 12), toFake: ["Date"] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
    });

    it("says so from 80%, and each limit stays dismissed until its reset", async () => {
      const { rerender } = renderWithProviders(
        harness(WORK, reply("work", 86)),
      );
      expect(
        await screen.findByText(
          /^You’ve used 86% of your Claude plan for this session\. It resets at /,
        ),
      ).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      rerender(harness(WORK, reply("work", 90)));
      expect(screen.queryByText(near)).toBeNull();

      rerender(harness(WORK, reply("work", 89, { limit: "seven_day" })));
      expect(await screen.findByText(/89% .* for this week\./)).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      rerender(harness(WORK, reply("work", 91)));
      expect(screen.queryByText(near)).toBeNull();

      rerender(
        harness(WORK, reply("work", 82, { reset: resetsAt() + 18_000 })),
      );
      expect(
        await screen.findByText(/82% .* for this session\./),
      ).toBeDefined();
    });

    it("goes by the last reply on the chat's own account, until the reset", async () => {
      const messages = [reply("work", 86), reply("home", 40)];
      const { rerender } = renderWithProviders(harness(WORK, ...messages));
      expect(await screen.findByText(near)).toBeDefined();
      rerender(harness(HOME, ...messages));
      expect(screen.queryByText(near)).toBeNull();
      rerender(harness(WORK, ...messages, reply("work", 79.9)));
      expect(screen.queryByText(near)).toBeNull();
      rerender(harness(WORK, reply("work", 86, { reset: resetsAt() - 3601 })));
      expect(screen.queryByText(near)).toBeNull();
    });
  });

  const untimedChatGPTStop = (hoursAgo: number) =>
    [
      {
        id: "msg_refused",
        metadata: {
          aiGatewayModel: {
            name: "GPT",
            params: { provider: "chatgpt-account" },
          },
          createdAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000),
          error: {
            classification: "usage-limit",
            kind: "api-call",
            message: "Refused",
            name: "AI_APICallError",
            responseBody: JSON.stringify({
              error: { code: "subscription_sharing_usage_limit_exceeded" },
            }),
            statusCode: 400,
            url: "https://chatgpt.com",
          },
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
    ] as unknown as SessionMessage.WithParts[];

  it("says a ChatGPT limit with no reset only stopped the chat once hours have passed, and can be set aside", async () => {
    const onContinue = vi.fn();
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={untimedChatGPTStop(6)}
        modelURI={CHATGPT}
        onContinue={onContinue}
      />,
    );

    expect(
      await screen.findByText(/^You reached your ChatGPT usage limit/),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage usage" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("says nothing of a ChatGPT limit with no reset a week on", async () => {
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={untimedChatGPTStop(7 * 24)}
        modelURI={CHATGPT}
      />,
    );

    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText(/usage limit/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("offers Start free trial for a model refused with trial-available, then Continue", async () => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree();
    const { queryClient } = renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn(
          {
            code: "subscription-required",
            next: START_TRIAL,
            outcome: "plan-required",
            reason: "trial-available",
          },
          402,
        )}
      />,
    );

    expect(
      await screen.findByText(
        "Start your free trial to use Instrument’s AI models.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Start free trial" }));
    expect(openWebsite).toHaveBeenCalledWith({ page: "plans", trial: true });

    // The trial starts on the website, and coming back to the window reads
    // it running.
    platform.status = onTrial();
    act(() => {
      queryClient.setQueryData(["focus"], 1);
    });
    expect(
      await screen.findByRole("button", { name: "Continue" }),
    ).toBeDefined();
    expect(screen.getByText("Your free trial has started.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await vi.waitFor(
      () => {
        expect(screen.queryByText("Your free trial has started.")).toBeNull();
      },
      { interval: 1 },
    );
  });

  it.each([
    ["sends the stopped turn again from the website’s dialog", false, 1],
    ["sends nothing once the chat has moved on", true, 0],
  ])("%s", async (_name, movesOn, times) => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree();
    openWebsite.mockResolvedValueOnce({ id: 7 });
    const onContinue = vi.fn();
    const messages = refusedTurn(
      {
        code: "subscription-required",
        next: START_TRIAL,
        outcome: "plan-required",
        reason: "trial-available",
      },
      402,
    );
    const { rerender } = renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={messages}
        onContinue={onContinue}
      />,
    );
    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Start free trial" }),
      );
    });
    if (movesOn) {
      rerender(
        <ChatNoteHarness
          isAgentRunning
          messages={messages}
          onContinue={onContinue}
        />,
      );
    }
    act(() => {
      continueAfterWebsite(7);
    });
    expect(onContinue).toHaveBeenCalledTimes(times);
  });

  it.each([
    ["the trial started", onTrial, "Your free trial has started."],
    ["a plan was bought", onBasic, "You’re subscribed."],
  ])(
    "takes its note away on the website’s dialog’s Continue once %s",
    async (_name, landed, said) => {
      platform.offer = OFFER_WITH_TRIAL;
      platform.status = onFree();
      openWebsite.mockResolvedValueOnce({ id: 8 });
      const { queryClient } = renderWithProviders(
        <ChatNoteHarness
          isAgentRunning={false}
          messages={refusedTurn(
            {
              code: "subscription-required",
              next: START_TRIAL,
              outcome: "plan-required",
              reason: "trial-available",
            },
            402,
          )}
          onContinue={vi.fn()}
        />,
      );
      await act(async () => {
        fireEvent.click(
          await screen.findByRole("button", { name: "Start free trial" }),
        );
      });
      platform.status = landed();
      act(() => {
        queryClient.setQueryData(["focus"], 1);
      });
      expect(await screen.findByText(said)).toBeDefined();

      act(() => {
        continueAfterWebsite(8);
      });
      expect(screen.queryByText(said)).toBeNull();
      expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    },
  );

  it("says a trial started before any refusal has started, with no Continue", async () => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree();
    const finished = [
      {
        id: "msg_user",
        metadata: { createdAt: new Date(Date.now() - 5000), sessionId: "s" },
        parts: [],
        role: "user",
      },
      {
        id: "msg_reply",
        metadata: {
          aiGatewayModel: { name: "Auto", params: { provider: "instrument" } },
          createdAt: new Date(Date.now() - 4000),
          finishReason: "stop",
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
    ] as unknown as SessionMessage.WithParts[];
    const { queryClient } = renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={finished} />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Start free trial" }),
    );
    platform.status = onTrial();
    act(() => {
      queryClient.setQueryData(["focus"], 1);
    });

    expect(
      await screen.findByText("Your free trial has started."),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(
      () => {
        expect(screen.queryByText("Your free trial has started.")).toBeNull();
      },
      { interval: 1 },
    );
  });

  it("holds a send on Instrument's models on the free allowance before any refusal", async () => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree();
    renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={[]} />,
    );

    expect(
      await screen.findByRole("button", { name: "Start free trial" }),
    ).toBeDefined();
    await vi.waitFor(
      () => {
        expect(
          document
            .querySelector("[data-holds-send]")
            ?.getAttribute("data-holds-send"),
        ).toBe("true");
      },
      { interval: 1 },
    );
  });

  it("says nothing after a search another search stood in for", async () => {
    platform.offer = OFFER_WITH_TRIAL;
    platform.status = onFree({ resetsAt: NEXT_MONTH });
    const searched = [
      {
        id: "msg_searched",
        metadata: { createdAt: new Date(), sessionId: "s" },
        parts: [
          {
            input: { query: "weather" },
            output: {
              platformRefusal: {
                code: "usage-limit-exceeded",
                next: START_TRIAL,
                outcome: "limit-reached",
                resetsAt: NEXT_MONTH,
              },
              results: { kind: "excerpts", sources: [] },
              state: "success",
            },
            state: "output-available",
            toolCallId: "t1",
            type: "tool-web_search",
          },
        ],
        role: "assistant",
      },
      // The reply comes in a step after the search.
      {
        id: "msg_reply",
        metadata: { createdAt: new Date(), sessionId: "s" },
        parts: [{ text: "Here is the forecast.", type: "text" }],
        role: "assistant",
      },
    ] as unknown as SessionMessage.WithParts[];
    renderWithProviders(
      <>
        <ChatNoteHarness
          isAgentRunning={false}
          messages={searched}
          modelURI={CLAUDE}
        />
        <StatusRead />
      </>,
    );

    // The search worked, so nothing about the allowance shows once billing
    // is read; a search that failed says it on its own card.
    expect(await screen.findByText("status read")).toBeDefined();
    expect(document.querySelector("[data-holds-send]")).toBeNull();
  });

  it("offers a step this build doesn't know in the platform's words, on the page it names", async () => {
    platform.status = {
      ...onBasic(),
      account: {
        next: { action: "ask-admin", label: "Ask your admin", page: "/team" },
        state: "seat-unassigned",
        tier: "paid",
      },
    };
    renderWithProviders(
      <ChatNoteHarness isAgentRunning={false} messages={[]} />,
    );

    expect(
      await screen.findByText(
        "You can’t use Instrument’s AI models right now.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Ask your admin" }));
    expect(openWebsite).toHaveBeenCalledWith({ page: "/team" });
  });

  it("offers Continue, not Instrument's plan, once the chat is on another model", async () => {
    platform.status = onBasic({}, 100);
    const onContinue = vi.fn();
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn({ code: "usage-limit-exceeded", window: "5h" })}
        modelURI={CLAUDE}
        onContinue={onContinue}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-billing-notice]")).toBeNull();
  });

  it.each([
    { picks: CLAUDE, runs: true },
    { picks: OURS, runs: false },
  ])(
    "continues the stopped turn on a model picked from Change model, unless it is ours ($runs)",
    async ({ picks, runs }) => {
      platform.status = onBasic({}, 100);
      platform.models = [{ params: { provider: "claude-account" } }];
      const onContinue = vi.fn();
      renderWithProviders(
        <ChatNoteHarness
          isAgentRunning={false}
          messages={refusedTurn({ code: "usage-limit-exceeded", window: "5h" })}
          onContinue={onContinue}
          picks={picks}
        />,
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Change model" }),
      );
      expect(onContinue.mock.calls).toEqual(runs ? [[CLAUDE]] : []);
    },
  );

  it.each([
    { asksAgain: false, name: "a model of the provider added", picked: CLAUDE },
    { asksAgain: true, name: "ours, which still can't run", picked: OURS },
    { asksAgain: true, name: "nothing", picked: undefined },
  ])(
    "asks for a model after Add a provider only when its sheet didn't settle one: $name",
    async ({ asksAgain, picked }) => {
      platform.status = onBasic({}, 100);
      const onContinue = vi.fn();
      const onOpenPicker = vi.fn();
      const onPickModel = vi.fn();
      renderWithProviders(
        <ChatNoteHarness
          isAgentRunning={false}
          messages={refusedTurn({ code: "usage-limit-exceeded", window: "5h" })}
          onContinue={onContinue}
          onOpenPicker={onOpenPicker}
          onPickModel={onPickModel}
        />,
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Add a provider" }),
      );
      act(() => {
        getDefaultStore().get(loginModalAtom)?.onCompleted?.(picked);
      });
      expect(onOpenPicker).toHaveBeenCalledTimes(asksAgain ? 1 : 0);
      expect(onPickModel.mock.calls).toEqual(asksAgain ? [] : [[picked]]);
      expect(onContinue.mock.calls).toEqual(asksAgain ? [] : [[picked]]);
    },
  );

  /** A turn on the first Claude account that a plan limit stopped, and which limit the refusal named. */
  const stoppedAtLimit = (limit: string | undefined) =>
    [
      {
        id: "msg_refused",
        metadata: {
          aiGatewayModel: {
            name: "Claude",
            params: {
              provider: "claude-account",
              providerConfigId: "claude",
            },
          },
          createdAt: new Date(),
          error: {
            classification: "usage-limit",
            kind: "api-call",
            message: "Refused",
            name: "AI_APICallError",
            responseBody: JSON.stringify({ error: { limit } }),
            statusCode: 429,
            url: "https://api.anthropic.com",
          },
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
    ] as unknown as SessionMessage.WithParts[];

  it.each([
    { limit: undefined, picks: claudeModel("claude-sonnet-5-5"), runs: false },
    {
      limit: "seven_day",
      picks: claudeModel("claude-sonnet-5-5"),
      runs: false,
    },
    {
      limit: "seven_day",
      picks: claudeModel("claude-sonnet-5-5", "claude-2"),
      runs: true,
    },
    {
      limit: "seven_day_opus",
      picks: claudeModel("claude-sonnet-5-5"),
      runs: true,
    },
    {
      limit: "seven_day_opus",
      picks: claudeModel("claude-opus-5-6"),
      runs: false,
    },
  ])(
    "at a Claude plan's $limit limit, continues the stopped turn on $picks picked from Change model: $runs",
    async ({ limit, picks, runs }) => {
      platform.models = [{ params: { provider: "claude-account" } }];
      saveDefaultModel.mockClear();
      const onContinue = vi.fn();
      renderWithProviders(
        <ChatNoteHarness
          isAgentRunning={false}
          messages={stoppedAtLimit(limit)}
          modelURI={claudeModel("claude-opus-5-5")}
          onContinue={onContinue}
          picks={picks}
        />,
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Change model" }),
      );
      expect(onContinue.mock.calls).toEqual(runs ? [[picks]] : []);
      // A save is sent after the click returns.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(saveDefaultModel.mock.calls.map(([input]) => input)).toEqual(
        runs ? [{ modelURI: picks }] : [],
      );
    },
  );

  it.each([
    { limit: "seven_day_opus", says: "Ready to continue" },
    { limit: "seven_day", says: "You’ve reached your Claude usage limit." },
  ])(
    "says “$says” once a chat stopped at a $limit limit is on Sonnet",
    async ({ limit, says }) => {
      platform.models = [{ params: { provider: "claude-account" } }];
      renderWithProviders(
        <ChatNoteHarness
          isAgentRunning={false}
          messages={stoppedAtLimit(limit)}
          modelURI={claudeModel("claude-sonnet-5-5")}
        />,
      );
      expect(await screen.findByText(says)).toBeDefined();
    },
  );

  it.each([
    {
      defaultModel: OURS,
      name: "an ended trial",
      refusal: {
        body: {
          code: "subscription-required",
          next: CHOOSE_PLAN,
          outcome: "trial-ended",
          reason: "trial-ended",
        },
        status: 402,
      },
      saves: { modelURI: CLAUDE, standsInFor: OURS },
      status: () =>
        onFree(undefined, { next: CHOOSE_PLAN, outcome: "trial-ended" }),
    },
    {
      defaultModel: OURS,
      name: "a spent window",
      refusal: {
        body: { code: "usage-limit-exceeded", window: "5h" },
        status: 429,
      },
      saves: { modelURI: CLAUDE },
      status: () => onBasic({}, 100),
    },
    {
      defaultModel: CHATGPT,
      name: "an ended trial with another default",
      refusal: {
        body: {
          code: "subscription-required",
          next: CHOOSE_PLAN,
          outcome: "trial-ended",
          reason: "trial-ended",
        },
        status: 402,
      },
      saves: { modelURI: CLAUDE },
      status: () =>
        onFree(undefined, { next: CHOOSE_PLAN, outcome: "trial-ended" }),
    },
  ])(
    "makes the model picked from Change model the default after $name",
    async ({ defaultModel, refusal, saves, status }) => {
      platform.status = status();
      platform.defaultModel = defaultModel;
      platform.models = [{ params: { provider: "claude-account" } }];
      saveDefaultModel.mockClear();
      const onContinue = vi.fn();
      renderWithProviders(
        <ChatNoteHarness
          isAgentRunning={false}
          messages={refusedTurn(refusal.body, refusal.status)}
          onContinue={onContinue}
          picks={CLAUDE}
        />,
      );
      // The default is read before the pick.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      fireEvent.click(
        await screen.findByRole("button", { name: "Change model" }),
      );
      expect(onContinue).toHaveBeenCalledWith(CLAUDE);
      // A save is sent after the click returns.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(saveDefaultModel.mock.calls.map(([input]) => input)).toEqual([
        saves,
      ]);
    },
  );

  it("says so where the model picked from Change model was not saved as the default", async () => {
    platform.status = onBasic({}, 100);
    platform.models = [{ params: { provider: "claude-account" } }];
    toastError.mockClear();
    saveDefaultModel.mockRejectedValueOnce(new Error("not saved"));
    renderWithProviders(
      <ChatNoteHarness
        isAgentRunning={false}
        messages={refusedTurn(
          {
            code: "usage-limit-exceeded",
            next: UPGRADE,
            outcome: "limit-reached",
            resetsAt: SOON,
          },
          429,
        )}
        picks={CLAUDE}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Change model" }),
    );
    await vi.waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "Couldn’t change the default model",
        expect.anything(),
      );
    });
  });
});
