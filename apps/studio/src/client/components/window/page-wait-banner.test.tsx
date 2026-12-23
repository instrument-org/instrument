import { renderWithProviders } from "@/tests/render";
import { type WindowTab } from "@/shared/window/window-tab";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PageWaitBanner } from "./page-wait-banner";

const { usePageWait } = vi.hoisted(() => ({ usePageWait: vi.fn() }));

vi.mock("./page-wait", () => ({ usePageWait }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      permissions: {
        answer: {
          mutationOptions: (options: object) => ({
            ...options,
            mutationFn: () => Promise.resolve(),
          }),
        },
      },
    },
  }),
}));

const ask = {
  answerable: true,
  askers: [{ title: "Sign in to Acme" }],
  id: "ask-1",
  target: "t1",
};

function show() {
  renderWithProviders(
    <PageWaitBanner
      askingChat={ChatIdSchema.parse("help-desk-pricing")}
      // The banner reads only the tab's id.
      tab={{ id: "tab-1" } as WindowTab}
    >
      <div>App offer</div>
    </PageWaitBanner>,
  );
}

describe("PageWaitBanner", () => {
  beforeEach(() => {
    usePageWait.mockReset();
  });

  it("shows a chat's request in place of the page's offer", () => {
    usePageWait.mockReturnValue(ask);
    show();
    expect(screen.getByText("Sign in to Acme")).toBeDefined();
    expect(screen.queryByText("App offer")).toBeNull();
  });

  it("leaves the offer up when no ask is open, or another computer answers it", () => {
    usePageWait.mockReturnValue({ ...ask, answerable: false });
    show();
    expect(screen.getByText("App offer")).toBeDefined();
    expect(screen.queryByText("Sign in to Acme")).toBeNull();
  });
});
