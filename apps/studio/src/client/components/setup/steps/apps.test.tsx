import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RPCOutput } from "@/client/rpc/client";

import { AppsStep } from "./apps";

const served = vi.hoisted(() => ({
  added: [] as string[][],
  apps: [] as unknown[],
  catalog: [] as unknown[],
  onThisMac: [] as { icon?: string; slug: string }[],
}));
vi.mock("@/client/rpc/client", () => {
  const live = (key: string, read: () => unknown) => ({
    experimental_liveOptions: () => ({ queryFn: read, queryKey: [key] }),
  });
  return {
    rpcClient: {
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
        live: {
          catalog: live("catalog", () => served.catalog),
          list: live("list", () => ({
            apps: served.apps,
            invalid: [],
            toSetUp: [],
          })),
        },
        onThisMac: {
          queryOptions: () => ({
            queryFn: () => served.onThisMac,
            queryKey: ["onThisMac"],
          }),
        },
      },
    },
  };
});

type Entry = RPCOutput["apps"]["catalogByMeaning"][number];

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

beforeEach(() => {
  served.added = [];
  served.apps = [];
  served.catalog = [gmail, notion, chatgpt, linear, notes, figma];
  served.onThisMac = [];
});

describe("AppsStep", () => {
  it("offers Popular, leaving out the AIs and the apps the workspace has", async () => {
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
    await tile("Gmail");
    expect(
      screen.getAllByRole("checkbox").map((one) => one.textContent),
    ).toEqual(["Gmail", "Notion", "Linear", "Notes"]);
  });

  it("puts the apps found on this computer first, and not again under Popular", async () => {
    served.onThisMac = [{ slug: "apple-notes" }, { slug: "chatgpt" }];
    step();
    await screen.findByText(/^On this /);
    expect(
      screen.getAllByRole("checkbox").map((one) => one.textContent),
    ).toEqual(["Notes", "Gmail", "Notion", "Linear", "Figma"]);
  });

  it("shows a category's apps, keeping picks made under another", async () => {
    step();
    fireEvent.click(await tile("Gmail"));
    fireEvent.click(screen.getByRole("button", { name: "Tasks & projects" }));
    expect(
      screen.getAllByRole("checkbox").map((one) => one.textContent),
    ).toEqual(["Linear"]);
    fireEvent.click(screen.getByRole("button", { name: "Popular" }));
    expect((await tile("Gmail")).getAttribute("aria-checked")).toBe("true");
  });

  it("shows only results while searching", async () => {
    served.onThisMac = [{ slug: "apple-notes" }];
    step();
    await tile("Notes");
    fireEvent.change(screen.getByRole("textbox", { name: "Search apps" }), {
      target: { value: "lin" },
    });
    await waitFor(() => {
      expect(
        screen.getAllByRole("checkbox").map((one) => one.textContent),
      ).toEqual(["Linear"]);
    });
    expect(screen.queryByText(/^On this /)).toBeNull();
  });

  it("skips with nothing picked, and continues with the picks counted", async () => {
    const props = step();
    expect(screen.queryByRole("button", { name: /^Continue/ })).toBeNull();
    fireEvent.click(await tile("Notion"));
    fireEvent.click(await tile("Gmail"));
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with 2 apps" }),
    );
    await waitFor(() => {
      expect(props.onContinue).toHaveBeenCalled();
    });
    expect(served.added).toEqual([["notion", "gmail"]]);
  });

  it("skips without putting anything aside", async () => {
    const props = step();
    fireEvent.click(await tile("Notion"));
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(props.onContinue).toHaveBeenCalled();
    expect(served.added).toEqual([]);
  });
});
