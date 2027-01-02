import { type CatalogEntry } from "@/client/components/window/app-website";
import { renderInBrowser } from "@/tests/render-browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { AppsStep } from "./apps";

const entry = (slug: string, name: string, rank: number): CatalogEntry => ({
  authMethods: [],
  category: "notes",
  description: "",
  domain: `${slug}.example`,
  hasAccounts: true,
  icon: undefined,
  interfaces: [],
  name,
  offeredHere: true,
  offersAnotherAccount: true,
  otherWays: [],
  rank,
  signInKind: "sign-in",
  slug,
  tagline: "",
  tier: "featured",
});

vi.mock("@/client/hooks/use-decision", () => ({
  useDecisionModelAvailable: () => false,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) => {
        switch (route) {
          case "apps.live.catalog": {
            return [entry("notion", "Notion", 1), entry("slack", "Slack", 2)];
          }
          case "apps.onThisMac": {
            return [];
          }
          case "workspace.apps.live.list": {
            return { apps: [], invalid: [], toSetUp: [] };
          }
          default: {
            return undefined;
          }
        }
      },
    },
  ),
}));

const search = () => page.getByRole("textbox", { name: "Search apps" });

describe("AppsStep in a browser", () => {
  beforeEach(async () => {
    await renderInBrowser(
      <AppsStep
        hold={vi.fn()}
        isLast={false}
        isNewStepOnly={false}
        onContinue={vi.fn()}
        onFinish={vi.fn()}
        step="apps"
      />,
    );
  });

  it("starts the next search with what is typed after an app is picked", async () => {
    await userEvent.fill(search(), "slack");
    await userEvent.click(page.getByRole("checkbox", { name: "Slack" }));
    await userEvent.keyboard("notion");
    await expect.element(search()).toHaveValue("notion");
    await userEvent.click(page.getByRole("checkbox", { name: "Notion" }));
    await userEvent.clear(search());
    await expect
      .element(page.getByRole("checkbox", { name: "Slack" }))
      .toBeChecked();
  });

  it("keeps the caret in the search when a category is clicked", async () => {
    await userEvent.click(
      page.getByRole("button", { name: "Calendar & meetings" }),
    );
    await userEvent.keyboard("slack");
    await expect.element(search()).toHaveValue("slack");
  });
});
