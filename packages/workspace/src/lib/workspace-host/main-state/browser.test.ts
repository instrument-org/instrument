import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { createStubBrowserConfig } from "../../../test/helpers/stub-browser-config";
import {
  type BrowserConfig,
  type BrowserTargetId,
  BrowserTargetIdSchema,
  browserTargetOf,
  type WorkspaceConfig,
} from "../../../types";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { type AbsolutePath } from "../../../schemas/paths";
import { StoreId } from "../../../schemas/store-id";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { awaitInboxSeq, stampInboxSeq } from "../inbox-barrier";
import { inbox } from "../internal/inbox";
import { overPort, serveOnPort } from "../link";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import {
  mainClientOver,
  mainLinkOver,
  serveMain,
  servicesFromMain,
} from "../main-contract";
import { mainState, mainStateOf } from ".";
import { browserReads, browserStateOf } from "./browser";
import { type InboxBatch } from "../protocol";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

function channel(): MessageChannel {
  const made = new MessageChannel();
  channels.push(made);
  return made;
}

const awake = BrowserTargetIdSchema.parse("tab_00000000018888888888888888");
const asleep = BrowserTargetIdSchema.parse("tab_00000000019999999999999999");
const spare = BrowserTargetIdSchema.parse("tab_00000000017777777777777777");
const gone = BrowserTargetIdSchema.parse("tab_00000000016666666666666666");
const partitionDir = path.resolve("/profiles/one") as AbsolutePath;

/**
 * Main's browser views, as the browser-view manager answers for them: a
 * page awake, edited and making sound, a popup asleep and busy, and a
 * spare with no page yet.
 */
function managerLike(): {
  browser: BrowserConfig;
  targets: BrowserTargetId[];
} {
  const kept = new Set([awake, asleep, spare]);
  return {
    browser: {
      ...createStubBrowserConfig(),
      getTargetAddress: (targetId) =>
        targetId === awake
          ? "https://example.com/page#moved"
          : targetId === asleep
            ? "https://example.com/other"
            : undefined,
      getTargetMeta: (targetId) =>
        kept.has(targetId) ? { partitionDir } : null,
      guestCost: (targetId) =>
        targetId === spare || !kept.has(targetId)
          ? null
          : { cpuPercent: 4, memoryBytes: 2048, sharedWith: [] },
      isGuestAsleep: (targetId) => targetId === asleep,
      isGuestBusy: (targetId) => targetId === asleep,
      isGuestEdited: (targetId) => targetId === awake,
      isGuestPopup: (targetId) => targetId === asleep,
      pageTabCount: () => 2,
      personInputAt: (targetId) => (targetId === awake ? 1_700_000 : undefined),
      tabsWithSoundNews: () => [awake],
    },
    targets: [awake, asleep, spare],
  };
}

describe("the host's copy of main's browser views", () => {
  it("answers each synchronous read as the browser-view manager does", () => {
    const main = managerLike();
    const state =
      createSnapshot<ReturnType<typeof browserStateOf>>("Main's state");
    // Sent over a port, as main's inbox does.
    state.set(structuredClone(browserStateOf(main, main.targets)));
    const host = browserReads(state);

    for (const targetId of [awake, asleep, spare, gone]) {
      expect({
        address: host.getTargetAddress(targetId),
        asleep: host.isGuestAsleep(targetId),
        busy: host.isGuestBusy(targetId),
        cost: host.guestCost(targetId),
        edited: host.isGuestEdited(targetId),
        meta: host.getTargetMeta(targetId),
        popup: host.isGuestPopup(targetId),
        personInputAt: host.personInputAt(targetId),
      }).toEqual({
        address: main.browser.getTargetAddress(targetId),
        asleep: main.browser.isGuestAsleep(targetId),
        busy: main.browser.isGuestBusy(targetId),
        cost: main.browser.guestCost(targetId),
        edited: main.browser.isGuestEdited(targetId),
        meta: main.browser.getTargetMeta(targetId),
        popup: main.browser.isGuestPopup(targetId),
        personInputAt: main.browser.personInputAt(targetId),
      });
    }
    expect(host.tabsWithSoundNews()).toEqual(main.browser.tabsWithSoundNews());
    expect(host.pageTabCount?.()).toBe(main.browser.pageTabCount?.());
  });

  it("has a guest main made in the host's copy once main's answer to opening its page resolves", async () => {
    // Main's state and the guests main keeps, which `pages.open` adds to.
    const kept = new Set<BrowserTargetId>();
    const main = {
      ...createStubBrowserConfig(),
      getTargetMeta: (targetId: BrowserTargetId) =>
        kept.has(targetId) ? { partitionDir } : null,
    };
    let seq = 0;
    const posted: Promise<void>[] = [];

    // The host's inbox, as main posts it on the run's host port.
    const toHost = channel();
    serveOnPort({ inbox }, toHost.port1, {
      workspaceConfig: {
        captureException: (error: unknown) => {
          throw error;
        },
      },
    } as unknown as WorkspaceRPCContext);
    const hostInbox = overPort<{
      inbox: { post: (batch: InboxBatch) => Promise<void> };
    }>(toHost.port2).client;
    const post = (messages: InboxBatch["messages"]) => {
      seq += 1;
      posted.push(hostInbox.inbox.post({ messages, seq }));
    };

    const config: WorkspaceConfig = {
      ...getWorkspaceConfig(),
      browser: main,
      pages: {
        close: () => Promise.resolve(),
        open: ({ tabId }) => {
          kept.add(browserTargetOf(tabId));
          // Pushed as the guest is made, before the answer.
          post([
            {
              changed: browserStateOf({ browser: main }, [...kept]),
              type: "mainStateChanged",
            },
          ]);
          return Promise.resolve({ address: "about:blank" });
        },
      },
      captureException: (error: unknown) => {
        throw error;
      },
    };
    post([{ state: mainStateOf(config), type: "mainState" }]);
    await Promise.all(posted);

    const toMain = channel();
    serveOnPort(
      serveMain(servicesOfConfig(config)),
      toMain.port1,
      {},
      {
        interceptors: [stampInboxSeq(() => seq)],
      },
    );
    const { client } = overPort(toMain.port2, {
      interceptors: [awaitInboxSeq],
    });
    const host = servicesFromMain({
      main: mainClientOver(mainLinkOver(client, () => undefined)),
      modelCaches: NOOP_MODEL_CACHES,
      start: {
        canAnswerTabAsks: true,
        hasCamera: true,
        hasPersonHistory: true,
        hasWindow: true,
      },
      state: mainState,
    });
    const tabId = StoreId.newTabId();
    const targetId = browserTargetOf(tabId);

    expect(host.browser.getTargetMeta(targetId)).toBeNull();
    await host.tabHost.pages?.open({
      by: {
        chatId: ChatIdSchema.parse("read-the-menu"),
        sessionId: StoreId.newSessionId(),
      },
      tabId,
    });
    expect(host.browser.getTargetMeta(targetId)).toEqual({ partitionDir });
    await Promise.all(posted);
  });
});
