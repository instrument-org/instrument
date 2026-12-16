import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/tests/render";

import { PageDialogOver } from "./browser-page-dialog";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: {
      answerPageDialog: {
        mutationOptions: () => ({ mutationFn: () => Promise.resolve() }),
      },
    },
  }),
}));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("covers only what shows of a page a scroller cuts", () => {
  // A narrow split's side: the page is laid out wider than the side, which
  // scrolls it sideways and shows only its middle.
  const clip = new DOMRect(600, 48, 400, 760);
  // The box the dialog is placed over, as wide as the page.
  const slot = new DOMRect(464, 48, 768, 760);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-guest-clip")
        ? clip
        : this.getAttribute("aria-hidden") === "true"
          ? slot
          : new DOMRect();
    },
  );
  renderWithProviders(
    <div data-guest-clip="">
      <PageDialogOver
        dialog={{
          id: "d1",
          kind: "alert",
          message: "Saved",
          site: "example.com",
          targetId: browserTargetOf(StoreId.newTabId()),
        }}
        isVisible
      />
    </div>,
  );
  const over = screen.getByRole("dialog").closest<HTMLElement>(".fixed");
  expect(over?.style).toMatchObject({
    height: "760px",
    left: "600px",
    top: "48px",
    width: "400px",
  });
});
