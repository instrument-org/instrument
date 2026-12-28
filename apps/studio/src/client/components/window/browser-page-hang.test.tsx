import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/tests/render";

import { PageHangDialog } from "./browser-page-hang";

const { reload, wait } = vi.hoisted(() => ({
  reload: vi.fn(() => Promise.resolve()),
  wait: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: {
      reloadHungPage: { mutationOptions: () => ({ mutationFn: reload }) },
      waitForHungPage: { mutationOptions: () => ({ mutationFn: wait }) },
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
  vi.clearAllMocks();
});

it("asks over the page from the window's top, and Return waits", async () => {
  const { container } = renderWithProviders(
    <PageHangDialog
      isVisible
      pageUrl="https://forum.example/thread/4"
      targetId={browserTargetOf(StoreId.newTabId())}
    />,
  );
  const question = screen.getByRole("alertdialog");
  // On the body a layer above the page, which stays in view under it, not
  // in the panel's own stack, which the page is drawn over.
  expect(container.contains(question)).toBe(false);
  expect(question.closest(".fixed")).not.toBeNull();
  expect(question.textContent).toBe(
    "This page isn’t respondingYou can wait for forum.example to respond, or reload the page. Reloading loses anything you typed on it.ReloadWait↩",
  );
  // Return presses the focused button.
  const waitButton = screen.getByRole("button", { name: "Wait" });
  expect(document.activeElement).toBe(waitButton);
  fireEvent.click(waitButton);
  await vi.waitFor(() => {
    expect(wait).toHaveBeenCalledOnce();
  });
  expect(reload).not.toHaveBeenCalled();
});
