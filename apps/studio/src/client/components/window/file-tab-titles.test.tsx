import { fileHref } from "@/shared/computer-href";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { useFileTabTitles } from "./file-tab-titles";

const reads = vi.hoisted(() => ({ paths: [] as string[][] }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      computer: {
        titles: {
          queryOptions: ({
            input,
            ...rest
          }: {
            input: { paths: string[] };
          }) => ({
            ...rest,
            queryFn: async () => {
              reads.paths.push(input.paths);
              return Object.fromEntries(
                input.paths.map((path) => [path, `Title of ${path}`]),
              );
            },
            queryKey: ["titles", input],
          }),
        },
      },
    },
  }),
}));

it("keeps the titles of the files still open while another closes", async () => {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const [a, b, c] = ["/pages/a.html", "/pages/b.html", "/pages/c.html"];
  const { rerender, result } = renderHook(
    ({ hrefs }: { hrefs: string[] }) => useFileTabTitles(hrefs),
    {
      initialProps: { hrefs: [a, b, c].map((path) => fileHref(path)) },
      wrapper,
    },
  );
  await waitFor(() => expect(result.current?.size).toBe(3));
  const readsBefore = reads.paths.length;

  rerender({ hrefs: [a, b].map((path) => fileHref(path)) });

  expect(result.current).toEqual(
    new Map([
      [a, `Title of ${a}`],
      [b, `Title of ${b}`],
    ]),
  );
  expect(reads.paths.length).toBe(readsBefore);
});
