import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { ConnectBanner } from "./connect-banner";

const SENTENCE = "Add Substack to your Instrument apps to use it in your chats";

vi.mock("@/client/hooks/use-connected-plans", () => ({
  useConnectedPlans: () => undefined,
  usePlanStanding: () => undefined,
}));

vi.mock("@/client/rpc/client", async () => {
  const mutation =
    () =>
    (options: object = {}) => ({
      ...options,
      mutationFn: () => Promise.resolve(),
    });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      apps: {
        connectBannerAt: {
          queryOptions: (options: { input: unknown }) => ({
            ...options,
            queryFn: () =>
              Promise.resolve({
                benefit: "find your subscriptions and saved posts",
                host: "substack.com",
                name: "Substack",
                signInKind: "web",
                site: "https://substack.com",
                slug: "substack",
              }),
            queryKey: ["connectBannerAt", options.input],
          }),
        },
        connectBannerFailed: { mutationOptions: mutation() },
        connectBannerShown: { mutationOptions: mutation() },
      },
      workspace: {
        apps: {
          live: {
            list: {
              experimental_liveOptions: () => ({
                queryFn: () => Promise.resolve({ apps: [], commandLines: [] }),
                queryKey: ["apps"],
              }),
            },
          },
          remove: { mutationOptions: mutation() },
          setUp: { mutationOptions: mutation() },
        },
      },
      preferences: {
        live: {
          get: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve({ suggestApps: true }),
              queryKey: ["preferences"],
            }),
          },
        },
      },
    }),
  };
});

describe("the add strip's line", () => {
  it.each([
    [1200, SENTENCE],
    [440, "Add Substack to your apps"],
  ])("at %ipx wide reads %s on one line", async (width, line) => {
    await renderInBrowser(
      <div style={{ width }}>
        <ConnectBanner tabId="tab-1" url="https://substack.com/inbox" />
      </div>,
    );
    await expect
      .element(page.getByRole("button", { name: "Add" }))
      .toBeVisible();
    await expect.element(page.getByText(line, { exact: true })).toBeVisible();
    const strip = page.getByRole("button", { name: "Add" }).element()
      .parentElement?.parentElement;
    expect(strip?.getBoundingClientRect().height).toBe(24);
    expect(strip?.parentElement?.getBoundingClientRect().height).toBe(40);
  });

  it("keeps Add beside the words, centered, and takes the whole sentence back as it widens", async () => {
    const at = (width: number) => (
      <div data-testid="pane" style={{ width }}>
        <ConnectBanner tabId="tab-1" url="https://substack.com/inbox" />
      </div>
    );
    const { rerender } = await renderInBrowser(at(440));
    await expect
      .element(page.getByText("Add Substack to your apps", { exact: true }))
      .toBeVisible();
    await rerender(at(1200));
    const words = page.getByText(SENTENCE, { exact: true });
    await expect.element(words).toBeVisible();
    const box = (element: Element) => element.getBoundingClientRect();
    const add = box(page.getByRole("button", { name: "Add" }).element());
    expect(add.left - box(words.element()).right).toBeLessThan(24);
    const row = page.getByRole("button", { name: "Add" }).element()
      .parentElement?.parentElement;
    const [icon, buttons] = [row?.firstElementChild, row?.lastElementChild];
    if (!icon || !buttons) {
      throw new Error("The strip has no icon or buttons");
    }
    const pane = box(page.getByTestId("pane").element());
    expect(box(icon).left - pane.left).toBeCloseTo(
      pane.right - box(buttons).right,
      0,
    );
  });
});
