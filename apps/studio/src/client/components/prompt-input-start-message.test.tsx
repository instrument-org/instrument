import { NEW_SKILL_ASK } from "@/client/lib/new-skill-ask";
import { NO_MODELS_THERE } from "@/tests/model-elsewhere";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";

import { PromptInput, type PromptInputRef } from "./prompt-input";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

it("adds New Skill… from its own menu once, however often it is chosen", async () => {
  const box = createRef<PromptInputRef>();
  renderWithProviders(
    <PromptInput
      draftKey={{
        chatId: ChatIdSchema.parse("2026-10-21-receipts"),
        scope: "chat",
      }}
      isLoading={false}
      modelElsewhere={NO_MODELS_THERE}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onModelChange={() => undefined}
      onSubmit={() => undefined}
      ref={box}
    />,
  );
  act(() => {
    box.current?.insertText("Mine first.");
  });
  for (const _press of [1, 2]) {
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Add to this message" }),
      { key: "Enter" },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New Skill…" }),
    );
  }
  expect(box.current?.snapshot().prompt.trimEnd()).toBe(
    `Mine first. ${NEW_SKILL_ASK.trimEnd()}`,
  );
});
