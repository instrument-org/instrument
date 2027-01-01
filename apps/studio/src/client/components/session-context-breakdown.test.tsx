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
  const counted = { inputTokens: 30_000, modelName: "Claude Haiku 5.5" };

  it("reads against the limit, says why it is there, and opens the details", async () => {
    const onShowDetails = vi.fn();
    renderWithProviders(
      <SessionContextBreakdown
        counted={{
          ...counted,
          limit: { reason: "priceStep", tokens: 85_000, window: 1_000_000 },
        }}
        id={ChatIdSchema.parse("breakdown")}
        model={model}
        onShowDetails={onShowDetails}
        selectedSessionId={StoreId.newSessionId()}
      />,
    );

    const toolResults = await screen.findByRole("button", {
      name: /Tool results/,
    });
    expect(screen.getByText("35%")).toBeDefined();
    expect(
      screen.getByText(
        "Claude Haiku 5.5 fits 1M tokens. Older messages are trimmed at 85K tokens, before longer requests cost more.",
      ),
    ).toBeDefined();
    // Every message carries the instructions alone here; the chat adds the rest.
    expect(screen.getByText("Every message").nextSibling?.textContent).toBe(
      "8K",
    );
    expect(screen.getByText("This chat").nextSibling?.textContent).toBe("22K");
    expect(screen.getByText("Free").nextSibling?.textContent).toBe("55K");

    fireEvent.click(toolResults);
    fireEvent.click(screen.getByRole("button", { name: /Show details/ }));
    expect(onShowDetails).toHaveBeenCalledTimes(2);
  });

  it("divides the total where the provider shares no limit", async () => {
    renderWithProviders(
      <SessionContextBreakdown
        counted={counted}
        id={ChatIdSchema.parse("breakdown")}
        model={model}
        onShowDetails={vi.fn()}
        selectedSessionId={StoreId.newSessionId()}
      />,
    );

    await screen.findByRole("button", { name: /Tool results/ });
    expect(
      screen.getByText("This provider doesn’t share model limits."),
    ).toBeDefined();
    expect(screen.queryByText("Free")).toBeNull();
    expect(screen.getByText("30K")).toBeDefined();
  });

  it("never reads past the limit, and names a next model with another limit", async () => {
    renderWithProviders(
      <SessionContextBreakdown
        counted={{
          inputTokens: 120_000,
          limit: { reason: "replyReserve", tokens: 100_000 },
          modelName: "Claude Sonnet 5.5",
          nextModel: {
            limit: { reason: "priceStep", tokens: 85_000 },
            name: "Auto",
          },
        }}
        id={ChatIdSchema.parse("breakdown")}
        model={model}
        onShowDetails={vi.fn()}
        selectedSessionId={StoreId.newSessionId()}
      />,
    );

    await screen.findByRole("button", { name: /Tool results/ });
    expect(screen.getByText("100%")).toBeDefined();
    expect(
      screen.getByText(
        "Your next message goes to Auto, which trims older messages at 85K tokens.",
      ),
    ).toBeDefined();
  });
});
