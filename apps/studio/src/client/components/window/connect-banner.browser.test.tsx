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
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: () => Promise.resolve({ apps: [] }),
              queryKey: ["apps"],
            }),
          },
        },
        remove: { mutationOptions: mutation() },
        setUp: { mutationOptions: mutation() },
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
    expect(strip?.getBoundingClientRect().height).toBe(40);
  });
});
