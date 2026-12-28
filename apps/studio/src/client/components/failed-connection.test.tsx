import { manageProviderModalAtom } from "@/client/atoms/manage-provider-modal";
import { pageRequestAtom } from "@/client/atoms/page-requests";
import { renderWithDefaultStore } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { OUR_MODELS } from "@instrument-org/shared";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";

import { FailedConnection } from "./model-picker";

const SAVED = vi.hoisted(() => ({ id: "saved-key", type: "openrouter" }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    providerConfig: {
      live: {
        list: {
          experimental_liveOptions: () => ({
            queryFn: () => Promise.resolve([SAVED]),
            queryKey: ["providerConfig"],
          }),
        },
      },
    },
  }),
}));

it("manages the saved key whose models didn't load, closing the picker", async () => {
  const onOpenLink = vi.fn();
  renderWithDefaultStore(
    <FailedConnection
      error={{
        config: {
          displayName: "OpenRouter",
          id: SAVED.id,
          type: "openrouter",
        } as Parameters<typeof FailedConnection>[0]["error"]["config"], // Its id is branded.
        message: "Refused",
      }}
      isOurs={false}
      onOpenLink={onOpenLink}
      onRetry={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
  expect(getDefaultStore().get(manageProviderModalAtom)?.config).toEqual(SAVED);
  expect(onOpenLink).toHaveBeenCalledTimes(1);
});

it("opens the account when Instrument's own models didn't load, closing the picker", () => {
  const onOpenLink = vi.fn();
  renderWithDefaultStore(
    <FailedConnection
      error={{
        config: {
          displayName: "Instrument",
          id: OUR_MODELS.providerType,
          type: OUR_MODELS.providerType,
        } as Parameters<typeof FailedConnection>[0]["error"]["config"], // Its id is branded.
        message: "Refused",
      }}
      isOurs
      onOpenLink={onOpenLink}
      onRetry={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Check account" }));
  expect(getDefaultStore().get(pageRequestAtom)).toEqual({
    settings: { tab: "Account" },
  });
  expect(onOpenLink).toHaveBeenCalledTimes(1);
});
