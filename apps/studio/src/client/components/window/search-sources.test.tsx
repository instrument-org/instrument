import { renderWithProviders } from "@/tests/render";
import { createHistoryStore } from "@/electron-main/browser-view/history-store";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { screen, waitFor } from "@testing-library/react";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

import { useSearchSources } from "./search-sources";

const main = vi.hoisted((): { store: unknown } => ({ store: undefined }));

vi.mock("@/electron-main/rpc/base", async () => ({
  base: (await import("@orpc/server")).os,
}));
vi.mock("@/electron-main/lib/actions", () => ({
  recordPersonAction: () => undefined,
}));
vi.mock("@/electron-main/lib/site-app-name", () => ({
  siteNameOfTitles: () => undefined,
}));
vi.mock("@/electron-main/browser-view/history-intents", () => ({}));
vi.mock("@/electron-main/stores/workspace/state", () => ({}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  keepsHistory: () => true,
}));
vi.mock("@/electron-main/windows/app-window", () => ({}));
vi.mock(
  "@/electron-main/browser-view/history-store",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/electron-main/browser-view/history-store")
    >()),
    getHistoryStore: () => main.store,
  }),
);

// History is main's own routes over a store in memory, and every path is
// there; every other query stays pending.
vi.mock("@/client/rpc/client", async () => {
  const { fakeRpcClient } = await import("@/tests/rpc-client");
  const { history } = await import("@/electron-main/rpc/routes/history");
  const rest = fakeRpcClient(
    {},
    {
      query: (route, input) =>
        route === "workspace.computer.describe"
          ? (input as { paths: string[] }).paths.map((path) => ({
              name: basename(path),
              path,
            }))
          : undefined,
    },
  );
  const ofHistory = createTanstackQueryUtils(
    // The mocked `base` is `os` itself, which asks for no context.
    createRouterClient(history, { context: {} as never }),
    { path: ["history"] },
  );
  return {
    rpcClient: new Proxy(rest, {
      get: (from, name) =>
        name === "history" ? ofHistory : (Reflect.get(from, name) as unknown),
    }),
  };
});

vi.mock("@/client/components/window/shell-context", () => ({
  useShell: () => ({ projects: [] }),
}));

const PAGE = "https://lanterns.example.com/";
const FILE = join(tmpdir(), "Lantern Festival.pdf");

let store: ReturnType<typeof createHistoryStore>;
beforeEach(() => {
  store = createHistoryStore(":memory:");
  main.store = store;
});

/** Every page and file a search for "lantern" has to list. */
function Found() {
  const sources = useSearchSources({ enabled: true, words: "lantern" });
  return (
    <output>
      {JSON.stringify([
        ...sources.named.pages.map((each) => each.id),
        ...sources.named.files.map((each) => each.id),
      ])}
    </output>
  );
}

it("drops a page and a file from a search that is up once they leave history", async () => {
  store.addVisit({ actor: "user", at: 1, transition: "link", url: PAGE });
  store.addFileOpen({ at: 1, path: FILE, via: "tab" });
  renderWithProviders(<Found />);
  await waitFor(() => {
    expect(screen.getByRole("status").textContent).toBe(
      JSON.stringify([`page:${PAGE}`, `file:${FILE}`]),
    );
  });

  // As another window does: no query of this one is told.
  store.remove(PAGE);
  store.clearFileOpens();

  await waitFor(() => {
    expect(screen.getByRole("status").textContent).toBe("[]");
  });
});
