import { type CatalogEntry as Entry } from "@/client/components/window/app-website";
import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppsStep } from "./apps";

const served = vi.hoisted(() => ({
  added: [] as string[][],
  apps: [] as object[],
  canMean: false,
  catalog: [] as unknown[],
  meant: [] as string[],
  onThisMac: [] as { icon?: string; slug: string }[],
}));
vi.mock("@/client/hooks/use-decision", () => ({
  useDecisionModelAvailable: () => served.canMean,
}));
vi.mock("@/client/rpc/client", async () => {
  const live = (key: string, read: () => unknown) => ({
    experimental_liveOptions: () => ({ queryFn: read, queryKey: [key] }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      apps: {
        live: {
          catalog: live("catalog", () => served.catalog),
        },
        onThisMac: {
          queryOptions: () => ({
            queryFn: () => served.onThisMac,
            queryKey: ["onThisMac"],
          }),
        },
      },
      workspace: {
        apps: {
          addToSetUp: {
            mutationOptions: (options: object) => ({
              ...options,
              mutationFn: ({ services }: { services: string[] }) => {
                served.added.push(services);
                return Promise.resolve();
              },
            }),
          },
          catalogByMeaning: {
            queryOptions: ({
              enabled,
              input,
            }: {
              enabled: boolean;
              input: { query: string };
            }) => ({
              enabled,
              queryFn: () => served.meant,
              queryKey: ["catalogByMeaning", input.query],
            }),
          },
          live: {
            list: live("list", () => ({
              apps: served.apps.map(listedApp),
              invalid: [],
              toSetUp: [],
            })),
          },
        },
      },
    }),
  };
});

function entry(
  slug: string,
  name: string,
  category: Entry["category"],
  rank: number,
): Entry {
  return {
    authMethods: [],
    category,
    description: "",
    domain: `${slug}.com`,
    icon: undefined,
    interfaces: [],
    name,
    offeredHere: true,
    hasAccounts: true,
    offersAnotherAccount: true,
    otherWays: [],
    rank,
    signInKind: "sign-in",
    slug,
    tagline: "",
    tier: "featured",
  };
}

const gmail = entry("gmail", "Gmail", "mail", 1);
const notion = entry("notion", "Notion", "notes", 2);
const chatgpt = entry("chatgpt", "ChatGPT", "ai", 3);
const linear = entry("linear", "Linear", "tasks", 4);
const notes = entry("apple-notes", "Notes", "notes", 5);
const figma = entry("figma", "Figma", "design", 6);
const slack = entry("slack", "Slack", "mail", 7);

function step() {
  const props = {
    hold: vi.fn(),
    isLast: false,
    isNewStepOnly: false,
    onContinue: vi.fn(),
    onFinish: vi.fn(),
    step: "apps" as const,
  };
  renderWithProviders(<AppsStep {...props} />);
  return props;
}

const tile = (name: string) => screen.findByRole("checkbox", { name });
const tiles = () =>
  screen.getAllByRole("checkbox").map((one) => one.textContent);
const search = (words: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: "Search apps" }), {
    target: { value: words },
  });
};

beforeEach(() => {
  served.added = [];
  served.apps = [];
  served.canMean = false;
  served.meant = [];
  served.catalog = [gmail, notion, chatgpt, linear, notes, figma, slack];
  served.onThisMac = [];
});

describe("AppsStep", () => {
  it("offers the popular apps first, then the rest, leaving out the AIs and the apps the workspace has", async () => {
    served.apps = [
      {
        name: "Figma",
        service: "figma",
        slug: "figma",
        status: "connected",
        type: "mcp",
      },
    ];
    step();
    await tile("Slack");
    expect(tiles()).toEqual(["Slack", "Notion", "Gmail", "Linear", "Notes"]);
  });

  it("puts the apps found on this computer first, and not again under Popular", async () => {
    served.onThisMac = [
      { slug: "apple-notes" },
      { slug: "chatgpt" },
      { slug: "slack" },
    ];
    step();
    await screen.findByText(/^On this /);
    expect(tiles()).toEqual([
      "Notes",
      "Slack",
      "Notion",
      "Gmail",
      "Figma",
      "Linear",
    ]);
  });

  it("shows a category's apps by its chip, keeping picks made under another", async () => {
    step();
    fireEvent.click(await tile("Gmail"));
    fireEvent.click(screen.getByRole("button", { name: "Tasks & projects" }));
    expect(tiles()).toEqual(["Linear"]);
    fireEvent.click(screen.getByRole("button", { name: "Popular" }));
    expect((await tile("Gmail")).getAttribute("aria-checked")).toBe("true");
  });

  it("counts the directory's apps in the search, grouped by thousands", async () => {
    served.catalog = Array.from({ length: 1061 }, (_, index) =>
      entry(`app-${index}`, `App ${index}`, "notes", index),
    );
    step();
    await tile("App 0");
    expect(
      screen
        .getByRole<HTMLInputElement>("textbox", { name: "Search apps" })
        .getAttribute("placeholder"),
    ).toBe("Search 1,061 apps");
  });

  it("adds rows as the end of the list nears until every app shows", async () => {
    served.catalog = Array.from({ length: 30 }, (_, index) =>
      entry(`app-${index}`, `App ${index}`, "notes", index),
    );
    // jsdom draws no layout, so the test says when the end comes near.
    const observers: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(near: (entries: { isIntersecting: boolean }[]) => void) {
          observers.push(near);
        }
        disconnect() {}
        observe() {}
      },
    );
    step();
    await tile("App 0");
    expect(tiles()).toHaveLength(24);
    act(() => {
      observers.at(-1)?.([{ isIntersecting: true }]);
    });
    expect(tiles()).toHaveLength(30);
    expect(observers).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("shows only results while searching", async () => {
    served.onThisMac = [{ slug: "apple-notes" }];
    step();
    await tile("Notes");
    search("lin");
    await waitFor(() => {
      expect(tiles()).toEqual(["Linear"]);
    });
    expect(screen.queryByText(/^On this /)).toBeNull();
  });

  it("asks what a search means when no name matches, leaving out an AI", async () => {
    served.canMean = true;
    served.meant = ["chatgpt", "linear"];
    step();
    await tile("Slack");
    search("todo list");
    await screen.findByText("Related");
    expect(tiles()).toEqual(["Linear"]);
  });

  it("says nothing was found and clears the search", async () => {
    served.canMean = true;
    step();
    await tile("Slack");
    search("zebra");
    await screen.findByText("No results for “zebra”");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Search apps" })
        .value,
    ).toBe("");
    await tile("Slack");
  });

  it("skips with nothing picked, and continues once something is picked", async () => {
    const props = step();
    expect(screen.queryByRole("button", { name: /^Continue/ })).toBeNull();
    fireEvent.click(await tile("Notion"));
    fireEvent.click(await tile("Slack"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => {
      expect(props.onContinue).toHaveBeenCalled();
    });
    expect(served.added).toEqual([["notion", "slack"]]);
  });

  it("skips without putting anything aside", async () => {
    const props = step();
    fireEvent.click(await tile("Notion"));
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(props.onContinue).toHaveBeenCalled();
    expect(served.added).toEqual([]);
  });
});
