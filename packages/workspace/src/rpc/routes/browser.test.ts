import { call } from "@orpc/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { noteBrowserAgentActivity } from "../../lib/browser-agent-activity";
import { noteTabCommand } from "../../lib/tab-activity";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { type Workspace } from "../../lib/workspace";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { browserTargetOf } from "../../types";
import { publisher } from "../publisher";
import { browser as browserRoutes } from "./browser";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

const CHAT = ChatIdSchema.parse("2026-11-08-shop");

/** The sessions the tests count as having a turn running. */
const working = new Set<string>();

vi.mock("../../lib/chat/activity", () => ({
  isWorking: (_workspace: unknown, _chatId: unknown, sessionId?: string) =>
    sessionId !== undefined && working.has(sessionId),
}));

const context = {
  hasStarted: true,
  services: createMockServices({ workspace: {} as Workspace }),
  workspaceConfig: getWorkspaceConfig(),
  // The handler sends the workspace nothing.
  workspaceRef: {} as Workspace,
};

describe("browser.live.agentActivity", () => {
  it("answers for one session alone when asked, so a picture follows the tab that session drives", async () => {
    const tab = browserTargetOf(StoreId.newTabId());
    const mine = StoreId.newSessionId();
    const theirs = StoreId.newSessionId();
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId: mine },
      1000,
    );
    const controller = new AbortController();
    const events = await call(
      browserRoutes.live.agentActivity,
      { sessionId: mine },
      { context, signal: controller.signal },
    );
    const seen: (number | undefined)[] = [];
    const reading = (async () => {
      for await (const event of events) {
        for (const target of event.targets) {
          if (target.targetId === tab) {
            seen.push(target.lastAt);
          }
        }
        if (seen.length === 2) {
          controller.abort();
        }
      }
    })().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Another session's command is no news for this one.
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId: theirs },
      2000,
    );
    noteBrowserAgentActivity(tab);
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId: mine },
      3000,
    );
    noteBrowserAgentActivity(tab);
    await reading;

    expect(seen).toEqual([1000, 3000]);
  });

  it("sends every tab once, then only the tabs a command moved", async () => {
    const quiet = browserTargetOf(StoreId.newTabId());
    const busy = browserTargetOf(StoreId.newTabId());
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(1000);
    noteBrowserAgentActivity(quiet);
    noteBrowserAgentActivity(busy);
    const controller = new AbortController();
    const events = await call(browserRoutes.live.agentActivity, undefined, {
      context,
      signal: controller.signal,
    });
    const seen: { targets: string[]; whole: boolean }[] = [];
    const reading = (async () => {
      for await (const event of events) {
        seen.push({
          targets: event.targets
            .map(({ targetId }) => targetId)
            .filter((targetId) => targetId === quiet || targetId === busy),
          whole: event.whole,
        });
        if (seen.length === 2) {
          controller.abort();
        }
      }
    })().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));

    vi.setSystemTime(2000);
    noteBrowserAgentActivity(busy);
    await reading;

    expect(seen).toEqual([
      { targets: [quiet, busy], whole: true },
      { targets: [busy], whole: false },
    ]);
  });

  it("marks every tab a running turn used, with its chat, until the turn ends", async () => {
    const first = browserTargetOf(StoreId.newTabId());
    const second = browserTargetOf(StoreId.newTabId());
    const finished = StoreId.newSessionId();
    const task = StoreId.newSessionId();
    const other = ChatIdSchema.parse("2026-11-08-other");
    // A turn that has ended used the second tab; a running task used the
    // first, then moves on to the second.
    noteTabCommand(
      browser,
      { tabId: second, targetId: second },
      { chatId: other, sessionId: finished },
      500,
    );
    publisher.publish("session.done", { id: other, sessionId: finished });
    working.add(task);
    noteTabCommand(
      browser,
      { tabId: first, targetId: first },
      { chatId: CHAT, sessionId: task },
      1000,
    );
    const read = async (targetId: typeof first) => {
      const controller = new AbortController();
      const events = await call(browserRoutes.live.agentActivity, undefined, {
        context,
        signal: controller.signal,
      });
      for await (const event of events) {
        controller.abort();
        return event.targets.find((target) => target.targetId === targetId)
          ?.chat;
      }
      return undefined;
    };

    expect(await read(second)).toBeUndefined();
    noteTabCommand(
      browser,
      { tabId: second, targetId: second },
      { chatId: CHAT, sessionId: task },
      2000,
    );
    // Moving on keeps the first: the turn may go back to it.
    expect(await read(first)).toBe(CHAT);
    expect(await read(second)).toBe(CHAT);

    publisher.publish("session.done", { id: CHAT, sessionId: task });
    working.delete(task);
    expect(await read(first)).toBeUndefined();
  });
});

describe("browser.live.inUse", () => {
  it("names only the tab each working session is on, until its turn ends", async () => {
    const first = browserTargetOf(StoreId.newTabId());
    const second = browserTargetOf(StoreId.newTabId());
    const session = StoreId.newSessionId();
    working.add(session);
    const read = async () => {
      const controller = new AbortController();
      const events = await call(browserRoutes.live.inUse, undefined, {
        context,
        signal: controller.signal,
      });
      for await (const event of events) {
        controller.abort();
        return event;
      }
      return undefined;
    };

    noteTabCommand(
      browser,
      { tabId: first, targetId: first },
      { chatId: CHAT, sessionId: session },
      1000,
    );
    expect(await read()).toEqual([{ chatId: CHAT, targetId: first }]);
    noteTabCommand(
      browser,
      { tabId: second, targetId: second },
      { chatId: CHAT, sessionId: session },
      2000,
    );
    expect(await read()).toEqual([{ chatId: CHAT, targetId: second }]);
    publisher.publish("session.done", { id: CHAT, sessionId: session });
    expect(await read()).toEqual([]);
    working.delete(session);
  });
});
