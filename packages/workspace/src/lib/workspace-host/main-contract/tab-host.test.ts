import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import { NO_WINDOW_OPEN } from "../../../schemas/window-tab";
import { browserTargetOf } from "../../../types";
import { createSnapshot } from "../../snapshot";
import { type TabHost } from "../../tab-host";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import {
  mainServicesOf,
  standInMain,
} from "../../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver, servicesFromMain } from ".";
import { serveMain } from "./serve-main";
import { type HostServices, type MainState } from "../protocol";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";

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

/** Main's windows and tabs, noting what reached them. */
function makeMain() {
  const told: unknown[] = [];
  const frame = new Uint8Array([10, 20, 30, 255]);
  const tabHost: TabHost = {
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
    isChatInFront: (id) => Promise.resolve(id === chat),
    pages: {
      close: () => Promise.resolve(),
      open: (page, signal) => {
        told.push({ open: page });
        // A blank page, which this one never answers for.
        return page.address === undefined
          ? new Promise(() => {
              signal?.addEventListener("abort", () => {
                told.push({ withdrawn: page.tabId });
              });
            })
          : Promise.resolve({ address: page.address });
      },
    },
    tablessPages: {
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
  };
  return {
    main: standInMain({
      tabHost,
      telemetry: {
        captureException: (error) => {
          told.push({ captured: error });
        },
      },
    }),
    frame,
    told,
  };
}

/** The host's services from main over a node MessageChannel, with its copy of main's state. */
function linked(
  main: HostServices,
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
    serveMain(mainServicesOf(main)),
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
  state.set(mainStateOf(main));
  return {
    host: servicesFromMain({
      main: mainClientOver(mainLinkOver(client, () => undefined)),
      modelCaches: NOOP_MODEL_CACHES,
      start,
      state,
    }),
    state,
  };
}

describe("the tab host across a port", () => {
  it("answers each call as main does", async () => {
    const { main, frame } = makeMain();
    const { host } = linked(main);

    await expect(
      host.tabHost.tabs?.act({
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
      host.tabHost.tabs?.read({
        action: { kind: "list" },
        askedBy: chat,
        deadline: 1,
      }),
    ).resolves.toEqual({ refused: NO_WINDOW_OPEN });
    await expect(
      host.tabHost.guideStepOf?.({ draftId: "draft-1", prompt: "Set up" }),
    ).resolves.toEqual(
      await main.tabHost.guideStepOf?.({
        draftId: "draft-1",
        prompt: "Set up",
      }),
    );
    await expect(host.tabHost.isChatInFront?.(chat)).resolves.toBe(true);
    await expect(host.tabHost.isChatInFront?.(otherChat)).resolves.toBe(false);
    await expect(host.tabHost.windowCamera?.capture(3)).resolves.toEqual({
      frameId: "f1",
      pointer: { x: 0.5, y: 0.25 },
    });
    await expect(
      host.tabHost.windowCamera?.capture(9),
    ).resolves.toBeUndefined();
    await expect(host.tabHost.windowCamera?.pageShows("t")).resolves.toEqual(
      await main.tabHost.windowCamera?.pageShows("t"),
    );

    const pixels = await host.tabHost.windowCamera?.frame("f1");
    expect(pixels && { ...pixels, data: [...pixels.data] }).toEqual({
      data: [...frame],
      height: 1,
      scale: 2,
      width: 1,
    });
  });

  it("takes an ask back in main once the call that made it stops", async () => {
    const { main, told } = makeMain();
    const { host } = linked(main);
    const stop = new AbortController();

    const closing = host.tabHost.tabs?.act(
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

  it("answers an open of a page as main does, and closes the page a call taken back was for", async () => {
    const { main, told } = makeMain();
    const { host } = linked(main);
    const page = {
      address: "https://example.com/",
      by: { chatId: chat, sessionId: StoreId.newSessionId() },
      downloadsTo: "/downloads",
      tabId: StoreId.newTabId(),
    };

    await expect(host.tabHost.pages?.open(page)).resolves.toEqual({
      address: "https://example.com/",
    });
    expect(told).toEqual([{ open: page }]);

    const slow = { by: page.by, tabId: StoreId.newTabId() };
    const stop = new AbortController();
    const opening = host.tabHost.pages?.open(slow, stop.signal);
    await expect.poll(() => told).toHaveLength(2);
    stop.abort(new Error("stopped"));
    await expect(opening).rejects.toThrow();
    await expect.poll(() => told).toHaveLength(3);
    expect(told.at(-1)).toEqual({ withdrawn: slow.tabId });
  });

  it("lists the pages with no tab from the host's copy of main's state", () => {
    const { main } = makeMain();
    const { host, state } = linked(main);
    expect(host.tabHost.tablessPages?.list()).toEqual(
      main.tabHost.tablessPages?.list(),
    );

    state.update({ tabs: { tabless: [] } });

    expect(host.tabHost.tablessPages?.list()).toEqual([]);
  });

  it("leaves out what main has no windows, camera or tab asks for", () => {
    const { main } = makeMain();
    const { host } = linked(main, {
      canAnswerTabAsks: false,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
    });

    expect(host.tabHost).not.toHaveProperty("tabs");
    expect(host.tabHost).not.toHaveProperty("windowCamera");
    expect(host.tabHost).not.toHaveProperty("pages");
    expect(host.tabHost).not.toHaveProperty("tablessPages");
    expect(host.tabHost).not.toHaveProperty("guideStepOf");
    expect(host.tabHost).not.toHaveProperty("isChatInFront");
  });
});
