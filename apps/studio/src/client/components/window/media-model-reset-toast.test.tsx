import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { MediaModelResetToast } from "./media-model-reset-toast";

const mocks = vi.hoisted(() => ({
  openSettings: vi.fn(),
  toast: vi.fn(),
}));

vi.mock(import("@/client/rpc/client"), async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      imageModels: {
        live: {
          reset: {
            // One reset, then a stream that stays open.
            call: () =>
              Promise.resolve(
                (async function* () {
                  yield await Promise.resolve({
                    fallback: {
                      connection: "OpenRouter",
                      model: "GPT Image 2.6 Flare",
                      uri: "openai/gpt-image-2.6-flare?provider=openrouter&providerConfigId=o",
                    },
                    removed: {
                      connection: "Grok account",
                      model: "Grok Imagine 2.0",
                    },
                  });
                  await new Promise(() => {});
                })(),
              ),
          },
        },
      },
    },
  }),
}));
vi.mock(import("@/client/lib/toast"), () => ({
  // `as`: only the call the toast makes.
  toast: mocks.toast as never,
}));
vi.mock(import("@/client/atoms/settings-modal"), () => ({
  openSettings: mocks.openSettings,
}));

it("says the image model changed, naming the next one, with Change opening its row", async () => {
  render(<MediaModelResetToast kind="image" />);

  await vi.waitFor(() => {
    expect(mocks.toast).toHaveBeenCalledWith("Image model changed", {
      action: { label: "Change", onClick: expect.any(Function) },
      lead: expect.anything(),
      line: "GPT Image 2.6 Flare on OpenRouter",
    });
  });
  const [, { action }] = mocks.toast.mock.lastCall as [
    string,
    { action: { onClick: () => void } },
  ];
  action.onClick();
  expect(mocks.openSettings).toHaveBeenCalledWith({ setting: "image-model" });
});
