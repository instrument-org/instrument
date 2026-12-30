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

const isPickerOpen = () =>
  screen
    .getByRole("combobox", { hidden: true, name: "Model" })
    .getAttribute("aria-expanded") === "true";

it("opens the other computer's picker when asked, and not this one's on the way back", () => {
  const box = createRef<PromptInputRef>();
  const composer = (isElsewhere: boolean) => (
    <PromptInput
      draftKey={{
        chatId: ChatIdSchema.parse("2026-10-21-dishwashers"),
        scope: "chat",
      }}
      isLoading={false}
      modelElsewhere={isElsewhere ? NO_MODELS_THERE : undefined}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onModelChange={() => undefined}
      onSubmit={() => undefined}
      ref={box}
    />
  );
  const { rerender } = renderWithProviders(composer(true));
  act(() => {
    box.current?.openModelPicker();
  });
  expect(isPickerOpen()).toBe(true);

  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
  });
  expect(isPickerOpen()).toBe(false);
  rerender(composer(false));
  expect(isPickerOpen()).toBe(false);
});
