import { renderInBrowser } from "@/tests/render-browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { expect, it, vi } from "vitest";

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

// The page writes the message, so nothing it writes may push the answers, or
// the name of the site asking, out of reach.
it.each([
  { message: "Prices changed.\n\n".repeat(200), name: "many lines" },
  { message: "x".repeat(4000), name: "one word with no break in it" },
])("keeps a dialog with $name inside the page", async ({ message }) => {
  const screen = await renderInBrowser(
    <div style={{ height: 300, position: "relative", width: 360 }}>
      <PageDialogOver
        dialog={{
          id: "d1",
          kind: "confirm",
          message,
          site: "shop.example",
          targetId: browserTargetOf(StoreId.newTabId()),
        }}
        inFloatingHost
        isVisible
      />
    </div>,
  );
  const page = screen.container.firstElementChild?.getBoundingClientRect();
  for (const part of [
    screen.getByText("From “shop.example”:"),
    screen.getByRole("button", { name: "Cancel" }),
    screen.getByRole("button", { name: "OK" }),
  ]) {
    const box = part.element().getBoundingClientRect();
    expect(box.height).toBeGreaterThan(0);
    expect(box.top).toBeGreaterThanOrEqual(page?.top ?? Infinity);
    expect(box.bottom).toBeLessThanOrEqual(page?.bottom ?? 0);
    expect(box.right).toBeLessThanOrEqual(page?.right ?? 0);
  }
});
