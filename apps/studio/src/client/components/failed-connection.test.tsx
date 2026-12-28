import { manageProviderModalAtom } from "@/client/atoms/manage-provider-modal";
import { pageRequestAtom } from "@/client/atoms/page-requests";
import { type ListFailure } from "@/client/lib/list-failure-words";
import { renderWithDefaultStore } from "@/tests/render";
import { AIProviderConfigIdSchema, OUR_MODELS } from "@instrument-org/shared";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";

import { FailedConnection } from "./model-picker";

const SAVED = vi.hoisted(() => ({ id: "saved-key", type: "openrouter" }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      providerConfig: {
        live: {
          list: {
            experimental_liveOptions: () => ({
              initialData: [SAVED],
              queryFn: () => Promise.resolve([SAVED]),
              queryKey: ["providerConfig"],
            }),
          },
        },
      },
    },
  }),
}));

const id = AIProviderConfigIdSchema.parse(SAVED.id);
const entry = {
  id,
  isOurs: false,
  name: "OpenRouter",
  provider: "openrouter",
} as const;
const failureOf = (reason: ListFailure["reason"]): ListFailure => ({
  config: { id, type: "openrouter" },
  message: "no list",
  reason,
});

it.each([
  {
    button: "Replace key",
    reason: "refused",
    replacesKey: true,
    text: "OpenRouter didn’t accept this key",
  },
  {
    button: "Manage",
    reason: "unreachable",
    replacesKey: false,
    text: "Couldn’t reach OpenRouter",
  },
] as const)(
  "opens the saved key’s sheet from $button, closing the picker",
  async ({ button, reason, replacesKey, text }) => {
    const onOpenLink = vi.fn();
    renderWithDefaultStore(
      <FailedConnection
        entry={entry}
        failure={failureOf(reason)}
        onOpenLink={onOpenLink}
        onRetry={vi.fn()}
      />,
    );
    screen.getByText(text);
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => {
      expect(getDefaultStore().get(manageProviderModalAtom)).toMatchObject({
        config: SAVED,
        replacesKey,
      });
    });
    expect(onOpenLink).toHaveBeenCalledTimes(1);
  },
);

it("takes no second try while the first is under way", () => {
  const onRetry = vi.fn();
  renderWithDefaultStore(
    <FailedConnection
      entry={{ ...entry, isLoading: true }}
      failure={failureOf("unknown")}
      onOpenLink={vi.fn()}
      onRetry={onRetry}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).not.toHaveBeenCalled();
});

const OURS = AIProviderConfigIdSchema.parse(OUR_MODELS.providerType);

it("opens the account when Instrument's own models didn't load, closing the picker", () => {
  const onOpenLink = vi.fn();
  renderWithDefaultStore(
    <FailedConnection
      entry={{
        id: OURS,
        isOurs: true,
        name: "Instrument",
        provider: OUR_MODELS.providerType,
      }}
      failure={{
        config: { id: OURS, type: OUR_MODELS.providerType },
        message: "Refused",
        reason: "refused",
      }}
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
