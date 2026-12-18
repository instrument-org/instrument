import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChooseAI } from "./choose-ai";

const instrument = vi.hoisted(() => ({
  offer: null as null | {
    plans: never[];
    trial: { cardRequired: boolean; days: number };
  },
  offerSnapshot: undefined as
    | undefined
    | { plans: never[]; trial: { cardRequired: boolean; days: number } },
  offerWaits: false,
  cancel: vi.fn(),
  signedIn: false,
  trial: undefined as "available" | "ended" | undefined,
  waiting: false,
  start: vi.fn<(input?: unknown) => Promise<ConnectResult | undefined>>(),
}));

// Each provider as a flow at rest; Instrument's start is the one under test.
vi.mock("@/client/hooks/use-connect", () => {
  const flow = (
    start: (input?: unknown) => Promise<ConnectResult | undefined> = () =>
      Promise.resolve(undefined),
  ) => ({
    cancel: () => {},
    modelName: undefined,
    outcome: undefined,
    phase: "idle",
    reset: () => {},
    start,
    waiting: false,
  });
  return {
    useChatGPTConnect: () => flow(),
    useClaudeConnect: () => ({ ...flow(), status: undefined }),
    useGrokConnect: () => ({ ...flow(), userCode: undefined }),
    useInstrumentConnect: () => ({
      ...flow(instrument.start),
      cancel: instrument.cancel,
      phase: instrument.waiting ? "signing-in" : "idle",
      waiting: instrument.waiting,
    }),
  };
});
vi.mock("@/client/components/terms-footer", () => ({
  TermsFooter: () => null,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: {
          experimental_liveOptions: () => ({
            queryFn: () => Promise.resolve(instrument.signedIn),
            queryKey: ["hasToken"],
          }),
        },
      },
    },
    billing: {
      offer: {
        queryOptions: () => ({
          initialData: instrument.offerSnapshot,
          initialDataUpdatedAt: 0,
          queryFn: () =>
            instrument.offerWaits
              ? new Promise(() => {})
              : Promise.resolve(instrument.offer),
          queryKey: ["offer"],
        }),
      },
      status: {
        queryOptions: () => ({
          queryFn: () =>
            instrument.trial
              ? Promise.resolve({ trial: { state: instrument.trial } })
              : new Promise(() => {}),
          queryKey: ["status"],
        }),
      },
    },
  }),
}));

function renderChoices() {
  const onDone = vi.fn();
  renderWithProviders(
    <ChooseAI hold={() => {}} initial={{ kind: "choices" }} onDone={onDone} />,
  );
  return onDone;
}

beforeEach(() => {
  instrument.offer = null;
  instrument.offerSnapshot = undefined;
  instrument.offerWaits = false;
  instrument.trial = undefined;
  instrument.waiting = false;
  instrument.cancel.mockReset();
  instrument.start.mockReset();
});

describe("ChooseAI", () => {
  it("offers Instrument AI while signed out", async () => {
    instrument.signedIn = false;
    instrument.start.mockResolvedValue({ outcome: { kind: "canceled" } });
    renderChoices();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Sign in to use Instrument AI",
      }),
    );
    expect(instrument.start).toHaveBeenCalledWith({ place: "setup" });
  });

  it("offers the server's trial while signed out", async () => {
    instrument.signedIn = false;
    instrument.offer = {
      plans: [],
      trial: { cardRequired: false, days: 7 },
    };
    renderChoices();
    expect(
      await screen.findByRole("button", {
        name: "Sign in to try Instrument AI free",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Pick your AI provider to begin. An Instrument plan lets you pick models from OpenAI, Anthropic and more, at one affordable price. Try it free for 7 days.",
      ),
    ).toBeTruthy();
  });

  it("shows the snapshot's trial while the offer is unanswered", async () => {
    instrument.signedIn = false;
    instrument.offerWaits = true;
    instrument.offerSnapshot = {
      plans: [],
      trial: { cardRequired: false, days: 7 },
    };
    instrument.start.mockResolvedValue({ outcome: { kind: "canceled" } });
    renderChoices();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Sign in to try Instrument AI free",
      }),
    );
    expect(screen.getByText(/Try it free for 7 days\./)).toBeTruthy();
    expect(instrument.start).toHaveBeenCalledOnce();
  });

  it("offers See plans in Google's place to an account signed in with no plan, and stays signed in after Cancel", async () => {
    instrument.signedIn = true;
    instrument.start.mockResolvedValue({ outcome: { kind: "canceled" } });
    const onDone = renderChoices();
    fireEvent.click(await screen.findByRole("button", { name: "See plans" }));
    expect(instrument.start).toHaveBeenCalledWith({
      place: "setup",
      plans: true,
    });
    await waitFor(
      () => {
        expect(screen.getByRole("button", { name: "See plans" })).toBeTruthy();
      },
      { interval: 1 },
    );
    expect(
      screen.getByRole("button", { name: /Use an existing subscription/ }),
    ).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it.each([
    [/Use an existing subscription/, "Which subscription do you have?"],
    [/Or add an API provider manually/, "Add an AI provider"],
  ])(
    "keeps %s to pick while the browser has the plans, which ends the wait",
    async (choice, page) => {
      instrument.signedIn = true;
      instrument.waiting = true;
      renderChoices();
      expect(
        await screen.findByText("Choosing a plan in your browser"),
      ).toBeTruthy();
      expect(
        screen.getByRole("heading", { name: "Finish in your browser" }),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Reopen the page" }),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: choice }));
      expect(instrument.cancel).toHaveBeenCalledOnce();
      expect(await screen.findByRole("heading", { name: page })).toBeTruthy();
    },
  );

  it.each([
    ["available", "Starting your free trial in your browser"],
    ["ended", "Choosing a plan in your browser"],
    // Not read yet: the server's offer answers.
    [undefined, "Starting your free trial in your browser"],
  ] as const)(
    "waits on the website for what it offers an account whose trial is %s",
    async (trial, waiting) => {
      instrument.signedIn = true;
      instrument.waiting = true;
      instrument.trial = trial;
      instrument.offer = { plans: [], trial: { cardRequired: false, days: 7 } };
      renderChoices();
      expect(await screen.findByText(waiting)).toBeTruthy();
    },
  );

  it("stays on the choice picked when the wait it ended answers", async () => {
    instrument.signedIn = true;
    let answer!: (result: ConnectResult) => void;
    instrument.start.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderChoices();
    fireEvent.click(await screen.findByRole("button", { name: "See plans" }));
    fireEvent.click(
      screen.getByRole("button", { name: /Use an existing subscription/ }),
    );
    await act(async () => {
      answer({ outcome: { kind: "canceled" } });
      await Promise.resolve();
    });
    expect(
      await screen.findByRole("heading", {
        name: "Which subscription do you have?",
      }),
    ).toBeTruthy();
  });

  it("leads with their own subscription once back with no plan", async () => {
    instrument.signedIn = true;
    instrument.start.mockResolvedValue({
      outcome: { kind: "canceled", signedIn: true },
    });
    renderChoices();
    const order = () =>
      screen
        .getAllByRole("button")
        .map((one) => one.textContent)
        .filter((words) => /See plans|existing/.test(words));
    fireEvent.click(await screen.findByRole("button", { name: "See plans" }));
    await waitFor(
      () => {
        expect(order()).toEqual(["Use an existing subscription", "See plans"]);
      },
      { interval: 1 },
    );
  });

  it("goes on once a plan bought on the website lands", async () => {
    instrument.signedIn = true;
    instrument.start.mockResolvedValue({ outcome: { kind: "ready" } });
    const onDone = renderChoices();
    fireEvent.click(await screen.findByRole("button", { name: "See plans" }));
    await waitFor(
      () => {
        expect(onDone).toHaveBeenCalledOnce();
      },
      { interval: 1 },
    );
  });
});
