import { type ChatNote } from "@/client/components/billing/chat-note";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { PromptInput } from "./prompt-input";

const ANSWERS: Record<string, unknown> = {
  "claudeAccount.live.status": {
    accounts: [
      { id: "claude-account", label: "sam@finchmail.example" },
      { id: "claude-account-a", label: "sam@harborline.example" },
    ],
  },
  "workspace.models.live.list": {
    connections: [{ id: "claude-account-a", type: "claude-account" }],
    errors: [],
    models: [],
    routes: {},
  },
  "workspace.providerConfig.live.disabled": ["claude-account"],
};

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    { query: (path) => ANSWERS[path] },
  ),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

it.each([
  { note: "a subscription's limit", showsNote: false },
  { isAboutInstrument: true as const, note: "Instrument's", showsNote: true },
])(
  "shows $note stop beside a turned off account: $showsNote",
  async ({ isAboutInstrument, showsNote }) => {
    const note: ChatNote = {
      holdsSend: false,
      isAboutInstrument,
      rank: "stop",
      render: () => <p>stopped</p>,
    };
    renderWithProviders(
      <PromptInput
        draftKey={{
          chatId: ChatIdSchema.parse("2026-10-21-dishwashers"),
          scope: "chat",
        }}
        isLoading={false}
        modelURI={AIGatewayModelURI.Schema.parse(
          "anthropic/claude-sonnet-5.6?provider=claude-account&providerConfigId=claude-account",
        )}
        note={note}
        onModelChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(
      await screen.findByText("This Claude account is turned off"),
    ).toBeDefined();
    expect(await screen.findByText("sam@finchmail.example")).toBeDefined();
    expect(screen.queryByText("stopped") !== null).toBe(showsNote);
  },
);
