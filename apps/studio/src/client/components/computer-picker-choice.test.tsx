import { renderWithProviders } from "@/tests/render";
import {
  type AIGatewayModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { act, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import {
  type ChatModelConnection,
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
    connections: ["key-a", "key-b"],
    default: true,
    id: "claude-sonnet-5.5",
    name: "Sonnet",
    provider: "anthropic",
  },
  {
    choices,
    connections: ["key-b"],
    id: "claude-opus-5.5",
    name: "Opus",
    provider: "anthropic",
  },
];
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.devices.live"
          ? [
              { device: "here", name: "Here", thisDevice: true },
              ...["there", "laptop"].map((device) => ({
                connections: [
                  { id: "key-a", name: "Home", provider: "anthropic" },
                  {
                    account: "work",
                    id: "key-b",
                    name: "Work",
                    provider: "anthropic",
                  },
                ],
                device,
                models: listed,
                name: device,
                state: { since: 0, state: "awake", takesTurns: true },
                thisDevice: false,
              })),
            ]
          : undefined,
    },
  ),
}));

let picker: ReturnType<typeof useModelPickerThere>["pickerProps"];
let asked: ReturnType<typeof useModelPickerThere>["model"];
function Composer({
  id = "there",
  ownConnection,
  runsOn = "there",
}: {
  id?: string;
  ownConnection?: ChatModelConnection;
  runsOn?: string;
}) {
  const choice = useComputerChoice(
    { id, scope: "transient" },
    { isElsewhere: true, runsOn },
  );
  const there = useModelPickerThere({
    choice,
    ownConnection,
    ownURI: undefined,
  });
  picker = there.pickerProps;
  asked = there.model;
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

it("asks for the account picked there, and none before a pick or on a computer it was not picked for", async () => {
  const { rerender } = renderWithProviders(<Composer id="accounts" />);
  await screen.findByText("Sonnet, default");
  expect(asked).toEqual({
    id: "claude-sonnet-5.5",
    name: "Sonnet",
    provider: "anthropic",
  });

  const onWork = picker.models?.find(
    ({ name, providerName }) => name === "Sonnet" && providerName === "Work",
  )?.uri;
  act(() => {
    if (onWork) {
      picker.onValueChange(onWork);
    }
  });
  expect(asked).toMatchObject({ connection: "key-b" });
  expect(picker.selectedModel?.providerName).toBe("Work");

  // The other computer's key-b is some other account.
  rerender(<Composer id="accounts" runsOn="laptop" />);
  expect(asked).toEqual({
    id: "claude-sonnet-5.5",
    name: "Sonnet",
    provider: "anthropic",
  });
});

it("shows the account the chat is on there, and leaves it to that computer until one is picked", async () => {
  renderWithProviders(
    <Composer id="own" ownConnection={{ account: "work", id: "key-a" }} />,
  );
  await screen.findByText("Sonnet, default");
  expect(picker.selectedModel?.providerName).toBe("Work");
  expect(asked).not.toHaveProperty("connection");
});
