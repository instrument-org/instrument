import { describe, expect, it, vi } from "vitest";

import {
  attachOf,
  eventsOf,
  whenDestroyedOf,
} from "../test/helpers/browser-events";
import { browserTargetOf } from "../types";
import { StoreId } from "../schemas/store-id";
import {
  attachToGuest,
  onTargetDestroyed,
  watchBrowserEvents,
} from "./browser-events";

const targetId = browserTargetOf(StoreId.newTabId());

/** Lets the events pushed so far reach their listeners. */
async function delivered() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("attachToGuest", () => {
  it("hears a guest's events, each after its document, and titles in order, then its detach", async () => {
    const heard: string[] = [];
    let tell = {
      detach: () => undefined as void,
      event: (_method: string, _params: unknown, _frame?: string) =>
        undefined as void,
      title: () => undefined as void,
    };
    const browser = {
      attach: attachOf(
        (_target, onDetach, onEvent, onTitle) => {
          tell = { detach: onDetach, event: onEvent, title: onTitle };
          return vi.fn();
        },
        () => "https://a.example/",
      ),
    };
    attachToGuest(browser, targetId, "agent", {
      onDetach: () => heard.push("detached"),
      onDocument: (url) => heard.push(String(url)),
      onEvent: (method, _params, frame) => heard.push(`${method}@${frame}`),
      onTitle: () => heard.push("title"),
    });
    tell.event("Page.frameNavigated", {});
    tell.title();
    tell.event("Runtime.consoleAPICalled", {}, "frame-1");
    tell.detach();
    tell.event("Page.loadEventFired", {});
    await delivered();
    expect(heard).toEqual([
      "https://a.example/",
      "Page.frameNavigated@undefined",
      "title",
      "https://a.example/",
      "Runtime.consoleAPICalled@frame-1",
      "detached",
    ]);
  });
});

describe("watchBrowserEvents", () => {
  it("hears nothing once stopped, events already told included, and lets go of the guest", async () => {
    const heard = vi.fn();
    const letGo = vi.fn();
    let tell = (_method: string, _params: unknown) => undefined as void;
    const browser = {
      events: eventsOf((_target, _onDetach, onEvent) => {
        tell = onEvent;
        return letGo;
      }),
    };
    const stop = watchBrowserEvents(browser, targetId, { onEvent: heard });
    tell("Page.frameNavigated", {});
    stop();
    await delivered();
    expect(heard).not.toHaveBeenCalled();
    expect(letGo).toHaveBeenCalledOnce();
  });
  it("throws what the browser throws as it starts hearing", () => {
    const browser = {
      events: () => {
        throw new Error("Another debugger is already attached");
      },
    };
    expect(() => watchBrowserEvents(browser, targetId, {})).toThrow(
      "Another debugger is already attached",
    );
  });
});

describe("onTargetDestroyed", () => {
  it("is told before it answers for a target with no guest", () => {
    const gone = vi.fn();
    onTargetDestroyed(
      {
        getTargetMeta: () => null,
        whenTargetDestroyed: () => new Promise(vi.fn()),
      },
      targetId,
      gone,
    );
    expect(gone).toHaveBeenCalledOnce();
  });

  it("is told once the guest goes, unless stopped first", async () => {
    const going: (() => void)[] = [];
    const browser = {
      getTargetMeta: () => ({ partitionDir: "profile" as never }),
      whenTargetDestroyed: whenDestroyedOf((_target, listener) => {
        going.push(listener);
        return vi.fn();
      }),
    };
    const told = vi.fn();
    const stopped = vi.fn();
    onTargetDestroyed(browser, targetId, told);
    onTargetDestroyed(browser, targetId, stopped)();
    for (const go of going) {
      go();
    }
    await delivered();
    expect(told).toHaveBeenCalledOnce();
    expect(stopped).not.toHaveBeenCalled();
  });
});
