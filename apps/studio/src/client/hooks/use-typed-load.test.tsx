import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type GuestEventMap, type GuestHandle } from "../lib/guest-handle";
import { useTypedLoad } from "./use-typed-load";

const { useGuest } = vi.hoisted(() => ({ useGuest: vi.fn() }));

vi.mock("@/client/hooks/use-browser-targets", () => ({ useGuest }));

const TYPED = "https://bank.example/";
const PAGES_OWN = "https://elsewhere.example/";

/** A guest whose events the test fires, and whose load settles as it says. */
function fakeGuest(targetId: BrowserTargetId) {
  const events = new EventTarget();
  const load = vi.fn(
    (_url: string) =>
      new Promise<void>((resolve, reject) => {
        guest.succeed = resolve;
        guest.refuse = reject;
      }),
  );
  const guest = {
    fire: <K extends keyof GuestEventMap>(
      name: K,
      detail: GuestEventMap[K],
    ) => {
      act(() => {
        events.dispatchEvent(Object.assign(new Event(name), detail));
      });
    },
    load,
    on: (name: string, listener: (event: never) => void) => {
      // The event carries the fields the hook reads, as a webview's does.
      const relay = listener as unknown as (event: Event) => void;
      events.addEventListener(name, relay);
      return () => {
        events.removeEventListener(name, relay);
      };
    },
    refuse: () => undefined as void,
    succeed: () => undefined as void,
    starts: (url: string, over: { isInPlace?: boolean } = {}) => {
      guest.fire("did-start-navigation", {
        isInPlace: false,
        isMainFrame: true,
        url,
        ...over,
      });
    },
    targetId,
  };
  return guest;
}

/** The part of a handle the hook uses, as the whole of one. */
const asHandle = (guest: ReturnType<typeof fakeGuest>) =>
  guest as unknown as GuestHandle;

function open() {
  const targetId = browserTargetOf(StoreId.newTabId());
  const guest = fakeGuest(targetId);
  useGuest.mockReturnValue(guest);
  const { result, unmount } = renderHook(() => useTypedLoad(targetId));
  return {
    guest,
    result,
    targetId,
    type: (url: string) => {
      act(() => {
        result.current.load(asHandle(guest), url);
      });
    },
    unmount,
  };
}

beforeEach(() => {
  useGuest.mockReset();
});

describe("the address a person typed over a page", () => {
  it("is said from Return until the page answers", () => {
    const { guest, result, type } = open();
    type("https://bank.example");
    expect(result.current.url).toBe(TYPED);
    guest.starts(TYPED);
    expect(result.current.url).toBe(TYPED);
    guest.fire("did-navigate", { httpResponseCode: 200, url: TYPED });
    expect(result.current.url).toBeUndefined();
  });

  it("is never said for a load the page starts", () => {
    const { guest, result } = open();
    guest.starts(TYPED);
    expect(result.current.url).toBeUndefined();
  });

  it("goes when the page starts for anywhere else", () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.starts(TYPED);
    guest.starts(PAGES_OWN);
    expect(result.current.url).toBeUndefined();
    // Its own navigation back to the same address is the page's, not typed.
    guest.starts(TYPED);
    expect(result.current.url).toBeUndefined();
  });

  it("goes when the page lands somewhere else before the load starts", () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.fire("did-navigate", { httpResponseCode: 200, url: PAGES_OWN });
    expect(result.current.url).toBeUndefined();
  });

  it("stays while the page moves only within itself", () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.starts(TYPED);
    guest.starts(`${PAGES_OWN}#part`, { isInPlace: true });
    guest.fire("did-navigate-in-page", {
      isMainFrame: true,
      url: `${PAGES_OWN}#part`,
    });
    expect(result.current.url).toBe(TYPED);
  });

  it("goes when it is stopped, or turns out to be a download", () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.starts(TYPED);
    guest.fire("did-stop-loading", {});
    expect(result.current.url).toBeUndefined();
  });

  it("goes when it fails", () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.fire("did-fail-load", {
      errorCode: -105,
      errorDescription: "",
      isMainFrame: true,
      validatedURL: TYPED,
    });
    expect(result.current.url).toBeUndefined();
  });

  it("goes when the page's own dialog keeps the load from starting", async () => {
    const { guest, result, type } = open();
    type(TYPED);
    await act(async () => {
      guest.refuse();
      await Promise.resolve();
    });
    expect(result.current.url).toBeUndefined();
  });

  it("stays when the load settles ahead of the event for it", async () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.starts(TYPED);
    await act(async () => {
      guest.succeed();
      await Promise.resolve();
    });
    expect(result.current.url).toBe(TYPED);
    guest.fire("did-navigate", { httpResponseCode: 200, url: TYPED });
    expect(result.current.url).toBeUndefined();
  });

  it("stays while the load it called off stops", () => {
    const { guest, result, type } = open();
    type(TYPED);
    guest.fire("did-fail-load", {
      errorCode: -3,
      errorDescription: "",
      isMainFrame: true,
      validatedURL: PAGES_OWN,
    });
    guest.fire("did-stop-loading", {});
    expect(result.current.url).toBe(TYPED);
  });

  it("is the last one typed, whatever becomes of the one before", async () => {
    const { guest, result, type } = open();
    type(PAGES_OWN);
    guest.starts(PAGES_OWN);
    const refuseFirst = guest.refuse;
    type(TYPED);
    guest.starts(TYPED);
    await act(async () => {
      refuseFirst();
      await Promise.resolve();
    });
    expect(result.current.url).toBe(TYPED);
  });

  it("goes though the tab was left, when the load comes to nothing", () => {
    const { guest, targetId, type, unmount } = open();
    type(TYPED);
    guest.starts(TYPED);
    unmount();
    expect(renderHook(() => useTypedLoad(targetId)).result.current.url).toBe(
      TYPED,
    );
    guest.fire("did-stop-loading", {});
    expect(
      renderHook(() => useTypedLoad(targetId)).result.current.url,
    ).toBeUndefined();
  });

  it("is not said of a guest that took the place of the one asked", () => {
    const { targetId, type, unmount } = open();
    type(TYPED);
    unmount();
    useGuest.mockReturnValue(fakeGuest(targetId));
    expect(
      renderHook(() => useTypedLoad(targetId)).result.current.url,
    ).toBeUndefined();
  });
});
