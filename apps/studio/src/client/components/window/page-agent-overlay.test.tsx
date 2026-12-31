import { TooltipProvider } from "@/client/components/ui/tooltip";
import {
  type BrowserTargetId,
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PageAgentOverlay } from "./page-agent-overlay";

const page = browserTargetOf(StoreId.newTabId());
const chat = ChatIdSchema.parse("2026-12-02-garden");

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));
vi.mock("@/client/lib/favicon-url", () => ({ useScreenTheme: () => "light" }));
vi.mock("@/client/lib/popup-pool", () => ({ isPopupTarget: () => false }));
vi.mock("@/client/hooks/use-target-agent-activity", () => ({
  useTargetsAgentActivity: (targets: BrowserTargetId[]) =>
    new Map(targets.map((target) => [target, chat])),
}));
vi.mock("./hosted-page", () => ({ pageIdOfTab: () => page }));
vi.mock("./over-page", () => ({
  OverPage: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./page-wait", () => ({ usePageWait: () => undefined }));
vi.mock("./window-tabs", () => ({ useWindowTabs: () => ({ allTabs: [] }) }));

const animate = vi.fn();
beforeEach(() => {
  Element.prototype.animate = animate;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("shakes the chip once for a whole scroll of a page the agent is using, and again for the next", () => {
  render(
    <TooltipProvider>
      <PageAgentOverlay
        askingChat={undefined}
        hasKeyboard={false}
        tab={{ id: page, kind: "page", openedAt: 0 }}
      />
    </TooltipProvider>,
  );
  const overlay = screen.getByRole("status").parentElement?.parentElement;
  if (!overlay) {
    throw new Error("no overlay");
  }
  const wheelAt = (timeStamp: number) => {
    const wheel = new WheelEvent("wheel", { bubbles: true, deltaY: 20 });
    Object.defineProperty(wheel, "timeStamp", { value: timeStamp });
    fireEvent(overlay, wheel);
  };

  for (const at of [1000, 1016, 1150, 1330, 1500]) {
    wheelAt(at);
  }
  expect(animate).toHaveBeenCalledTimes(1);

  wheelAt(2000);
  expect(animate).toHaveBeenCalledTimes(2);
});
