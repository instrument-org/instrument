import { renderWithProviders } from "@/tests/render";
import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AppFront } from "./app-front";
import { WindowContext, type WindowContextValue } from "./context";
import { signInsDueAtom } from "./use-connect-from-directory";

const served = vi.hoisted(() => ({
  apps: [] as unknown[],
  catalog: [] as unknown[],
}));

// Every call the page makes answers with nothing, but the apps and the
// directory, which the test serves.
vi.mock("@/client/rpc/client", () => {
  const answers: Record<string, () => unknown> = {
    "apps.live.catalog": () => served.catalog,
    "apps.live.list": () => ({ apps: served.apps, invalid: [], toSetUp: [] }),
  };
  const at = (path: string[]): unknown =>
    new Proxy(() => {}, {
      apply: () => null,
      get: (_target, key) => {
        if (typeof key !== "string") {
          return;
        }
        const named = path.join(".");
        if (key === "experimental_liveOptions" || key === "queryOptions") {
          return () => ({
            queryFn: answers[named] ?? (() => null),
            queryKey: [named],
          });
        }
        if (key === "mutationOptions") {
          return (options: object = {}) => ({
            ...options,
            mutationFn: async () => null,
          });
        }
        if (key === "call") {
          return async () => null;
        }
        return at([...path, key]);
      },
    });
  return { rpcClient: at([]) };
});

const gmail = {
  authKind: "none",
  connection: { status: "connected", updatedAt: 1 },
  endpoint: "https://mail.google.com",
  hasCredential: false,
  keys: [],
  name: "Gmail",
  service: "gmail",
  signIn: "https://mail.google.com/mail/",
  slug: "gmail",
  status: "connected",
  type: "web",
};

describe("an account added beside another, removed from its own page", () => {
  // Add another account left the new account's sign-in due, which its row
  // never started; Remove disconnects before it removes, the page drew the
  // set-up card for that moment, and the due sign-in took the window to the
  // newest Gmail tab of any group.
  it("starts no sign-in as Remove takes it away", async () => {
    const openPage = vi.fn<WindowContextValue["openPage"]>(() => undefined);
    const showTab = vi.fn<NonNullable<WindowContextValue["showTab"]>>(
      () => true,
    );
    const appWindow = new Proxy(
      { browser: {}, openPage, openScreen: vi.fn(), showTab },
      { get: (target, key) => Reflect.get(target, key) },
    ) as unknown as WindowContextValue;
    served.catalog = [
      {
        authMethods: [],
        category: "communication",
        description: "",
        domain: "mail.google.com",
        examples: [],
        interfaces: [],
        name: "Gmail",
        signInKind: "web",
        slug: "gmail",
        tagline: "",
        tier: "featured",
      },
    ];
    const second = {
      ...gmail,
      connection: { status: "needs-sign-in", updatedAt: 2 },
      name: "Gmail 2",
      slug: "gmail-2",
      status: "needs-sign-in",
    };
    served.apps = [gmail, second];
    const { queryClient, store } = renderWithProviders(
      <WindowContext.Provider value={appWindow}>
        <AppFront onToApps={vi.fn()} reportsScreen={false} slug="gmail-2" />
      </WindowContext.Provider>,
    );
    act(() => {
      store.set(signInsDueAtom, new Map([["gmail-2", "external"]]));
    });
    expect(await screen.findByText("gmail-2")).toBeTruthy();

    // Disconnected, the first half of Remove: no connection record left.
    const { connection: _gone, ...disconnected } = second;
    act(() => {
      queryClient.setQueryData(["apps.live.list"], {
        apps: [gmail, { ...disconnected, status: "untested" }],
        invalid: [],
        toSetUp: [],
      });
    });
    await waitFor(() => {
      expect(screen.queryByText("gmail-2")).toBeNull();
    });

    expect(openPage).not.toHaveBeenCalled();
    expect(showTab).not.toHaveBeenCalled();
  });
});
