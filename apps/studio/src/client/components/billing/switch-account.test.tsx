import { useChatNote } from "@/client/components/billing/chat-note";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { type SessionMessage } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const uriOn = (id: string, provider = "claude-account", model = "sonnet") =>
  AIGatewayModelURI.Schema.parse(
    `anthropic/claude-${model}-5.6?provider=${provider}&providerConfigId=${id}`,
  );
const modelOn = (id: string, provider?: string) => ({
  name: "Claude Sonnet 5.6",
  params: { provider: provider ?? "claude-account", providerConfigId: id },
  uri: uriOn(id, provider),
});
const account = (id: string, kind = "signed-in") => ({
  id,
  kind,
  label: `${id}@finchmail.example`,
});

// What this computer answers, set per test: `usage` is an account's percent
// used, or an error for a reading that fails.
const here = vi.hoisted(() => ({
  accounts: [] as unknown[],
  disabled: [] as string[],
  models: [] as unknown[],
  reads: [] as string[],
  // Percents of each account's Opus week, where a test sets one.
  opus: {} as Record<string, number>,
  usage: {} as Record<string, Error | number>,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route, input) => {
        switch (route) {
          case "claudeAccount.live.status":
          case "workspace.chatgptAccount.live.status": {
            return { accounts: here.accounts };
          }
          case "workspace.models.live.claudeUsage": {
            const { accountId } = input as { accountId: string }; // the route's own input
            here.reads.push(accountId);
            const used = here.usage[accountId] ?? 0;
            if (used instanceof Error) {
              return { failed: true };
            }
            const opus = here.opus[accountId];
            return {
              reading: {
                readAt: new Date().toISOString(),
                windows: [
                  { label: "5-hour", used },
                  ...(opus === undefined
                    ? []
                    : [{ label: "Opus weekly", used: opus }]),
                ],
              },
            };
          }
          case "notices.live.signedOut": {
            return [];
          }
          case "workspace.models.live.list": {
            return { connections: [], errors: [], models: here.models };
          }
          case "workspace.providerConfig.live.disabled": {
            return here.disabled;
          }
          default: {
            return undefined;
          }
        }
      },
    },
  ),
}));

beforeEach(() => {
  here.accounts = [account("home"), account("work"), account("club")];
  here.disabled = [];
  here.models = [modelOn("home"), modelOn("work"), modelOn("club")];
  here.opus = {};
  here.reads = [];
  here.usage = { club: 100, work: 18 };
});

const pickModel = vi.fn();
const onContinue = vi.fn();

function Note({
  limit,
  model,
  provider = "claude-account",
}: {
  /** Which limit the refusal named. */
  limit?: string;
  model?: string;
  provider?: string;
}) {
  const note = useChatNote({
    isAgentRunning: false,
    messages: [
      {
        id: "msg_stopped",
        metadata: {
          aiGatewayModel: {
            name: "Claude Sonnet 5.6",
            params: { provider, providerConfigId: "home" },
          },
          createdAt: new Date(),
          error: {
            classification: "usage-limit",
            kind: "api-call",
            message: "Refused",
            name: "AI_APICallError",
            responseBody: JSON.stringify({ error: { limit } }),
            statusCode: 429,
            url: "https://example.com",
          },
          sessionId: "s",
        },
        parts: [],
        role: "assistant",
      },
      // Only what the note reads of a stopped turn.
    ] as unknown as SessionMessage.WithParts[],
    modelURI: uriOn("home", provider, model),
    onContinue,
  });
  return note?.render({ nudge: 0, openModelPicker: () => {}, pickModel });
}

/** The note's buttons once this computer has answered, `reads` of its accounts' usage included. */
async function buttonsOf({
  reads,
  ...stop
}: ComponentProps<typeof Note> & { reads: string[] }) {
  const { queryClient } = renderWithProviders(<Note {...stop} />);
  await vi.waitFor(() => {
    const answered = queryClient
      .getQueryCache()
      .getAll()
      .filter(({ state }) => state.status !== "pending")
      .map(({ queryKey: [path] }) => (path as string[]).join(".")); // oRPC's keys open with the route
    expect(answered).toEqual(
      expect.arrayContaining([
        "claudeAccount.live.status",
        "notices.live.signedOut",
        "workspace.models.live.list",
        "workspace.providerConfig.live.disabled",
      ]),
    );
    expect(
      answered.filter((route) => route === "workspace.models.live.claudeUsage"),
    ).toHaveLength(reads.length);
  });
  expect(here.reads).toEqual(reads);
  await act(() => Promise.resolve());
  return screen.getAllByRole("button").map((button) => button.textContent);
}

it("moves the chat to the account with room, on the same model and choice, and runs the stopped turn there", async () => {
  expect(await buttonsOf({ reads: ["work", "club"] })).toEqual([
    "Try again",
    "Change model",
    "Switch to work@finchmail.example",
  ]);
  fireEvent.click(screen.getByRole("button", { name: /^Switch to/ }));
  expect(pickModel.mock.calls).toEqual([
    [uriOn("work"), { keepsChoice: true }],
  ]);
  expect(onContinue.mock.calls).toEqual([[uriOn("work")]]);
});

it("offers the account with the most left", async () => {
  here.usage = { club: 5, work: 18 };
  expect(await buttonsOf({ reads: ["work", "club"] })).toContain(
    "Switch to club@finchmail.example",
  );
});

it.each([
  [
    "the reading fails",
    ["work", "club"],
    () => {
      here.usage = { club: 100, work: new Error("no answer") };
    },
  ],
  [
    "the others are at their limits too",
    ["work", "club"],
    () => {
      here.usage = { club: 100, work: 100 };
    },
  ],
  [
    "the other is signed out",
    [],
    () => {
      here.accounts = [account("home"), account("work", "signed-out")];
    },
  ],
  [
    "the other is turned off",
    [],
    () => {
      here.accounts = [account("home"), account("work")];
      here.disabled = ["work"];
    },
  ],
  [
    "the other doesn't offer the model",
    [],
    () => {
      here.models = [modelOn("home")];
    },
  ],
])("offers no account where %s", async (_when, reads, set) => {
  set();
  expect(await buttonsOf({ reads })).toEqual([
    "Try again",
    "See usage",
    "Change model",
  ]);
});

it.each([
  { offers: ["Switch to work@finchmail.example"], opus: 40 },
  { offers: [], opus: 100 },
])(
  "at an Opus limit, offers $offers with $opus% of the other's Opus week used",
  async ({ offers, opus }) => {
    here.models = ["home", "work"].map((id) => ({
      ...modelOn(id),
      name: "Claude Opus 5.6",
      uri: uriOn(id, "claude-account", "opus"),
    }));
    here.opus = { work: opus };
    const buttons = await buttonsOf({
      limit: "seven_day_opus",
      model: "opus",
      reads: ["work"],
    });
    expect(buttons.filter((label) => label?.startsWith("Switch"))).toEqual(
      offers,
    );
  },
);

it("offers no account to a ChatGPT chat", async () => {
  here.models = ["home", "work"].map((id) => modelOn(id, "chatgpt-account"));
  expect(await buttonsOf({ provider: "chatgpt-account", reads: [] })).toEqual([
    "Try again",
    "Change model",
    "Manage usage",
  ]);
});
