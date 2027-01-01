import { type ShownAction } from "@/shared/activity-timeline";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { chatListOptions } from "@/client/components/window/chat-list-query";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";

import { ActionIcon } from "./activity-icons";
import { useIconsByName } from "./icons-by-name";

const { data } = vi.hoisted(() => ({ data: new Map<string, unknown>() }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route) => data.get(route),
      query: (route) => data.get(route),
    },
  ),
}));

const NOTION = "instrument-local://directory-icon/notion.svg";
const LEDGER = "instrument-local://file-open-icon/ledger.png";
const at = "2026-11-05T20:00:00.000Z";

beforeEach(() => {
  data.clear();
  data.set("workspace.apps.live.list", { apps: [], commandLines: [] });
  data.set("apps.live.catalogMarks", [
    { domain: "notion.so", icon: NOTION, name: "Notion", slug: "notion" },
    { domain: "ledger.test", icon: LEDGER, name: "Ledger", slug: "ledger" },
  ]);
  data.set("apps.iconLooks", { [NOTION]: { ink: null } });
  data.set("browserExtensions.live.list", []);
  data.set("providerConfig.metadata.list", []);
  data.set("workspace.projects.list", []);
});

function Icon({ action }: { action: ShownAction }) {
  return <ActionIcon action={action} iconsByName={useIconsByName()} />;
}

/** Draws an action's icon, once every list is in, as what tells it from the others. */
async function drawn(action: ShownAction) {
  const { container } = renderWithProviders(<Icon action={action} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
  const read = () =>
    container.querySelector("img")?.getAttribute("src") ??
    container.querySelector("use")?.getAttribute("href") ??
    (container.textContent || "glyph");
  return { container, read };
}

const project = (did: "created" | "undone", name: string): ShownAction => ({
  at,
  did,
  kind: "change",
  name,
  thing: "project",
});

describe("ActionIcon", () => {
  it("draws the type of the chat a row names, and the bubble for one no longer listed", async () => {
    const { container, queryClient } = renderWithProviders(
      <>
        <Icon action={{ at, id: "maple", kind: "chat", title: "Maple" }} />
        <Icon action={{ at, id: "gone", kind: "chat", title: "Gone" }} />
      </>,
    );
    act(() => {
      queryClient.setQueryData(chatListOptions().queryKey, [
        {
          archived: false,
          branched: true,
          firstAsk: "",
          holds: { apps: [], files: [], sites: [] },
          id: ChatIdSchema.parse("maple"),
          lastUserMessageAt: 0,
          messageCount: 0,
          sessionId: StoreId.newSessionId(),
          starred: false,
          status: "failed",
          title: "Maple",
          titleByApp: true,
          unread: true,
          unreadByUser: false,
          working: false,
        },
      ]);
    });
    await waitFor(() => {
      expect(
        [...container.querySelectorAll("[data-chat-type]")].map((icon) =>
          icon.getAttribute("data-chat-type"),
        ),
      ).toEqual(["branch", "chat"]);
    });
    expect(container.querySelector("[data-chat-badge]")).toBeNull();
  });

  it("draws a deleted project's mark, and the one in use of two with a name", async () => {
    data.set("workspace.projects.list", [
      { emoji: "🏺", id: "prj_1", name: "Pottery" },
      { emoji: "🧾", id: "prj_2", name: "Pottery", retired: true },
      { emoji: "🌱", id: "prj_3", name: "Garden", retired: true },
    ]);
    expect((await drawn(project("created", "Garden"))).read()).toBe("🌱");
    expect((await drawn(project("created", "Pottery"))).read()).toBe("🏺");
    expect((await drawn(project("undone", "Pottery, Garden"))).read()).toBe(
      "glyph",
    );
  });

  it("draws one trashed file by its type, and the bin for what may be a folder", async () => {
    const trashed = async (...paths: string[]) =>
      (await drawn({ at, kind: "trash", paths })).read();
    expect(await trashed("/Users/sam/board.xlsx")).toMatch(/^#/);
    expect(await trashed("/Users/sam/a.xlsx", "/Users/sam/b.xlsx")).toBe(
      "glyph",
    );
    // A name a file can have with no extension, which has an icon of its own.
    expect(await trashed("/Users/sam/Dockerfile")).toBe("glyph");
    // What follows the dot is no type, here and in what Send feedback shows.
    expect(await trashed("/Users/sam/Notes 2024.10")).toBe("glyph");
    expect(await trashed("a .xlsx file")).toBe("glyph");
  });

  it("draws a folder renamed or restored as a folder", async () => {
    const folder = (
      await drawn({ at, kind: "folder", path: "/Users/sam/Taxes" })
    ).read();
    const to = "/Users/sam/Old taxes";
    const renamed = {
      at,
      from: "/Users/sam/Taxes",
      kind: "rename",
      to,
    } as const;
    const restored = { at, kind: "put-back" as const, paths: [to] };
    expect((await drawn({ ...renamed, isFolder: true })).read()).toBe(folder);
    expect((await drawn({ ...restored, isFolder: true })).read()).toBe(folder);
    expect((await drawn(renamed)).read()).not.toBe(folder);
    expect((await drawn(restored)).read()).not.toBe(folder);
  });

  it("draws an app by its name, and the plain glyph for one unknown, not in yet or that does not load", async () => {
    const app = (name: string) =>
      drawn({ at, did: "removed", kind: "app", name });
    expect((await app("Team wiki")).read()).toBe("glyph");
    // Main has not answered how its icon looks.
    expect((await app("Ledger")).read()).toBe("glyph");
    const { container, read } = await app("Notion");
    await waitFor(() => {
      expect(read()).toBe(NOTION);
    });
    fireEvent.error(container.querySelector("img")!);
    expect(read()).toBe("glyph");
  });

  it("marks an app's row as the account its slug names, and an older one as none", async () => {
    const gmail = (slug: string, account: string) => ({
      account,
      look: { color: "#007fc3", isChosen: false },
      name: "Notion",
      service: "notion",
      slug,
      type: "web",
      ways: [],
    });
    data.set("workspace.apps.live.list", {
      apps: [gmail("notion", "Harbor Desk"), gmail("notion-2", "Northwind")],
      commandLines: [],
      removed: {},
    });
    const row = (name: string, slug?: string): ShownAction => ({
      at,
      did: "signed in",
      kind: "app",
      name,
      ...(slug !== undefined && { slug }),
    });
    const markOf = async (action: ShownAction) =>
      (await drawn(action)).container
        .querySelector("[data-account-mark]")
        ?.getAttribute("data-account-mark");
    expect(await markOf(row("Notion", "notion-2"))).toBe("Northwind");
    expect(await markOf(row("Notion", "notion"))).toBe("Harbor Desk");
    expect(await markOf(row("Notion 2"))).toBeUndefined();
  });
});
