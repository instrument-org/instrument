import { renderWithProviders } from "@/tests/render";
import { waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useMoveDismissalsFromThisComputer } from "./dismissals-from-this-computer";

const setDismissals = vi.fn(async (_input: unknown) => undefined);

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      dismissals: {
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: async () => ({ "model-offer/sonnet>opus": { at: 1 } }),
              queryKey: ["dismissals"],
            }),
          },
        },
        set: {
          mutationOptions: () => ({ mutationFn: setDismissals }),
        },
      },
    },
  }),
}));

const STORAGE_KEY = "studio.dismissed-model-offers.v1";

function Mover() {
  useMoveDismissalsFromThisComputer();
  return null;
}

afterEach(() => {
  localStorage.clear();
  setDismissals.mockClear();
});

it("moves this computer's set-aside offers into the store, keeping the store's own, and clears them here", async () => {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(["sonnet>opus", "haiku>sonnet"]),
  );

  renderWithProviders(<Mover />);

  await waitFor(() => {
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
  expect(setDismissals).toHaveBeenCalledTimes(1);
  expect(setDismissals.mock.calls[0]?.[0]).toEqual({
    dismissals: { "model-offer/haiku>sonnet": { at: expect.any(Number) } },
  });
});
