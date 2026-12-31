import { fileHref } from "@/shared/computer-href";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { useFileTabTitles } from "./file-tab-titles";

const reads = vi.hoisted(() => ({
  /** Paths whose title is never answered. */
  hung: new Set<string>(),
  paths: [] as string[][],
}));

/** A tab on the file at `path`, under an id of its own. */
const tabOn = (path: string) => ({ href: fileHref(path), id: path });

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
              if (input.paths.some((path) => reads.hung.has(path))) {
                await new Promise(() => {});
              }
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

function Wrapper({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

it("keeps the titles of the files still open while another closes", async () => {
  const [a, b, c] = ["/pages/a.html", "/pages/b.html", "/pages/c.html"];
  const { rerender, result } = renderHook(
    ({ tabs }: { tabs: string[] }) => useFileTabTitles(tabs.map(tabOn)),
    {
      initialProps: { tabs: [a, b, c] },
      wrapper: Wrapper,
    },
  );
  await waitFor(() => expect(result.current?.get(c)).toBe(`Title of ${c}`));
  const readsBefore = reads.paths.length;

  rerender({ tabs: [a, b] });

  expect(result.current).toEqual(
    new Map([
      [a, `Title of ${a}`],
      [b, `Title of ${b}`],
    ]),
  );
  expect(reads.paths.length).toBe(readsBefore);
});

it("never names a tab by its file while the file's title is being read", async () => {
  const names: (string | undefined)[] = [];
  const { rerender } = renderHook(
    ({ path }: { path: string }) => {
      const titles = useFileTabTitles([{ href: fileHref(path), id: "tab" }]);
      // What a tab shows: its title, or `undefined` for the file's name.
      names.push(titles?.get(path));
    },
    { initialProps: { path: "/pages/first.html" }, wrapper: Wrapper },
  );
  await waitFor(() => expect(names).toContain("Title of /pages/first.html"));
  rerender({ path: "/pages/second.html" });
  await waitFor(() => expect(names).toContain("Title of /pages/second.html"));

  expect(names.filter((name, index) => name !== names[index - 1])).toEqual([
    "",
    "Title of /pages/first.html",
    "Title of /pages/second.html",
  ]);
});

it("names a tab by its file once its title has taken long to read", () => {
  vi.useFakeTimers();
  reads.hung.add("/slow/page.html");
  const { result } = renderHook(
    () => useFileTabTitles([tabOn("/slow/page.html")]),
    { wrapper: Wrapper },
  );
  expect(result.current?.get("/slow/page.html")).toBe("");

  act(() => {
    vi.advanceTimersByTime(1000);
  });

  expect(result.current).toBeUndefined();
});
