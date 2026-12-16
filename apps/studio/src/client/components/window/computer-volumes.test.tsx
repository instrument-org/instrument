import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { useKnownICloudApps } from "./computer-volumes";

const ICLOUD_APP = ["workspace", "computer", "iCloudApp"];

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: { computer: { iCloudApp: { key: () => [ICLOUD_APP] } } },
  }),
}));

function renderReaders(client: QueryClient, count: number) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Array.from({ length: count }, () =>
    renderHook(() => useKnownICloudApps(), { wrapper }),
  );
}

describe("useKnownICloudApps", () => {
  it("names an app once its container is asked about", () => {
    const client = new QueryClient();
    const [reader] = renderReaders(client, 1);
    expect(reader?.result.current).toEqual([]);
    act(() => {
      client.setQueryData([ICLOUD_APP, { path: "a" }], {
        name: "Pages",
        path: "/Mobile Documents/com~apple~Pages",
      });
    });
    expect(reader?.result.current).toEqual([
      { name: "Pages", path: "/Mobile Documents/com~apple~Pages" },
    ]);
  });

  it("leaves the cache unscanned as other queries change", () => {
    const client = new QueryClient();
    renderReaders(client, 5);
    const scan = vi.spyOn(client, "getQueriesData");
    act(() => {
      for (let at = 0; at < 20; at++) {
        client.setQueryData(["chat", at], { title: `Chat ${at}` });
      }
    });
    expect(scan).not.toHaveBeenCalled();
  });
});
