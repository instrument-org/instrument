import {
  manageProvider,
  manageProviderModalAtom,
} from "@/client/atoms/manage-provider-modal";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import { renderWithDefaultStore } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";

import { ManageProviderModal } from "./manage-provider-modal";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    providerConfig: {
      metadata: {
        list: {
          call: () =>
            Promise.resolve([
              {
                api: { defaultBaseURL: "https://example.com" },
                canAddManually: true,
                description: "Example models",
                mediaModels: {},
                name: "OpenRouter",
                requiresAPIKey: true,
                tags: [],
                type: "openrouter",
              },
            ]),
        },
      },
    },
  }),
}));

const config = {
  id: "saved-key",
  maskedApiKey: "sk-…3kQ9",
  type: "openrouter",
} as ClientAIProviderConfig; // Its id is branded.

it("opens on the saved key, or on the field for a new one", async () => {
  renderWithDefaultStore(<ManageProviderModal />);
  act(() => {
    manageProvider(config);
  });
  const saved = await screen.findByLabelText<HTMLInputElement>("API key");
  expect(saved.value).toBe("sk-…3kQ9");
  fireEvent.click(screen.getByRole("button", { name: /^Cancel/ }));
  expect(getDefaultStore().get(manageProviderModalAtom)).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();

  act(() => {
    manageProvider(config, { replacesKey: true });
  });
  const replacing = await screen.findByLabelText<HTMLInputElement>("API key");
  expect(replacing.value).toBe("");
  expect(document.activeElement).toBe(replacing);
});
