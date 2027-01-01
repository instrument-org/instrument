import { renderInBrowser } from "@/tests/render-browser";
import {
  AIGatewayModel,
  AIGatewayModelURI,
} from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { findsMediaModels, MediaModelsPanel } from "./media-model-picker";
import { ModelPicker } from "./model-picker";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (path) => (path === "providerConfig.metadata.list" ? [] : null),
    },
  ),
}));

const params = {
  provider: "anthropic" as const,
  providerConfigId: AIProviderConfigIdSchema.parse("anthropic-key"),
};
const sonnet = AIGatewayModel.Schema.parse({
  author: "anthropic",
  canonicalId: "claude-sonnet-5.5",
  features: ["inputText", "outputText", "tools"],
  name: "Claude Sonnet 5.5",
  params,
  providerId: "anthropic/claude-sonnet-5.5",
  providerName: "Anthropic",
  tags: [],
  uri: AIGatewayModelURI.fromModel({
    author: "anthropic",
    canonicalId: AIGatewayModel.CanonicalIdSchema.parse("claude-sonnet-5.5"),
    params,
  }),
});

const imageURI = (model: string) =>
  AIGatewayModelURI.Schema.parse(
    `${model}?provider=instrument&providerConfigId=instrument`,
  );
const ours = (id: string, maker: string, name: string) => ({
  id: `instrument/${id}`,
  maker,
  name,
  params: {},
  uri: imageURI(`${maker}/${id}`),
});
const auto = ours("auto-image", "instrument", "Auto");
const chatgptImages = ours("chatgpt-image", "openai", "ChatGPT images");
const IMAGE_MODELS = [
  auto,
  chatgptImages,
  ours("nano-banana", "google", "Nano Banana"),
];

/** The image models picked, in order. */
const picks: string[] = [];
const onChatPick = vi.fn();

beforeEach(() => {
  picks.length = 0;
  onChatPick.mockReset();
});

/** The composer's picker as `prompt-input.tsx` wires it, with the image model held here. */
function ComposerPicker() {
  const [modelURI, setModelURI] = useState(auto.uri);
  return (
    <ModelPicker
      images={{
        finds: (query) => findsMediaModels(IMAGE_MODELS, query),
        panel: ({ lead, onClose, query }) => (
          <MediaModelsPanel
            kind="image"
            connections={[
              {
                displayName: "Instrument",
                id: "instrument",
                type: "instrument",
              },
            ]}
            errors={[]}
            initialQuery={query}
            isError={false}
            isLoading={false}
            isRetrying={false}
            lead={lead}
            modelURI={modelURI}
            models={IMAGE_MODELS}
            onAddProvider={vi.fn()}
            onClose={onClose}
            onPick={(uri) => {
              picks.push(uri);
              setModelURI(uri);
            }}
            onRetry={vi.fn()}
            onValueChange={vi.fn()}
          />
        ),
      }}
      models={[sonnet]}
      modelURI={sonnet.uri}
      onValueChange={onChatPick}
      selectedModel={sonnet}
    />
  );
}

async function openComposerPicker() {
  await renderInBrowser(<ComposerPicker />);
  await userEvent.click(page.getByRole("combobox", { name: "Model" }));
}

describe("the composer's model picker, with Images", () => {
  it("opens on Chat every time, after closing on Images", async () => {
    await openComposerPicker();
    await userEvent.click(page.getByRole("tab", { name: "Images" }));
    await expect
      .element(page.getByRole("combobox", { name: "Search image models" }))
      .toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("tab", { name: "Images" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("combobox", { name: "Model" }));

    await expect
      .element(page.getByRole("tab", { name: "Chat" }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(page.getByRole("combobox", { name: "Search models" }))
      .toBeVisible();
  });

  it("keeps the panel open on an image pick, with the check and the rail's line on the new model", async () => {
    await openComposerPicker();
    await userEvent.click(page.getByRole("tab", { name: "Images" }));
    await expect
      .element(page.getByRole("option", { name: "Auto Recommended (chosen)" }))
      .toBeVisible();

    await userEvent.click(page.getByRole("option", { name: "ChatGPT images" }));

    expect(picks).toEqual([chatgptImages.uri]);
    expect(onChatPick).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole("option", { name: "ChatGPT images (chosen)" }))
      .toBeVisible();
    await expect
      .element(
        page.getByRole("button", {
          name: "Instrument models (has the chosen model)",
        }),
      )
      .toMatchTextContent("ChatGPT images");
  });

  it("reaches the tabs from the search, and switches with the arrows without picking a model", async () => {
    await openComposerPicker();
    await expect
      .element(page.getByRole("combobox", { name: "Search models" }))
      .toHaveFocus();

    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(page.getByRole("tab", { name: "Chat" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{ArrowRight}");

    await expect
      .element(page.getByRole("combobox", { name: "Search image models" }))
      .toBeVisible();
    expect(onChatPick).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(picks).toEqual([chatgptImages.uri]);
  });

  it("offers Images when a Chat search finds only image models, taking the words along", async () => {
    await openComposerPicker();
    await userEvent.keyboard("banana");
    await userEvent.click(
      page.getByRole("button", { name: "Search in Images" }),
    );

    await expect
      .element(page.getByRole("combobox", { name: "Search image models" }))
      .toHaveValue("banana");
    await expect
      .element(page.getByRole("option", { name: "Nano Banana" }))
      .toBeVisible();
  });
});

it("moves the image model to the same one on the account chosen, and keeps the panel up", async () => {
  const account = (id: string) => ({
    displayName: `sam@${id}.example`,
    id: AIProviderConfigIdSchema.parse(id),
    type: "grok-account" as const,
  });
  const imagine = (id: string) => ({
    id: `${id}/grok-imagine`,
    maker: "x-ai",
    name: "Grok Imagine",
    params: {},
    uri: AIGatewayModelURI.Schema.parse(
      `x-ai/grok-imagine?provider=grok-account&providerConfigId=${id}`,
    ),
  });
  const onPick = vi.fn();
  const onValueChange = vi.fn();
  await renderInBrowser(
    <MediaModelsPanel
      connections={[account("finchmail"), account("harborline")]}
      errors={[]}
      isError={false}
      isLoading={false}
      isRetrying={false}
      kind="image"
      modelURI={imagine("finchmail").uri}
      models={[imagine("finchmail"), imagine("harborline")]}
      onAddProvider={vi.fn()}
      onClose={vi.fn()}
      onPick={onPick}
      onRetry={vi.fn()}
      onValueChange={onValueChange}
    />,
  );
  await userEvent.click(
    page.getByRole("button", { name: "Account: sam@finchmail.example" }),
  );
  await userEvent.click(
    page.getByRole("menuitemcheckbox", { name: "sam@harborline.example" }),
  );
  expect(onValueChange.mock.calls).toEqual([[imagine("harborline").uri]]);
  // Settings' picker closes on a pick.
  expect(onPick).not.toHaveBeenCalled();
});
