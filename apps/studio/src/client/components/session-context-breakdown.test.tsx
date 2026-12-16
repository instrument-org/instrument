import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SessionContextBreakdown } from "./session-context-breakdown";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.session.live.contextBreakdown"
          ? {
              inputTokens: 30_000,
              parts: [
                { kind: "instructions", tokens: 8_000 },
                { kind: "messages", tokens: 7_000 },
                { kind: "toolResults", tokens: 15_000 },
              ],
              toolResults: [
                {
                  about: "hive-notes.md",
                  tokens: 12_000,
                  toolName: "read_file",
                },
                {
                  about: "example.com/honey",
                  tokens: 3_000,
                  toolName: "web_fetch",
                },
              ],
              turns: [{ label: "Sort out the hive notes", tokens: 7_000 }],
            }
          : undefined,
    },
  ),
}));

const params = {
  provider: "anthropic" as const,
  providerConfigId: AIProviderConfigIdSchema.parse("breakdown-test"),
};

const model = AIGatewayModel.Schema.parse({
  author: "anthropic",
  canonicalId: "fable-5",
  features: ["inputText", "outputText", "tools"],
  name: "Fable 5",
  params,
  providerId: "anthropic/fable-5",
  providerName: "Anthropic",
  tags: [],
  uri: AIGatewayModelURI.fromModel({
    author: "anthropic",
    canonicalId: AIGatewayModel.CanonicalIdSchema.parse("fable-5"),
    params,
  }),
});

describe("SessionContextBreakdown", () => {
  it("opens a part's list in place of the parts and comes back", async () => {
    renderWithProviders(
      <SessionContextBreakdown
        estimated={false}
        id={ChatIdSchema.parse("breakdown")}
        limit={100_000}
        model={model}
        selectedSessionId={StoreId.newSessionId()}
        tokens={30_000}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Tool results/ }),
    );
    expect(screen.getByText("hive-notes.md")).toBeDefined();
    expect(screen.queryByText("Free")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tool results" }));
    expect(screen.getByText("Free")).toBeDefined();
    expect(screen.queryByText("hive-notes.md")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Messages/ }));
    expect(screen.getByText("Sort out the hive notes")).toBeDefined();
  });
});
