import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import { NO_WINDOW_OPEN } from "../../../schemas/window-tab";
import {
  browserTargetOf,
  type TablessPage,
  type WorkspaceConfig,
} from "../../../types";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { createSnapshot, type Snapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import { configFromMain, mainClientOver, mainLinkOver, serveMain } from ".";
import { type MainState } from "../protocol";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

const chat = ChatIdSchema.parse("trip-plans");
const otherChat = ChatIdSchema.parse("garden-notes");
const keptTab = StoreId.newTabId();

/** A page with no tab of `chat`'s, as main lists it. */
function pageOf(tabId: StoreId.Tab): TablessPage {
  return { chatId: chat, tabId, targetId: browserTargetOf(tabId) };
}

/** The page with no tab main lists from the start, `otherChat`'s. */
const otherPage: TablessPage = {
  chatId: otherChat,
  tabId: keptTab,
  targetId: browserTargetOf(keptTab),
};

/** `config`'s pages with no tab, which every test config has. */
function tablessPagesOf(
  config: WorkspaceConfig,
): NonNullable<WorkspaceConfig["tablessPages"]> {
  if (!config.tablessPages) {
    throw new Error("The config has no pages with no tab");
  }
  return config.tablessPages;
}

/** Main's windows and tabs, noting what reached them. */
function makeConfig() {
  const told: unknown[] = [];
  const frame = new Uint8Array([10, 20, 30, 255]);
  const config: Partial<WorkspaceConfig> = {
    apps: createMemoryAppsConfig(),
    captureException: (error: unknown) => {
      told.push({ captured: error });
    },
    chatTabOf: (chatId) => (chatId === chat ? "tab-1" : undefined),
    guideStepOf: ({ draftId }) =>
      Promise.resolve(
        draftId === "draft-1"
          ? {
              guide: { title: "Set up", url: "https://example.com/guide" },
              step: "s1",
              steps: [{ id: "s1", title: "First" }],
            }
          : undefined,
      ),
    tablessPages: {
      keep: (page) => {
        told.push({ keep: page });
      },
      list: () => [
        {
          chatId: otherChat,
          tabId: keptTab,
          targetId: browserTargetOf(keptTab),
        },
      ],
    },
    tabs: {
      act: ({ action, file }, signal) => {
        if (action.kind === "close") {
          told.push({ asked: action.tabId });
          signal?.addEventListener("abort", () => {
            told.push({ withdrawn: action.tabId });
          });
          return new Promise(() => undefined);
        }
        return Promise.resolve({ answer: { tabId: file?.path } });
      },
      read: () => Promise.resolve({ refused: NO_WINDOW_OPEN }),
    },
    windowCamera: {
      capture: (window) =>
        Promise.resolve(
          window === 3
            ? { frameId: "f1", pointer: { x: 0.5, y: 0.25 } }
            : undefined,
        ),
      frame: (frameId) =>
        Promise.resolve(
          frameId === "f1"
            ? { data: frame, height: 1, scale: 2, width: 1 }
            : undefined,
        ),
      pageShows: () =>
        Promise.resolve({
          documents: ["https://example.com/"],
          fields: [],
          hasFrameField: false,
        }),
    },
    windowForChat: (chatId) => (chatId === chat ? 4 : 3),
  };
  // The members above over the tests' own config, whose every member a
  // `Partial` spread leaves typed as optional.
  return {
    config: { ...getWorkspaceConfig(), ...config } as WorkspaceConfig,
    frame,
    told,
  };
}

/** The host's config from main over a node MessageChannel, with its copy of main's state. */
function linked(
  config: WorkspaceConfig,
  start = {
    canAnswerTabAsks: true,
    hasCamera: true,
    hasPersonHistory: true,
    hasWindow: true,
  },
) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(servicesOfConfig(config)),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(config));
  return {
    host: configFromMain({
      main: mainClientOver(mainLinkOver(client, () => undefined)),
      start,
      state,
    }),
    state,
  };
}

describe("the tab host across a port", () => {
  it("answers each call as main does", async () => {
    const { config, frame } = makeConfig();
    const { host } = linked(config);

    await expect(
      host.tabs?.act({
        action: {
          kind: "open",
          show: true,
          target: { kind: "path", path: "notes.md" },
        },
        askedBy: chat,
        deadline: 1,
        file: { isFolder: false, path: "/notes.md" },
      }),
    ).resolves.toEqual({ answer: { tabId: "/notes.md" } });
    await expect(
      host.tabs?.read({ action: { kind: "list" }, askedBy: chat, deadline: 1 }),
    ).resolves.toEqual({ refused: NO_WINDOW_OPEN });
    await expect(
      host.guideStepOf?.({ draftId: "draft-1", prompt: "Set up" }),
    ).resolves.toEqual(
      await config.guideStepOf?.({ draftId: "draft-1", prompt: "Set up" }),
    );
    await expect(host.windowCamera?.capture(3)).resolves.toEqual({
      frameId: "f1",
      pointer: { x: 0.5, y: 0.25 },
    });
    await expect(host.windowCamera?.capture(9)).resolves.toBeUndefined();
    await expect(host.windowCamera?.pageShows("t")).resolves.toEqual(
      await config.windowCamera?.pageShows("t"),
    );

    const pixels = await host.windowCamera?.frame("f1");
    expect(pixels && { ...pixels, data: [...pixels.data] }).toEqual({
      data: [...frame],
      height: 1,
      scale: 2,
      width: 1,
    });
  });

  it("takes an ask back in main once the call that made it stops", async () => {
    const { config, told } = makeConfig();
    const { host } = linked(config);
    const stop = new AbortController();

    const closing = host.tabs?.act(
      {
        action: { kind: "close", tabId: "t1" },
        askedBy: chat,
        deadline: Date.now() + 60_000,
      },
      stop.signal,
    );
    await expect.poll(() => told).toEqual([{ asked: "t1" }]);
    stop.abort(new Error("stopped"));

    await expect(closing).rejects.toThrow();
    await expect
      .poll(() => told)
      .toEqual([{ asked: "t1" }, { withdrawn: "t1" }]);
  });

  it("tells main each page kept with no tab, and keeps a kept page in the host's copy at once", async () => {
    const { config, told } = makeConfig();
    const { host } = linked(config);
    const tabId = StoreId.newTabId();

    host.tablessPages?.keep({
      chatId: chat,
      tabId,
      url: "https://example.com/",
    });

    expect(host.tablessPages?.list()).toEqual([
      { chatId: otherChat, tabId: keptTab, targetId: browserTargetOf(keptTab) },
      { chatId: chat, tabId, targetId: browserTargetOf(tabId) },
    ]);
    await expect
      .poll(() => told)
      .toEqual([
        { keep: { chatId: chat, tabId, url: "https://example.com/" } },
      ]);

    // Kept again, it is listed once.
    host.tablessPages?.keep({
      chatId: chat,
      tabId,
      url: "https://example.com/",
    });
    expect(host.tablessPages?.list()).toHaveLength(2);
  });

  it("lists a page the host kept at once, over main's pushes, until main has applied the keep, then as main lists it", async () => {
    const { config } = makeConfig();
    const taken = StoreId.newTabId();
    const refused = StoreId.newTabId();
    let pushed: Snapshot<MainState> | undefined;
    // Main lists a page it kept once it applies the keep, and pushes it
    // before it answers; a page already gone comes to nothing.
    const { host, state } = linked({
      ...config,
      tablessPages: {
        ...tablessPagesOf(config),
        keep: ({ tabId }) => {
          if (tabId === taken && pushed) {
            const { tabs } = pushed.current();
            pushed.update({
              tabs: { ...tabs, tabless: [...tabs.tabless, pageOf(tabId)] },
            });
          }
        },
      },
    });
    pushed = state;

    host.tablessPages?.keep({ chatId: chat, tabId: taken, url: "" });
    host.tablessPages?.keep({ chatId: chat, tabId: refused, url: "" });
    // Main pushes a change of its own, with the pages it lists, before it
    // has applied either keep.
    state.update({
      tabs: { ...state.current().tabs, frontWindow: 4, tabless: [otherPage] },
    });
    expect(host.tablessPages?.list()).toEqual([
      otherPage,
      pageOf(taken),
      pageOf(refused),
    ]);

    await expect
      .poll(() => host.tablessPages?.list())
      .toEqual([otherPage, pageOf(taken)]);
    expect(host.windowForChat?.(otherChat)).toBe(4);
  });

  it("reads the window and tab of each chat from the host's copy of main's state", () => {
    const { config } = makeConfig();
    const { host, state } = linked(config);

    expect(host.windowForChat?.(chat)).toBe(3);
    state.update({
      tabs: {
        ...state.current().tabs,
        tabOfChat: { [chat]: "tab-1" },
        windowOfChat: { [chat]: 4 },
      },
    });

    for (const asked of [chat, otherChat, undefined]) {
      expect(host.windowForChat?.(asked)).toBe(config.windowForChat?.(asked));
    }
    for (const asked of [chat, otherChat, ChatIdSchema.parse("constructor")]) {
      expect(host.chatTabOf?.(asked)).toBe(config.chatTabOf?.(asked));
    }
  });

  it("leaves out what main has no windows, camera or tab asks for", () => {
    const { config } = makeConfig();
    const { host } = linked(config, {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
    });

    expect(host).not.toHaveProperty("tabs");
    expect(host).not.toHaveProperty("windowCamera");
    expect(host).not.toHaveProperty("windowForChat");
    expect(host).not.toHaveProperty("chatTabOf");
    expect(host).not.toHaveProperty("tablessPages");
    expect(host).not.toHaveProperty("guideStepOf");
  });
});
