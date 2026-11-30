import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectBanner } from "./connect-banner";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    apps: vi.fn<() => Promise<unknown>>(),
    connectBannerAt: vi.fn<() => Promise<unknown>>(),
    connectBannerShown: vi.fn<(input: object) => Promise<unknown>>(),
    markWebSignedIn: vi.fn<(input: object) => Promise<unknown>>(),
    setUp: vi.fn<(input: object) => Promise<unknown>>(),
    startOAuth: vi.fn<(input: object) => Promise<unknown>>(),
  },
}));

vi.mock("@/client/rpc/client", () => {
  const mutation =
    (mutationFn: (input: object) => Promise<unknown>) =>
    (options: object = {}) => ({ ...options, mutationFn });
  return {
    rpcClient: {
      apps: {
        connectBannerAt: {
          queryOptions: (options: { input: unknown }) => ({
            ...options,
            queryFn: mocks.connectBannerAt,
            queryKey: ["connectBannerAt", options.input],
          }),
        },
        connectBannerShown: {
          mutationOptions: mutation(mocks.connectBannerShown),
        },
        live: {
          list: {
            experimental_liveOptions: () => ({
              queryFn: mocks.apps,
              queryKey: ["apps"],
            }),
          },
        },
        markWebSignedIn: { mutationOptions: mutation(mocks.markWebSignedIn) },
        setUp: { mutationOptions: mutation(mocks.setUp) },
        startOAuth: { mutationOptions: mutation(mocks.startOAuth) },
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
        setSuggestApps: {
          mutationOptions: mutation(() => Promise.resolve()),
        },
      },
    },
  };
});

const COSTCO = {
  benefit: "check orders, find receipts and see your renewal date",
  host: "www.costco.com",
  name: "Costco",
  signInKind: "web",
  site: "https://costco.com",
  slug: "costco",
};

function banner(url: string, onOpen = vi.fn<(url: string) => void>()) {
  renderWithProviders(
    <ConnectBanner onOpen={onOpen} tabId="tab-1" url={url} />,
  );
  return onOpen;
}

describe("ConnectBanner", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.apps.mockResolvedValue({ apps: [] });
    mocks.connectBannerShown.mockResolvedValue(undefined);
    mocks.markWebSignedIn.mockResolvedValue(undefined);
  });

  it("says what connecting the service gets the person", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    banner("https://www.costco.com/");
    expect(
      await screen.findByText(
        "Connect Costco to check orders, find receipts and see your renewal date",
      ),
    ).toBeTruthy();
  });

  it("falls back to the plain line for a service with none of its own", async () => {
    mocks.connectBannerAt.mockResolvedValue({
      host: "app.intercom.com",
      name: "Intercom",
      signInKind: "sign-in",
      site: "https://intercom.com",
      slug: "intercom",
    });
    banner("https://app.intercom.com/a/inbox");
    expect(
      await screen.findByText("Connect Intercom to use it in your chats"),
    ).toBeTruthy();
  });

  it("connects a website on the press and leaves the page where it is", async () => {
    mocks.connectBannerAt.mockResolvedValue(COSTCO);
    mocks.setUp.mockResolvedValue({
      kind: "set-up",
      signsIn: true,
      slug: "costco",
    });
    // The app shows as waiting on a sign-in between the two calls.
    mocks.apps.mockResolvedValue({
      apps: [
        {
          name: "Costco",
          service: "costco",
          slug: "costco",
          status: "needs-sign-in",
          type: "web",
        },
      ],
    });
    const onOpen = banner("https://www.costco.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mocks.markWebSignedIn).toHaveBeenCalledWith(
        { slug: "costco" },
        expect.anything(),
      );
    });
    expect(mocks.setUp).toHaveBeenCalledWith(
      { slug: "costco" },
      expect.anything(),
    );
    expect(mocks.startOAuth).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });
});
