import { renderWithProviders } from "@/tests/render";
import {
  type AIGatewayModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { act, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import {
  type ListedModel,
  useComputerChoice,
  useModelPickerThere,
} from "./computer-picker";

const choices: AIGatewayModel.Choices = {
  efforts: [
    { id: "low", label: "Low" },
    { id: "high", label: "High" },
  ],
};
const listed: ListedModel[] = [
  {
    choices,
    default: true,
    id: "claude-sonnet-5.5",
    name: "Sonnet",
    provider: "anthropic",
  },
  { choices, id: "claude-opus-5.5", name: "Opus", provider: "anthropic" },
];
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.devices.live"
          ? [
              { device: "here", name: "Here", thisDevice: true },
              {
                device: "there",
                models: listed,
                name: "There",
                state: { since: 0, state: "awake", takesTurns: true },
                thisDevice: false,
              },
            ]
          : undefined,
    },
  ),
}));

let picker: ReturnType<typeof useModelPickerThere>["pickerProps"];
function Composer() {
  const choice = useComputerChoice(
    { id: "there", scope: "transient" },
    { isElsewhere: true, runsOn: "there" },
  );
  picker = useModelPickerThere({ choice, ownURI: undefined }).pickerProps;
  return `${picker.selectedModel?.name ?? "None"}, ${picker.choice?.effort ?? "default"}`;
}

it("keeps an effort chosen for the other computer's model until another is picked", async () => {
  renderWithProviders(<Composer />);
  await screen.findByText("Sonnet, default");
  const high: ModelChoice = ModelChoiceSchema.parse({
    effort: "high",
    model: "claude-sonnet-5.5",
    provider: "anthropic",
  });
  // The model shown is that computer's default, which nobody picked.
  act(() => {
    picker.onChoiceChange(high);
  });
  expect(screen.getByText("Sonnet, high")).toBeDefined();

  const pick = (name: string) => {
    const uri = picker.models?.find((model) => model.name === name)?.uri;
    act(() => {
      if (uri) {
        picker.onValueChange(uri);
      }
    });
  };
  pick("Sonnet");
  expect(screen.getByText("Sonnet, high")).toBeDefined();
  pick("Opus");
  expect(screen.getByText("Opus, default")).toBeDefined();
});
