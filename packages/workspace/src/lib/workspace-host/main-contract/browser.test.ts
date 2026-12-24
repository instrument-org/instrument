import path from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  eventsOf,
  judgingBy,
  whenDestroyedOf,
} from "../../../test/helpers/browser-events";
import { openTargetSession } from "../../../logic/server/routes/cdp-bridge";
import { type WorkspaceServerParentRef } from "../../../logic/server/types";
import { WorkDirSchema } from "../../../schemas/paths";
import {
  type BrowserConfig,
  type BrowserEvent,
  type BrowserTargetId,
  BrowserTargetIdSchema,
  type WorkspaceConfig,
} from "../../../types";
import { type AbsolutePath } from "../../../schemas/paths";
import { DocumentChangedError } from "../../document-changed-error";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { buildWorkspaceFsLayout } from "../../workspace-fs-layout";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { browserStateOf } from "../main-state/browser";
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

const targetId = BrowserTargetIdSchema.parse("tab_00000000018888888888888888");
const otherTarget = BrowserTargetIdSchema.parse(
  "tab_00000000019999999999999999",
);
const partitionDir = path.resolve("/profiles/one") as AbsolutePath;

/** The chat's work folder, spelled as an absolute path is on this platform. */
const TASK = path.resolve("/Users/me/Tasks/t1");
const own = pathToFileURL(path.join(TASK, "output", "page.html")).href;

/** Main's browser, with one guest, noting what reached it. */
function makeConfig() {
  const told: unknown[] = [];
  const guest = { url: own };
  const listeners = {
    destroyed: new Set<() => void>(),
    emit: undefined as
      | undefined
      | ((method: string, params: unknown, frameSession?: string) => void),
    detach: undefined as undefined | (() => void),
    stopped: 0,
  };
  const send = vi.fn(
    (_target: BrowserTargetId, method: string, params: unknown) =>
      Promise.resolve({ method, params, result: { value: "page text" } }),
  );
  const browser: BrowserConfig = {
    closeTarget: (target) => {
      told.push({ closeTarget: target });
      return Promise.resolve();
    },
    contentBlocking: (targets, blocking) =>
      Promise.resolve({
        task: blocking ?? targets.length > 0,
        workspace: true,
      }),
    createTarget: (target, partition, host, restoreUrl) => {
      told.push({ createTarget: [target, partition, host, restoreUrl] });
      return Promise.resolve();
    },
    discardTarget: (target) => {
      told.push({ discardTarget: target });
      return Promise.resolve();
    },
    events: eventsOf(
      (_target, onDetach, onEvent) => {
        listeners.detach = onDetach;
        listeners.emit = onEvent;
        return () => {
          listeners.stopped += 1;
        };
      },
      () => guest.url,
    ),
    getLoadedDocumentUrl: (target) =>
      Promise.resolve(target === targetId ? guest.url : undefined),
    getTargetAddress: (target) =>
      target === targetId ? `${guest.url}#moved` : undefined,
    getTargetMeta: (target) => (target === targetId ? { partitionDir } : null),
    guestCost: (target) =>
      target === targetId
        ? { cpuPercent: 12.5, memoryBytes: 1024, sharedWith: [otherTarget] }
        : null,
    hasNoWindow: false,
    humanCheck: (target) =>
      Promise.resolve(
        target === targetId
          ? { reason: "challenge", url: guest.url }
          : undefined,
      ),
    humanCheckPassed: (target, check) =>
      Promise.resolve(target === targetId && check.url === guest.url),
    isGuestAsleep: (target) => target === targetId,
    isGuestBusy: () => false,
    isGuestEdited: (target) => target === targetId,
    listTargets: () =>
      Promise.resolve([
        { id: targetId, title: "Page", type: "page", url: guest.url },
      ]),
    loadPage: (target, url) => {
      told.push({ loadPage: [target, url] });
      return Promise.resolve();
    },
    memoryLevel: () => Promise.resolve("low"),
    noteRestore: (target, url) => {
      told.push({ noteRestore: [target, url] });
    },
    pageLayout: () =>
      Promise.resolve({
        width: 1280,
        zoom: 0.8,
        zoomedBy: "agent",
      }),
    pageTabCount: () => 3,
    personInputAt: (target) => (target === targetId ? 1_700_000 : undefined),
    sendCommand: judgingBy(() => guest.url, send),
    setAgentFileRoots: (target, roots) => {
      told.push({ setAgentFileRoots: [target, roots] });
      return Promise.resolve();
    },
    sleepGuest: (target) => {
      told.push({ sleepGuest: target });
    },
    stopScreencast: (target) => {
      told.push({ stopScreencast: target });
    },
    tabSound: (_target, muted) =>
      Promise.resolve({ state: muted === true ? "muted" : "playing" }),
    tabsWithSoundNews: () => [targetId],
    takeTabSoundNews: () => Promise.resolve(["startedMuted"]),
    whenTargetDestroyed: whenDestroyedOf((_target, listener) => {
      listeners.destroyed.add(listener);
      return () => listeners.destroyed.delete(listener);
    }),
    zoomOutForAgent: () => Promise.resolve(0.8),
  };
  const config: WorkspaceConfig = {
    ...getWorkspaceConfig(),
    browser,
    captureException: (error: unknown) => {
      told.push({ captured: error });
    },
  };
  return { browser, config, guest, listeners, send, told };
}

/** The host's config from main over a node MessageChannel, with its copy of main's state. */
function linked(config: WorkspaceConfig, { hasWindow = true } = {}) {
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
  state.set({
    ...mainStateOf(config),
    ...browserStateOf(config, [targetId, otherTarget]),
  });
  const host = configFromMain({
    main: mainClientOver(mainLinkOver(client, () => undefined)),
    start: {
      canAnswerTabAsks: hasWindow,
      hasCamera: hasWindow,
      hasPersonHistory: hasWindow,
      hasWindow,
    },
    state,
  });
  return { host: host.browser, state };
}

/** Each event of `events` until it ends. */
async function heard(events: AsyncIterable<BrowserEvent>) {
  const items: BrowserEvent[] = [];
  for await (const event of events) {
    items.push(event);
  }
  return items;
}

describe("the in-app browser across a port", () => {
  it("answers each call as main does", async () => {
    const { browser, config, guest, told } = makeConfig();
    const { host } = linked(config);
    const window = { take: "parked", webContentsId: 7 } as const;

    for (const [asked, inProcess] of [
      [
        host.contentBlocking([targetId], false),
        browser.contentBlocking([targetId], false),
      ],
      [host.contentBlocking([]), browser.contentBlocking([])],
      [
        host.getLoadedDocumentUrl(targetId),
        browser.getLoadedDocumentUrl(targetId),
      ],
      [
        host.getLoadedDocumentUrl(otherTarget),
        browser.getLoadedDocumentUrl(otherTarget),
      ],
      [host.humanCheck?.(targetId), browser.humanCheck?.(targetId)],
      [host.humanCheck?.(otherTarget), browser.humanCheck?.(otherTarget)],
      [
        host.humanCheckPassed?.(targetId, { documentId: 3, url: guest.url }),
        browser.humanCheckPassed?.(targetId, { documentId: 3, url: guest.url }),
      ],
      [host.listTargets(), browser.listTargets()],
      [host.memoryLevel?.(), browser.memoryLevel?.()],
      [host.pageLayout?.(targetId), browser.pageLayout?.(targetId)],
      [host.tabSound(targetId), browser.tabSound(targetId)],
      [host.tabSound(targetId, true), browser.tabSound(targetId, true)],
      [host.takeTabSoundNews(targetId), browser.takeTabSoundNews(targetId)],
      [host.zoomOutForAgent?.(targetId), browser.zoomOutForAgent?.(targetId)],
      [
        host.sendCommand(targetId, "Runtime.evaluate", { expression: "1" }),
        browser.sendCommand(targetId, "Runtime.evaluate", { expression: "1" }),
      ],
    ] as const) {
      expect(await asked).toEqual(await inProcess);
    }

    await host.createTarget(
      targetId,
      partitionDir,
      window,
      "https://example.com/",
    );
    await host.createTarget(otherTarget, partitionDir);
    await host.loadPage(targetId, "https://example.com/next");
    await host.setAgentFileRoots(targetId, [TASK]);
    await host.setAgentFileRoots(targetId, null);
    await host.discardTarget(targetId);
    await host.closeTarget(targetId);
    expect(told).toEqual([
      {
        createTarget: [targetId, partitionDir, window, "https://example.com/"],
      },
      { createTarget: [otherTarget, partitionDir, undefined, undefined] },
      { loadPage: [targetId, "https://example.com/next"] },
      { setAgentFileRoots: [targetId, [TASK]] },
      { setAgentFileRoots: [targetId, null] },
      { discardTarget: targetId },
      { closeTarget: targetId },
    ]);
  });

  it("tells main each notice, in the order the host said them", async () => {
    const { config, told } = makeConfig();
    const { host } = linked(config);

    host.sleepGuest(targetId);
    host.noteRestore?.(targetId, "https://example.com/");
    host.stopScreencast(targetId);
    host.sleepGuest(otherTarget);

    await expect
      .poll(() => told)
      .toEqual([
        { sleepGuest: targetId },
        { noteRestore: [targetId, "https://example.com/"] },
        { stopScreencast: targetId },
        { sleepGuest: otherTarget },
      ]);
  });

  it("streams a guest's events, each with its document, until the debugger lets go", async () => {
    const { config, guest, listeners } = makeConfig();
    const { host } = linked(config);

    const events = await host.events(targetId, new AbortController().signal, {
      documents: true,
    });
    const items = heard(events);
    listeners.emit?.("Page.loadEventFired", { timestamp: 1 });
    guest.url = "https://example.com/next";
    listeners.emit?.("Runtime.bindingCalled", { name: "b" }, "frame-1");
    listeners.detach?.();

    expect(await items).toEqual([
      {
        document: { url: own },
        method: "Page.loadEventFired",
        params: { timestamp: 1 },
        type: "cdp",
      },
      {
        document: { url: "https://example.com/next" },
        frameSession: "frame-1",
        method: "Runtime.bindingCalled",
        params: { name: "b" },
        type: "cdp",
      },
      { type: "detached" },
    ]);
  });

  it("ends a guest's events when their signal aborts, and main stops hearing them", async () => {
    const { config, listeners } = makeConfig();
    const { host } = linked(config);
    const stop = new AbortController();

    const events = (await host.events(targetId, stop.signal))[
      Symbol.asyncIterator
    ]();
    const first = events.next();
    listeners.emit?.("Page.loadEventFired", {});
    await expect(first).resolves.toEqual({
      done: false,
      value: { method: "Page.loadEventFired", params: {}, type: "cdp" },
    });
    expect(listeners.stopped).toBe(0);
    const next = events.next();
    stop.abort();

    await expect(next).resolves.toEqual({ done: true, value: undefined });
    await expect.poll(() => listeners.stopped).toBe(1);

    // Asked for with its signal aborted already, they end at once.
    await expect(
      heard(await host.events(targetId, stop.signal)),
    ).resolves.toEqual([]);
  });

  it("settles once main's guest is destroyed, and never once its signal aborts first", async () => {
    const { config, listeners } = makeConfig();
    const { host } = linked(config);

    const destroyed = host.whenTargetDestroyed(
      targetId,
      new AbortController().signal,
    );
    await expect.poll(() => listeners.destroyed.size).toBe(1);
    for (const listener of listeners.destroyed) {
      listener();
    }
    await expect(destroyed).resolves.toBeUndefined();

    const stop = new AbortController();
    let settled = false;
    host.whenTargetDestroyed(targetId, stop.signal).then(
      () => (settled = true),
      () => (settled = true),
    );
    await expect.poll(() => listeners.destroyed.size).toBe(2);
    stop.abort();
    await expect.poll(() => listeners.destroyed.size).toBe(1);
    const later = host.whenTargetDestroyed(
      targetId,
      new AbortController().signal,
    );
    await expect.poll(() => listeners.destroyed.size).toBe(2);
    for (const listener of listeners.destroyed) {
      listener();
    }
    await expect(later).resolves.toBeUndefined();
    expect(settled).toBe(false);
  });

  it("refuses a command judged against another document as main does", async () => {
    const { config, guest } = makeConfig();
    const { host } = linked(config);
    guest.url = "https://example.com/next";

    const refused = host
      .sendCommand(targetId, "Runtime.evaluate", {}, undefined, { url: own })
      .catch((error: unknown) => error);

    const error = await refused;
    expect(error).toBeInstanceOf(DocumentChangedError);
    expect(error).toMatchObject({ documentUrl: "https://example.com/next" });
  });

  it("has the bridge judge a command again once, where main has moved on to another page the agent can read", async () => {
    const { config, guest, send, told } = makeConfig();
    const { host } = linked(config);
    const sent: unknown[] = [];
    const captured: unknown[] = [];
    const session = openTargetSession({
      onDetach: vi.fn(),
      readLayout: () =>
        Promise.resolve(
          buildWorkspaceFsLayout({ chatHostRoot: WorkDirSchema.parse(TASK) }),
        ),
      send: (frame) => sent.push(frame),
      sessionId: "session-1",
      targetId,
      workspaceConfig: {
        browser: host,
        captureException: (error: unknown) => {
          captured.push(error);
        },
      } as unknown as WorkspaceConfig,
      workspaceRef: { send: vi.fn() } as unknown as WorkspaceServerParentRef,
    });
    session.run({ id: 1, method: "Page.enable", params: {} });
    await expect.poll(() => sent).toHaveLength(1);
    guest.url = pathToFileURL(path.join(TASK, "output", "next.html")).href;
    send.mockClear();

    session.run({
      id: 2,
      method: "Runtime.evaluate",
      params: { expression: "document.title" },
    });

    await expect
      .poll(() => sent.find((frame) => (frame as { id?: number }).id === 2))
      .toMatchObject({ result: { method: "Runtime.evaluate" } });
    expect(send).toHaveBeenCalledExactlyOnceWith(targetId, "Runtime.evaluate", {
      expression: "document.title",
    });
    session.end();
    await expect
      .poll(() => told)
      .toContainEqual({ setAgentFileRoots: [targetId, null] });
    expect(captured).toEqual([]);
  });

  it("leaves out what main's browser has only with a window", () => {
    const { config } = makeConfig();
    const { host } = linked(config, { hasWindow: false });

    expect(host.hasNoWindow).toBe(true);
    for (const member of [
      "humanCheck",
      "humanCheckPassed",
      "memoryLevel",
      "noteRestore",
      "pageLayout",
      "zoomOutForAgent",
    ]) {
      expect(host).not.toHaveProperty(member);
    }
  });
});
