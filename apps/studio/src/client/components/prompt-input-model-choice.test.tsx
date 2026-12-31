import { renderWithProviders } from "@/tests/render";
import {
  AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { act } from "@testing-library/react";
import { type ComponentProps } from "react";
import { expect, it, vi } from "vitest";

import { type ModelPicker } from "./model-picker";
import { PromptInput } from "./prompt-input";

const picker = vi.hoisted(() => ({
  props: undefined as unknown,
}));
vi.mock("./model-picker", () => ({
  ModelPicker: (props: unknown) => {
    picker.props = props;
    return null;
  },
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

const uri = (model: string) =>
  AIGatewayModelURI.Schema.parse(
    `openai/${model}?provider=openai&providerConfigId=key`,
  );
const high = (model: string) =>
  ModelChoiceSchema.parse({ effort: "high", model, provider: "openai" });

it.each<{
  picked?: { choice: ModelChoice | undefined };
  saved: ModelChoice | undefined;
  to: string;
  what: string;
}>([
  {
    picked: { choice: high("gpt-6") },
    saved: high("gpt-6"),
    to: "gpt-6",
    what: "another model with the effort picked on its row",
  },
  { saved: undefined, to: "gpt-6", what: "another model on its defaults" },
  {
    saved: high("gpt-5.5"),
    to: "gpt-5.5",
    what: "the same model with the effort it has",
  },
])("changes to $what in one call", ({ picked, saved, to }) => {
  const onModelChange = vi.fn();
  const onModelChoiceChange = vi.fn();
  renderWithProviders(
    <PromptInput
      draftKey={{ id: "choice", scope: "transient" }}
      isLoading={false}
      modelChoice={high("gpt-5.5")}
      modelURI={uri("gpt-5.5")}
      onModelChange={onModelChange}
      onModelChoiceChange={onModelChoiceChange}
      onSubmit={() => undefined}
    />,
  );
  act(() => {
    // `as`: the stand-in above keeps the props it was given.
    (picker.props as ComponentProps<typeof ModelPicker>).onValueChange(
      uri(to),
      picked,
    );
  });
  expect(onModelChange).toHaveBeenCalledExactlyOnceWith(uri(to), saved);
  expect(onModelChoiceChange).not.toHaveBeenCalled();
});
