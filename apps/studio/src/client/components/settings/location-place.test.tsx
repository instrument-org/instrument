import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../../tests/render";
import { LocationPlace } from "./location-place";

const lookUp = vi.fn<() => Promise<unknown>>();
const kept = vi.fn<() => Promise<unknown>>();

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    approximateLocation: {
      get: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: lookUp,
        }),
      },
      kept: {
        queryKey: () => ["approximateLocation", "kept"],
        queryOptions: () => ({
          queryFn: kept,
          queryKey: ["approximateLocation", "kept"],
        }),
      },
    },
  }),
}));

const LISBON = { city: "Lisbon", country: "PT" };

describe("LocationPlace", () => {
  it("shows the place a lookup this run found, without looking up", async () => {
    lookUp.mockReset();
    kept.mockResolvedValue({ looked: true, place: LISBON });
    renderWithProviders(<LocationPlace />);
    expect(await screen.findByText("Near Lisbon, Portugal")).toBeDefined();
    expect(lookUp).not.toHaveBeenCalled();
  });

  it.each([
    [LISBON, "Near Lisbon, Portugal"],
    [null, "Couldn’t find a location"],
  ])(
    "with no lookup this run, looks up only on Check, then shows %o as %s",
    async (found, shown) => {
      lookUp.mockReset().mockResolvedValue(found);
      kept.mockResolvedValue({ looked: false, place: null });
      renderWithProviders(<LocationPlace />);
      const check = await screen.findByRole("button", { name: "Check" });
      expect(lookUp).not.toHaveBeenCalled();
      fireEvent.click(check);
      expect(await screen.findByText(shown)).toBeDefined();
      expect(lookUp).toHaveBeenCalledOnce();
    },
  );

  it("says it found nothing when the lookup fails", async () => {
    lookUp.mockReset().mockRejectedValue(new Error("offline"));
    kept.mockResolvedValue({ looked: false, place: null });
    renderWithProviders(<LocationPlace />);
    fireEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(await screen.findByText("Couldn’t find a location")).toBeDefined();
  });
});
