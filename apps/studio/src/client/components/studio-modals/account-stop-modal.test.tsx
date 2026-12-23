import { renderWithDefaultStore } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccountStopModal } from "./account-stop-modal";

// What the mocked platform and this computer answer, set per test.
const { answers, query } = vi.hoisted(() => ({
  answers: { chatgptSignedIn: false, status: null as unknown },
  query: (key: string, read: () => unknown) => (options?: object) => ({
    queryFn: () => Promise.resolve(read()),
    queryKey: [key],
    ...options,
  }),
}));

// The synced dismissals store, kept across renders the way it outlasts a launch.
const { dismissed } = vi.hoisted(() => ({
  dismissed: {} as Record<string, unknown>,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    auth: {
      live: {
        hasToken: { experimental_liveOptions: query("hasToken", () => true) },
      },
    },
    billing: {
      offer: {
        queryOptions: query("offer", () => ({
          offerVersion: "v",
          plans: [
            {
              description: "Instrument’s AI with web search.",
              key: "basic",
              name: "Basic",
              price: { currency: "usd", interval: "month", unitAmount: 1000 },
            },
          ],
          trial: null,
        })),
      },
      status: { queryOptions: query("status", () => answers.status) },
    },
    claudeAccount: {
      live: {
        status: {
          experimental_liveOptions: query("claude", () => ({
            kind: "signed-out",
          })),
        },
      },
    },
    utils: {
      events: {
        windowFocusChanged: {
          experimental_liveOptions: query("focus", () => null),
        },
      },
    },
    workspace: {
      grokAccount: {
        live: {
          status: {
            experimental_liveOptions: query("grok", () => ({ accounts: [] })),
          },
        },
      },
      chatgptAccount: {
        live: {
          status: {
            experimental_liveOptions: query("chatgpt", () => ({
              accounts: answers.chatgptSignedIn ? [{ state: "signed-in" }] : [],
            })),
          },
        },
      },
      providerConfig: {
        live: { list: { experimental_liveOptions: query("keys", () => []) } },
      },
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
  }),
}));

/** A trial that ended at `endsAt`, as the platform describes the account. */
const trialEnded = (endsAt: string) => ({
  account: {
    next: { action: "choose-plan", label: "Choose a plan" },
    state: "trial-ended",
    tier: "free",
  },
  canSubscribe: true,
  features: {},
  plan: "free",
  trial: { endsAt, state: "ended" },
  windows: [],
});

/** Waits for every query to answer, then says whether the dialog is up. */
async function dialogShows() {
  // Sign-in, then the status and the connections, each a round of queries.
  for (let round = 0; round < 10; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return screen.queryByText("Your free trial has ended") !== null;
}

describe("AccountStopModal", () => {
  beforeEach(() => {
    for (const key of Object.keys(dismissed)) {
      delete dismissed[key];
    }
    answers.chatgptSignedIn = false;
  });

  it("announces an ended trial once, with its plans", async () => {
    answers.status = trialEnded("2026-10-01");
    const first = renderWithDefaultStore(<AccountStopModal />);

    expect(await screen.findByText("Your free trial has ended")).toBeDefined();
    expect(
      await screen.findByRole("button", { name: "Choose Basic" }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    first.unmount();

    // The next launch, with the same trial still ended.
    renderWithDefaultStore(<AccountStopModal />);
    expect(await dialogShows()).toBe(false);
  });

  it("says nothing while another AI is connected", async () => {
    answers.chatgptSignedIn = true;
    answers.status = trialEnded("2026-10-02");
    renderWithDefaultStore(<AccountStopModal />);

    expect(await dialogShows()).toBe(false);
  });
});
