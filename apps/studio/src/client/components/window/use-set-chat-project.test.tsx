import { type WindowTabs } from "@/shared/window/tab-model";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { beforeEach, expect, it, vi } from "vitest";

import { useSetChatProject } from "./use-set-chat-project";

const CHAT = ChatIdSchema.parse("2026-06-15-chat");

const app = vi.hoisted(() => ({
  sent: [] as { input: unknown; route: string }[],
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        app.sent.push({ input, route });
        return undefined;
      },
    },
  ),
}));
vi.mock("./window-tabs", async (original) => {
  const { atom } = await import("jotai");
  const { chatHref } = await import("@/shared/window/window-href");
  const { ChatIdSchema: Id } = await import("@instrument-org/workspace/client");
  // The chat in a group in Garden's well, and in a group in no well.
  const href = chatHref(Id.parse("2026-06-15-chat"));
  const tabs: WindowTabs = {
    activeByGroup: {},
    groups: { loose: {}, well: { project: "garden" } },
    tabs: [
      { group: "well", href, id: "tab", kind: "screen" },
      { group: "loose", href, id: "copy", kind: "screen" },
    ],
  };
  return {
    ...(await original<typeof import("./window-tabs")>()),
    windowTabsAtom: atom(tabs),
  };
});

beforeEach(() => {
  app.sent = [];
});

/** The setter, as a component that files chats has it. */
function setter() {
  let set: ReturnType<typeof useSetChatProject> | undefined;
  const Reader = () => {
    set = useSetChatProject();
    return null;
  };
  renderWithProviders(<Reader />);
  if (set === undefined) {
    throw new Error("the setter was not read");
  }
  return set;
}

/** The routes written to, once the filing itself has gone out. */
async function sentOnceFiled() {
  await vi.waitFor(() => {
    expect(app.sent.map((each) => each.route)).toContain(
      "workspace.chats.setProject",
    );
  });
  return app.sent;
}

it("turns down the offer of the chat's well before filing it under another project", async () => {
  setter()(CHAT, "travel");
  expect(await sentOnceFiled()).toMatchObject([
    {
      input: { dismissals: { [`project-offer/${CHAT}`]: { about: "garden" } } },
      route: "workspace.dismissals.set",
    },
    {
      input: { id: CHAT, project: "travel" },
      route: "workspace.chats.setProject",
    },
  ]);
});

it("turns no offer down for a chat filed under its well's project", async () => {
  setter()(CHAT, "garden");
  expect((await sentOnceFiled()).map((each) => each.route)).toEqual([
    "workspace.chats.setProject",
  ]);
});
