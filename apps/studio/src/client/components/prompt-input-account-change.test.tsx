import type { ModelPicker } from "@/client/components/model-picker";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

const uriOn = (account: string, model = "claude-sonnet-5.6") =>
  AIGatewayModelURI.Schema.parse(
    `anthropic/${model}?provider=claude-account&providerConfigId=${account}`,
  );
const WORK = uriOn("work");
const WORK_HAIKU = uriOn("work", "claude-haiku-5.5");

// The picker is its own to test: here, a button for an account and one for a model.
vi.mock("@/client/components/model-picker", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/client/components/model-picker")
  >()),
  ModelPicker: ({
    onAccountChange,
    onValueChange,
  }: ComponentProps<typeof ModelPicker>) => (
    <>
      <button
        onClick={() => {
          onAccountChange?.(WORK, { choice: undefined });
        }}
        type="button"
      >
        Account
      </button>
      <button
        onClick={() => {
          onValueChange(WORK_HAIKU);
        }}
        type="button"
      >
        Model
      </button>
    </>
  ),
}));

const { PromptInput } = await import("./prompt-input");

it("runs a stopped turn on a model picked from the note's Change model, and not on an account chosen on the way", () => {
  const onModelChange = vi.fn();
  const onContinue = vi.fn();
  renderWithProviders(
    <PromptInput
      draftKey={{
        chatId: ChatIdSchema.parse("2026-10-21-dishwashers"),
        scope: "chat",
      }}
      isLoading={false}
      modelURI={uriOn("home")}
      note={{
        holdsSend: false,
        rank: "stop",
        render: ({ openModelPicker }) => (
          <button
            onClick={() => {
              openModelPicker(onContinue);
            }}
            type="button"
          >
            Change model
          </button>
        ),
      }}
      onModelChange={onModelChange}
      onSubmit={() => undefined}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Change model" }));
  fireEvent.click(screen.getByRole("button", { name: "Account" }));
  expect(onModelChange).toHaveBeenLastCalledWith(WORK, undefined);
  expect(onContinue).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  expect(onContinue).toHaveBeenCalledWith(WORK_HAIKU);
});
