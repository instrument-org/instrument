import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { type AttachedItem, PromptInput } from "./prompt-input";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const LENT = "/Users/sam/Library/Messages/Attachments/ab/photo.png";
const OWN = "/Users/sam/Downloads/photo.png";

/** What the box has of a file it is given, which lies at `path`. */
async function given(file: File, path: string) {
  vi.stubGlobal("api", { ...window.api, getFilePath: () => path });
  let items: AttachedItem[] = [];
  const { container } = renderWithProviders(
    <PromptInput
      draftKey={{
        chatId: ChatIdSchema.parse("2026-10-21-trip"),
        scope: "chat",
      }}
      isLoading={false}
      modelElsewhere={<span>Model</span>}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onItemsChange={(current) => {
        items = current;
      }}
      onModelChange={() => undefined}
      onSubmit={() => undefined}
    />,
  );
  const input = container.querySelector("input[type=file]");
  if (!input) {
    throw new Error("No file input");
  }
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => {
    expect(items).toHaveLength(1);
  });
  return items[0];
}

it.each([
  [
    "is copied from where it lies when that only lends it",
    LENT,
    { from: LENT },
  ],
  ["is its own bytes when it lies nowhere", "", {}],
])("a picture %s, with its preview", async (_case, path, from) => {
  const file = new File(["hi"], "photo.png", { type: "image/png" });
  const item = await given(file, path);
  expect(item).toMatchObject({
    source: { file, ...from },
    url: "data:image/png;base64,aGk=",
  });
  expect(item).not.toHaveProperty("path");
});

it("a picture of the person's own stays where it lies", async () => {
  const file = new File(["hi"], "photo.png", { type: "image/png" });
  const item = await given(file, OWN);
  expect(item).toMatchObject({ path: OWN });
  expect(item).not.toHaveProperty("source");
});
